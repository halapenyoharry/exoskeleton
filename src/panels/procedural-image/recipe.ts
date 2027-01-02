// The recipe: everything needed to draw the picture again. In the running
// panel it is a plain object (Recipe). Saved to a file it is a TopoThink
// hypergraph (~/Projects/information2topology/hypergraph.topothink.spec.md):
//
//   nodes       the surface, and one node per pattern in use
//   edges       one per layer, directed: a pattern applied to the surface
//   incidences  the pattern as source, the surface as target
//
// A layer is an edge because it is a relation with roles, and the format
// leaves room for a third member later (a pattern that says where another
// applies). Layers have an order and a hypergraph has none, so each layer
// edge carries its place as pi:order. Keys of this panel's own are prefixed
// "pi:"; the edge category and predicate use the i2t keys.
import type { DialValue } from "./generator.ts";
import {
  type Applied,
  DEFAULT_PATTERN,
  findPattern,
  patternDefaults,
  patterns,
  patternValues,
} from "./patterns.ts";
import {
  DEFAULT_ONE_SIDED_RELIEF,
  isOneSidedRelief,
  type OneSidedRelief,
} from "./relief-geometry.ts";
import { DEFAULT_SURFACE, findSurface } from "./surfaces.ts";

export interface TurmiteReplay {
  kind: "turmite";
  steps: number;
  starts: Array<{ i: number; j: number; dir: 0 | 1 | 2 | 3; atStep?: number }>;
}

export interface LifeReplay {
  kind: "life";
  generation: number;
  stamps?: Array<{
    at: number;
    kind: "glider" | "ship" | "rpent" | "blob";
    i: number;
    j: number;
  }>;
}

export type LayerReplay = TurmiteReplay | LifeReplay;

export interface Layer {
  /** Stable within one recipe. */
  key: string;
  pattern: string;
  as: Applied;
  /** colour: opacity. height: how tall the relief is. parts: how tall the parts are. 0–200. */
  amount: number;
  on: boolean;
  values: Record<string, DialValue>;
  /** Optional step-by-step replay metadata (never the cell grid). */
  replay?: LayerReplay;
}

export interface LightSettings {
  azimuth: number;
  elevation: number;
  intensity: number;
  colour: string;
  ambient: number;
  shadows: boolean;
  follow: boolean;
  marker: boolean;
}

export interface CameraOrbit {
  azimuth: number;
  elevation: number;
  distance: number;
}

export interface CameraSettings {
  fov: number;
  exposure: number;
  turnSpeed: number;
  orbit: CameraOrbit | null;
}

export const DEFAULT_LIGHT: LightSettings = {
  azimuth: -40,
  elevation: 42,
  intensity: 2.6,
  colour: "#fff1dc",
  ambient: 0.38,
  shadows: true,
  follow: false,
  marker: true,
};

export const DEFAULT_CAMERA: CameraSettings = {
  fov: 38,
  exposure: 1.15,
  turnSpeed: 0.9,
  orbit: null,
};

export interface Recipe {
  surface: string;
  /** The surface turns slowly on its own. */
  turning: boolean;
  /** Parts and relief go to the other side of the surface: inside a sphere, under the flat square. */
  inside: boolean;
  /** How relief behaves on surfaces with a flip join (Möbius strip, Klein bottle). */
  oneSidedRelief: OneSidedRelief;
  /** The clock patterns read: running or held, and how fast. */
  running: boolean;
  speed: number;
  /** Scene lighting shared by the surface mesh, parts, and manifold shaders. */
  light: LightSettings;
  /** Camera field of view, exposure, auto-turn speed, and optional saved orbit. */
  camera: CameraSettings;
  /** Bottom first. */
  layers: Layer[];
}

export const RECIPE_FORMAT = "procedural-image-recipe";

let serial = 0;
export function newKey(): string {
  serial++;
  return `l${Date.now().toString(36)}${serial.toString(36)}`;
}

export function newLayer(patternId: string, as?: Applied): Layer {
  const pattern = findPattern(patternId);
  const applied = as && pattern.applies.includes(as) ? as : pattern.applies[0];
  return {
    key: newKey(),
    pattern: pattern.id,
    as: applied,
    amount: 100,
    on: true,
    values: patternValues(pattern, undefined),
  };
}

export function defaultRecipe(): Recipe {
  return {
    surface: DEFAULT_SURFACE,
    turning: false,
    inside: false,
    oneSidedRelief: DEFAULT_ONE_SIDED_RELIEF,
    running: true,
    speed: 1,
    light: { ...DEFAULT_LIGHT },
    camera: { ...DEFAULT_CAMERA },
    layers: [newLayer(DEFAULT_PATTERN)],
  };
}

const clamp = (n: unknown, lo: number, hi: number, fallback: number) => {
  const x = Number(n);
  return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : fallback;
};

const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/;

function tidyLight(raw: unknown): LightSettings {
  const l = (raw && typeof raw === "object" ? raw : {}) as Partial<LightSettings>;
  return {
    azimuth: clamp(l.azimuth, -180, 180, DEFAULT_LIGHT.azimuth),
    elevation: clamp(l.elevation, 5, 89, DEFAULT_LIGHT.elevation),
    intensity: clamp(l.intensity, 0, 6, DEFAULT_LIGHT.intensity),
    colour:
      typeof l.colour === "string" && HEX_COLOUR.test(l.colour)
        ? l.colour.toLowerCase()
        : DEFAULT_LIGHT.colour,
    ambient: clamp(l.ambient, 0, 2.5, DEFAULT_LIGHT.ambient),
    shadows: l.shadows !== false,
    follow: l.follow === true,
    marker: l.marker !== false,
  };
}

function tidyOrbit(raw: unknown): CameraOrbit | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Partial<CameraOrbit>;
  const azimuth = Number(o.azimuth);
  const elevation = Number(o.elevation);
  const distance = Number(o.distance);
  if (!Number.isFinite(azimuth) || !Number.isFinite(elevation) || !Number.isFinite(distance)) {
    return null;
  }
  const wrappedAzimuth = ((((azimuth + 180) % 360) + 360) % 360) - 180;
  return {
    azimuth: wrappedAzimuth,
    elevation: Math.max(-85, Math.min(85, elevation)),
    distance: Math.max(2, Math.min(45, distance)),
  };
}

function tidyCamera(raw: unknown): CameraSettings {
  const c = (raw && typeof raw === "object" ? raw : {}) as Partial<CameraSettings>;
  return {
    fov: clamp(c.fov, 15, 90, DEFAULT_CAMERA.fov),
    exposure: clamp(c.exposure, 0.3, 3, DEFAULT_CAMERA.exposure),
    turnSpeed: clamp(c.turnSpeed, -5, 5, DEFAULT_CAMERA.turnSpeed),
    orbit: tidyOrbit(c.orbit),
  };
}

function tidyReplay(raw: unknown, patternId: string): LayerReplay | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as {
    kind?: unknown;
    steps?: unknown;
    starts?: unknown;
    generation?: unknown;
    stamps?: unknown;
  };
  if (rec.kind === "turmite" && patternId === "turmite") {
    const steps = Number(rec.steps);
    if (!Number.isFinite(steps) || steps < 0) return undefined;
    const rawStarts = Array.isArray(rec.starts) ? rec.starts : [];
    const starts = rawStarts
      .slice(0, 64)
      .map((s) => {
        if (!s || typeof s !== "object") return null;
        const sr = s as { i?: unknown; j?: unknown; dir?: unknown; atStep?: unknown };
        const i = Number(sr.i);
        const j = Number(sr.j);
        const dir = Number(sr.dir);
        if (!Number.isFinite(i) || !Number.isFinite(j) || !Number.isFinite(dir)) return null;
        const atStep = Number(sr.atStep);
        return {
          i: Math.max(0, Math.floor(i)),
          j: Math.max(0, Math.floor(j)),
          dir: (((Math.floor(dir) % 4) + 4) % 4) as 0 | 1 | 2 | 3,
          ...(Number.isFinite(atStep) && atStep > 0 ? { atStep: Math.floor(atStep) } : {}),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (steps === 0 && starts.length <= 1) return undefined;
    return { kind: "turmite", steps: Math.floor(steps), starts };
  }
  if (rec.kind === "life" && patternId === "life") {
    const generation = Number(rec.generation);
    if (!Number.isFinite(generation) || generation < 0) return undefined;
    const validKinds = new Set(["glider", "ship", "rpent", "blob"]);
    const rawStamps = Array.isArray(rec.stamps) ? rec.stamps : [];
    const stamps = rawStamps
      .slice(0, 256)
      .map((s) => {
        if (!s || typeof s !== "object") return null;
        const sr = s as { at?: unknown; kind?: unknown; i?: unknown; j?: unknown };
        const at = Number(sr.at);
        const i = Number(sr.i);
        const j = Number(sr.j);
        if (
          !Number.isFinite(at) ||
          at < 0 ||
          typeof sr.kind !== "string" ||
          !validKinds.has(sr.kind) ||
          !Number.isFinite(i) ||
          !Number.isFinite(j)
        ) {
          return null;
        }
        return {
          at: Math.floor(at),
          kind: sr.kind as "glider" | "ship" | "rpent" | "blob",
          i: Math.floor(i),
          j: Math.floor(j),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (generation === 0 && stamps.length === 0) return undefined;
    return {
      kind: "life",
      generation: Math.floor(generation),
      ...(stamps.length > 0 ? { stamps } : {}),
    };
  }
  return undefined;
}

/** Compact a procedural-image recipe by omitting every field equal to its default. */
export function compactRecipeForShare(recipe: Recipe): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (recipe.surface !== DEFAULT_SURFACE) out.surface = recipe.surface;
  if (recipe.turning) out.turning = true;
  if (recipe.inside) out.inside = true;
  if (recipe.oneSidedRelief !== DEFAULT_ONE_SIDED_RELIEF) {
    out.oneSidedRelief = recipe.oneSidedRelief;
  }
  if (!recipe.running) out.running = false;
  if (recipe.speed !== 1) out.speed = recipe.speed;

  const light: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(recipe.light)) {
    if (v !== DEFAULT_LIGHT[k as keyof LightSettings]) light[k] = v;
  }
  if (Object.keys(light).length > 0) out.light = light;

  const camera: Record<string, unknown> = {};
  if (recipe.camera.fov !== DEFAULT_CAMERA.fov) camera.fov = recipe.camera.fov;
  if (recipe.camera.exposure !== DEFAULT_CAMERA.exposure) camera.exposure = recipe.camera.exposure;
  if (recipe.camera.turnSpeed !== DEFAULT_CAMERA.turnSpeed)
    camera.turnSpeed = recipe.camera.turnSpeed;
  if (recipe.camera.orbit) camera.orbit = recipe.camera.orbit;
  if (Object.keys(camera).length > 0) out.camera = camera;

  out.layers = recipe.layers.map((layer) => {
    const pattern = findPattern(layer.pattern);
    const defs = patternDefaults(pattern);
    const values: Record<string, DialValue> = {};
    for (const [k, v] of Object.entries(layer.values)) {
      if (v !== defs[k]) values[k] = v;
    }
    const compactLayer: Record<string, unknown> = {
      key: layer.key,
      pattern: layer.pattern,
    };
    if (layer.as !== pattern.applies[0]) compactLayer.as = layer.as;
    if (layer.amount !== 100) compactLayer.amount = layer.amount;
    if (!layer.on) compactLayer.on = false;
    if (Object.keys(values).length > 0) compactLayer.values = values;
    if (layer.replay) compactLayer.replay = layer.replay;
    return compactLayer;
  });

  return out;
}

/** Make anything that claims to be a recipe safe to use: unknown surfaces
 *  and patterns fall back, values are checked against their dials. */
export function tidy(raw: unknown): Recipe {
  const r = (raw ?? {}) as Partial<Recipe>;
  const seen = new Set<string>();
  const layers: Layer[] = [];
  for (const item of Array.isArray(r.layers) ? r.layers : []) {
    if (!item || !patterns.some((p) => p.id === item.pattern)) continue;
    const pattern = findPattern(item.pattern);
    let key = typeof item.key === "string" && item.key ? item.key : newKey();
    if (seen.has(key)) key = newKey();
    seen.add(key);
    const replay = tidyReplay(item.replay, pattern.id);
    layers.push({
      key,
      pattern: pattern.id,
      as: pattern.applies.includes(item.as) ? item.as : pattern.applies[0],
      amount: clamp(item.amount, 0, 200, 100),
      on: item.on !== false,
      values: patternValues(pattern, item.values),
      ...(replay ? { replay } : {}),
    });
  }
  return {
    surface: findSurface(r.surface).id,
    turning: r.turning === true,
    inside: r.inside === true,
    oneSidedRelief: isOneSidedRelief(r.oneSidedRelief)
      ? r.oneSidedRelief
      : DEFAULT_ONE_SIDED_RELIEF,
    running: r.running !== false,
    speed: clamp(r.speed, 0, 3, 1),
    light: tidyLight(r.light),
    camera: tidyCamera(r.camera),
    layers,
  };
}

interface Node {
  id: string;
  attrs: Record<string, unknown>;
}
interface Edge {
  id: string;
  directed: boolean;
  attrs: Record<string, unknown>;
}
interface Incidence {
  edge: string;
  node: string;
  role: string;
}
export interface RecipeGraph {
  metadata: Record<string, unknown>;
  nodes: Node[];
  edges: Edge[];
  incidences: Incidence[];
}

export function toHypergraph(recipe: Recipe, title = "procedural image"): RecipeGraph {
  const surface = findSurface(recipe.surface);
  const nodes: Node[] = [
    {
      id: "surface",
      attrs: {
        label: surface.title,
        "pi:kind": "surface",
        "pi:surface": surface.id,
        "pi:joins": surface.joins,
        "pi:turning": recipe.turning,
        "pi:inside": recipe.inside,
        "pi:one_sided_relief": recipe.oneSidedRelief,
      },
    },
  ];
  const edges: Edge[] = [];
  const incidences: Incidence[] = [];
  recipe.layers.forEach((layer, order) => {
    const pattern = findPattern(layer.pattern);
    const node = `pattern:${layer.key}`;
    nodes.push({
      id: node,
      attrs: {
        label: pattern.title,
        "pi:kind": "pattern",
        "pi:pattern": pattern.id,
        "pi:pattern_version": pattern.version,
        "pi:values": layer.values,
        ...(layer.replay ? { "pi:replay": layer.replay } : {}),
      },
    });
    const edge = `layer:${layer.key}`;
    edges.push({
      id: edge,
      directed: true,
      attrs: {
        label: `${pattern.title} as ${layer.as}`,
        "i2t:predicate": "applied_to",
        "i2t:edge_category": "reference",
        "pi:as": layer.as,
        "pi:amount": layer.amount,
        "pi:on": layer.on,
        "pi:order": order,
      },
    });
    incidences.push({ edge, node, role: "source" }, { edge, node: "surface", role: "target" });
  });
  return {
    metadata: {
      "topothink-version": "0.1",
      title,
      "pi:format": RECIPE_FORMAT,
      "pi:format_version": 1,
      "pi:clock": { running: recipe.running, speed: recipe.speed },
      "pi:light": { ...recipe.light },
      "pi:camera": {
        ...recipe.camera,
        orbit: recipe.camera.orbit ? { ...recipe.camera.orbit } : null,
      },
    },
    nodes,
    edges,
    incidences,
  };
}

/** Read a recipe back from its hypergraph. Throws with a plain reason when the file is something else. */
export function fromHypergraph(doc: unknown): Recipe {
  const g = doc as Partial<RecipeGraph> | null;
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges) || !Array.isArray(g.incidences)) {
    throw new Error(
      "That file is not a TopoThink hypergraph: it needs nodes, edges and incidences.",
    );
  }
  if (g.metadata?.["pi:format"] !== RECIPE_FORMAT) {
    throw new Error("That hypergraph is not a procedural image recipe.");
  }
  const nodes = new Map(g.nodes.map((n) => [n.id, n.attrs ?? {}]));
  const surfaceNode = g.nodes.find((n) => n.attrs?.["pi:kind"] === "surface");
  if (!surfaceNode) throw new Error("The recipe has no surface.");
  const layers = g.edges
    .filter((e) => e.attrs?.["i2t:predicate"] === "applied_to")
    .sort((a, b) => Number(a.attrs["pi:order"]) - Number(b.attrs["pi:order"]))
    .map((edge) => {
      const source = g.incidences?.find((i) => i.edge === edge.id && i.role === "source");
      const attrs = source ? nodes.get(source.node) : undefined;
      return {
        key: edge.id.replace(/^layer:/, ""),
        pattern: attrs?.["pi:pattern"],
        as: edge.attrs["pi:as"],
        amount: edge.attrs["pi:amount"],
        on: edge.attrs["pi:on"],
        values: attrs?.["pi:values"],
        ...(attrs?.["pi:replay"] ? { replay: attrs["pi:replay"] } : {}),
      };
    });
  const clock = (g.metadata["pi:clock"] ?? {}) as { running?: boolean; speed?: number };
  return tidy({
    surface: surfaceNode.attrs["pi:surface"] as string,
    turning: surfaceNode.attrs["pi:turning"] === true,
    inside: surfaceNode.attrs["pi:inside"] === true,
    oneSidedRelief: isOneSidedRelief(surfaceNode.attrs["pi:one_sided_relief"])
      ? surfaceNode.attrs["pi:one_sided_relief"]
      : DEFAULT_ONE_SIDED_RELIEF,
    running: clock.running,
    speed: clock.speed,
    light: g.metadata["pi:light"] as Recipe["light"],
    camera: g.metadata["pi:camera"] as Recipe["camera"],
    layers: layers as Layer[],
  });
}
