// Relief geometry for surfaces, including the three modes for one-sided
// surfaces (surfaces with a flip join: Möbius strip and Klein bottle):
//
//   both     — orientable double cover (+h and -h sheets), closing the flip
//              seam and capping open edges with a thin rim
//   flip     — single sheet whose height is multiplied by a smooth sign field
//              that reverses across every flip join and crosses zero mid-way
//   one-way  — single sheet displaced along baseNormal (keeps the gap)
//
// Pure functions with no three.js dependency so they are tested directly.
import type { Joins } from "./surfaces.ts";

export type OneSidedRelief = "both" | "flip" | "one-way";

export const ONE_SIDED_RELIEFS: readonly OneSidedRelief[] = ["both", "flip", "one-way"];

export const DEFAULT_ONE_SIDED_RELIEF: OneSidedRelief = "both";

export function isOneSidedRelief(value: unknown): value is OneSidedRelief {
  return typeof value === "string" && (ONE_SIDED_RELIEFS as readonly string[]).includes(value);
}

export function hasFlipJoin(joins: Joins): boolean {
  return joins.u === "flip" || joins.v === "flip";
}

/** Smooth sign field: +1 on one side of a flip join, -1 on the far side, 0 mid-way. */
export function reliefSign(u: number, v: number, joins: Joins): number {
  let s = 1;
  if (joins.u === "flip") s *= Math.cos(Math.PI * u);
  if (joins.v === "flip") s *= Math.cos(Math.PI * v);
  return s;
}

export function hasAnyHeight(heights: Float32Array): boolean {
  for (let i = 0; i < heights.length; i++) {
    if (Math.abs(heights[i]) > 1e-6) return true;
  }
  return false;
}

export interface ReliefTopology {
  uvs: Float32Array;
  indices: number[];
  vertexCount: number;
  doubleCover: boolean;
}

/** Build UV and triangle index buffers for either a single sheet or a double cover. */
export function buildReliefTopology(
  segments: number,
  joins: Joins,
  doubleCover: boolean,
): ReliefTopology {
  const side = segments + 1;
  const count = side * side;
  const vertexCount = doubleCover ? count * 2 : count;
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const idx = j * side + i;
      const u = i / segments;
      const v = j / segments;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
      if (doubleCover) {
        uvs[(count + idx) * 2] = u;
        uvs[(count + idx) * 2 + 1] = v;
      }
      if (i < segments && j < segments) {
        // Sheet 0: winding matches dv x du (+baseNormal)
        indices.push(idx, idx + side, idx + 1, idx + 1, idx + side, idx + side + 1);
        if (doubleCover) {
          // Sheet 1: reversed winding matches -baseNormal
          const b = count + idx;
          indices.push(b, b + 1, b + side, b + 1, b + side + 1, b + side);
        }
      }
    }
  }

  // Cap open edges on the double cover so thickness forms a closed ribbon/shell.
  if (doubleCover) {
    if (joins.v === "open") {
      for (let i = 0; i < segments; i++) {
        // Bottom edge (j = 0)
        const a0 = i;
        const b0 = count + i;
        indices.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
        // Top edge (j = segments)
        const a1 = segments * side + i;
        const b1 = count + a1;
        indices.push(a1, b1, a1 + 1, a1 + 1, b1, b1 + 1);
      }
    }
    if (joins.u === "open") {
      for (let j = 0; j < segments; j++) {
        // Left edge (i = 0)
        const a0 = j * side;
        const b0 = count + a0;
        indices.push(a0, b0, a0 + side, a0 + side, b0, b0 + side);
        // Right edge (i = segments)
        const a1 = j * side + segments;
        const b1 = count + a1;
        indices.push(a1, a1 + side, b1, a1 + side, b1 + side, b1);
      }
    }
  }

  return { uvs, indices, vertexCount, doubleCover };
}

/**
 * Compute displaced vertex positions for the current surface, height field,
 * inside switch, and one-sided relief mode.
 */
export function buildReliefPositions(
  basePoint: Float32Array,
  baseNormal: Float32Array,
  heights: Float32Array,
  segments: number,
  joins: Joins,
  inside: boolean,
  mode: OneSidedRelief,
  out?: Float32Array,
): { positions: Float32Array; doubleCover: boolean } {
  const side = segments + 1;
  const count = side * side;
  const flip = hasFlipJoin(joins);
  const doubleCover = flip && mode === "both" && hasAnyHeight(heights);
  const needed = (doubleCover ? count * 2 : count) * 3;
  const positions = out && out.length === needed ? out : new Float32Array(needed);

  if (doubleCover) {
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const o1 = (count + i) * 3;
      const h = inside ? -heights[i] : heights[i];
      const nx = baseNormal[o] * h;
      const ny = baseNormal[o + 1] * h;
      const nz = baseNormal[o + 2] * h;
      positions[o] = basePoint[o] + nx;
      positions[o + 1] = basePoint[o + 1] + ny;
      positions[o + 2] = basePoint[o + 2] + nz;
      positions[o1] = basePoint[o] - nx;
      positions[o1 + 1] = basePoint[o + 1] - ny;
      positions[o1 + 2] = basePoint[o + 2] - nz;
    }
    return { positions, doubleCover: true };
  }

  const useSign = flip && mode === "flip";
  for (let j = 0; j < side; j++) {
    const v = j / segments;
    for (let i = 0; i < side; i++) {
      const idx = j * side + i;
      const o = idx * 3;
      const s = useSign ? reliefSign(i / segments, v, joins) : 1;
      const h = (inside ? -heights[idx] : heights[idx]) * s;
      positions[o] = basePoint[o] + baseNormal[o] * h;
      positions[o + 1] = basePoint[o + 1] + baseNormal[o + 1] * h;
      positions[o + 2] = basePoint[o + 2] + baseNormal[o + 2] * h;
    }
  }
  return { positions, doubleCover: false };
}

function mergeNormalPair(normals: Float32Array, a: number, b: number): void {
  const oa = a * 3;
  const ob = b * 3;
  const x = normals[oa] + normals[ob];
  const y = normals[oa + 1] + normals[ob + 1];
  const z = normals[oa + 2] + normals[ob + 2];
  const len = Math.hypot(x, y, z);
  if (len < 1e-9) return;
  const ix = x / len;
  const iy = y / len;
  const iz = z / len;
  normals[oa] = normals[ob] = ix;
  normals[oa + 1] = normals[ob + 1] = iy;
  normals[oa + 2] = normals[ob + 2] = iz;
}

/**
 * Average vertex normals across coincident seam vertices so lighting transitions
 * smoothly across wrap joins (and across flip joins on a double cover).
 */
export function averageSeamNormals(
  normals: Float32Array,
  segments: number,
  joins: Joins,
  doubleCover: boolean,
): void {
  const side = segments + 1;
  const count = side * side;

  if (joins.v === "wrap") {
    for (let i = 0; i < side; i++) {
      mergeNormalPair(normals, i, segments * side + i);
      if (doubleCover) mergeNormalPair(normals, count + i, count + segments * side + i);
    }
  }
  if (joins.u === "wrap") {
    for (let j = 0; j < side; j++) {
      mergeNormalPair(normals, j * side, j * side + segments);
      if (doubleCover) mergeNormalPair(normals, count + j * side, count + j * side + segments);
    }
  }

  if (!doubleCover) return;

  if (joins.u === "flip") {
    for (let j = 0; j < side; j++) {
      const mj = segments - j;
      // Sheet 0 left joins Sheet 1 mirrored right; Sheet 1 left joins Sheet 0 mirrored right.
      mergeNormalPair(normals, j * side, count + mj * side + segments);
      mergeNormalPair(normals, count + j * side, mj * side + segments);
    }
  }
  if (joins.v === "flip") {
    for (let i = 0; i < side; i++) {
      const mi = segments - i;
      mergeNormalPair(normals, i, count + segments * side + mi);
      mergeNormalPair(normals, count + i, segments * side + mi);
    }
  }
}
