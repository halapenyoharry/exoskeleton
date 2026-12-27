// Pure OSCQuery-shaped description and parameter helpers for rmix-BAE.
// Keeps zero runtime imports of DOM or Tauri modules so `node --test` runs directly.

import type { BraneControlDescriptor, BraneControlValues } from "rmix-brane-audio-environment";
import { encodeSegment, type OscNode } from "../../osc/describe.ts";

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
    if (k === "recording" || k === "replaying" || k === "audioChannel" || v === undefined) {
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
