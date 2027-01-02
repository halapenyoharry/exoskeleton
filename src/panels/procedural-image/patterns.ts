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
import * as fractals from "./fractals.ts";
import * as life from "./life.ts";
import * as turmite from "./turmite.ts";
import type { LayerReplay } from "./recipe.ts";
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
  /** Step-by-step replay metadata (never the cell grid) for share links. */
  snapshot?(): LayerReplay | undefined;
  /** Current dial values that drifted interactively (e.g. fractal zoom/center). */
  snapshotValues?(): Record<string, DialValue> | undefined;
  /** Plain warning if a replay was too long and started from step 0. */
  replayWarning?(): string | undefined;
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
  open(
    values: Record<string, DialValue>,
    joins: Joins,
    proportion: number,
    replay?: LayerReplay,
  ): PatternSource;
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
  open(initial, firstJoins, firstProportion, initialReplay) {
    const values = { ...initial };
    let joins = firstJoins;
    let proportion = firstProportion;
    let grid = life.makeGrid(1, 1);
    let table = new Int32Array(0);
    const canvas = document.createElement("canvas");
    let count = 0;
    let last = -1;
    let dropped = 0;
    let warning: string | undefined;
    let stamps: Array<{
      at: number;
      kind: "glider" | "ship" | "rpent" | "blob";
      i: number;
      j: number;
    }> = [];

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
    const rebuild = (replay?: LayerReplay) => {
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
      stamps = [];
      warning = undefined;
      if (replay?.kind === "life") {
        if (replay.generation > life.LIFE_MAX_REPLAY_GENERATIONS) {
          warning = `Life replay was too long (${replay.generation.toLocaleString()} generations), so it started from the beginning.`;
        } else {
          const rule = (life.RULES[String(values.rule)] ?? life.RULES.life).rule;
          const planned = [...(replay.stamps ?? [])].sort((a, b) => a.at - b.at);
          stamps = planned.map((s) => ({ ...s }));
          let idx = 0;
          for (let gen = 0; gen <= replay.generation; gen++) {
            while (idx < planned.length && planned[idx].at === gen) {
              const s = planned[idx++];
              life.stamp(grid, life.SHAPES[s.kind].cells, s.i, s.j, joins);
            }
            if (gen < replay.generation) life.step(grid, table, rule);
          }
        }
      }
      paint();
    };
    const drop = (shape: keyof typeof life.SHAPES, howMany: number) => {
      for (let k = 0; k < howMany; k++) {
        // spread the drops over the grid without a random source, so a recipe repeats
        dropped++;
        const i = Math.floor(((dropped * 0.618034) % 1) * grid.cols);
        const j = Math.floor(((dropped * 0.754878) % 1) * grid.rows);
        life.stamp(grid, life.SHAPES[shape].cells, i, j, joins);
        if (stamps.length < 256) {
          stamps.push({
            at: grid.generation,
            kind: shape as "glider" | "ship" | "rpent" | "blob",
            i,
            j,
          });
        }
      }
      paint();
    };
    rebuild(initialReplay);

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
          stamps = [];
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
        if (stamps.length < 256) stamps.push({ at: grid.generation, kind: "blob", i, j });
        paint();
      },
      snapshot: () =>
        grid.generation > 0 || stamps.length > 0
          ? {
              kind: "life",
              generation: grid.generation,
              ...(stamps.length > 0 ? { stamps: stamps.map((s) => ({ ...s })) } : {}),
            }
          : undefined,
      replayWarning: () => warning,
      note: () => warning ?? `generation ${grid.generation} · ${life.population(grid)} alive`,
      dispose() {},
    };
  },
};

// ── Langton's ant (generalized turn-list walker) ──────────────────────────

const turmitePattern: Pattern = {
  id: "turmite",
  title: "Langton's ant",
  summary:
    "One walker with a list of lefts and rights, one letter per colour. Each step turns, changes the cell's colour, and moves forward. Click the surface to add a walker.",
  applies: ["colour", "height"],
  version: 1,
  dials: [
    {
      id: "preset",
      label: "Turn list",
      type: "choice",
      default: "RL",
      options: turmite.TURMITE_PRESETS.map((p) => ({ value: p.value, label: p.label })),
    },
    {
      id: "rule",
      label: "Custom list",
      type: "text",
      default: "RL",
      hint: "letters L R N U, one per colour, used when Turn list is custom",
    },
    {
      id: "grid",
      label: "Cells the long way",
      type: "choice",
      default: "256",
      options: ["64", "128", "256", "512"].map((value) => ({ value, label: value })),
    },
    { id: "ants", label: "Walkers", type: "range", min: 1, max: 8, step: 1, default: 1 },
    {
      id: "rate",
      label: "Steps a second",
      type: "range",
      min: 1,
      max: 5000,
      step: 1,
      default: 300,
    },
    {
      id: "palette",
      label: "Palette",
      type: "choice",
      default: "wool",
      options: turmite.TURMITE_PALETTES.map((p) => ({ value: p.value, label: p.label })),
    },
    { id: "restart", label: "Restart", type: "trigger" },
    { id: "clear", label: "Clear", type: "trigger" },
  ],
  open(initial, firstJoins, firstProportion, initialReplay) {
    const values = { ...initial };
    let joins = firstJoins;
    let proportion = firstProportion;
    let field = turmite.makeField(1, 1);
    const canvas = document.createElement("canvas");
    let count = 0;
    let last = -1;
    let activeRule = turmite.resolveRule(String(values.preset), String(values.rule));
    let warning: string | undefined;

    const paint = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const palette = String(values.palette) as turmite.TurmitePaletteId;
      const states = activeRule.length;
      const image = ctx.createImageData(field.cols, field.rows);
      for (let i = 0; i < field.cells.length; i++) {
        const [r, g, b] = turmite.colourForState(field.cells[i] % states, states, palette);
        const o = i * 4;
        image.data[o] = r;
        image.data[o + 1] = g;
        image.data[o + 2] = b;
        image.data[o + 3] = 255;
      }
      // Draw each walker as a bright pixel.
      for (const ant of field.ants) {
        const o = (ant.j * field.cols + ant.i) * 4;
        image.data[o] = 255;
        image.data[o + 1] = 88;
        image.data[o + 2] = 74;
        image.data[o + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      count++;
    };

    const rebuild = (replay?: LayerReplay) => {
      activeRule = turmite.resolveRule(String(values.preset), String(values.rule));
      const n = Number(values.grid);
      const cols = proportion >= 1 ? n : Math.max(8, Math.round(n * proportion));
      const rows = proportion >= 1 ? Math.max(8, Math.round(n / proportion)) : n;
      field = turmite.makeField(cols, rows);
      canvas.width = cols;
      canvas.height = rows;
      warning = undefined;
      if (replay?.kind === "turmite") {
        const res = turmite.replayTurmiteField(
          field,
          activeRule,
          joins,
          replay.starts,
          replay.steps,
        );
        if (res.capped) {
          warning = `Replay was too long (${replay.steps.toLocaleString()} steps), so Langton's ant started from step 0.`;
        }
      } else {
        turmite.placeAnts(field, Number(values.ants));
      }
      last = -1;
      paint();
    };

    rebuild(initialReplay);

    return {
      canvas,
      crisp: true,
      spans: true,
      set(id, value) {
        values[id] = value;
        if (id === "grid" || id === "preset" || id === "rule" || id === "ants") rebuild();
        else paint();
      },
      trigger(id) {
        if (id === "restart" || id === "clear") rebuild();
      },
      version: () => count,
      tick(seconds) {
        if (last < 0 || seconds < last) last = seconds;
        const due = Math.min(20000, Math.floor((seconds - last) * Number(values.rate)));
        if (due < 1) return;
        last = seconds;
        turmite.stepField(field, activeRule, joins, due);
        paint();
      },
      setJoins(next, nextProportion) {
        joins = next;
        if (Math.abs(nextProportion - proportion) > 0.01) {
          proportion = nextProportion;
          rebuild();
        }
      },
      touch(u, v) {
        turmite.addAntAt(field, u * field.cols, v * field.rows);
        paint();
      },
      snapshot: () =>
        field.steps > 0 || field.starts.length > Number(values.ants)
          ? {
              kind: "turmite",
              steps: field.steps,
              starts: field.starts.map((s) => ({ ...s })),
            }
          : undefined,
      replayWarning: () => warning,
      note: () =>
        warning ??
        `step ${field.steps} · ${field.ants.length} ${field.ants.length === 1 ? "walker" : "walkers"} · rule ${activeRule}`,
      dispose() {},
    };
  },
};

// ── fractals (escape-time sets and chaos-game shapes) ─────────────────────

const fractalPattern: Pattern = {
  id: "fractals",
  title: "Fractals",
  summary:
    "Escape-time sets (Mandelbrot, Julia, Burning Ship, Tricorn, Multibrot) and chaos-game shapes (Sierpiński triangle, Barnsley fern, Heighway dragon). Click the surface to zoom in there.",
  applies: ["colour", "height"],
  version: 1,
  dials: [
    {
      id: "kind",
      label: "Fractal",
      type: "choice",
      default: "mandelbrot",
      options: fractals.FRACTAL_KINDS.map((k) => ({ value: k.value, label: k.label })),
    },
    {
      id: "centerX",
      label: "Centre X",
      type: "range",
      min: -2,
      max: 2,
      step: 0.0001,
      default: -0.5,
    },
    {
      id: "centerY",
      label: "Centre Y",
      type: "range",
      min: -2,
      max: 2,
      step: 0.0001,
      default: 0,
    },
    {
      id: "zoom",
      label: "Zoom (log₂)",
      type: "range",
      min: 0,
      max: 30,
      step: 0.1,
      default: 0,
    },
    {
      id: "iterations",
      label: "Iterations",
      type: "choice",
      default: "256",
      options: ["64", "128", "256", "512", "1024"].map((value) => ({ value, label: value })),
    },
    {
      id: "juliaRe",
      label: "Julia real",
      type: "range",
      min: -1.5,
      max: 1.5,
      step: 0.001,
      default: -0.8,
    },
    {
      id: "juliaIm",
      label: "Julia imaginary",
      type: "range",
      min: -1.5,
      max: 1.5,
      step: 0.001,
      default: 0.156,
    },
    {
      id: "palette",
      label: "Palette",
      type: "choice",
      default: "aurora",
      options: fractals.FRACTAL_PALETTES.map((p) => ({ value: p.value, label: p.label })),
    },
    { id: "cycles", label: "Colour cycles", type: "range", min: 1, max: 16, step: 0.5, default: 3 },
    {
      id: "resolution",
      label: "Resolution",
      type: "choice",
      default: "512",
      options: ["256", "512", "1024"].map((value) => ({ value, label: value })),
    },
    { id: "seed", label: "Seed", type: "seed", default: 1977 },
    { id: "drift", label: "Slow drift", type: "toggle", default: false },
    { id: "resetView", label: "Reset view", type: "trigger" },
  ],
  open(initial) {
    const values = { ...initial };
    const canvas = document.createElement("canvas");
    let count = 0;
    let dirty = true;
    let lastDrift = -1;
    let activeZoom = Number(values.zoom);
    let activeCenterX = Number(values.centerX);
    let activeCenterY = Number(values.centerY);
    let activeJuliaRe = Number(values.juliaRe);
    let activeJuliaIm = Number(values.juliaIm);

    const resetForKind = (kindId: string) => {
      const info =
        fractals.FRACTAL_KINDS.find((k) => k.value === kindId) ?? fractals.FRACTAL_KINDS[0];
      activeCenterX = info.defaultCenterX;
      activeCenterY = info.defaultCenterY;
      activeZoom = 0;
      values.centerX = activeCenterX;
      values.centerY = activeCenterY;
      values.zoom = 0;
    };

    const renderNow = () => {
      const res = Math.max(64, Math.min(1024, Number(values.resolution) || 512));
      if (canvas.width !== res || canvas.height !== res) {
        canvas.width = res;
        canvas.height = res;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const image = ctx.createImageData(res, res);
      fractals.renderFractal(
        {
          kind: String(values.kind) as fractals.FractalKind,
          centerX: activeCenterX,
          centerY: activeCenterY,
          zoom: activeZoom,
          iterations: Number(values.iterations) || 256,
          juliaRe: activeJuliaRe,
          juliaIm: activeJuliaIm,
          palette: String(values.palette) as fractals.FractalPaletteId,
          cycles: Number(values.cycles) || 3,
          seed: Number(values.seed) || 1977,
        },
        res,
        res,
        image.data,
      );
      ctx.putImageData(image, 0, 0);
      dirty = false;
      count++;
    };

    renderNow();

    return {
      canvas,
      crisp: false,
      spans: true,
      set(id, value) {
        values[id] = value;
        if (id === "kind") resetForKind(String(value));
        else if (id === "centerX") activeCenterX = Number(value);
        else if (id === "centerY") activeCenterY = Number(value);
        else if (id === "zoom") activeZoom = Number(value);
        else if (id === "juliaRe") activeJuliaRe = Number(value);
        else if (id === "juliaIm") activeJuliaIm = Number(value);
        dirty = true;
      },
      trigger(id) {
        if (id === "resetView") {
          resetForKind(String(values.kind));
          activeJuliaRe = Number(values.juliaRe);
          activeJuliaIm = Number(values.juliaIm);
          dirty = true;
          renderNow();
        }
      },
      version: () => count,
      tick(seconds) {
        if (dirty) {
          renderNow();
          lastDrift = seconds;
          return;
        }
        if (values.drift !== true) return;
        if (lastDrift < 0 || seconds < lastDrift) lastDrift = seconds;
        if (seconds - lastDrift < 1 / 8) return;
        lastDrift = seconds;
        const kind = String(values.kind) as fractals.FractalKind;
        if (kind === "julia") {
          const angle = seconds * 0.35;
          activeJuliaRe = 0.7885 * Math.cos(angle);
          activeJuliaIm = 0.7885 * Math.sin(angle);
        } else if (!fractals.isChaosFractal(kind)) {
          activeZoom = (activeZoom + 0.06) % 14;
        }
        renderNow();
      },
      touch(u, v) {
        const kind = String(values.kind) as fractals.FractalKind;
        const span = fractals.fractalSpan(kind, activeZoom);
        activeCenterX += (u - 0.5) * span;
        activeCenterY += (v - 0.5) * span;
        activeZoom = Math.min(30, activeZoom + 1);
        renderNow();
      },
      snapshotValues: () => ({
        centerX: Number(activeCenterX.toFixed(6)),
        centerY: Number(activeCenterY.toFixed(6)),
        zoom: Number(activeZoom.toFixed(2)),
        juliaRe: Number(activeJuliaRe.toFixed(4)),
        juliaIm: Number(activeJuliaIm.toFixed(4)),
      }),
      note: () => {
        const info =
          fractals.FRACTAL_KINDS.find((k) => k.value === String(values.kind)) ??
          fractals.FRACTAL_KINDS[0];
        return `${info.label} · zoom ${activeZoom.toFixed(1)}`;
      },
      dispose() {},
    };
  },
};

// ── every pattern, in the order the picker shows them ────────────────────

const MOVING = new Set(["crystalline", "topological-layer"]);

export const patterns: Pattern[] = [
  ...greebles,
  lifePattern,
  turmitePattern,
  fractalPattern,
  shaders,
  subdivision,
  ...sketches.map((g) => fromGenerator(g, MOVING.has(g.id))),
];

export const DEFAULT_PATTERN = "greeble-fill";

export function findPattern(id: unknown): Pattern {
  return patterns.find((p) => p.id === id) ?? patterns[0];
}
