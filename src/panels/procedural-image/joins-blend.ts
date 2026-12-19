// Symmetric edge-band blending for surface joins.
//
// For a square (or rectangular) picture mapped onto a surface's [0, 1]^2
// coordinates, each joined edge is blended across a narrow band (8% of the
// side by default) with its counterpart across the join:
//
//   wrap — same coordinate along the other axis
//   flip — mirrored coordinate along the other axis
//
// Using a smoothstep falloff from 0.5 at the edge to 0 at the interior end of
// the band gives exact pixel-for-pixel equality on opposite edges with smooth
// slopes across the join and no visible tiling.
import type { Joins } from "./surfaces.ts";

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Fraction of each side blended across a joined edge (within 6–10%). */
export const DEFAULT_BAND_FRACTION = 0.08;

function blendWeight(distance: number, band: number): number {
  const t = distance / band;
  const smooth = t * t * (3 - 2 * t);
  return 0.5 * (1 - smooth);
}

function mixPair(data: Uint8ClampedArray, a: number, b: number, w: number): void {
  const keep = 1 - w;
  for (let c = 0; c < 4; c++) {
    const va = data[a + c];
    const vb = data[b + c];
    data[a + c] = Math.round(keep * va + w * vb);
    data[b + c] = Math.round(keep * vb + w * va);
  }
}

/**
 * Blend joined edges of `image` in place so opposite edges match exactly.
 * Running the `u` pass before the `v` pass preserves `u` edge equality
 * (including corners) for every combination of `open`, `wrap` and `flip`.
 */
export function blendJoins(
  image: PixelBuffer,
  joins: Joins,
  bandFraction = DEFAULT_BAND_FRACTION,
): void {
  const { data, width, height } = image;
  if (width < 2 || height < 2) return;
  if (joins.u === "open" && joins.v === "open") return;

  if (joins.u !== "open") {
    const band = Math.max(1, Math.min(Math.floor(width / 2), Math.round(width * bandFraction)));
    const flip = joins.u === "flip";
    for (let x = 0; x < band; x++) {
      const w = blendWeight(x, band);
      const rx = width - 1 - x;
      for (let y = 0; y < height; y++) {
        const ry = flip ? height - 1 - y : y;
        const a = (y * width + x) * 4;
        const b = (ry * width + rx) * 4;
        mixPair(data, a, b, w);
      }
    }
  }

  if (joins.v !== "open") {
    const band = Math.max(1, Math.min(Math.floor(height / 2), Math.round(height * bandFraction)));
    const flip = joins.v === "flip";
    for (let y = 0; y < band; y++) {
      const w = blendWeight(y, band);
      const by = height - 1 - y;
      for (let x = 0; x < width; x++) {
        const bx = flip ? width - 1 - x : x;
        const a = (y * width + x) * 4;
        const b = (by * width + bx) * 4;
        mixPair(data, a, b, w);
      }
    }
  }
}
