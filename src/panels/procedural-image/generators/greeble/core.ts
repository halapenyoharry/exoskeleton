// Greeble core — turns a seed and a few dials into a DESCRIPTION of a
// greebled surface: panels, part families, placed parts, conduits.
//
// No rendering here and no dependencies. A description is plain JSON; any
// renderer (the three.js scene beside this file, a height map, a flat plan
// drawing) reads the same thing. Same params in, same description out.
//
// Two placement methods share one part-maker so they can be compared:
//   scatter — parts placed by density rules, panel by panel
//   graph   — a connection graph is laid on the surface first; parts sit at
//             its nodes and conduits follow its edges
//   fill    — parts are packed edge to edge, growing outward from one place
//             until the `fill` dial says stop; at 1 nothing is left bare and
//             parts carry parts carry parts
//
// The `reuse` dial (0..1) sets how often the same part repeats. High reuse
// is a small kit used many times; low reuse is many families and each part
// varied for its site.

export type GreebleMethod = "scatter" | "graph" | "fill";
export type FillOrigin = "corner" | "centre" | "point" | "everywhere";

export interface InputGraph {
  nodes: Array<{ id: string | number }>;
  /** `links` is accepted too, so a force-graph JSON file can be passed as is. */
  edges?: Array<{ source: string | number; target: string | number }>;
  links?: Array<{ source: string | number; target: string | number }>;
}

export interface GreebleParams {
  seed: number;
  method: GreebleMethod;
  /** 0 = every part bespoke, 1 = a small kit repeated. */
  reuse: number;
  /** 0..1, how much of the active area gets parts (scatter) or how many nodes (graph). */
  density: number;
  /** 0..1, how much of the surface is deliberately left empty. */
  rest: number;
  /** 1..3 scales of detail. */
  levels: number;
  /** Fill method: 0..1, how far the packing has grown from its origin. */
  fill: number;
  /** Fill method: where the packing starts. The corner and the point come from the seed. */
  origin: FillOrigin;
  /** Scatter method: 0..1, the share of its parts that are placed. Absent means all of them. */
  keep?: number;
  /** Optional graph to lay on the surface (graph method). Generated when absent. */
  graph?: InputGraph;
  /** Surface width / depth ratio (default 1). Area stays constant at SURFACE^2. */
  aspect?: number;
}

export const DEFAULT_PARAMS: GreebleParams = {
  seed: 1977,
  method: "scatter",
  reuse: 0.6,
  density: 0.6,
  rest: 0.45,
  levels: 3,
  fill: 0.55,
  origin: "corner",
};

/** One primitive of a part family, in the family's unit footprint:
 *  x,z in [-0.5, 0.5]; y is the base height; sizes are fractions of the footprint
 *  (sx, sz) and of the part height (y, sy). */
export interface FamilyPrim {
  shape: "box" | "cyl";
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  /** 0..1 grey step; 2 marks an accent piece. */
  tone: number;
}

export interface PartFamily {
  id: string;
  kind: string;
  /** Height of the part as a multiple of its footprint width. */
  baseH: number;
  prims: FamilyPrim[];
  /** Points on the footprint edge where a conduit may attach. */
  sockets: Array<{ x: number; z: number }>;
  /** A flat top that can carry smaller parts, if the family has one. */
  top: { y: number; size: number } | null;
}

export interface PlacedPart {
  family: string;
  x: number;
  y: number;
  z: number;
  /** Footprint width and part height in surface units. */
  w: number;
  h: number;
  /** Footprint depth when the footprint is not square. */
  d?: number;
  /** Quarter turns. */
  rot: number;
  level: number;
  /** Graph node this part stands for, when there is one. */
  node?: string;
}

export interface Panel {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  /** 0..1 how busy this panel is allowed to be. */
  activity: number;
}

export interface Conduit {
  from: string;
  to: string;
  /** Axis-aligned path over the surface, [x, z] pairs. */
  points: Array<[number, number]>;
  y: number;
  r: number;
}

export interface GreebleDescription {
  version: 1;
  params: Omit<GreebleParams, "graph">;
  surface: { w: number; d: number };
  panels: Panel[];
  families: PartFamily[];
  parts: PlacedPart[];
  conduits: Conduit[];
  graph: { nodes: string[]; edges: Array<[string, string]> } | null;
}

// ── random ────────────────────────────────────────────────────────────────

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A separate stream per purpose, so changing one dial doesn't reshuffle the rest. */
function stream(seed: number, label: string): () => number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < label.length; i++) {
    h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0;
  }
  return mulberry32(h);
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ── part-maker ────────────────────────────────────────────────────────────

const KINDS = [
  "block",
  "vent",
  "tank",
  "junction",
  "stack",
  "rail",
  "mast",
  "block",
  "vent",
  "tank",
];
const EDGE_SOCKETS = [
  { x: 0.5, z: 0 },
  { x: -0.5, z: 0 },
  { x: 0, z: 0.5 },
  { x: 0, z: -0.5 },
];

function box(
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  tone: number,
): FamilyPrim {
  return {
    shape: "box",
    x: r3(x),
    y: r3(y),
    z: r3(z),
    sx: r3(sx),
    sy: r3(sy),
    sz: r3(sz),
    tone: r3(tone),
  };
}
function cyl(x: number, y: number, z: number, dia: number, sy: number, tone: number): FamilyPrim {
  return {
    shape: "cyl",
    x: r3(x),
    y: r3(y),
    z: r3(z),
    sx: r3(dia),
    sy: r3(sy),
    sz: r3(dia),
    tone: r3(tone),
  };
}

/** Build one family. Depends only on (seed, index), never on the dials. */
export function makeFamily(seed: number, index: number): PartFamily {
  const rand = stream(seed, `family:${index}`);
  const kind = KINDS[index % KINDS.length];
  const tone = 0.25 + rand() * 0.5;
  const prims: FamilyPrim[] = [];
  let baseH = 0.5;
  let top: PartFamily["top"] = null;

  if (kind === "block") {
    baseH = 0.45 + rand() * 0.6;
    const sx = 0.78 + rand() * 0.2,
      sz = 0.78 + rand() * 0.2;
    prims.push(box(0, 0, 0, sx, 0.8, sz, tone));
    const inset = 0.45 + rand() * 0.25;
    prims.push(box(0, 0.8, 0, sx * inset, 0.2, sz * inset, tone + 0.12));
    if (rand() < 0.6) {
      const side = rand() < 0.5 ? 1 : -1;
      prims.push(box(side * (sx / 2 - 0.05), 0.15, 0, 0.1, 0.45, sz * 0.6, tone - 0.1));
    }
    top = { y: 0.8, size: Math.min(sx, sz) * (1 - inset) * 0.5 };
    if (inset < 0.55) top = { y: 1.0, size: Math.min(sx, sz) * inset * 0.9 };
  } else if (kind === "vent") {
    baseH = 0.22 + rand() * 0.16;
    prims.push(box(0, 0, 0, 0.92, 0.55, 0.92, tone));
    const n = 3 + Math.floor(rand() * 4);
    for (let i = 0; i < n; i++) {
      const z = -0.36 + (0.72 * i) / (n - 1);
      prims.push(box(0, 0.55, z, 0.78, 0.45, 0.42 / n, tone - 0.14));
    }
  } else if (kind === "tank") {
    baseH = 0.5 + rand() * 0.6;
    const dia = 0.7 + rand() * 0.25;
    prims.push(cyl(0, 0, 0, dia, 0.86, tone + 0.08));
    prims.push(cyl(0, 0.86, 0, dia * 0.6, 0.14, tone - 0.08));
    if (rand() < 0.7) prims.push(cyl(0, 0.3 + rand() * 0.3, 0, dia * 1.06, 0.07, tone - 0.15));
  } else if (kind === "junction") {
    baseH = 0.16 + rand() * 0.1;
    prims.push(box(0, 0, 0, 0.94, 0.6, 0.94, tone - 0.05));
    prims.push(cyl(0, 0.6, 0, 0.5, 0.4, rand() < 0.5 ? 2 : tone + 0.15));
    for (const s of EDGE_SOCKETS)
      prims.push(box(s.x * 0.84, 0.1, s.z * 0.84, 0.16, 0.7, 0.16, tone - 0.18));
    top = null;
  } else if (kind === "stack") {
    baseH = 0.9 + rand() * 0.7;
    const tiers = 2 + Math.floor(rand() * 2);
    let y = 0,
      dia = 0.8;
    for (let i = 0; i < tiers; i++) {
      const sy = i === tiers - 1 ? 1 - y : 0.3 + rand() * 0.2;
      prims.push(cyl(0, y, 0, dia, sy, tone + (i % 2) * 0.1));
      y += sy;
      dia *= 0.55 + rand() * 0.2;
    }
  } else if (kind === "rail") {
    baseH = 0.14 + rand() * 0.08;
    prims.push(box(0, 0, 0, 0.96, 0.6, 0.2, tone));
    const n = 3 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      prims.push(box(-0.4 + (0.8 * i) / (n - 1), 0.6, 0, 0.08, 0.4, 0.3, tone - 0.15));
    }
  } else {
    // mast
    baseH = 1.3 + rand() * 0.8;
    prims.push(box(0, 0, 0, 0.46, 0.08, 0.46, tone - 0.1));
    prims.push(cyl(0, 0.08, 0, 0.1, 0.84, tone + 0.1));
    prims.push(
      cyl(0, 0.7 + rand() * 0.15, 0, 0.5 + rand() * 0.3, 0.03, rand() < 0.4 ? 2 : tone + 0.2),
    );
    prims.push(box(0, 0.92, 0, 0.06, 0.08, 0.06, tone));
  }

  const nSockets = kind === "junction" ? 4 : 2 + Math.floor(rand() * 2);
  const start = Math.floor(rand() * 4);
  const sockets = Array.from({ length: nSockets }, (_, i) => EDGE_SOCKETS[(start + i) % 4]);
  return { id: `f${index}`, kind, baseH: r3(baseH), prims, sockets, top };
}

/** Small fixed parts used along conduits. */
const CLAMP: PartFamily = {
  id: "clamp",
  kind: "clamp",
  baseH: 0.9,
  prims: [box(0, 0, 0, 0.5, 1, 1, 0.2)],
  sockets: [],
  top: null,
};
const ELBOW: PartFamily = {
  id: "elbow",
  kind: "elbow",
  baseH: 1,
  prims: [box(0, 0, 0, 1, 1, 1, 0.3)],
  sockets: [],
  top: null,
};

export function familyCount(reuse: number): number {
  return Math.round(4 + (1 - clamp01(reuse)) * 20);
}

// ── panels ────────────────────────────────────────────────────────────────

const SURFACE = 12;
const CELL = SURFACE / 21;

function makePanels(seed: number, rest: number, surfW = SURFACE, surfD = SURFACE): Panel[] {
  const rand = stream(seed, "panels");
  const centers = Array.from({ length: 3 + Math.floor(rand() * 3) }, () => ({
    x: (rand() - 0.5) * surfW * 0.85,
    z: (rand() - 0.5) * surfD * 0.85,
    r: SURFACE * (0.2 + rand() * 0.2),
  }));
  const panels: Panel[] = [];
  const split = (x: number, z: number, w: number, d: number, depth: number) => {
    const small = Math.min(w, d) < CELL * 2.7;
    const stop = small || (depth >= 3 && rand() < 0.1 + (depth - 3) * 0.12);
    if (stop || depth > 8) {
      const cx = x + w / 2,
        cz = z + d / 2;
      let a = 0;
      for (const c of centers) {
        const dx = cx - c.x,
          dz = cz - c.z;
        a = Math.max(a, Math.exp(-(dx * dx + dz * dz) / (c.r * c.r)));
      }
      // `rest` raises the bar a panel must clear to be busy at all.
      const bar = clamp01(rest) * 0.6;
      const activity = a < bar ? 0 : clamp01((a - bar) / (1 - bar) + 0.4);
      panels.push({
        x: r3(cx),
        z: r3(cz),
        w: r3(w),
        d: r3(d),
        h: r3(0.03 + Math.floor(rand() * 4) * 0.025),
        activity: r3(activity),
      });
      return;
    }
    const ratio = 0.3 + rand() * 0.4;
    if (w > d * (0.7 + rand() * 0.6)) {
      split(x, z, w * ratio, d, depth + 1);
      split(x + w * ratio, z, w * (1 - ratio), d, depth + 1);
    } else {
      split(x, z, w, d * ratio, depth + 1);
      split(x, z + d * ratio, w, d * (1 - ratio), depth + 1);
    }
  };
  split(-surfW / 2, -surfD / 2, surfW, surfD, 0);
  return panels;
}

// ── shared placement helpers ──────────────────────────────────────────────

interface Ctx {
  p: GreebleParams;
  families: PartFamily[];
  parts: PlacedPart[];
  rand: () => number;
  surfW: number;
  surfD: number;
}

function partHeight(ctx: Ctx, fam: PartFamily, w: number): number {
  // Low reuse lets each site vary the part; high reuse keeps the kit exact.
  const vary = (1 - clamp01(ctx.p.reuse)) * (ctx.rand() - 0.5) * 0.9;
  return w * fam.baseH * (1 + vary);
}

function place(
  ctx: Ctx,
  fam: PartFamily,
  x: number,
  y: number,
  z: number,
  w: number,
  level: number,
  node?: string,
): PlacedPart {
  const part: PlacedPart = {
    family: fam.id,
    x: r3(x),
    y: r3(y),
    z: r3(z),
    w: r3(w),
    h: r3(partHeight(ctx, fam, w)),
    rot: Math.floor(ctx.rand() * 4),
    level,
  };
  if (node !== undefined) part.node = node;
  ctx.parts.push(part);
  return part;
}

/** Smaller parts standing on a larger part's flat top. */
function crown(ctx: Ctx, host: PlacedPart, fam: PartFamily, level: number) {
  if (!fam.top || level > ctx.p.levels) return;
  const size = host.w * fam.top.size;
  if (size < CELL * 0.16) return;
  const small = ctx.families[Math.floor(ctx.rand() * ctx.families.length)];
  if (small.kind === "mast" && ctx.rand() < 0.6) return;
  place(ctx, small, host.x, host.y + host.h * fam.top.y, host.z, size, level);
}

// ── method one: scatter ───────────────────────────────────────────────────

function scatter(ctx: Ctx, panels: Panel[]) {
  const { rand, families, p } = ctx;
  // `keep` thins the result. Every occupied cell draws a rank from a stream of
  // its own, so thinning changes nothing about what the cells hold, a part and
  // whatever stands on it stay or go together, and raising `keep` only adds.
  const keep = p.keep === undefined ? 1 : clamp01(p.keep);
  const rank = stream(p.seed, "keep");
  const groups: Array<{ from: number; to: number; rank: number }> = [];
  for (const panel of panels) {
    if (panel.activity === 0) continue;
    const nx = Math.floor((panel.w - CELL * 0.3) / CELL);
    const nz = Math.floor((panel.d - CELL * 0.3) / CELL);
    if (nx < 1 || nz < 1) continue;
    const ox = panel.x - (nx * CELL) / 2,
      oz = panel.z - (nz * CELL) / 2;
    const taken = new Set<number>();
    // Each panel leans on one family, so parts repeat in rows as real kit does.
    const house = families[Math.floor(rand() * families.length)];
    const lean = 0.35 + clamp01(p.reuse) * 0.5;

    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        if (taken.has(iz * nx + ix)) continue;
        const onEdge = ix === 0 || iz === 0 || ix === nx - 1 || iz === nz - 1;
        const chance = clamp01(p.density * 1.25) * panel.activity * (onEdge ? 1 : 0.5);
        if (rand() > chance) continue;
        const fam = rand() < lean ? house : families[Math.floor(rand() * families.length)];
        const from = ctx.parts.length;
        const cx = ox + (ix + 0.5) * CELL,
          cz = oz + (iz + 0.5) * CELL;

        const roomFor2 =
          ix + 1 < nx &&
          iz + 1 < nz &&
          !taken.has(iz * nx + ix + 1) &&
          !taken.has((iz + 1) * nx + ix) &&
          !taken.has((iz + 1) * nx + ix + 1);
        const roll = rand();
        if (roll < 0.2 && roomFor2 && fam.kind !== "mast") {
          // large: two cells by two
          for (const o of [0, 1, nx, nx + 1]) taken.add(iz * nx + ix + o);
          const part = place(ctx, fam, cx + CELL / 2, panel.h, cz + CELL / 2, CELL * 1.8, 1);
          crown(ctx, part, fam, 2);
        } else if (roll < 0.62 || p.levels < 2) {
          // medium: one cell
          taken.add(iz * nx + ix);
          const part = place(ctx, fam, cx, panel.h, cz, CELL * 0.86, 2);
          if (p.levels >= 3 && rand() < 0.3) crown(ctx, part, fam, 3);
        } else {
          // small: a few parts sharing one cell
          taken.add(iz * nx + ix);
          const q = CELL / 4;
          for (const [dx, dz] of [
            [-q, -q],
            [q, -q],
            [-q, q],
            [q, q],
          ]) {
            if (rand() < 0.62) place(ctx, fam, cx + dx, panel.h, cz + dz, CELL * 0.4, 3);
          }
        }
        groups.push({ from, to: ctx.parts.length, rank: rank() });
      }
    }
  }
  if (keep < 1) {
    const kept: PlacedPart[] = [];
    for (const g of groups) {
      if (g.rank < keep) for (let i = g.from; i < g.to; i++) kept.push(ctx.parts[i]);
    }
    ctx.parts.length = 0;
    for (const part of kept) ctx.parts.push(part);
  }
}

// ── method two: graph first ───────────────────────────────────────────────

function makeGraph(
  seed: number,
  density: number,
  rest: number,
): { nodes: string[]; edges: Array<[string, string]> } {
  const rand = stream(seed, "graph");
  const n = Math.round((8 + clamp01(density) * 30) * (1 - clamp01(rest) * 0.4));
  const nodes = Array.from({ length: n }, (_, i) => `n${i}`);
  const edges: Array<[string, string]> = [];
  const degree = new Array(n).fill(0);
  const hubs = Math.max(2, Math.round(n / 7));
  for (let i = 1; i < n; i++) {
    // attach to a hub most of the time, otherwise to whatever is already busy
    let j: number;
    if (i < hubs) j = Math.floor(rand() * i);
    else if (rand() < 0.6) j = Math.floor(rand() * hubs);
    else {
      j = Math.floor(rand() * i);
      const k = Math.floor(rand() * i);
      if (degree[k] > degree[j]) j = k;
    }
    edges.push([nodes[j], nodes[i]]);
    degree[i]++;
    degree[j]++;
  }
  const extra = Math.round(n * 0.18);
  for (let e = 0; e < extra; e++) {
    const a = Math.floor(rand() * n),
      b = Math.floor(rand() * n);
    if (
      a !== b &&
      !edges.some(
        ([s, t]) => (s === nodes[a] && t === nodes[b]) || (s === nodes[b] && t === nodes[a]),
      )
    ) {
      edges.push([nodes[a], nodes[b]]);
    }
  }
  return { nodes, edges };
}

function readGraph(g: InputGraph): { nodes: string[]; edges: Array<[string, string]> } {
  const nodes = g.nodes.map((n) => String(n.id));
  const known = new Set(nodes);
  const raw = g.edges ?? g.links ?? [];
  const edges: Array<[string, string]> = [];
  for (const e of raw) {
    const s = String(e.source),
      t = String(e.target);
    if (s !== t && known.has(s) && known.has(t)) edges.push([s, t]);
  }
  return { nodes, edges };
}

function graphFirst(
  ctx: Ctx,
  panels: Panel[],
  graph: { nodes: string[]; edges: Array<[string, string]> },
  conduits: Conduit[],
) {
  const { rand, families, p } = ctx;
  const neighbors = new Map<string, string[]>(graph.nodes.map((id) => [id, []]));
  const near = (id: string) => neighbors.get(id) ?? [];
  for (const [s, t] of graph.edges) {
    near(s).push(t);
    near(t).push(s);
  }
  const deg = (id: string) => near(id).length;

  // Sites are panels big enough to hold a part. Busy panels first.
  const sites = panels
    .map((panel, i) => ({ panel, i }))
    .filter(({ panel }) => Math.min(panel.w, panel.d) > CELL * 1.4);
  const free = new Set(sites.map((s) => s.i));
  const siteOf = new Map<string, Panel>();
  const avg = Math.sqrt((ctx.surfW * ctx.surfD) / Math.max(1, sites.length));

  // Visit order: breadth first from the best-connected node of each component.
  const order: string[] = [];
  const seen = new Set<string>();
  const byDegree = [...graph.nodes].sort((a, b) => deg(b) - deg(a) || (a < b ? -1 : 1));
  for (const root of byDegree) {
    if (seen.has(root)) continue;
    const queue = [root];
    seen.add(root);
    while (queue.length) {
      const id = queue.shift();
      if (id === undefined) break;
      order.push(id);
      for (const nb of [...near(id)].sort((a, b) => deg(b) - deg(a))) {
        if (!seen.has(nb)) {
          seen.add(nb);
          queue.push(nb);
        }
      }
    }
  }

  for (const id of order) {
    if (free.size === 0) break;
    const placed = near(id)
      .map((nb) => siteOf.get(nb))
      .filter((s): s is Panel => !!s);
    let best = -1,
      bestCost = Infinity;
    for (const i of free) {
      const panel = panels[i];
      let cost: number;
      if (placed.length === 0) {
        // a new cluster starts on a busy panel, away from the rim
        const edge =
          ctx.surfW === ctx.surfD
            ? (Math.abs(panel.x) + Math.abs(panel.z)) / ctx.surfW
            : Math.abs(panel.x) / ctx.surfW + Math.abs(panel.z) / ctx.surfD;
        cost = -panel.activity * 4 + edge + rand() * 0.6;
      } else {
        const want = avg * (1.1 + deg(id) * 0.12);
        cost = 0;
        for (const s of placed) cost += Math.abs(Math.hypot(panel.x - s.x, panel.z - s.z) - want);
        cost += rand() * avg * 0.25 - Math.min(panel.w, panel.d) * (deg(id) > 2 ? 0.6 : 0);
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = i;
      }
    }
    free.delete(best);
    siteOf.set(id, panels[best]);
  }

  // A part at every node, sized by how connected the node is.
  const partOf = new Map<string, PlacedPart>();
  const withTop = families.filter((f) => f.top);
  for (const id of order) {
    const panel = siteOf.get(id);
    if (!panel) continue;
    const d = deg(id);
    const room = Math.min(panel.w, panel.d) * 0.82;
    const w = Math.min(room, CELL * (0.85 + d * 0.4));
    const pool = d >= 3 && withTop.length ? withTop : families.filter((f) => f.kind !== "rail");
    const fam = pool[Math.floor(rand() * pool.length)] ?? families[0];
    const part = place(ctx, fam, panel.x, panel.h, panel.z, w, d >= 3 ? 1 : 2, id);
    partOf.set(id, part);
    if (d >= 3 && p.levels >= 2) crown(ctx, part, fam, 2);
    // Busy nodes get a row of one small part beside them: repetition near hubs.
    if (d >= 3 && p.levels >= 3) {
      const small = families[Math.floor(rand() * families.length)];
      const count = Math.min(d, 5);
      const alongX = panel.w >= panel.d;
      const span = (alongX ? panel.w : panel.d) * 0.7;
      const off = (alongX ? panel.d : panel.w) / 2 - CELL * 0.3;
      if (off > w / 2 + CELL * 0.25) {
        for (let i = 0; i < count; i++) {
          const t = count === 1 ? 0 : (i / (count - 1) - 0.5) * span;
          place(
            ctx,
            small,
            panel.x + (alongX ? t : off),
            panel.h,
            panel.z + (alongX ? off : t),
            CELL * 0.36,
            3,
          );
        }
      }
    }
  }

  // Conduits follow the edges, axis-aligned, stacked in lanes so crossings clear.
  const top = panels.reduce((m, panel) => Math.max(m, panel.h), 0);
  graph.edges.forEach(([s, t], i) => {
    const a = partOf.get(s),
      b = partOf.get(t);
    if (!a || !b) return;
    const r = CELL * 0.06 * (1 + Math.min(deg(s), deg(t)) * 0.22);
    const lane = i % 3;
    const y = top + r + lane * CELL * 0.1;
    const jog = ((i % 5) - 2) * CELL * 0.11;
    const elbowFirst = rand() < 0.5;
    const points: Array<[number, number]> = elbowFirst
      ? [
          [a.x, a.z + jog],
          [b.x + jog, a.z + jog],
          [b.x + jog, b.z],
        ]
      : [
          [a.x + jog, a.z],
          [a.x + jog, b.z + jog],
          [b.x, b.z + jog],
        ];
    conduits.push({
      from: s,
      to: t,
      points: points.map(([x, z]) => [r3(x), r3(z)]),
      y: r3(y),
      r: r3(r),
    });

    if (p.levels >= 2) {
      const [ex, ez] = points[1];
      ctx.parts.push({
        family: ELBOW.id,
        x: r3(ex),
        y: r3(y - r * 1.5),
        z: r3(ez),
        w: r3(r * 3),
        h: r3(r * 3),
        rot: 0,
        level: 2,
      });
    }
    if (p.levels >= 3) {
      for (let k = 0; k < 2; k++) {
        const [x0, z0] = points[k],
          [x1, z1] = points[k + 1];
        const len = Math.hypot(x1 - x0, z1 - z0);
        const n = Math.floor(len / (CELL * 2.2));
        for (let c = 1; c <= n; c++) {
          const f = c / (n + 1);
          ctx.parts.push({
            family: CLAMP.id,
            x: r3(x0 + (x1 - x0) * f),
            y: 0,
            z: r3(z0 + (z1 - z0) * f),
            w: r3(r * 3.4),
            h: r3((y + r * 1.3) / CLAMP.baseH),
            rot: Math.abs(x1 - x0) > Math.abs(z1 - z0) ? 0 : 1,
            level: 3,
          });
        }
      }
    }
  });
}

// ── method three: fill ────────────────────────────────────────────────────

/** Where smaller parts can stand on a family. Blocks declare a top; a few
 *  other kinds have an obvious one. */
function topOf(fam: PartFamily): { y: number; size: number } | null {
  if (fam.top) return fam.top;
  if (fam.kind === "tank") return { y: 1, size: 0.4 };
  if (fam.kind === "vent") return { y: 1, size: 0.7 };
  if (fam.kind === "junction") return { y: 1, size: 0.34 };
  return null;
}

const MAX_PARTS = 24000;

function fillOrigin(
  seed: number,
  origin: FillOrigin,
  surfW = SURFACE,
  surfD = SURFACE,
): [number, number] {
  const rand = stream(seed, "origin");
  const sx = rand() < 0.5 ? -1 : 1,
    sz = rand() < 0.5 ? -1 : 1;
  const px = (rand() - 0.5) * surfW * 0.7,
    pz = (rand() - 0.5) * surfD * 0.7;
  if (origin === "centre") return [0, 0];
  if (origin === "point") return [px, pz];
  return [(sx * surfW) / 2, (sz * surfD) / 2];
}

function fillPack(ctx: Ctx, panels: Panel[]) {
  const { rand, families, p } = ctx;
  const f = clamp01(p.fill);
  const [ox, oz] = fillOrigin(p.seed, p.origin, ctx.surfW, ctx.surfD);
  const seam = 0.05;
  const lean = 0.35 + clamp01(p.reuse) * 0.5;

  // Each panel gets its own grid, sized so whole cells reach its edges.
  const grids = panels.map((panel) => {
    const nx = Math.max(1, Math.round(panel.w / (CELL * 0.5)));
    const nz = Math.max(1, Math.round(panel.d / (CELL * 0.5)));
    return {
      panel,
      nx,
      nz,
      cw: (panel.w - seam) / nx,
      cd: (panel.d - seam) / nz,
      taken: new Uint8Array(nx * nz),
      house: families[Math.floor(rand() * families.length)],
    };
  });

  // Every cell on the surface, nearest the origin first. `rest` roughens the
  // growing edge; it never leaves a hole behind it. With origin "everywhere"
  // there is no origin: the cells are taken in a random order, so each part
  // lands anywhere on the surface and Fill thickens the whole of it at once.
  const ragged = CELL * (0.3 + clamp01(p.rest) * 5);
  const cells: Array<{ g: number; ix: number; iz: number; dist: number }> = [];
  grids.forEach((grid, g) => {
    const { panel, nx, nz, cw, cd } = grid;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const x = panel.x - (nx * cw) / 2 + (ix + 0.5) * cw;
        const z = panel.z - (nz * cd) / 2 + (iz + 0.5) * cd;
        const dist =
          p.origin === "everywhere" ? rand() : Math.hypot(x - ox, z - oz) + rand() * ragged;
        cells.push({ g, ix, iz, dist });
      }
    }
  });
  cells.sort((a, b) => a.dist - b.dist);
  const stopAt = Math.round(cells.length * f);

  const big = 1 - clamp01(p.density);
  const base: Array<{ part: PlacedPart; fam: PartFamily }> = [];
  for (let c = 0; c < stopAt; c++) {
    const { g, ix, iz } = cells[c];
    const grid = grids[g];
    if (grid.taken[iz * grid.nx + ix]) continue;
    const roll = rand();
    let k = roll < big * 0.1 ? 4 : roll < big * 0.3 ? 3 : roll < 0.3 + big * 0.35 ? 2 : 1;
    const fam = rand() < lean ? grid.house : families[Math.floor(rand() * families.length)];
    for (; k >= 1; k--) {
      if (k > grid.nx || k > grid.nz) continue;
      const ax = Math.min(ix, grid.nx - k),
        az = Math.min(iz, grid.nz - k);
      let clear = true;
      for (let dz = 0; dz < k && clear; dz++) {
        for (let dx = 0; dx < k; dx++) {
          if (grid.taken[(az + dz) * grid.nx + ax + dx]) {
            clear = false;
            break;
          }
        }
      }
      if (!clear) continue;
      for (let dz = 0; dz < k; dz++) {
        for (let dx = 0; dx < k; dx++) grid.taken[(az + dz) * grid.nx + ax + dx] = 1;
      }
      const { panel, nx, nz, cw, cd } = grid;
      const w = k * cw * 0.93,
        d = k * cd * 0.93;
      const part: PlacedPart = {
        family: fam.id,
        x: r3(panel.x - (nx * cw) / 2 + (ax + k / 2) * cw),
        y: panel.h,
        z: r3(panel.z - (nz * cd) / 2 + (az + k / 2) * cd),
        w: r3(w),
        d: r3(d),
        h: r3(partHeight(ctx, fam, Math.min(w, d))),
        rot: Math.floor(rand() * 4),
        level: k >= 3 ? 1 : k === 2 ? 2 : 3,
      };
      ctx.parts.push(part);
      base.push({ part, fam });
      break;
    }
  }

  // Parts on parts. How deep and how crowded both rise with `fill`, drawn from
  // a stream of their own so growing the fill never moves what is already there.
  const maxDepth = p.levels < 2 ? 0 : p.levels === 2 ? 1 : 1 + Math.floor(f * 2.999);
  const pile = (host: PlacedPart, fam: PartFamily, depth: number, cr: () => number) => {
    if (depth >= maxDepth || ctx.parts.length >= MAX_PARTS) return;
    const top = topOf(fam);
    if (!top || cr() > f ** 1.2) return;
    const side = Math.min(host.w, host.d ?? host.w) * top.size;
    let n = side > CELL * 0.9 ? 3 : side > CELL * 0.42 ? 2 : 1;
    if (f < 0.4) n = 1;
    else if (f < 0.75 || depth > 0) n = Math.min(n, 2);
    const cell = side / n;
    if (cell < 0.055) return;
    const y = host.y + host.h * top.y;
    const kit = families[Math.floor(cr() * families.length)];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (cr() > 0.5 + f * 0.5) continue;
        const small = cr() < 0.7 ? kit : families[Math.floor(cr() * families.length)];
        const w = cell * 0.86;
        const part: PlacedPart = {
          family: small.id,
          x: r3(host.x + (i - (n - 1) / 2) * cell),
          y: r3(y),
          z: r3(host.z + (j - (n - 1) / 2) * cell),
          w: r3(w),
          h: r3(w * small.baseH * (0.75 + cr() * 0.6)),
          rot: Math.floor(cr() * 4),
          level: 4 + depth,
        };
        ctx.parts.push(part);
        pile(part, small, depth + 1, cr);
      }
    }
  };
  base.forEach(({ part, fam }, i) => {
    pile(part, fam, 0, stream(p.seed, `pile:${i}`));
  });
}

// ── entry ─────────────────────────────────────────────────────────────────

export function generate(input: Partial<GreebleParams> = {}): GreebleDescription {
  const p: GreebleParams = { ...DEFAULT_PARAMS, ...input };
  p.seed = Math.floor(p.seed) >>> 0;
  p.levels = Math.max(1, Math.min(3, Math.round(p.levels)));
  const rawAspect = p.aspect ?? 1;
  const aspect = Number.isFinite(rawAspect) && rawAspect > 0 ? rawAspect : 1;
  const root = aspect === 1 ? 1 : Math.sqrt(aspect);
  const surfW = aspect === 1 ? SURFACE : SURFACE * root;
  const surfD = aspect === 1 ? SURFACE : SURFACE / root;
  const families = Array.from({ length: familyCount(p.reuse) }, (_, i) => makeFamily(p.seed, i));
  const panels = makePanels(p.seed, p.rest, surfW, surfD);
  const parts: PlacedPart[] = [];
  const conduits: Conduit[] = [];
  const ctx: Ctx = {
    p,
    families,
    parts,
    rand: stream(p.seed, `place:${p.method}`),
    surfW,
    surfD,
  };

  let graph: GreebleDescription["graph"] = null;
  if (p.method === "graph") {
    graph = p.graph ? readGraph(p.graph) : makeGraph(p.seed, p.density, p.rest);
    graphFirst(ctx, panels, graph, conduits);
  } else if (p.method === "fill") {
    fillPack(ctx, panels);
  } else {
    scatter(ctx, panels);
  }

  const used = new Set(parts.map((part) => part.family));
  const { graph: _input, aspect: _aspect, ...rest } = p;
  void _input;
  void _aspect;
  const plain: Omit<GreebleParams, "graph"> = aspect === 1 ? rest : { ...rest, aspect };
  return {
    version: 1,
    params: plain,
    surface: { w: surfW, d: surfD },
    panels,
    families: [...families, CLAMP, ELBOW].filter((f) => used.has(f.id)),
    parts,
    conduits,
    graph,
  };
}

// ── flatten: description → world-space primitives any renderer can draw ───

export interface WorldPrim {
  shape: "box" | "cyl";
  /** centre */
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  /** Long axis of a cylinder. */
  axis: "x" | "y" | "z";
  tone: number;
  level: number;
}

export function flatten(desc: GreebleDescription): WorldPrim[] {
  const out: WorldPrim[] = [];
  const gap = 0.035;
  desc.panels.forEach((panel, i) => {
    out.push({
      shape: "box",
      x: panel.x,
      y: panel.h / 2,
      z: panel.z,
      sx: panel.w - gap,
      sy: panel.h,
      sz: panel.d - gap,
      axis: "y",
      tone: 0.2 + ((i * 37) % 7) * 0.035 + panel.h * 1.2,
      level: 0,
    });
  });
  const fams = new Map(desc.families.map((f) => [f.id, f]));
  for (const part of desc.parts) {
    const fam = fams.get(part.family);
    if (!fam) continue;
    const turn = ((part.rot % 4) + 4) % 4;
    const depth = part.d ?? part.w;
    for (const prim of fam.prims) {
      const round = prim.shape === "cyl";
      let lx = prim.x,
        lz = prim.z,
        sx = prim.sx,
        sz = prim.sz;
      for (let i = 0; i < turn; i++) {
        [lx, lz] = [-lz, lx];
        [sx, sz] = [sz, sx];
      }
      out.push({
        shape: prim.shape,
        x: part.x + lx * part.w,
        y: part.y + (prim.y + prim.sy / 2) * part.h,
        z: part.z + lz * depth,
        sx: sx * (round ? Math.min(part.w, depth) : part.w),
        sy: prim.sy * part.h,
        sz: sz * (round ? Math.min(part.w, depth) : depth),
        axis: "y",
        tone: prim.tone,
        level: part.level,
      });
    }
  }
  for (const c of desc.conduits) {
    for (let i = 0; i + 1 < c.points.length; i++) {
      const [x0, z0] = c.points[i],
        [x1, z1] = c.points[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 1e-6) continue;
      const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      out.push({
        shape: "cyl",
        x: (x0 + x1) / 2,
        y: c.y,
        z: (z0 + z1) / 2,
        sx: c.r * 2,
        sy: len + c.r * 2,
        sz: c.r * 2,
        axis: alongX ? "x" : "z",
        tone: 0.62,
        level: 1,
      });
    }
  }
  return out;
}
