// Containers as solid things. Pure: no DOM.
//
//   A tile is a body. A container is a body too, made of everything it holds:
//   its shape is worked out from its contents, and moving it moves them.
//   Bodies side by side in the same container (or side by side outside every
//   container) never overlap. Two containers that hold the same tile are the
//   one exception: they overlap round that tile and nowhere else, so an
//   overlap on screen always means something is shared.
//   A container is like a bag: pull one thing far enough and the rest comes.
//   A container's name sits on the middle of its top edge.
//
// Nothing pulls on anything after the first layout. A body moves when it is
// dragged or when something dragged needs the room, and is otherwise left
// where it was. That is the feel of ~/Projects/zero-friction-image-browser,
// where tiles make way for each other, carried up to containers.
import { hierarchy, pack } from "d3";
import { type Box, clearance, corners, grow, hullOf, type Point, roundedPath } from "./geometry.ts";
import type { ContainmentModel, Tile } from "./model.ts";

export interface Body extends Box {
  id: string;
  tile: Tile;
}

/** An open container. Several containment edges with one container are one group. */
export interface Group {
  id: string;
  label: string;
  /** The containment edges it stands for; the first gives it its colour. */
  edgeIds: string[];
  predicates: string[];
  held: number;
}

interface Item {
  id: string;
  body: Body;
  parent: Item | null;
  children: Item[];
  group: Group | null;
  /** Every tile in the shape, itself included. */
  tiles: Set<string>;
  /** Tiles in the shape whose own place is in some other container. */
  guests: Item[];
  hull: Point[];
  /** What others keep clear of: the outline and the name on it. */
  solid: Point[];
  box: [number, number, number, number];
  mass: number;
}

export interface Field {
  bodies: Body[];
  body(id: string): Body | undefined;
  /** Outer containers first. */
  groups: Group[];
  pathOf(groupId: string): string;
  /** The tiles that move when this one, or this container, is moved. */
  carriedBy(id: string): ReadonlySet<string>;
  grab(id: string): void;
  dragBy(dx: number, dy: number): void;
  letGo(): void;
  /** Make room where it is needed; gives back the furthest anything moved. */
  step(): number;
  /** Pairs of containers that share nothing and overlap all the same. Should be none. */
  crossings(): Array<[string, string]>;
  /** Where each tile is from its container's name; outside every container, where it is. */
  offsets(): Map<string, Point>;
}

const GAP = 9;
const RIM = 13;
const ROUNDS = 5;
/** How far a tile can be pulled from the rest of its container before the rest follows. */
const GIVE = 70;

export function createField(
  model: ContainmentModel,
  sizeOf: (tile: Tile) => { w: number; h: number },
  /** Where tiles are. A tile not in here is placed by the layout. */
  seed: ReadonlyMap<string, Point> = new Map(),
  /** What `offsets` gave when a tile was last seen. */
  remembered: ReadonlyMap<string, Point> = new Map(),
): Field {
  // ---- what holds what ----
  const items = new Map<string, Item>();
  const bodies: Body[] = [];
  for (const tile of model.tiles) {
    const { w, h } = sizeOf(tile);
    const body: Body = { id: tile.id, tile, x: 0, y: 0, w, h };
    bodies.push(body);
    items.set(tile.id, {
      id: tile.id,
      body,
      parent: null,
      children: [],
      group: null,
      tiles: new Set([tile.id]),
      guests: [],
      hull: [],
      solid: [],
      box: [0, 0, 0, 0],
      mass: 1,
    });
  }
  for (const blob of model.blobs) {
    const it = items.get(blob.containerId);
    if (!it) continue;
    if (!it.group)
      it.group = { id: blob.containerId, label: blob.label, edgeIds: [], predicates: [], held: 0 };
    it.group.edgeIds.push(blob.id);
    it.group.held += blob.memberIds.length;
    const predicate = blob.predicate || "contains";
    if (!it.group.predicates.includes(predicate)) it.group.predicates.push(predicate);
    for (const id of blob.insideIds) it.tiles.add(id);
  }
  const containers = [...items.values()].filter((i) => i.group !== null);
  // A tile sits in the smallest container that holds it. A loop of
  // containers has no outermost one, so it is cut where it would close.
  for (const it of items.values()) {
    const holders = containers
      .filter((c) => c !== it && c.tiles.has(it.id))
      .sort((a, b) => a.tiles.size - b.tiles.size);
    for (const c of holders) {
      let up: Item | null = c;
      while (up && up !== it) up = up.parent;
      if (up === it) continue;
      it.parent = c;
      c.children.push(it);
      break;
    }
  }
  const top = [...items.values()].filter((i) => i.parent === null);
  const inner: Item[] = []; // containers, innermost first
  const visit = (it: Item): number => {
    it.mass = 1;
    for (const c of it.children) it.mass += visit(c);
    if (it.group) inner.push(it);
    return it.mass;
  };
  for (const it of top) visit(it);
  // by what they hold, so a shape is always ready before a shape round it
  inner.sort((a, b) => a.tiles.size - b.tiles.size);
  const under = (it: Item, out = new Set<string>()): Set<string> => {
    out.add(it.id);
    for (const c of it.children) under(c, out);
    return out;
  };
  for (const it of inner) {
    const own = under(it);
    for (const id of it.tiles) {
      const other = items.get(id);
      // the outermost only: what is inside a guest comes with it
      if (other && !own.has(id) && !(other.parent && it.tiles.has(other.parent.id)))
        it.guests.push(other);
    }
  }
  const isAbove = (a: Item, b: Item) => {
    for (let up = b.parent; up; up = up.parent) if (up === a) return true;
    return false;
  };
  const sharing = new Map<Item, Set<Item>>();
  const share = (a: Item, b: Item) => {
    const s = sharing.get(a);
    if (s) s.add(b);
    else sharing.set(a, new Set([b]));
  };
  const inShape = new Map<string, Item[]>();
  for (const it of items.values()) {
    for (const id of it.tiles) {
      const list = inShape.get(id);
      if (list) list.push(it);
      else inShape.set(id, [it]);
    }
  }
  for (const list of inShape.values()) {
    for (const a of list) {
      for (const b of list) if (a !== b && !isAbove(a, b) && !isAbove(b, a)) share(a, b);
    }
  }

  // ---- shapes ----
  const settleBox = (it: Item) => {
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const p of it.solid) {
      if (p[0] < x0) x0 = p[0];
      if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[1] > y1) y1 = p[1];
    }
    it.box = [x0, y0, x1, y1];
  };
  const shaped = new Set<Item>();
  const shapeOne = (it: Item) => {
    const points: Point[] = [];
    for (const c of it.children) for (const p of c.solid) points.push(p);
    for (const g of it.guests) for (const p of g.solid) points.push(p);
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    for (const p of points) {
      if (p[0] < x0) x0 = p[0];
      if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1];
    }
    // A level stretch along the top, as wide as the name, for it to sit on.
    const cx = (x0 + x1) / 2;
    let level = y0 - it.body.h / 2 + 4;
    // Two containers with the same contents have the same top edge: the
    // later name goes above the earlier one.
    for (const o of sharing.get(it) ?? []) {
      if (!o.group || !shaped.has(o)) continue;
      const b = o.body;
      if (Math.abs(b.x - cx) >= (b.w + it.body.w) / 2 + GAP) continue;
      const highest = b.y - (b.h + it.body.h) / 2 - GAP;
      if (level - RIM > highest && level - RIM < b.y + (b.h + it.body.h) / 2 + GAP)
        level = highest + RIM;
    }
    shaped.add(it);
    points.push([cx - it.body.w / 2, level], [cx + it.body.w / 2, level]);
    it.hull = hullOf(points);
    it.body.x = cx;
    it.body.y = level - RIM;
    it.solid = hullOf([...grow(it.hull, RIM), ...corners(it.body)]);
    settleBox(it);
  };
  const shape = () => {
    for (const it of items.values()) {
      if (it.group) continue;
      it.solid = corners(it.body);
      settleBox(it);
    }
    shaped.clear();
    for (const it of inner) shapeOne(it);
  };

  const shift = (it: Item, dx: number, dy: number) => {
    it.body.x += dx;
    it.body.y += dy;
    for (const p of it.solid) {
      p[0] += dx;
      p[1] += dy;
    }
    it.box[0] += dx;
    it.box[1] += dy;
    it.box[2] += dx;
    it.box[3] += dy;
    for (const c of it.children) shift(c, dx, dy);
  };

  /** Move a body and everything in its shape, guests too, so its whole shape moves. */
  const push = (it: Item, dx: number, dy: number) => {
    shift(it, dx, dy);
    const visit = (c: Item) => {
      for (const g of c.guests) if (!it.tiles.has(g.parent?.id ?? "")) shift(g, dx, dy);
      for (const k of c.children) visit(k);
    };
    visit(it);
  };

  // ---- keeping clear ----
  let wide = 1;
  let heldTiles = new Set<string>();
  const heldItems = new Set<Item>();
  const settle = (a: Item, b: Item) => {
    if (
      a.box[2] + GAP <= b.box[0] ||
      b.box[2] + GAP <= a.box[0] ||
      a.box[3] + GAP <= b.box[1] ||
      b.box[3] + GAP <= a.box[1]
    )
      return;
    const fixedA = heldItems.has(a);
    const fixedB = heldItems.has(b);
    if (fixedA && fixedB) return;
    const move = clearance(a.solid, b.solid, GAP, wide);
    if (!move) return;
    // the lighter one gives way
    const toB = fixedA ? 1 : fixedB ? 0 : a.mass / (a.mass + b.mass);
    const k = 0.7;
    if (toB < 1) push(a, -move[0] * (1 - toB) * k, -move[1] * (1 - toB) * k);
    if (toB > 0) push(b, move[0] * toB * k, move[1] * toB * k);
  };
  const apart = (a: Item, b: Item) => {
    if (!sharing.get(a)?.has(b)) {
      settle(a, b);
      return;
    }
    // They hold something in common: only what is not common keeps clear.
    for (const c of a.children) if (!b.tiles.has(c.id)) apart(c, b);
    for (const c of b.children) if (!a.tiles.has(c.id)) apart(a, c);
  };
  // What a container holds comes along once one of its things is pulled away.
  const follow = () => {
    if (heldTiles.size === 0) return;
    for (const it of inner) {
      const parts = [...it.children, ...it.guests.filter((g) => !it.children.includes(g))];
      const pulled = parts.filter((c) => heldItems.has(c));
      const rest = parts.filter((c) => !heldItems.has(c));
      if (pulled.length === 0 || rest.length === 0) continue;
      const span = (list: Item[]) => [
        Math.min(...list.map((c) => c.box[0])),
        Math.min(...list.map((c) => c.box[1])),
        Math.max(...list.map((c) => c.box[2])),
        Math.max(...list.map((c) => c.box[3])),
      ];
      const p = span(pulled);
      const q = span(rest);
      const gx = p[0] > q[2] ? p[0] - q[2] : p[2] < q[0] ? p[2] - q[0] : 0;
      const gy = p[1] > q[3] ? p[1] - q[3] : p[3] < q[1] ? p[3] - q[1] : 0;
      const gap = Math.hypot(gx, gy);
      if (gap <= GIVE) continue;
      const k = (gap - GIVE) / gap;
      const done = new Set<Item>();
      for (const c of rest) {
        // a guest held inside another of these has moved with it
        let up: Item | null = c.parent;
        while (up && !done.has(up)) up = up.parent;
        if (!up) shift(c, gx * k, gy * k);
        done.add(c);
      }
    }
    shape();
  };
  const levels = [top, ...inner.map((i) => i.children)];
  const makeRoom = (rounds: number) => {
    for (let r = 0; r < rounds; r++) {
      shape();
      for (const level of levels) {
        for (let i = 0; i < level.length; i++) {
          for (let j = i + 1; j < level.length; j++) apart(level[i], level[j]);
        }
      }
    }
    shape();
  };

  // ---- where things start ----
  interface Seat {
    item: Item | null;
    children: Seat[];
  }
  const seatOf = (it: Item): Seat => ({ item: it, children: it.children.map(seatOf) });
  const drawn = new Map<string, Point>();
  if (top.length > 0) {
    const laid = pack<Seat>()
      .radius((d) => {
        const b = d.data.item?.body;
        return b ? Math.hypot(b.w, b.h) / 2 + 3 : 10;
      })
      .padding(12)(
      hierarchy<Seat>({ item: null, children: top.map(seatOf) }, (d) => d.children).sum(() => 1),
    );
    for (const d of laid.descendants()) {
      const it = d.data.item;
      if (it) drawn.set(it.id, [d.x - laid.x, d.y - laid.y - (d.children ? d.r : 0)]);
    }
  }
  const at = new Map<string, Point>();
  const place = (it: Item) => {
    const mine = drawn.get(it.id) ?? [0, 0];
    const known = seed.get(it.id);
    let p: Point = known ?? (it.parent ? mine : (remembered.get(it.id) ?? mine));
    if (!known && it.parent) {
      const base = at.get(it.parent.id) ?? [0, 0];
      const was = remembered.get(it.id);
      const from = drawn.get(it.parent.id) ?? [0, 0];
      p = was
        ? [base[0] + was[0], base[1] + was[1]]
        : [base[0] + mine[0] - from[0], base[1] + mine[1] - from[1]];
    }
    at.set(it.id, p);
    it.body.x = p[0];
    it.body.y = p[1];
    for (const c of it.children) place(c);
  };
  for (const it of top) place(it);
  shape();

  // ---- the first layout ----
  if (seed.size === 0) {
    // Each relation pulls together the two bodies that stand for its ends
    // where they are side by side: tiles in one container, or two containers.
    const sideBySide = (a: Item, b: Item): [Item, Item] | null => {
      const chain = new Set<Item | null>();
      const wayUp = new Map<Item | null, Item>();
      for (let x: Item | null = a; x; x = x.parent) {
        chain.add(x.parent);
        wayUp.set(x.parent, x);
      }
      for (let y: Item | null = b; y; y = y.parent) {
        if (!chain.has(y.parent)) continue;
        const x = wayUp.get(y.parent);
        return x && x !== y ? [x, y] : null;
      }
      return null;
    };
    const pulls: Array<[Item, Item, number]> = [];
    const pull = (from: string, to: string, k: number) => {
      const a = items.get(from);
      const b = items.get(to);
      const pair = a && b ? sideBySide(a, b) : null;
      if (pair) pulls.push([pair[0], pair[1], k]);
    };
    for (const l of model.links) pull(l.source, l.target, 0.03);
    for (const it of inner) for (const g of it.guests) pull(g.id, it.id, 0.12);
    const mid = (it: Item): Point => [(it.box[0] + it.box[2]) / 2, (it.box[1] + it.box[3]) / 2];
    const STEPS = 300;
    wide = 2.2;
    for (let s = 0; s < STEPS; s++) {
      const heat = 1 - s / STEPS;
      for (const [a, b, k] of pulls) {
        const p = mid(a);
        const q = mid(b);
        const dx = (q[0] - p[0]) * k * heat;
        const dy = (q[1] - p[1]) * k * heat;
        const toB = a.mass / (a.mass + b.mass);
        shift(a, dx * (1 - toB), dy * (1 - toB));
        shift(b, -dx * toB, -dy * toB);
      }
      for (const it of top) {
        const p = mid(it);
        shift(it, -p[0] * 0.03 * heat, -p[1] * 0.075 * heat);
      }
      for (const it of inner) {
        const c = mid(it);
        for (const child of it.children) {
          const p = mid(child);
          shift(child, (c[0] - p[0]) * 0.05 * heat, (c[1] - p[1]) * 0.07 * heat);
        }
      }
      makeRoom(2);
    }
  }

  wide = 1;

  const last = new Map<string, Point>();
  const note = () => {
    let most = 0;
    for (const b of bodies) {
      const was = last.get(b.id);
      if (was) {
        most = Math.max(most, Math.abs(was[0] - b.x), Math.abs(was[1] - b.y));
        was[0] = b.x;
        was[1] = b.y;
      } else last.set(b.id, [b.x, b.y]);
    }
    return most;
  };
  note();
  if (seed.size === 0) {
    for (let i = 0; i < 80; i++) {
      makeRoom(ROUNDS);
      if (note() < 0.05) break;
    }
  }

  const groups = [...inner]
    .reverse()
    .sort((a, b) => b.tiles.size - a.tiles.size)
    .map((i) => i.group)
    .filter((g): g is Group => g !== null);

  return {
    bodies,
    body: (id) => items.get(id)?.body,
    groups,
    pathOf(id) {
      const it = items.get(id);
      return it ? roundedPath(it.hull, RIM) : "";
    },
    carriedBy: (id) => items.get(id)?.tiles ?? new Set<string>(),
    grab(id) {
      heldTiles = new Set(items.get(id)?.tiles);
      heldItems.clear();
      for (const it of items.values()) {
        for (const t of heldTiles) {
          if (!it.tiles.has(t)) continue;
          heldItems.add(it);
          break;
        }
      }
    },
    dragBy(dx, dy) {
      for (const id of heldTiles) {
        const b = items.get(id)?.body;
        if (!b) continue;
        b.x += dx;
        b.y += dy;
      }
      shape();
    },
    letGo() {
      heldTiles = new Set();
      heldItems.clear();
    },
    step() {
      follow();
      makeRoom(ROUNDS);
      return note();
    },
    crossings() {
      const out: Array<[string, string]> = [];
      for (let i = 0; i < inner.length; i++) {
        for (let j = i + 1; j < inner.length; j++) {
          const a = inner[i];
          const b = inner[j];
          if (isAbove(a, b) || isAbove(b, a) || sharing.get(a)?.has(b)) continue;
          const move = clearance(a.solid, b.solid, 0);
          if (move && Math.hypot(move[0], move[1]) > 1) out.push([a.id, b.id]);
        }
      }
      return out;
    },
    offsets() {
      const out = new Map<string, Point>();
      for (const it of items.values()) {
        const from = it.parent?.body ?? { x: 0, y: 0 };
        out.set(it.id, [it.body.x - from.x, it.body.y - from.y]);
      }
      return out;
    },
  };
}
