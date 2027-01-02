// Generalized Langton's ant ("turmite" with a single state and a list of
// turns, one letter per cell colour) on a surface grid whose edges follow the
// surface's joining rule (surfaces.ts).
//
// Pure: no drawing here. The pattern in patterns.ts paints the grid.
import type { Joins } from "./surfaces.ts";

export type AntDir = 0 | 1 | 2 | 3; // 0 up, 1 right, 2 down, 3 left

export interface Ant {
  i: number;
  j: number;
  dir: AntDir;
  mirrored: boolean;
}

export interface AntStart {
  i: number;
  j: number;
  dir: AntDir;
  /** Step index when this walker entered the field (omitted / 0 for initial walkers). */
  atStep?: number;
}

export interface TurmiteField {
  cols: number;
  rows: number;
  cells: Uint8Array;
  ants: Ant[];
  /** Starting places of every walker (never mutated by stepping) for deterministic replay. */
  starts: AntStart[];
  steps: number;
}

/** Upper bound for synchronous replay on link open so slow links never freeze the tab. */
export const TURMITE_MAX_REPLAY_STEPS = 500_000;

export interface TurmitePreset {
  value: string;
  label: string;
  rule: string;
}

export const TURMITE_PRESETS: TurmitePreset[] = [
  {
    value: "RL",
    label: "Langton's ant (RL, builds a road)",
    rule: "RL",
  },
  {
    value: "RLR",
    label: "Grows without end (RLR)",
    rule: "RLR",
  },
  {
    value: "LLRR",
    label: "Grows symmetrically (LLRR)",
    rule: "LLRR",
  },
  {
    value: "LRRRRRLLR",
    label: "Fills a square (LRRRRRLLR)",
    rule: "LRRRRRLLR",
  },
  {
    value: "LLRRRLRLRLLR",
    label: "Winding road (LLRRRLRLRLLR)",
    rule: "LLRRRLRLRLLR",
  },
  {
    value: "RRLLLRLLLRRR",
    label: "Fills a triangle (RRLLLRLLLRRR)",
    rule: "RRLLLRLLLRRR",
  },
  {
    value: "RRLL",
    label: "Symmetric ring (RRLL)",
    rule: "RRLL",
  },
  {
    value: "custom",
    label: "Custom turn list",
    rule: "RL",
  },
];

const VALID_TURNS = new Set(["L", "R", "N", "U"]);
const DI = [0, 1, 0, -1] as const;
const DJ = [-1, 0, 1, 0] as const;

/** Clean a custom turn list: uppercase, keep L/R/N/U only, length 2..16, fallback "RL". */
export function parseRule(text: string): string {
  const upper = String(text ?? "").toUpperCase();
  let cleaned = "";
  for (let i = 0; i < upper.length; i++) {
    const ch = upper[i];
    if (VALID_TURNS.has(ch)) cleaned += ch;
    if (cleaned.length >= 16) break;
  }
  return cleaned.length >= 2 ? cleaned : "RL";
}

export function resolveRule(preset: string, customRule: string): string {
  if (preset === "custom") return parseRule(customRule);
  const found = TURMITE_PRESETS.find((p) => p.value === preset);
  return found ? found.rule : parseRule(customRule);
}

export function makeField(cols: number, rows: number): TurmiteField {
  return {
    cols: Math.max(4, Math.floor(cols)),
    rows: Math.max(4, Math.floor(rows)),
    cells: new Uint8Array(Math.max(4, Math.floor(cols)) * Math.max(4, Math.floor(rows))),
    ants: [],
    starts: [],
    steps: 0,
  };
}

/** Deterministic walker placement: first at centre, extras at golden-ratio offsets. */
export function placeAnts(field: TurmiteField, count: number): void {
  const n = Math.max(1, Math.min(8, Math.floor(count)));
  field.ants = [];
  field.starts = [];
  for (let k = 0; k < n; k++) {
    const ant: Ant =
      k === 0
        ? {
            i: Math.floor(field.cols / 2),
            j: Math.floor(field.rows / 2),
            dir: 0,
            mirrored: false,
          }
        : {
            i: Math.floor(((k * 0.618034) % 1) * field.cols),
            j: Math.floor(((k * 0.754878) % 1) * field.rows),
            dir: (k % 4) as AntDir,
            mirrored: false,
          };
    field.ants.push(ant);
    field.starts.push({ i: ant.i, j: ant.j, dir: ant.dir });
  }
}

export function addAntAt(field: TurmiteField, i: number, j: number): void {
  const x = Math.max(0, Math.min(field.cols - 1, Math.floor(i)));
  const y = Math.max(0, Math.min(field.rows - 1, Math.floor(j)));
  const dir = (field.ants.length % 4) as AntDir;
  field.ants.push({
    i: x,
    j: y,
    dir,
    mirrored: false,
  });
  field.starts.push(
    field.steps > 0 ? { i: x, j: y, dir, atStep: field.steps } : { i: x, j: y, dir },
  );
}

/** Replay a field from its starting walkers up to `targetSteps`. Never replays past `maxSteps`. */
export function replayTurmiteField(
  field: TurmiteField,
  rule: string,
  joins: Joins,
  starts: readonly AntStart[],
  targetSteps: number,
  maxSteps = TURMITE_MAX_REPLAY_STEPS,
): { replayed: number; capped: boolean } {
  const clampedStarts: AntStart[] = starts.slice(0, 64).map((s) => ({
    i: Math.max(0, Math.min(field.cols - 1, Math.floor(s.i))),
    j: Math.max(0, Math.min(field.rows - 1, Math.floor(s.j))),
    dir: (((Math.floor(s.dir) % 4) + 4) % 4) as AntDir,
    ...(typeof s.atStep === "number" && s.atStep > 0 ? { atStep: Math.floor(s.atStep) } : {}),
  }));
  field.cells.fill(0);
  field.ants = [];
  field.starts = clampedStarts;
  field.steps = 0;

  // Spawn initial walkers (atStep omitted or 0).
  for (const s of clampedStarts) {
    if (!s.atStep) field.ants.push({ i: s.i, j: s.j, dir: s.dir, mirrored: false });
  }
  if (field.ants.length === 0 && clampedStarts.length === 0) {
    placeAnts(field, 1);
  }

  const wanted = Math.max(0, Math.floor(targetSteps));
  if (wanted === 0) return { replayed: 0, capped: false };
  if (wanted > maxSteps) return { replayed: 0, capped: true };

  // Group any mid-run walker additions by step so replay matches exact history.
  const scheduled = new Map<number, AntStart[]>();
  for (const s of clampedStarts) {
    if (s.atStep && s.atStep > 0) {
      const list = scheduled.get(s.atStep);
      if (list) list.push(s);
      else scheduled.set(s.atStep, [s]);
    }
  }
  const safeRule = parseRule(rule);
  if (scheduled.size === 0) {
    stepField(field, safeRule, joins, wanted);
    return { replayed: wanted, capped: false };
  }
  const checkpoints = [...scheduled.keys()].filter((k) => k <= wanted).sort((a, b) => a - b);
  let cursor = 0;
  for (const stepAt of checkpoints) {
    if (stepAt > cursor) {
      stepField(field, safeRule, joins, stepAt - cursor);
      cursor = stepAt;
    }
    const arrivals = scheduled.get(stepAt);
    if (arrivals) {
      for (const s of arrivals) {
        field.ants.push({ i: s.i, j: s.j, dir: s.dir, mirrored: false });
      }
    }
  }
  if (wanted > cursor) {
    stepField(field, safeRule, joins, wanted - cursor);
  }
  return { replayed: wanted, capped: false };
}

function turnDelta(letter: string, mirrored: boolean): number {
  let delta = 0;
  if (letter === "R") delta = 1;
  else if (letter === "L") delta = -1;
  else if (letter === "U") delta = 2;
  return mirrored ? -delta : delta;
}

/** Advance one walker by one step, obeying the surface's edge joins. */
export function stepAnt(field: TurmiteField, ant: Ant, rule: string, joins: Joins): void {
  const len = rule.length;
  if (len < 2) return;
  const idx = ant.j * field.cols + ant.i;
  const colour = field.cells[idx] % len;
  const nextDir = (((ant.dir + turnDelta(rule[colour], ant.mirrored)) % 4) + 4) as AntDir;
  const finalDir = (nextDir % 4) as AntDir;
  ant.dir = finalDir;
  field.cells[idx] = (colour + 1) % len;

  let ni = ant.i + DI[finalDir];
  let nj = ant.j + DJ[finalDir];

  if (ni < 0 || ni >= field.cols) {
    if (joins.u === "open") {
      ant.dir = ((finalDir + 2) % 4) as AntDir;
      return;
    }
    ni = ((ni % field.cols) + field.cols) % field.cols;
    if (joins.u === "flip") {
      nj = field.rows - 1 - nj;
      ant.mirrored = !ant.mirrored;
    }
  }
  if (nj < 0 || nj >= field.rows) {
    if (joins.v === "open") {
      ant.dir = ((finalDir + 2) % 4) as AntDir;
      return;
    }
    nj = ((nj % field.rows) + field.rows) % field.rows;
    if (joins.v === "flip") {
      ni = field.cols - 1 - ni;
      ant.mirrored = !ant.mirrored;
    }
  }

  ant.i = Math.max(0, Math.min(field.cols - 1, ni));
  ant.j = Math.max(0, Math.min(field.rows - 1, nj));
}

export function stepField(field: TurmiteField, rule: string, joins: Joins, count = 1): void {
  const safeRule = parseRule(rule);
  for (let s = 0; s < count; s++) {
    for (let k = 0; k < field.ants.length; k++) {
      stepAnt(field, field.ants[k], safeRule, joins);
    }
    field.steps++;
  }
}

export type TurmitePaletteId = "wool" | "rainbow" | "embers" | "ice";

export const TURMITE_PALETTES: Array<{ value: TurmitePaletteId; label: string }> = [
  { value: "wool", label: "Grass & wool (like the video)" },
  { value: "rainbow", label: "Rainbow" },
  { value: "embers", label: "Embers" },
  { value: "ice", label: "Ice" },
];

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** Return RGB for cell state `colour` out of `states` (state 0 is ground). */
export function colourForState(
  colour: number,
  states: number,
  palette: TurmitePaletteId,
): [number, number, number] {
  if (colour === 0) {
    if (palette === "wool") return [34, 62, 34]; // dark grass green
    return [11, 13, 20];
  }
  const t = states > 2 ? (colour - 1) / (states - 2) : 0;
  if (palette === "wool") {
    if (states <= 2) return [242, 238, 224]; // white wool
    const woolStops: Array<[number, number, number]> = [
      [242, 238, 224], // white wool
      [234, 198, 92], // yellow
      [88, 178, 214], // sky blue
      [216, 112, 74], // terracotta
      [152, 118, 204], // purple
      [112, 196, 128], // lime
      [226, 136, 172], // pink
      [224, 148, 66], // orange
    ];
    return woolStops[(colour - 1) % woolStops.length];
  }
  if (palette === "embers") {
    return hslToRgb(10 + t * 48, 0.9, 0.35 + t * 0.42);
  }
  if (palette === "ice") {
    return hslToRgb(190 + t * 55, 0.78, 0.34 + t * 0.48);
  }
  return hslToRgb(t * 320, 0.82, 0.56);
}
