// Plane geometry the containment view needs. Pure.
import { polygonHull } from "d3";

export type Point = [number, number];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Eight points round a box, `pad` outside it: enough for a hull that never cuts a corner. */
export function around(box: Box, pad: number): Point[] {
  const hw = box.w / 2;
  const hh = box.h / 2;
  const c = pad * Math.SQRT1_2;
  return [
    [box.x - hw, box.y - hh - pad],
    [box.x + hw, box.y - hh - pad],
    [box.x + hw + c, box.y - hh - c],
    [box.x + hw + pad, box.y - hh],
    [box.x + hw + pad, box.y + hh],
    [box.x + hw + c, box.y + hh + c],
    [box.x + hw, box.y + hh + pad],
    [box.x - hw, box.y + hh + pad],
    [box.x - hw - c, box.y + hh + c],
    [box.x - hw - pad, box.y + hh],
    [box.x - hw - pad, box.y - hh],
    [box.x - hw - c, box.y - hh - c],
  ];
}

/** The outline round a set of boxes, `pad` outside the outermost of them. */
export function outline(boxes: Box[], pad: number): Point[] {
  const points: Point[] = [];
  for (const b of boxes) for (const p of around(b, pad)) points.push(p);
  return polygonHull(points) ?? points;
}

/** The point of a closed outline nearest to `p`. */
export function nearestOn(poly: Point[], p: Point): Point {
  let best: Point = poly[0] ?? p;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    const t =
      len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
    const q: Point = [a[0] + dx * t, a[1] + dy * t];
    const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

export function centreOf(poly: Point[]): Point {
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p[0];
    y += p[1];
  }
  const n = Math.max(1, poly.length);
  return [x / n, y / n];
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

/** A closed, rounded path through an outline's points. */
export function blobPath(poly: Point[]): string {
  const n = poly.length;
  if (n < 3) return "";
  // Catmull-Rom through every hull point, as cubic Béziers.
  let d = `M${poly[0][0].toFixed(1)},${poly[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = poly[(i - 1 + n) % n];
    const p1 = poly[i];
    const p2 = poly[(i + 1) % n];
    const p3 = poly[(i + 2) % n];
    const k = 1 / 6;
    const c1: Point = [p1[0] + (p2[0] - p0[0]) * k, p1[1] + (p2[1] - p0[1]) * k];
    const c2: Point = [p2[0] - (p3[0] - p1[0]) * k, p2[1] - (p3[1] - p1[1]) * k];
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return `${d}Z`;
}
