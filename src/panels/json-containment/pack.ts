// Rectangles packed into a width, as tight as their order allows. Pure.
// Each goes to the highest place it fits, leftmost of those, so equal squares
// come out as rows and larger blocks have the squares flow round them.

export interface Rect {
  w: number;
  h: number;
}

export interface Packed {
  /** Top left corner of each, in the order given. */
  at: Array<[number, number]>;
  w: number;
  h: number;
}

export function packInto(rects: readonly Rect[], width: number): Packed {
  // the skyline: from x, everything above y is taken
  let line: Array<{ x: number; y: number; w: number }> = [{ x: 0, y: 0, w: width }];
  const at: Array<[number, number]> = [];
  let right = 0;
  let bottom = 0;
  for (const r of rects) {
    let bx = 0;
    let by = Number.POSITIVE_INFINITY;
    for (let i = 0; i < line.length; i++) {
      const x = line[i].x;
      if (x + r.w > width + 0.01 && x > 0) break;
      let y = 0;
      for (let j = i; j < line.length && line[j].x < x + r.w - 0.01; j++)
        y = Math.max(y, line[j].y);
      if (y < by - 0.01) {
        by = y;
        bx = x;
      }
    }
    at.push([bx, by]);
    right = Math.max(right, bx + r.w);
    bottom = Math.max(bottom, by + r.h);
    const next: typeof line = [];
    for (const s of line) {
      const end = s.x + s.w;
      if (end <= bx + 0.01 || s.x >= bx + r.w - 0.01) {
        next.push(s);
        continue;
      }
      if (s.x < bx) next.push({ x: s.x, y: s.y, w: bx - s.x });
      if (end > bx + r.w) next.push({ x: bx + r.w, y: s.y, w: end - bx - r.w });
    }
    next.push({ x: bx, y: by + r.h, w: r.w });
    next.sort((a, b) => a.x - b.x);
    line = [];
    for (const s of next) {
      const last = line[line.length - 1];
      if (last && Math.abs(last.y - s.y) < 0.01) last.w = s.x + s.w - last.x;
      else line.push({ ...s });
    }
  }
  return { at, w: right, h: bottom };
}

/** The packing that shows these rectangles largest in a frame `aspect` times as wide as high. */
export function packToAspect(rects: readonly Rect[], aspect: number): Packed {
  if (rects.length === 0) return { at: [], w: 0, h: 0 };
  const widest = Math.max(...rects.map((r) => r.w));
  const area = rects.reduce((n, r) => n + r.w * r.h, 0);
  const ideal = Math.sqrt(area * aspect);
  let best: Packed | undefined;
  let bestSize = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= 24; i++) {
    const p = packInto(rects, Math.max(widest, ideal * (0.75 + i * 0.05)));
    const size = Math.max(p.w / aspect, p.h) + (p.w * p.h) / area / 1000;
    if (size < bestSize - 0.01) {
      bestSize = size;
      best = p;
    }
  }
  return best as Packed;
}
