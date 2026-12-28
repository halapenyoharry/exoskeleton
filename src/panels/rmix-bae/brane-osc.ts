// Pure OSCQuery-shaped description and parameter helpers for rmix-BAE.
// Keeps zero runtime imports of DOM or Tauri modules so `node --test` runs directly.

import type { BraneControlDescriptor, BraneControlValues } from "rmix-brane-audio-environment";
import { encodeSegment, panelBase, type OscNode } from "../../osc/describe.ts";
import type { OscArg } from "../../osc/types.ts";

export type BraneModSource = "energy" | "peak";

export interface BraneModRoute {
  id: string;
  source: BraneModSource;
  targetAddress: string;
  amount: number;
  base: number;
  enabled?: boolean;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Compute normalized membrane RMS energy and peak displacement (0..1) from a
 * height-map array in a single allocation-free pass.
 */
export function computeMembraneEnergyAndPeak(heights: ArrayLike<number>): {
  energy: number;
  peak: number;
} {
  const len = heights?.length ?? 0;
  if (len <= 0) return { energy: 0, peak: 0 };

  let sumSq = 0;
  let maxAbs = 0;
  for (let i = 0; i < len; i++) {
    const raw = heights[i];
    if (!Number.isFinite(raw)) continue;
    const abs = raw < 0 ? -raw : raw;
    if (abs > maxAbs) maxAbs = abs;
    sumSq += raw * raw;
  }

  const rms = Math.sqrt(sumSq / len);
  return {
    energy: clamp01(rms * 4),
    peak: clamp01(maxAbs * 1.5),
  };
}

/**
 * Guard modulation route targets: reject empty paths, wildcards, `/brane/*`
 * broadcasts, `/out/*`, `/mod/*`, paths outside `/exo/panel/`, and any path
 * targeting the source `rmix-bae` panel's own persisted control params.
 */
export function isAllowedModTarget(sourcePanelId: string, targetAddress: string): boolean {
  if (typeof targetAddress !== "string") return false;
  const addr = targetAddress.trim();
  if (!addr.startsWith("/") || addr.endsWith("/") || addr.includes("//")) {
    return false;
  }
  if (/[\s*?[\]{}]/.test(addr)) {
    return false;
  }

  if (!addr.startsWith("/exo/panel/")) {
    return false;
  }

  const rest = addr.slice("/exo/panel/".length);
  const segments = rest.split("/");
  if (segments.length < 2 || segments.some((s) => !s)) return false;
  const targetSeg = segments[0];
  const subRoot = segments[1];
  if (subRoot === "out" || subRoot === "mod") return false;

  const cleanSource = sourcePanelId.trim();
  if (cleanSource) {
    const encodedSource = encodeSegment(cleanSource);
    const ownBase = panelBase(cleanSource);
    if (targetSeg === encodedSource || addr === ownBase || addr.startsWith(`${ownBase}/`)) {
      return false;
    }
  }
  return true;
}

export function normalizeModRoute(
  raw: unknown,
  index = 0,
  sourcePanelId = "",
): BraneModRoute | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const targetAddress = typeof obj.targetAddress === "string" ? obj.targetAddress.trim() : "";
  if (!isAllowedModTarget(sourcePanelId, targetAddress)) return null;

  const source: BraneModSource | null =
    obj.source === undefined
      ? "energy"
      : obj.source === "energy" || obj.source === "peak"
        ? obj.source
        : null;
  if (!source) return null;

  const amountRaw =
    typeof obj.amount === "number" && Number.isFinite(obj.amount) ? obj.amount : 0.5;
  const amount = Math.max(-1, Math.min(1, amountRaw));

  const baseRaw = typeof obj.base === "number" && Number.isFinite(obj.base) ? obj.base : 0;
  const base = clamp01(baseRaw);

  const rawId = typeof obj.id === "string" ? obj.id.trim() : "";
  const id = rawId || `route-${index + 1}`;
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : true;

  return {
    id,
    source,
    targetAddress,
    amount,
    base,
    enabled,
  };
}

export function normalizeModRoutes(raw: unknown, sourcePanelId = ""): BraneModRoute[] {
  if (!Array.isArray(raw)) return [];
  const out: BraneModRoute[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const normalized = normalizeModRoute(raw[i], i, sourcePanelId);
    if (!normalized) continue;
    let id = normalized.id;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${normalized.id}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(id);
    out.push(id === normalized.id ? normalized : { ...normalized, id });
  }
  return out;
}

export function computeModulatedValue(
  signalValue: number,
  route: Pick<BraneModRoute, "amount" | "base">,
  range?: { min?: number; max?: number },
): number {
  const sig = clamp01(signalValue);
  const norm = clamp01(route.base + sig * route.amount);
  const min = typeof range?.min === "number" && Number.isFinite(range.min) ? range.min : 0;
  const max = typeof range?.max === "number" && Number.isFinite(range.max) ? range.max : 1;
  if (max <= min) return norm;
  return min + norm * (max - min);
}

export function parseBraneModSetArgs(
  args: OscArg[],
  currentRoutes: ReadonlyArray<BraneModRoute>,
  sourcePanelId: string,
): BraneModRoute[] | null {
  const first = args[0];
  if (!first || (first.type !== "string" && first.type !== "char")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(first.value);
  } catch {
    return null;
  }

  if (Array.isArray(parsed)) {
    return normalizeModRoutes(parsed, sourcePanelId);
  }

  const single = normalizeModRoute(parsed, currentRoutes.length, sourcePanelId);
  if (!single) return null;

  const next = [...currentRoutes];
  const existingIdx = next.findIndex((r) => r.id === single.id);
  if (existingIdx >= 0) {
    next[existingIdx] = single;
  } else {
    next.push(single);
  }
  return next;
}

/** Strip relative segments after `/brane/` so controls map under `/exo/panel/<id>/...`. */
export function braneControlSegments(ctrl: BraneControlDescriptor): string[] {
  const rel = ctrl.address.replace(/^\/brane\/+/, "");
  const parts = rel
    .split("/")
    .filter(Boolean)
    .map((s) => encodeSegment(s));
  return parts.length > 0 ? parts : [encodeSegment(ctrl.id)];
}

/** Full OSCQuery path for a brane control under `base` (e.g. `/exo/panel/rmix-bae`). */
export function braneControlPath(base: string, ctrl: BraneControlDescriptor): string {
  const cleanBase = base.replace(/\/+$/, "");
  return `${cleanBase}/${braneControlSegments(ctrl).join("/")}`;
}

function buildBraneLeafNode(
  fullPath: string,
  ctrl: BraneControlDescriptor,
  values: BraneControlValues,
): OscNode {
  if (ctrl.type === "trigger") {
    return {
      FULL_PATH: fullPath,
      DESCRIPTION: ctrl.label,
      TYPE: "N",
      ACCESS: 2,
    };
  }
  const raw = values[ctrl.id];
  const current = raw !== undefined ? raw : ctrl.default;

  switch (ctrl.type) {
    case "range":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: ctrl.label,
        TYPE: "f",
        RANGE: [{ MIN: ctrl.min, MAX: ctrl.max }],
        EXO_STEP: ctrl.step,
        VALUE: [typeof current === "number" ? current : ctrl.default],
        ACCESS: 3,
      };
    case "choice":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: ctrl.label,
        TYPE: "s",
        RANGE: [{ VALS: ctrl.options.map((o) => o.value) }],
        EXO_LABELS: ctrl.options.map((o) => o.label),
        VALUE: [typeof current === "string" ? current : ctrl.default],
        ACCESS: 3,
      };
    case "toggle":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: ctrl.label,
        TYPE: "T",
        VALUE: [typeof current === "boolean" ? current : ctrl.default],
        ACCESS: 3,
      };
  }
}

/**
 * Build an OSCQuery-shaped `OscNode` tree rooted at `base` (typically `panelBase(panelId)`)
 * from `BRANE_CONTROLS` and the brane's current control values.
 */
export function describeBranePanel(
  base: string,
  controls: ReadonlyArray<BraneControlDescriptor>,
  values: BraneControlValues = {},
  modRoutes: ReadonlyArray<BraneModRoute> = [],
): OscNode {
  const cleanBase = base.replace(/\/+$/, "");
  const root: OscNode = {
    FULL_PATH: cleanBase,
    CONTENTS: {},
  };

  for (const ctrl of controls) {
    const segs = braneControlSegments(ctrl);
    let cursor = root;
    let prefix = cleanBase;
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      prefix = `${prefix}/${seg}`;
      if (!cursor.CONTENTS) cursor.CONTENTS = {};
      if (!cursor.CONTENTS[seg]) {
        cursor.CONTENTS[seg] = {
          FULL_PATH: prefix,
          CONTENTS: {},
        };
      }
      cursor = cursor.CONTENTS[seg];
    }
    const leafSeg = segs[segs.length - 1];
    const fullPath = `${prefix}/${leafSeg}`;
    if (!cursor.CONTENTS) cursor.CONTENTS = {};
    cursor.CONTENTS[leafSeg] = buildBraneLeafNode(fullPath, ctrl, values);
  }

  if (!root.CONTENTS) root.CONTENTS = {};
  root.CONTENTS.out = {
    FULL_PATH: `${cleanBase}/out`,
    CONTENTS: {
      energy: {
        FULL_PATH: `${cleanBase}/out/energy`,
        DESCRIPTION: "Normalized RMS membrane energy (0..1)",
        TYPE: "f",
        RANGE: [{ MIN: 0, MAX: 1 }],
        VALUE: [0],
        ACCESS: 1,
      },
      peak: {
        FULL_PATH: `${cleanBase}/out/peak`,
        DESCRIPTION: "Normalized peak membrane displacement (0..1)",
        TYPE: "f",
        RANGE: [{ MIN: 0, MAX: 1 }],
        VALUE: [0],
        ACCESS: 1,
      },
    },
  };
  root.CONTENTS.mod = {
    FULL_PATH: `${cleanBase}/mod`,
    CONTENTS: {
      set: {
        FULL_PATH: `${cleanBase}/mod/set`,
        DESCRIPTION: "Replace or upsert modulation routes (JSON array or single route object)",
        TYPE: "s",
        VALUE: [JSON.stringify(modRoutes)],
        ACCESS: 3,
      },
      clear: {
        FULL_PATH: `${cleanBase}/mod/clear`,
        DESCRIPTION: "Clear all modulation routes",
        TYPE: "N",
        ACCESS: 2,
      },
    },
  };

  return root;
}

/**
 * Index `BRANE_CONTROLS` by both panel-scoped OSC address (`${base}/...`)
 * and global broadcast OSC address (`/brane/...`) so incoming OSC messages
 * on either namespace resolve in O(1).
 */
export function indexBraneControls(
  base: string,
  controls: ReadonlyArray<BraneControlDescriptor>,
): Map<string, { descriptor: BraneControlDescriptor; panelPath: string }> {
  const map = new Map<string, { descriptor: BraneControlDescriptor; panelPath: string }>();
  for (const ctrl of controls) {
    const panelPath = braneControlPath(base, ctrl);
    map.set(panelPath, { descriptor: ctrl, panelPath });
    map.set(ctrl.address, { descriptor: ctrl, panelPath });
  }
  return map;
}

/**
 * Prepare a clean, JSON-serializable snapshot of brane parameters for Dockview
 * persistence, omitting transient take-transport flags (`recording`, `replaying`).
 */
export function sanitizeBraneParams(values: BraneControlValues | undefined): BraneControlValues {
  if (!values || typeof values !== "object") return {};
  const out: BraneControlValues = {};
  for (const [k, v] of Object.entries(values)) {
    if (
      k === "recording" ||
      k === "replaying" ||
      k === "audioChannel" ||
      k === "modRoutes" ||
      v === undefined
    ) {
      continue;
    }
    if (k === "actuators") {
      if (Array.isArray(v)) {
        out.actuators = v
          .filter(
            (a): a is { id?: number; x: number; y: number; channel?: "mono" | "left" | "right" } =>
              Boolean(a) &&
              typeof a === "object" &&
              typeof (a as { x?: unknown }).x === "number" &&
              Number.isFinite((a as { x: number }).x) &&
              typeof (a as { y?: unknown }).y === "number" &&
              Number.isFinite((a as { y: number }).y),
          )
          .map((a) => ({
            ...(typeof a.id === "number" ? { id: a.id } : {}),
            x: a.x,
            y: a.y,
            channel:
              a.channel === "left" || a.channel === "right" || a.channel === "mono"
                ? a.channel
                : "mono",
          }));
      }
      continue;
    }
    if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = v;
    } else if (typeof v === "string" || typeof v === "boolean") {
      out[k] = v;
    }
  }
  return out;
}
