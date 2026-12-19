// Patterns. A pattern is computed over a surface's two coordinates and can be
// applied to the surface in one or more ways:
//
//   colour — a picture laid on the surface
//   height — the same picture read as relief, light is high
//   parts  — objects standing on the surface (the greebles)
//
// A pattern knows nothing about which surface it is on, except that one with
// neighbouring cells (life) is told how the surface's edges are joined.
//
// To add a pattern: write it (or a generator under generators/), then add it
// to the list at the bottom of this file.
import { conform, defaultsOf, type Dial, type DialValue, type Generator } from "./generator.ts";
import { generate, type GreebleDescription } from "./generators/greeble/core.ts";
import { greebleKinds, greebleParams } from "./generators/greeble/index.ts";
import { recursiveSubdivision, subdivisionSvg } from "./generators/recursive-subdivision.ts";
import { sketches } from "./generators/sketches/catalog.ts";
import * as life from "./life.ts";
import type { Joins } from "./surfaces.ts";

export type Applied = "colour" | "height" | "parts";

/** The settings of the manifold shaders (../procedural-visuals-suite/manifold-scene.ts). */
export interface ShaderLook {
  mode: number;
  palette: number;
  speed: number;
  frequency: number;
  intensity: number;
}

/** A pattern that has been started. Which of canvas / parts / shader it
 *  offers depends on the pattern. */
export interface PatternSource {
  set(id: string, value: DialValue): void;
  trigger?(id: string): void;
  /** Goes up whenever what the pattern offers has changed. */
  version(): number;
  canvas?: HTMLCanvasElement;
  /** Draw the canvas with hard cell edges when it is scaled. */
  crisp?: boolean;
  /** The canvas already spans the whole surface, whatever its shape: lay it edge to edge. */
  spans?: boolean;
  parts?(): GreebleDescription;
  shader?(): ShaderLook;
  /** Called every frame with the surface's clock, in seconds. */
  tick?(seconds: number): void;
  setRunning?(on: boolean): void;
  /** The surface changed: how its edges join, and its length along u over v. */
  setJoins?(joins: Joins, proportion: number): void;
  /** The pointer touched the surface at (u, v). */
  touch?(u: number, v: number): void;
  note?(): string;
  dispose(): void;
}

export interface Pattern {
  id: string;
  title: string;
  summary: string;
  dials: Dial[];
  applies: Applied[];
  /** Bumped when a change to the pattern's code changes what a recipe draws. */
  version: number;
  open(values: Record<string, DialValue>, joins: Joins, proportion: number): PatternSource;
}

export function patternDefaults(pattern: Pattern): Record<string, DialValue> {
  const out: Record<string, DialValue> = {};
  for (const dial of pattern.dials) if (dial.type !== "trigger") out[dial.id] = dial.default;
  return out;
}

/** Stored values laid over the pattern's defaults, each checked against its dial. */
export function patternValues(
  pattern: Pattern,
  stored: Record<string, unknown> | undefined,
): Record<string, DialValue> {
  const out = patternDefaults(pattern);
  for (const dial of pattern.dials) {
    const value = stored ? conform(dial, stored[dial.id]) : undefined;
    if (value !== undefined) out[dial.id] = value;
  }
  return out;
}

// ── a generator that draws on a canvas, used as a picture ────────────────

const TILE = 1024;

function fromGenerator(generator: Generator, moving: boolean): Pattern {
  return {
    id: generator.id,
    title: generator.title,
    summary: generator.summary,
    dials: generator.dials,
    applies: ["colour", "height"],
    version: 1,
    open(values) {
      // The generator draws into an element that is never shown; its canvas
      // is the picture the surface uses.
      const host = document.createElement("div");
      const handle = generator.mount(
        host,
        { ...defaultsOf(generator), ...values },
        {
          width: TILE,
          height: TILE,
        },
      );
      const canvas = host.querySelector("canvas") ?? undefined;
      let count = 1;
      let settleUntil = performance.now() + 600;
      let running = true;
      return {
        canvas,
        set(id, value) {
          handle.set(id, value);
          settleUntil = performance.now() + 600;
        },
        trigger: (id) => handle.trigger?.(id),
        version() {
          // A moving sketch changes every frame; a still one for a moment after a dial moves.
          if ((moving && running) || performance.now() < settleUntil) count++;
          return count;
        },
        setRunning(on) {
          running = on;
          handle.setRunning?.(on);
        },
        dispose: () => handle.dispose(),
      };
    },
  };
}

// ── recursive subdivision, drawn from its SVG ────────────────────────────

const subdivision: Pattern = {
  id: recursiveSubdivision.id,
  title: recursiveSubdivision.title,
  summary: recursiveSubdivision.summary,
  dials: recursiveSubdivision.dials,
  applies: ["colour", "height"],
  version: 1,
  open(initial) {
    const values = { ...initial };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = TILE;
    let count = 0;
    let wanted = 0;
    const draw = () => {
      const mine = ++wanted;
      const image = new Image();
      image.onload = () => {
        if (mine !== wanted) return;
        canvas.getContext("2d")?.drawImage(image, 0, 0, TILE, TILE);
        count++;
      };
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(subdivisionSvg(values))}`;
    };
    draw();
    return {
      canvas,
      set(id, value) {
        values[id] = value;
        draw();
      },
      version: () => count,
      dispose() {
        wanted = -1;
      },
    };
  },
};

// ── greebles ──────────────────────────────────────────────────────────────

const greebles: Pattern[] = greebleKinds.map((kind) => ({
  id: `greeble-${kind.method}`,
  title: kind.title,
  summary: kind.summary,
  dials: kind.dials,
  applies: ["parts"],
  version: 1,
  open(initial, _joins, firstProportion) {
    const values = { ...initial };
    let aspect = firstProportion;
    let count = 1;
    let made: GreebleDescription | null = null;
    return {
      set(id, value) {
        values[id] = value;
        made = null;
        count++;
      },
      setJoins(_joins, nextProportion) {
        if (Math.abs(nextProportion - aspect) > 0.01) {
          aspect = nextProportion;
          made = null;
          count++;
        }
      },
      version: () => count,
      parts() {
        made ??= generate({ ...greebleParams(kind.method, values), aspect });
        return made;
      },
      note: () => (made ? `${made.parts.length} parts` : ""),
      dispose() {},
    };
  },
}));

// ── the manifold shaders ──────────────────────────────────────────────────

const numbered = (labels: string[]) => labels.map((label, i) => ({ value: String(i), label }));

const shaders: Pattern = {
  id: "manifold-shaders",
  title: "Manifold shaders",
  summary: "The four moving shaders of the manifold visualizer: wave, UV grid, Voronoi and flow.",
  applies: ["colour"],
  version: 1,
  dials: [
    {
      id: "mode",
      label: "Shader",
      type: "choice",
      default: "2",
      options: numbered(["Wave", "UV grid", "Voronoi", "Flow"]),
    },
    {
      id: "palette",
      label: "Palette",
      type: "choice",
      default: "1",
      options: numbered(["Cyberpunk", "Ocean", "Solar", "Holographic", "Void"]),
    },
    {
      id: "speed",
      label: "Speed",
      type: "range",
      min: 0,
      max: 3,
      step: 0.1,
      default: 0.4,
      unit: "×",
    },
    { id: "frequency", label: "Frequency", type: "range", min: 1, max: 12, step: 0.5, default: 7 },
    { id: "intensity", label: "Intensity", type: "range", min: 0, max: 2, step: 0.1, default: 1.2 },
  ],
  open(initial) {
    const values = { ...initial };
    let count = 1;
    return {
      set(id, value) {
        values[id] = value;
        count++;
      },
      version: () => count,
      shader: () => ({
        mode: Number(values.mode),
        palette: Number(values.palette),
        speed: Number(values.speed),
        frequency: Number(values.frequency),
        intensity: Number(values.intensity),
      }),
      dispose() {},
    };
  },
};

// ── life ──────────────────────────────────────────────────────────────────

function hexToRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

const lifePattern: Pattern = {
  id: "life",
  title: "Life",
  summary:
    "Cells that live and die by their neighbours. The neighbours follow how the surface's edges are joined. Click the surface to add cells.",
  applies: ["colour", "height"],
  version: 1,
  dials: [
    { id: "seed", label: "Seed", type: "seed", default: 1977 },
    {
      id: "grid",
      label: "Cells the long way",
      type: "choice",
      default: "96",
      options: ["48", "96", "160", "256"].map((value) => ({ value, label: value })),
    },
    {
      id: "fill",
      label: "Scatter",
      type: "range",
      min: 0,
      max: 100,
      step: 1,
      default: 24,
      unit: "%",
    },
    {
      id: "rule",
      label: "Rule",
      type: "choice",
      default: "life",
      options: Object.entries(life.RULES).map(([value, r]) => ({ value, label: r.label })),
    },
    { id: "rate", label: "Steps a second", type: "range", min: 1, max: 60, step: 1, default: 12 },
    { id: "trail", label: "Fading trail", type: "toggle", default: true },
    { id: "colour", label: "Cell colour", type: "color", default: "#f0ead6" },
    { id: "scatter", label: "Scatter again", type: "trigger" },
    { id: "gliders", label: "Drop gliders", type: "trigger" },
    { id: "ships", label: "Drop spaceships", type: "trigger" },
    { id: "rpent", label: "Drop an R-pentomino", type: "trigger" },
    { id: "clear", label: "Clear", type: "trigger" },
  ],
  open(initial, firstJoins, firstProportion) {
    const values = { ...initial };
    let joins = firstJoins;
    let proportion = firstProportion;
    let grid = life.makeGrid(1, 1);
    let table = new Int32Array(0);
    const canvas = document.createElement("canvas");
    let count = 0;
    let last = -1;
    let dropped = 0;

    const paint = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const [r, g, b] = hexToRgb(String(values.colour));
      const trail = values.trail === true;
      const image = ctx.createImageData(grid.cols, grid.rows);
      for (let i = 0; i < grid.cells.length; i++) {
        const o = i * 4;
        if (grid.cells[i]) {
          // a cell warms slightly as it ages
          const old = Math.min(1, grid.age[i] / 40) * 0.25;
          image.data[o] = r;
          image.data[o + 1] = g * (1 - old * 0.5);
          image.data[o + 2] = b * (1 - old);
        } else {
          const t = trail ? (grid.trail[i] / 255) * 0.32 : 0;
          image.data[o] = 11 + r * t;
          image.data[o + 1] = 13 + g * t;
          image.data[o + 2] = 20 + b * t;
        }
        image.data[o + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      count++;
    };
    const rebuild = () => {
      // the dial counts cells along the longer way; the other way follows the
      // surface, so cells stay square on a strip as on a square
      const n = Number(values.grid);
      const cols = proportion >= 1 ? n : Math.max(4, Math.round(n * proportion));
      const rows = proportion >= 1 ? Math.max(4, Math.round(n / proportion)) : n;
      grid = life.makeGrid(cols, rows);
      canvas.width = cols;
      canvas.height = rows;
      table = life.neighbourTable(cols, rows, joins);
      life.randomize(grid, Number(values.seed), Number(values.fill) / 100);
      paint();
    };
    const drop = (shape: keyof typeof life.SHAPES, howMany: number) => {
      for (let k = 0; k < howMany; k++) {
        // spread the drops over the grid without a random source, so a recipe repeats
        dropped++;
        const i = Math.floor(((dropped * 0.618034) % 1) * grid.cols);
        const j = Math.floor(((dropped * 0.754878) % 1) * grid.rows);
        life.stamp(grid, life.SHAPES[shape].cells, i, j, joins);
      }
      paint();
    };
    rebuild();

    return {
      canvas,
      crisp: true,
      spans: true,
      set(id, value) {
        values[id] = value;
        if (id === "grid" || id === "seed" || id === "fill") rebuild();
        else paint();
      },
      trigger(id) {
        if (id === "scatter") rebuild();
        else if (id === "clear") {
          life.clear(grid);
          paint();
        } else if (id === "gliders") drop("glider", 6);
        else if (id === "ships") drop("ship", 3);
        else if (id === "rpent") drop("rpent", 1);
      },
      version: () => count,
      tick(seconds) {
        if (last < 0 || seconds < last) last = seconds;
        const due = Math.min(4, Math.floor((seconds - last) * Number(values.rate)));
        if (due < 1) return;
        last = seconds;
        const rule = (life.RULES[String(values.rule)] ?? life.RULES.life).rule;
        for (let i = 0; i < due; i++) life.step(grid, table, rule);
        paint();
      },
      setJoins(next, nextProportion) {
        joins = next;
        if (Math.abs(nextProportion - proportion) > 0.01) {
          proportion = nextProportion;
          rebuild();
          return;
        }
        table = life.neighbourTable(grid.cols, grid.rows, joins);
      },
      touch(u, v) {
        const i = Math.floor(u * grid.cols) - 1;
        const j = Math.floor(v * grid.rows) - 1;
        life.stamp(grid, life.SHAPES.blob.cells, i, j, joins);
        paint();
      },
      note: () => `generation ${grid.generation} · ${life.population(grid)} alive`,
      dispose() {},
    };
  },
};

// ── every pattern, in the order the picker shows them ────────────────────

const MOVING = new Set(["crystalline", "topological-layer"]);

export const patterns: Pattern[] = [
  ...greebles,
  lifePattern,
  shaders,
  subdivision,
  ...sketches.map((g) => fromGenerator(g, MOVING.has(g.id))),
];

export const DEFAULT_PATTERN = "greeble-fill";

export function findPattern(id: unknown): Pattern {
  return patterns.find((p) => p.id === id) ?? patterns[0];
}
