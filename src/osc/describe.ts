// Pure OSCQuery-shaped node builders, codecs, and tree helpers.
// Keeps zero runtime imports of src/osc/index.ts so node --test can load it directly.

import type { PaneCell, PanelPane } from "../panel-manifest.ts";
import type { Dial, DialValue } from "../panels/procedural-image/generator.ts";
import type { OscArg } from "./types.ts";

export interface OscRange {
  MIN?: number;
  MAX?: number;
  VALS?: (string | number)[];
}

export interface OscNode {
  FULL_PATH: string;
  DESCRIPTION?: string;
  CONTENTS?: Record<string, OscNode>;
  TYPE?: string;
  RANGE?: OscRange[];
  VALUE?: unknown[];
  ACCESS?: 0 | 1 | 2 | 3;
  EXO_WIDGET?: string;
  EXO_STEP?: number;
  EXO_LABELS?: string[];
}

export interface RuntimeOptionLike {
  value: string;
  label?: string;
}

/** Replace anything outside [A-Za-z0-9._~-] with "-" so OSC pattern chars and spaces never appear. */
export function encodeSegment(s: string): string {
  return s.replace(/[^A-Za-z0-9._~-]/g, "-");
}

/** Base OSC address for a panel instance. */
export function panelBase(panelId: string): string {
  return `/exo/panel/${encodeSegment(panelId)}`;
}

function buildDialNode(base: string, dial: Dial, values: Record<string, DialValue>): OscNode {
  const seg = encodeSegment(dial.id);
  const fullPath = `${base}/${seg}`;
  if (dial.type === "trigger") {
    return {
      FULL_PATH: fullPath,
      DESCRIPTION: dial.label,
      TYPE: "N",
      ACCESS: 2,
    };
  }
  const value = values[dial.id] ?? dial.default;
  switch (dial.type) {
    case "range":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: dial.label,
        TYPE: "f",
        RANGE: [{ MIN: dial.min, MAX: dial.max }],
        EXO_STEP: dial.step,
        VALUE: [value],
        ACCESS: 3,
      };
    case "seed":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: dial.label,
        TYPE: "i",
        VALUE: [value],
        ACCESS: 3,
      };
    case "choice":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: dial.label,
        TYPE: "s",
        RANGE: [{ VALS: dial.options.map((o) => o.value) }],
        EXO_LABELS: dial.options.map((o) => o.label),
        VALUE: [value],
        ACCESS: 3,
      };
    case "toggle":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: dial.label,
        TYPE: "T",
        VALUE: [value],
        ACCESS: 3,
      };
    case "color":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: dial.label,
        TYPE: "s",
        EXO_WIDGET: "color",
        VALUE: [value],
        ACCESS: 3,
      };
    case "text":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: dial.label,
        TYPE: "s",
        VALUE: [value],
        ACCESS: 3,
      };
  }
}

/** Describe a generator's dials under `base`. */
export function describeDials(
  base: string,
  dials: Dial[],
  values: Record<string, DialValue>,
): OscNode {
  const contents: Record<string, OscNode> = {};
  for (const dial of dials) {
    contents[encodeSegment(dial.id)] = buildDialNode(base, dial, values);
  }
  return {
    FULL_PATH: base,
    CONTENTS: contents,
  };
}

function buildOptionFields(
  cell: PaneCell,
  runtimeOptions?: Record<string, RuntimeOptionLike[]>,
): Pick<OscNode, "RANGE" | "EXO_LABELS"> {
  const opts: RuntimeOptionLike[] =
    cell.optionsFrom && runtimeOptions?.[cell.optionsFrom] !== undefined
      ? runtimeOptions[cell.optionsFrom]
      : (cell.options ?? []);
  if (opts.length === 0) return {};
  const out: Pick<OscNode, "RANGE" | "EXO_LABELS"> = {
    RANGE: [{ VALS: opts.map((o) => o.value) }],
  };
  if (opts.some((o) => o.label !== undefined)) {
    out.EXO_LABELS = opts.map((o) => o.label ?? o.value);
  }
  return out;
}

function buildParamCellNode(
  base: string,
  cell: PaneCell,
  params: Record<string, unknown>,
  runtimeOptions?: Record<string, RuntimeOptionLike[]>,
): OscNode | undefined {
  if (!cell.param) return undefined;
  const seg = encodeSegment(cell.param);
  const fullPath = `${base}/${seg}`;
  const description = cell.tooltip ?? cell.label;
  const rawVal = params[cell.param];
  const valueField = rawVal !== undefined ? { VALUE: [rawVal] } : {};

  switch (cell.type) {
    case "toggle":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: description,
        TYPE: "T",
        ...valueField,
        ACCESS: 3,
      };
    case "segmented":
    case "swatch":
    case "select":
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: description,
        TYPE: "s",
        ...buildOptionFields(cell, runtimeOptions),
        ...valueField,
        ACCESS: 3,
      };
    case "stepper":
    case "dial": {
      const range: OscRange = {};
      if (cell.min !== undefined) range.MIN = cell.min;
      if (cell.max !== undefined) range.MAX = cell.max;
      return {
        FULL_PATH: fullPath,
        DESCRIPTION: description,
        TYPE: "f",
        ...(Object.keys(range).length > 0 ? { RANGE: [range] } : {}),
        ...(cell.step !== undefined ? { EXO_STEP: cell.step } : {}),
        ...valueField,
        ACCESS: 3,
      };
    }
    case "action":
    case "text":
    case "menu":
      return undefined;
  }
}

/** Describe declared `kind === "pane"` cells under `base`. Skips `text` and `menu` cells. */
export function describePaneCells(
  base: string,
  panes: PanelPane[],
  params: Record<string, unknown>,
  runtimeOptions?: Record<string, RuntimeOptionLike[]>,
): OscNode {
  const contents: Record<string, OscNode> = {};
  const actions: Record<string, OscNode> = {};

  for (const pane of panes) {
    if (pane.kind !== "pane" || !pane.body?.cells) continue;
    for (const cell of pane.body.cells) {
      if (cell.type === "text" || cell.type === "menu") continue;
      if (cell.type === "action") {
        if (!cell.action) continue;
        const actionSeg = encodeSegment(cell.action);
        actions[actionSeg] = {
          FULL_PATH: `${base}/action/${actionSeg}`,
          DESCRIPTION: cell.tooltip ?? cell.label,
          TYPE: "N",
          ACCESS: 2,
        };
        continue;
      }
      if (!cell.param) continue;
      const node = buildParamCellNode(base, cell, params, runtimeOptions);
      if (node) {
        contents[encodeSegment(cell.param)] = node;
      }
    }
  }

  if (Object.keys(actions).length > 0) {
    contents.action = {
      FULL_PATH: `${base}/action`,
      CONTENTS: actions,
    };
  }

  return {
    FULL_PATH: base,
    CONTENTS: contents,
  };
}

/** Decode the first OSC arg according to the target node's type and range. */
export function argsToValue(node: OscNode, args: OscArg[]): unknown | undefined {
  if (node.TYPE === "N") return true;
  if (!args || args.length === 0) return undefined;
  const arg = args[0];

  switch (node.TYPE) {
    case "T":
      if (arg.type === "bool") return arg.value;
      if (
        arg.type === "int" ||
        arg.type === "long" ||
        arg.type === "float" ||
        arg.type === "double"
      ) {
        return Number.isFinite(arg.value) ? arg.value !== 0 : undefined;
      }
      if (arg.type === "string" || arg.type === "char") {
        if (arg.value === "true" || arg.value === "1") return true;
        if (arg.value === "false" || arg.value === "0") return false;
      }
      return undefined;
    case "f":
    case "i": {
      let n: number | undefined;
      if (
        arg.type === "float" ||
        arg.type === "double" ||
        arg.type === "int" ||
        arg.type === "long"
      ) {
        n = arg.value;
      } else if (arg.type === "string" && arg.value.trim() !== "") {
        n = Number(arg.value);
      }
      if (n === undefined || !Number.isFinite(n)) return undefined;
      if (node.TYPE === "i") n = Math.round(n);
      const range = node.RANGE?.[0];
      if (range?.MIN !== undefined && n < range.MIN) n = range.MIN;
      if (range?.MAX !== undefined && n > range.MAX) n = range.MAX;
      return n;
    }
    case "s": {
      if (arg.type !== "string" && arg.type !== "char") return undefined;
      const vals = node.RANGE?.[0]?.VALS;
      if (vals && vals.length > 0 && !vals.includes(arg.value)) return undefined;
      return arg.value;
    }
    default:
      return undefined;
  }
}

/** Encode a JS value as OSC args matching `node.TYPE`. */
export function valueToArgs(node: OscNode, value: unknown): OscArg[] {
  switch (node.TYPE) {
    case "N":
      return [];
    case "T":
      return [{ type: "bool", value: Boolean(value) }];
    case "i":
      return typeof value === "number" && Number.isFinite(value)
        ? [{ type: "int", value: Math.round(value) }]
        : [];
    case "f":
      return typeof value === "number" && Number.isFinite(value) ? [{ type: "float", value }] : [];
    case "s":
      return value !== undefined && value !== null
        ? [{ type: "string", value: String(value) }]
        : [];
    default:
      return [];
  }
}

/** Find a node by exact OSC address inside a tree rooted at `root`. */
export function findNode(root: OscNode, address: string): OscNode | undefined {
  if (address === root.FULL_PATH) return root;
  const prefix = root.FULL_PATH === "/" ? "/" : `${root.FULL_PATH}/`;
  if (!address.startsWith(prefix)) return undefined;
  const segments = address.slice(prefix.length).split("/");
  let cur: OscNode | undefined = root;
  for (const seg of segments) {
    if (!cur?.CONTENTS) return undefined;
    cur = cur.CONTENTS[seg];
    if (!cur) return undefined;
  }
  return cur;
}

function cloneNode(node: OscNode): OscNode {
  const copy: OscNode = { ...node };
  if (node.RANGE)
    copy.RANGE = node.RANGE.map((r) => ({ ...r, ...(r.VALS ? { VALS: [...r.VALS] } : {}) }));
  if (node.VALUE) copy.VALUE = [...node.VALUE];
  if (node.EXO_LABELS) copy.EXO_LABELS = [...node.EXO_LABELS];
  if (node.CONTENTS) {
    const contents: Record<string, OscNode> = {};
    for (const [k, v] of Object.entries(node.CONTENTS)) {
      contents[k] = cloneNode(v);
    }
    copy.CONTENTS = contents;
  }
  return copy;
}

function mergeTwoNodes(a: OscNode, b: OscNode): OscNode {
  const out: OscNode = {
    ...cloneNode(a),
    ...cloneNode(b),
    FULL_PATH: a.FULL_PATH,
  };
  if (a.CONTENTS || b.CONTENTS) {
    const contents: Record<string, OscNode> = {};
    const keys = new Set([...Object.keys(a.CONTENTS ?? {}), ...Object.keys(b.CONTENTS ?? {})]);
    for (const key of keys) {
      const left = a.CONTENTS?.[key];
      const right = b.CONTENTS?.[key];
      if (left && right) contents[key] = mergeTwoNodes(left, right);
      else if (left) contents[key] = cloneNode(left);
      else if (right) contents[key] = cloneNode(right);
    }
    out.CONTENTS = contents;
  }
  return out;
}

/** Deep-merge `CONTENTS` from `sources` into `target` without mutating any input. */
export function mergeNodes(target: OscNode, ...sources: OscNode[]): OscNode {
  let acc = cloneNode(target);
  for (const src of sources) {
    acc = mergeTwoNodes(acc, src);
  }
  return acc;
}
