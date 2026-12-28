// Containers as solid things. Pure: no DOM.
//
//   A tile is a body. A container is a body too, made of everything it holds:
//   its shape is worked out from its contents, and moving it moves them. The
//   file is the outermost container, and holds all the rest.
//   Bodies side by side in the same container never overlap. Two containers
//   that hold the same tile are the one exception: they overlap round that
//   tile and nowhere else, so an overlap always means something is shared.
//   A container is like a bag: pull one thing far enough and the rest comes.
//   A container's name sits on the middle of its top edge.
//
// It starts packed: equal tiles in rows, containers as blocks among them,
// shaped to fill the pane. After that a body moves when it is dragged or
// when something dragged needs the room, and is otherwise left where it was.
// That is ~/Projects/zero-friction-image-browser, with containers.
import { type Box, clearance, corners, grow, hullOf, type Point, roundedPath } from "./geometry.ts";
import type { Container, ContainmentModel } from "./model.ts";
import { packToAspect, type Rect } from "./pack.ts";

export interface Body extends Box {
  id: string;
  /** A closed container stands where its name was: by the middle of its top edge. */
  folded: boolean;
}

interface Item {
  id: string;
  body: Body;
  parent: Item | null;
  children: Item[];
  group: Container | null;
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
  pathOf(groupId: string): string;
  /** How wide a container is. */
  widthOf(id: string): number;
  /** Make a tile another size; its neighbours give way. */
  resize(id: string, size: number): void;
  /** The outline of the file: x0, y0, x1, y1. */
  extent(): [number, number, number, number];
  /** Where things are, in the form `seed` takes. */
  places(): Map<string, Point>;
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

const GAP = 6;
const RIM = 12;
const ROUNDS = 5;
/** How far a tile can be pulled from the rest of its container before the rest follows. */
const GIVE = 70;

export interface Start {
  /** Where things are. One not in here is placed by the packing. */
  seed?: ReadonlyMap<string, Point>;
  /** What `offsets` gave when a thing was last seen. */
  remembered?: ReadonlyMap<string, Point>;
  /** Width over height of the pane to fill. */
  aspect?: number;
}

export function createField(
  model: ContainmentModel,
  sizeOf: (id: string, container: boolean) => { w: number; h: number },
  { seed = new Map(), remembered = new Map(), aspect = 1.5 }: Start = {},
): Field {
  // ---- what holds what ----
  const items = new Map<string, Item>();
  const bodies: Body[] = [];
  const addItem = (id: string, group: Container | null, folded: boolean) => {
    const { w, h } = sizeOf(id, group !== null);
    const body: Body = { id, x: 0, y: 0, w, h, folded };
    bodies.push(body);
    items.set(id, {
      id,
      body,
      parent: null,
      children: [],
      group,
      tiles: new Set([id, ...(group?.insideIds ?? [])]),
      guests: [],
      hull: [],
      solid: [],
      box: [0, 0, 0, 0],
      mass: 1,
    });
  };
  const open = new Map(model.containers.map((c) => [c.id, c]));
  addItem(model.fileId, open.get(model.fileId) ?? null, false);
  for (const t of model.things) addItem(t.id, open.get(t.id) ?? null, t.closed.length > 0);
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
  const isAbove = (a: Item, b: Item) => {
    for (let up = b.parent; up; up = up.parent) if (up === a) return true;
    return false;
  };
  for (const it of inner) {
    const own = under(it);
    for (const id of it.tiles) {
      const other = items.get(id);
      // the outermost only: what is inside a guest comes with it
      // and never what it is itself inside of, as when two hold each other
      if (
        other &&
        !own.has(id) &&
        !isAbove(other, it) &&
        !(other.parent && it.tiles.has(other.parent.id))
      )
        it.guests.push(other);
    }
  }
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
    if (points.length === 0) {
      // what it holds holds it, and is drawn as the outer of the two
      it.hull = corners(it.body);
      it.solid = corners(it.body);
      settleBox(it);
      return;
    }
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
    const move = clearance(a.solid, b.solid, GAP);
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
      if (it.id === model.fileId) continue; // the file grows; it is not pulled along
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
  // Lay a container's contents out round (0, 0) and say how much room it takes.
  const local = new Map<Item, Point>();
  const room = new Map<Item, Rect>();
  const lay = (it: Item, shapeTo: number): void => {
    for (const c of it.children) if (c.group) lay(c, 1.25);
    // Containers first, larger before smaller, those that share next to each
    // other; then the loose things in the order the file has them.
    const blocks = it.children.filter((c) => c.group);
    const ordered: Item[] = [];
    const place = (c: Item) => {
      if (ordered.includes(c)) return;
      ordered.push(c);
      for (const o of blocks) if (sharing.get(c)?.has(o)) place(o);
    };
    for (const c of [...blocks].sort((a, b) => b.mass - a.mass)) place(c);
    ordered.push(...it.children.filter((c) => !c.group));
    const rects = ordered.map((c) => {
      const r = room.get(c) ?? { w: c.body.w, h: c.body.h };
      return { w: r.w + GAP, h: r.h + GAP };
    });
    const p = packToAspect(rects, shapeTo);
    ordered.forEach((c, i) => {
      // a container is placed by its name, which is over the middle of it
      const x = p.at[i][0] + (rects[i].w - GAP) / 2 - (p.w - GAP) / 2;
      const y = c.group ? p.at[i][1] + c.body.h / 2 : p.at[i][1] + (rects[i].h - GAP) / 2;
      local.set(c, [x, y + it.body.h / 2 + RIM + it.body.h / 2 - 4]);
    });
    room.set(it, {
      w: Math.max(p.w - GAP, it.body.w) + RIM * 2,
      h: p.h - GAP + it.body.h + RIM * 2 + it.body.h / 2 - 4,
    });
  };
  for (const it of top) lay(it, aspect);
  const anchorOf = (b: Body): Point => [b.x, b.folded ? b.y - b.h / 2 + 12 : b.y];
  const at = new Map<string, Point>();
  const place = (it: Item) => {
    const base: Point = (it.parent && at.get(it.parent.id)) || [0, 0];
    const off = remembered.get(it.id) ?? local.get(it) ?? [0, 0];
    const p: Point = seed.get(it.id) ?? [base[0] + off[0], base[1] + off[1]];
    at.set(it.id, p);
    it.body.x = p[0];
    it.body.y = it.body.folded ? p[1] + it.body.h / 2 - 12 : p[1];
    for (const c of it.children) place(c);
  };
  for (const it of top) place(it);
  shape();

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
    for (let i = 0; i < 120; i++) {
      makeRoom(ROUNDS);
      if (note() < 0.05) break;
    }
  }

  return {
    bodies,
    body: (id) => items.get(id)?.body,
    pathOf(id) {
      const it = items.get(id);
      return it ? roundedPath(it.hull, RIM) : "";
    },
    widthOf(id) {
      const b = items.get(id)?.box;
      return b ? b[2] - b[0] : 0;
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
    resize(id, size) {
      const b = items.get(id)?.body;
      if (!b) return;
      b.w = size;
      b.h = size;
      shape();
    },
    extent: () => items.get(model.fileId)?.box ?? [0, 0, 1, 1],
    places: () => new Map(bodies.map((b) => [b.id, anchorOf(b)])),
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
        const p = anchorOf(it.body);
        const q = it.parent ? anchorOf(it.parent.body) : [0, 0];
        out.set(it.id, [p[0] - q[0], p[1] - q[1]]);
      }
      return out;
    },
  };
}
