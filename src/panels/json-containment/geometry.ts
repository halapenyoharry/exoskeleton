// Plane geometry the containment view needs. Pure.
import { polygonHull } from "d3";

export type Point = [number, number];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function corners(b: Box): Point[] {
  const hw = b.w / 2;
  const hh = b.h / 2;
  return [
    [b.x - hw, b.y - hh],
    [b.x + hw, b.y - hh],
    [b.x + hw, b.y + hh],
    [b.x - hw, b.y + hh],
  ];
}

export function hullOf(points: Point[]): Point[] {
  return polygonHull(points) ?? points;
}

const DIRECTIONS: Point[] = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a)];
});

/** A convex outline moved out by `r`, its corners rounded (sixteen steps to a turn). */
export function grow(hull: Point[], r: number): Point[] {
  const out: Point[] = [];
  for (const p of hull) for (const d of DIRECTIONS) out.push([p[0] + d[0] * r, p[1] + d[1] * r]);
  return hullOf(out);
}

/**
 * How far, and which way, to move `b` so that it is `gap` clear of `a`. Both
 * convex. Null when they already are. This is the shortest such move; `wide`
 * above 1 counts moves up and down as longer, so sideways ones win more often.
 */
export function clearance(a: Point[], b: Point[], gap: number, wide = 1): Point | null {
  let least = Number.POSITIVE_INFINITY;
  let depth = 0;
  let ax = 0;
  let ay = 0;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      let nx = q[1] - p[1];
      let ny = p[0] - q[0];
      const len = Math.hypot(nx, ny);
      if (len < 1e-6) continue;
      nx /= len;
      ny /= len;
      let a0 = Number.POSITIVE_INFINITY;
      let a1 = Number.NEGATIVE_INFINITY;
      let b0 = Number.POSITIVE_INFINITY;
      let b1 = Number.NEGATIVE_INFINITY;
      for (const v of a) {
        const d = v[0] * nx + v[1] * ny;
        if (d < a0) a0 = d;
        if (d > a1) a1 = d;
      }
      for (const v of b) {
        const d = v[0] * nx + v[1] * ny;
        if (d < b0) b0 = d;
        if (d > b1) b1 = d;
      }
      const forward = a1 - b0 + gap;
      const back = b1 - a0 + gap;
      if (forward <= 0 || back <= 0) return null;
      const cost = 1 + (wide - 1) * Math.abs(ny);
      if (forward * cost < least) {
        least = forward * cost;
        depth = forward;
        ax = nx;
        ay = ny;
      }
      if (back * cost < least) {
        least = back * cost;
        depth = back;
        ax = -nx;
        ay = -ny;
      }
    }
  }
  return Number.isFinite(least) ? [ax * depth, ay * depth] : null;
}

/** Where the line from `from` to the centre of `box` meets the box's edge. */
export function edgePoint(box: Box, from: Point): Point {
  const dx = from[0] - box.x;
  const dy = from[1] - box.y;
  if (dx === 0 && dy === 0) return [box.x, box.y];
  const sx = dx === 0 ? Number.POSITIVE_INFINITY : box.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Number.POSITIVE_INFINITY : box.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy, 1);
  return [box.x + dx * s, box.y + dy * s];
}

/** The path `r` outside a convex hull: straight sides, true arcs at the corners. */
export function roundedPath(hull: Point[], r: number): string {
  const n = hull.length;
  if (n < 2) return "";
  let area = 0;
  for (let i = 0; i < n; i++) {
    const p = hull[i];
    const q = hull[(i + 1) % n];
    area += p[0] * q[1] - q[0] * p[1];
  }
  const s = area >= 0 ? 1 : -1;
  let d = "";
  for (let i = 0; i < n; i++) {
    const p = hull[i];
    const q = hull[(i + 1) % n];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const ox = (s * (q[1] - p[1]) * r) / len;
    const oy = (-s * (q[0] - p[0]) * r) / len;
    const from = `${(p[0] + ox).toFixed(1)},${(p[1] + oy).toFixed(1)}`;
    const to = `${(q[0] + ox).toFixed(1)},${(q[1] + oy).toFixed(1)}`;
    d += i === 0 ? `M${from}L${to}` : `A${r},${r} 0 0 ${s > 0 ? 1 : 0} ${from}L${to}`;
    if (i === n - 1) {
      const f = hull[0];
      const g = hull[1 % n];
      const l = Math.hypot(g[0] - f[0], g[1] - f[1]) || 1;
      const x = f[0] + (s * (g[1] - f[1]) * r) / l;
      const y = f[1] - (s * (g[0] - f[0]) * r) / l;
      d += `A${r},${r} 0 0 ${s > 0 ? 1 : 0} ${x.toFixed(1)},${y.toFixed(1)}Z`;
    }
  }
  return d;
}
