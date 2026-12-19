import assert from "node:assert/strict";
import { test } from "node:test";
import { blendJoins } from "./joins-blend.ts";
import {
  averageSeamNormals,
  buildReliefPositions,
  buildReliefTopology,
  hasFlipJoin,
  reliefSign,
} from "./relief-geometry.ts";
import { findSurface, frameAt, type Surface } from "./surfaces.ts";

function sampleSurface(surface: Surface, segments: number) {
  const side = segments + 1;
  const basePoint = new Float32Array(side * side * 3);
  const baseNormal = new Float32Array(side * side * 3);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const f = frameAt(surface, i / segments, j / segments);
      const o = (j * side + i) * 3;
      basePoint.set(f.at, o);
      baseNormal.set(f.normal, o);
    }
  }
  return { basePoint, baseNormal };
}

function blendedHeights(surface: Surface, segments: number): Float32Array {
  const side = segments + 1;
  const data = new Uint8ClampedArray(side * side * 4);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const o = (j * side + i) * 4;
      const val = Math.round(128 + 100 * Math.sin(i * 0.37) * Math.cos(j * 0.53));
      data[o] = data[o + 1] = data[o + 2] = val;
      data[o + 3] = 255;
    }
  }
  blendJoins({ data, width: side, height: side }, surface.joins);
  const heights = new Float32Array(side * side);
  for (let i = 0; i < heights.length; i++) {
    heights[i] = (data[i * 4] / 255) * 1.6;
  }
  return heights;
}

function dist(positions: Float32Array, a: number, b: number): number {
  const oa = a * 3;
  const ob = b * 3;
  return Math.hypot(
    positions[oa] - positions[ob],
    positions[oa + 1] - positions[ob + 1],
    positions[oa + 2] - positions[ob + 2],
  );
}

test("hasFlipJoin detects only the surfaces with a flip join", () => {
  assert.equal(hasFlipJoin(findSurface("plane").joins), false);
  assert.equal(hasFlipJoin(findSurface("cylinder").joins), false);
  assert.equal(hasFlipJoin(findSurface("torus").joins), false);
  assert.equal(hasFlipJoin(findSurface("sphere").joins), false);
  assert.equal(hasFlipJoin(findSurface("mobius").joins), true);
  assert.equal(hasFlipJoin(findSurface("klein").joins), true);
});

test("reliefSign reverses across each flip join and passes through zero", () => {
  const uFlip = { u: "flip", v: "open" } as const;
  assert.equal(reliefSign(0, 0.3, uFlip), 1);
  assert.ok(Math.abs(reliefSign(0.5, 0.3, uFlip)) < 1e-12);
  assert.ok(Math.abs(reliefSign(1, 0.3, uFlip) + 1) < 1e-12);

  const vFlip = { u: "open", v: "flip" } as const;
  assert.equal(reliefSign(0.7, 0, vFlip), 1);
  assert.ok(Math.abs(reliefSign(0.7, 0.5, vFlip)) < 1e-12);
  assert.ok(Math.abs(reliefSign(0.7, 1, vFlip) + 1) < 1e-12);
});

for (const id of ["mobius", "klein"] as const) {
  test(`${id}: "both" closes the relief seam across the flip join (and wrap join)`, () => {
    const surface = findSurface(id);
    const segs = 32;
    const side = segs + 1;
    const count = side * side;
    const { basePoint, baseNormal } = sampleSurface(surface, segs);
    const heights = blendedHeights(surface, segs);

    for (const inside of [false, true]) {
      const { positions, doubleCover } = buildReliefPositions(
        basePoint,
        baseNormal,
        heights,
        segs,
        surface.joins,
        inside,
        "both",
      );
      assert.equal(doubleCover, true);
      for (let j = 0; j < side; j++) {
        const mj = segs - j;
        assert.ok(
          dist(positions, j * side, count + mj * side + segs) < 1e-4,
          `${id} inside=${inside} s0→s1 at j=${j}`,
        );
        assert.ok(
          dist(positions, count + j * side, mj * side + segs) < 1e-4,
          `${id} inside=${inside} s1→s0 at j=${j}`,
        );
      }
      if (surface.joins.v === "wrap") {
        for (let i = 0; i < side; i++) {
          assert.ok(dist(positions, i, segs * side + i) < 1e-4, `${id} v wrap s0 i=${i}`);
          assert.ok(
            dist(positions, count + i, count + segs * side + i) < 1e-4,
            `${id} v wrap s1 i=${i}`,
          );
        }
      }
    }
  });

  test(`${id}: "flip" closes the relief seam across the flip join (and wrap join)`, () => {
    const surface = findSurface(id);
    const segs = 32;
    const side = segs + 1;
    const { basePoint, baseNormal } = sampleSurface(surface, segs);
    const heights = blendedHeights(surface, segs);

    for (const inside of [false, true]) {
      const { positions, doubleCover } = buildReliefPositions(
        basePoint,
        baseNormal,
        heights,
        segs,
        surface.joins,
        inside,
        "flip",
      );
      assert.equal(doubleCover, false);
      for (let j = 0; j < side; j++) {
        const mj = segs - j;
        assert.ok(
          dist(positions, j * side, mj * side + segs) < 1e-4,
          `${id} inside=${inside} flip seam j=${j}`,
        );
      }
      if (surface.joins.v === "wrap") {
        for (let i = 0; i < side; i++) {
          assert.ok(dist(positions, i, segs * side + i) < 1e-4, `${id} v wrap i=${i}`);
        }
      }
    }
  });

  test(`${id}: "one-way" keeps the gap across the flip join`, () => {
    const surface = findSurface(id);
    const segs = 32;
    const side = segs + 1;
    const { basePoint, baseNormal } = sampleSurface(surface, segs);
    const heights = blendedHeights(surface, segs);
    const { positions, doubleCover } = buildReliefPositions(
      basePoint,
      baseNormal,
      heights,
      segs,
      surface.joins,
      false,
      "one-way",
    );
    assert.equal(doubleCover, false);
    const mid = Math.floor(side / 2);
    const gap = dist(positions, mid * side, (segs - mid) * side + segs);
    assert.ok(gap > 0.2, `expected visible gap, got ${gap}`);
  });
}

test("double-cover topology caps open v edges on Möbius and leaves Klein un-capped", () => {
  const segs = 8;
  const mobius = buildReliefTopology(segs, findSurface("mobius").joins, true);
  const klein = buildReliefTopology(segs, findSurface("klein").joins, true);
  const sheetTris = segs * segs * 2 * 2;
  const rimTris = segs * 2 * 2; // top + bottom v=open rims
  assert.equal(mobius.indices.length, (sheetTris + rimTris) * 3);
  assert.equal(klein.indices.length, sheetTris * 3);
});

test("averageSeamNormals aligns normals across the flip seam on the double cover", () => {
  const surface = findSurface("mobius");
  const segs = 16;
  const side = segs + 1;
  const count = side * side;
  const { baseNormal } = sampleSurface(surface, segs);
  const normals = new Float32Array(count * 2 * 3);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const o1 = (count + i) * 3;
    normals[o] = baseNormal[o];
    normals[o + 1] = baseNormal[o + 1];
    normals[o + 2] = baseNormal[o + 2];
    normals[o1] = -baseNormal[o];
    normals[o1 + 1] = -baseNormal[o + 1];
    normals[o1 + 2] = -baseNormal[o + 2];
  }
  averageSeamNormals(normals, segs, surface.joins, true);
  for (let j = 0; j < side; j++) {
    const a = j * side * 3;
    const b = (count + (segs - j) * side + segs) * 3;
    const dot =
      normals[a] * normals[b] + normals[a + 1] * normals[b + 1] + normals[a + 2] * normals[b + 2];
    assert.ok(dot > 0.999, `dot at j=${j} was ${dot}`);
  }
});

test("averageSeamNormals aligns wrap normals on a single sheet (torus)", () => {
  const surface = findSurface("torus");
  const segs = 16;
  const side = segs + 1;
  const normals = new Float32Array(side * side * 3);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const o = (j * side + i) * 3;
      normals[o] = 0;
      normals[o + 1] = j === 0 ? 0.8 : j === segs ? 0.4 : 1;
      normals[o + 2] = j === 0 ? 0.6 : j === segs ? 0.9165 : 0;
    }
  }
  averageSeamNormals(normals, segs, surface.joins, false);
  for (let i = 0; i < side; i++) {
    const a = i * 3;
    const b = (segs * side + i) * 3;
    const dot =
      normals[a] * normals[b] + normals[a + 1] * normals[b + 1] + normals[a + 2] * normals[b + 2];
    assert.ok(dot > 0.999, `v wrap dot at i=${i} was ${dot}`);
  }
});
