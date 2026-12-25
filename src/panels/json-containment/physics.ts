// The field the tiles live in. It began as the physics of
// ~/Projects/zero-friction-image-browser: tiles that push apart until none
// overlap, and stay where they are dragged. Added here: what a blob does.
//
//   members of a blob pull toward the middle of it
//   a tile that is not inside a blob is pushed out of its outline
//   a blob's name tile is held against the outline of what it holds
//
// An outline is not a body. It is worked out from where the tiles are, every
// step, so a blob has the shape its contents give it.
import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  hierarchy,
  pack,
  polygonContains,
  type Simulation,
} from "d3";
import { type Box, centreOf, nearestOn, outline, type Point } from "./geometry.ts";
import type { Blob, ContainmentModel, Tile } from "./model.ts";

export interface Body extends Box {
  id: string;
  tile: Tile;
  vx: number;
  vy: number;
  fx?: number | null;
  fy?: number | null;
  index?: number;
}

export interface Placed {
  x: number;
  y: number;
  pinned?: boolean;
}

export interface Field {
  bodies: Body[];
  body(id: string): Body | undefined;
  /** Each blob's outline as of the last step. */
  outlines: Map<string, Point[]>;
  /** Advance once; gives back how much motion is left (1 fresh, 0 still). */
  step(): number;
  heat(amount: number): void;
  hold(id: string, x: number, y: number): void;
  /** Let go: the tile stays where it is unless that is inside a blob it is not in. */
  drop(id: string): void;
  free(id: string): void;
  freeAll(): void;
  /** Tiles not in a blob whose centre is inside its outline. */
  strays(): Array<{ blob: string; tile: string }>;
}

const GAP = 6;
/** How far outside its contents a blob's outline runs: more for each blob nested inside it. */
export const padOf = (blob: Blob) => 14 + blob.height * 16;

export function createField(
  model: ContainmentModel,
  sizeOf: (tile: Tile) => { w: number; h: number },
  seed: ReadonlyMap<string, Placed> = new Map(),
): Field {
  const byId = new Map<string, Body>();
  const bodies: Body[] = model.tiles.map((tile) => {
    const { w, h } = sizeOf(tile);
    const body: Body = { id: tile.id, tile, x: Number.NaN, y: Number.NaN, w, h, vx: 0, vy: 0 };
    byId.set(tile.id, body);
    return body;
  });

  // Where things start: what was saved; otherwise each blob gets a place of
  // its own and its members start round it, so settling is short.
  for (const b of bodies) {
    const at = seed.get(b.id);
    if (!at) continue;
    b.x = at.x;
    b.y = at.y;
    if (at.pinned) {
      b.fx = at.x;
      b.fy = at.y;
    }
  }
  // Everything not saved starts from a packing of circles: each container's
  // contents inside its circle, circles inside circles, nothing overlapping.
  // The physics then only has to turn circles into the shapes the tiles make.
  interface Seat {
    id: string;
    children: Seat[];
  }
  const blobOf = new Map(model.blobs.map((b) => [b.id, b]));
  const parentOf = new Map<string, string>();
  for (const tile of model.tiles) {
    const first = tile.heldBy[0];
    const holder = first === undefined ? undefined : blobOf.get(first)?.containerId;
    if (holder !== undefined && holder !== tile.id) parentOf.set(tile.id, holder);
  }
  // a relation tile starts inside the smallest blob that holds it
  for (const tile of model.tiles) {
    if (tile.kind !== "relation") continue;
    let best: Blob | undefined;
    for (const b of model.blobs) {
      if (b.insideIds.includes(tile.id) && (!best || b.insideIds.length < best.insideIds.length))
        best = b;
    }
    if (best) parentOf.set(tile.id, best.containerId);
  }
  // a loop of holders has no top: cut it where it would repeat
  for (const id of [...parentOf.keys()]) {
    const seen = new Set([id]);
    let cur = parentOf.get(id);
    while (cur !== undefined) {
      if (seen.has(cur)) {
        parentOf.delete(id);
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur);
    }
  }
  const seats = new Map<string, Seat>(model.tiles.map((t) => [t.id, { id: t.id, children: [] }]));
  const top: Seat = { id: "", children: [] };
  for (const tile of model.tiles) {
    const seatOf = seats.get(tile.id);
    const parent = seats.get(parentOf.get(tile.id) ?? "") ?? top;
    if (seatOf) parent.children.push(seatOf);
  }
  if (top.children.length > 0) {
    const laid = pack<Seat>()
      .radius((d) => {
        const b = byId.get(d.data.id);
        return b ? Math.hypot(b.w, b.h) / 2 + 5 : 10;
      })
      .padding(22)(hierarchy(top, (d) => d.children).sum(() => 1));
    for (const d of laid.descendants()) {
      const b = byId.get(d.data.id);
      if (!b || !Number.isNaN(b.x)) continue;
      // a container starts at the top of its own circle, where its name will sit
      b.x = d.x - laid.x;
      b.y = d.y - laid.y - (d.children ? d.r : 0);
    }
  }
  for (const b of bodies) {
    if (Number.isNaN(b.x)) {
      b.x = 0;
      b.y = 0;
    }
  }

  const inside = new Map<string, Set<string>>();
  for (const blob of model.blobs) inside.set(blob.id, new Set(blob.insideIds));

  const outlines = new Map<string, Point[]>();
  const draw = () => {
    for (const blob of model.blobs) {
      const boxes: Box[] = [];
      for (const id of blob.insideIds) {
        const b = byId.get(id);
        if (b) boxes.push(b);
      }
      if (boxes.length === 0) continue;
      const hull = outline(boxes, padOf(blob));
      outlines.set(blob.id, hull);
    }
  };

  // members toward the middle of their blob
  const cohere = (alpha: number) => {
    for (const blob of model.blobs) {
      let x = 0;
      let y = 0;
      let n = 0;
      for (const id of blob.insideIds) {
        const b = byId.get(id);
        if (!b) continue;
        x += b.x;
        y += b.y;
        n++;
      }
      if (n === 0) continue;
      x /= n;
      y /= n;
      const direct = new Set(blob.memberIds);
      for (const id of blob.insideIds) {
        const b = byId.get(id);
        if (!b) continue;
        // a blob inside this one moves as a whole, so its contents are pulled too, more gently
        const k = direct.has(id) ? 0.1 : 0.035;
        b.vx += (x - b.x) * k * alpha;
        b.vy += (y - b.y) * k * alpha;
      }
    }
  };

  // everything else out of the outline: a correction of position, like the
  // no-overlap rule, so it adds no motion once it is satisfied
  const expel = () => {
    for (const blob of model.blobs) {
      const poly = outlines.get(blob.id);
      const own = inside.get(blob.id);
      if (!poly || !own) continue;
      for (const b of bodies) {
        if (b.fx != null || own.has(b.id) || b.id === blob.containerId) continue;
        if (b.tile.names.length > 0) continue; // a name tile is placed by its own blob
        if (!polygonContains(poly, [b.x, b.y])) continue;
        // Outward from the middle, so a tile inside two overlapping outlines
        // leaves both and does not bounce between their nearest edges.
        const q = nearestOn(poly, [b.x, b.y]);
        const depth = Math.hypot(q[0] - b.x, q[1] - b.y);
        const [cx, cy] = centreOf(poly);
        let dx = b.x - cx;
        let dy = b.y - cy;
        if (dx === 0 && dy === 0) {
          dx = q[0] - b.x;
          dy = q[1] - b.y;
        }
        const d = Math.hypot(dx, dy) || 1;
        const move = Math.max(6, depth * 0.3);
        b.x += (dx / d) * move;
        b.y += (dy / d) * move;
        b.vx *= 0.6;
        b.vy *= 0.6;
      }
    }
  };

  const links = model.links
    .filter((l) => byId.has(l.source) && byId.has(l.target))
    .map((l) => ({ source: l.source, target: l.target }));
  const sim: Simulation<Body, undefined> = forceSimulation<Body>(bodies)
    .alphaDecay(0.018)
    .velocityDecay(0.45)
    .force(
      "links",
      forceLink<Body, { source: string; target: string }>(links)
        .id((b) => b.id)
        .distance(130)
        .strength(0.015),
    )
    .force("apart", forceManyBody<Body>().strength(-90).distanceMax(420))
    .force("x", forceX<Body>(0).strength(0.012))
    .force("y", forceY<Body>(0).strength(0.016))
    .force("cohere", cohere)
    .stop();

  // the name against the outline of what it names, at the nearest place on
  // it that is not inside some other blob
  const foreign = new Map<string, Blob[]>();
  for (const blob of model.blobs) {
    foreign.set(
      blob.id,
      model.blobs.filter(
        (o) =>
          o !== blob &&
          o.containerId !== blob.containerId &&
          !inside.get(o.id)?.has(blob.containerId) &&
          !inside.get(blob.id)?.has(o.containerId),
      ),
    );
  }
  const seat = () => {
    for (const blob of model.blobs) {
      if (blob.secondary) continue;
      const c = byId.get(blob.containerId);
      if (!c) continue;
      const boxes: Box[] = [];
      for (const id of blob.insideIds) {
        const b = byId.get(id);
        if (b) boxes.push(b);
      }
      if (boxes.length === 0) continue;
      const rim = outline(boxes, 4);
      const mid = centreOf(rim);
      const seatAt = (q: Point): Point => {
        let nx = q[0] - mid[0];
        let ny = q[1] - mid[1];
        const d = Math.hypot(nx, ny) || 1;
        nx /= d;
        ny /= d;
        const reach = Math.abs(nx) * (c.w / 2) + Math.abs(ny) * (c.h / 2) + 3;
        return [q[0] + nx * reach, q[1] + ny * reach];
      };
      const others = foreign.get(blob.id) ?? [];
      const taken = (p: Point) =>
        others.some((o) => {
          const poly = outlines.get(o.id);
          return poly !== undefined && polygonContains(poly, p);
        });
      let target = seatAt(nearestOn(rim, [c.x, c.y]));
      if (others.length > 0 && taken(target)) {
        let best: Point | undefined;
        let bestD = Number.POSITIVE_INFINITY;
        for (let i = 0; i < rim.length; i++) {
          const a = rim[i];
          const b = rim[(i + 1) % rim.length];
          for (const t of [0, 0.25, 0.5, 0.75]) {
            const at = seatAt([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            const d = (at[0] - c.x) ** 2 + (at[1] - c.y) ** 2;
            if (d < bestD && !taken(at)) {
              bestD = d;
              best = at;
            }
          }
        }
        if (best) target = best;
      }
      const [tx, ty] = target;
      if (c.fx != null && c.fy != null) {
        // held or pinned: it slides along the outline
        c.fx = tx;
        c.fy = ty;
        c.x = tx;
        c.y = ty;
      } else {
        c.x += (tx - c.x) * 0.5;
        c.y += (ty - c.y) * 0.5;
        c.vx *= 0.5;
        c.vy *= 0.5;
      }
    }
  };

  // no two tiles overlap
  const separate = () => {
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j];
          const dx = b.x - a.x;
          const ox = (a.w + b.w) / 2 + GAP - Math.abs(dx);
          if (ox <= 0) continue;
          const dy = b.y - a.y;
          const oy = (a.h + b.h) / 2 + GAP - Math.abs(dy);
          if (oy <= 0) continue;
          const aFixed = a.fx != null;
          const bFixed = b.fx != null;
          if (aFixed && bFixed) continue;
          const shareA = aFixed ? 0 : bFixed ? 1 : 0.5;
          if (ox < oy) {
            const s = dx < 0 || (dx === 0 && i % 2 === 0) ? -1 : 1;
            a.x -= s * ox * shareA;
            b.x += s * ox * (1 - shareA);
          } else {
            const s = dy < 0 || (dy === 0 && i % 2 === 0) ? -1 : 1;
            a.y -= s * oy * shareA;
            b.y += s * oy * (1 - shareA);
          }
        }
      }
    }
  };

  const strays = () => {
    const out: Array<{ blob: string; tile: string }> = [];
    for (const blob of model.blobs) {
      const poly = outlines.get(blob.id);
      const own = inside.get(blob.id);
      if (!poly || !own) continue;
      for (const b of bodies) {
        if (own.has(b.id) || b.id === blob.containerId) continue;
        if (polygonContains(poly, [b.x, b.y])) out.push({ blob: blob.id, tile: b.id });
      }
    }
    return out;
  };

  draw();
  return {
    bodies,
    body: (id) => byId.get(id),
    outlines,
    step() {
      sim.tick();
      expel();
      seat();
      separate();
      draw();
      return sim.alpha();
    },
    heat(amount) {
      sim.alpha(Math.max(sim.alpha(), amount));
    },
    hold(id, x, y) {
      const b = byId.get(id);
      if (!b) return;
      b.fx = x;
      b.fy = y;
    },
    drop(id) {
      const b = byId.get(id);
      if (!b) return;
      if (strays().some((s) => s.tile === id)) {
        b.fx = null;
        b.fy = null;
      }
    },
    free(id) {
      const b = byId.get(id);
      if (!b) return;
      b.fx = null;
      b.fy = null;
    },
    freeAll() {
      for (const b of bodies) {
        b.fx = null;
        b.fy = null;
      }
    },
    strays,
  };
}
