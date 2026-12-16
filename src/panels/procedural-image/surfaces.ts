// Surfaces. A surface maps two coordinates, u and v, each from 0 to 1, to a
// point in space, and says how its edges are joined. Patterns are written
// over u and v and know nothing about which surface they are on; a pattern
// whose cells have neighbours (life) follows the joining rule, so the same
// pattern behaves differently on a plane, a torus and a Möbius strip.
//
// No rendering here and no dependencies.

/** What happens when a pattern steps off one edge of the u-v square.
 *  open: nothing is there. wrap: it comes back on the opposite edge.
 *  flip: it comes back on the opposite edge with the other coordinate reversed. */
export type Join = "open" | "wrap" | "flip";

export interface Joins {
  u: Join;
  v: Join;
}

export type Vec3 = [number, number, number];

export interface Surface {
  id: string;
  title: string;
  summary: string;
  joins: Joins;
  point(u: number, v: number): Vec3;
}

const TAU = Math.PI * 2;

export const surfaces: Surface[] = [
  {
    id: "plane",
    title: "Flat",
    summary: "A flat square. Nothing joins; a pattern stops at the edges.",
    joins: { u: "open", v: "open" },
    point: (u, v) => [(u - 0.5) * 12, 0, (v - 0.5) * 12],
  },
  {
    id: "cylinder",
    title: "Cylinder",
    summary: "Joined around; open at the two ends.",
    joins: { u: "wrap", v: "open" },
    // u runs clockwise seen from above, so the normal points outward
    point: (u, v) => [2.6 * Math.cos(TAU * u), (0.5 - v) * 9, -2.6 * Math.sin(TAU * u)],
  },
  {
    id: "torus",
    title: "Torus",
    summary: "Joined both ways, with no edge anywhere.",
    joins: { u: "wrap", v: "wrap" },
    point: (u, v) => {
      const ring = 3.4 + 1.5 * Math.cos(TAU * v);
      return [ring * Math.cos(TAU * u), 1.5 * Math.sin(TAU * v), ring * Math.sin(TAU * u)];
    },
  },
  {
    id: "sphere",
    title: "Sphere",
    summary: "Joined around; the top and bottom edges each close to a point.",
    joins: { u: "wrap", v: "open" },
    point: (u, v) => {
      // Stop just short of the poles so every point has a direction around.
      const lat = Math.PI * (0.004 + v * 0.992);
      const r = 3.6 * Math.sin(lat);
      // u runs clockwise seen from above, so the normal points outward
      return [r * Math.cos(TAU * u), 3.6 * Math.cos(lat), -r * Math.sin(TAU * u)];
    },
  },
  {
    id: "mobius",
    title: "Möbius strip",
    summary: "Joined around with a half twist: what leaves one end comes back mirrored.",
    joins: { u: "flip", v: "open" },
    point: (u, v) => {
      const across = (v - 0.5) * 3.2;
      const ring = 3.4 + across * Math.cos(Math.PI * u);
      return [ring * Math.cos(TAU * u), across * Math.sin(Math.PI * u), ring * Math.sin(TAU * u)];
    },
  },
  {
    id: "klein",
    title: "Klein bottle",
    summary: "Joined both ways, mirrored in one of them. Shown as the figure-eight form.",
    joins: { u: "flip", v: "wrap" },
    point: (u, v) => {
      const a = Math.PI * u;
      const b = TAU * v;
      const ring = 3 + Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.sin(2 * b);
      const up = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.sin(2 * b);
      return [1.15 * ring * Math.cos(TAU * u), 1.15 * up, 1.15 * ring * Math.sin(TAU * u)];
    },
  },
];

export const DEFAULT_SURFACE = "plane";

export function findSurface(id: unknown): Surface {
  return surfaces.find((s) => s.id === id) ?? surfaces[0];
}

/**
 * The cell reached from (i, j) on a cols-by-rows grid over the u-v square,
 * following the surface's joining rule. Returns -1 when the step leaves an
 * open edge, otherwise the cell's index (j * cols + i).
 */
export function cellAt(i: number, j: number, cols: number, rows: number, joins: Joins): number {
  let x = i;
  let y = j;
  if (x < 0 || x >= cols) {
    if (joins.u === "open") return -1;
    x = ((x % cols) + cols) % cols;
    if (joins.u === "flip") y = rows - 1 - y;
  }
  if (y < 0 || y >= rows) {
    if (joins.v === "open") return -1;
    const before = y;
    y = ((y % rows) + rows) % rows;
    if (joins.v === "flip" && before !== y) x = cols - 1 - x;
  }
  return y * cols + x;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

export interface Frame {
  /** The point on the surface. */
  at: Vec3;
  /** Unit direction of increasing u, unit normal, and the third unit direction (along v). */
  along: Vec3;
  normal: Vec3;
  across: Vec3;
  /** How far the surface travels per unit of u and of v at this point. */
  stretchU: number;
  stretchV: number;
}

/**
 * How long the surface is along u compared with along v, averaged over it.
 * A pattern made of cells uses this to keep its cells square: 1 for the flat
 * square, near 7 for the Möbius strip, which is long around and narrow across.
 */
export function proportion(surface: Surface): number {
  let along = 0;
  let across = 0;
  const n = 12;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const f = frameAt(surface, (i + 0.5) / n, (j + 0.5) / n);
      along += f.stretchU;
      across += f.stretchV;
    }
  }
  return across > 0 ? along / across : 1;
}

/** Where a point of the u-v square sits and which way is up there. */
export function frameAt(surface: Surface, u: number, v: number): Frame {
  const e = 1e-4;
  const at = surface.point(u, v);
  const du = scale(sub(surface.point(u + e, v), surface.point(u - e, v)), 1 / (2 * e));
  const dv = scale(sub(surface.point(u, v + e), surface.point(u, v - e)), 1 / (2 * e));
  const stretchU = len(du);
  const stretchV = len(dv);
  let normal = cross(dv, du);
  const n = len(normal);
  normal = n > 1e-9 ? scale(normal, 1 / n) : [0, 1, 0];
  const along: Vec3 = stretchU > 1e-9 ? scale(du, 1 / stretchU) : [1, 0, 0];
  const across = cross(along, normal);
  return { at, along, normal, across, stretchU, stretchV };
}
