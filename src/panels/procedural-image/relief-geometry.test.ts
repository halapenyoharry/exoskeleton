import assert from "node:assert/strict";
import { test } from "node:test";
import { blendJoins } from "./joins-blend.ts";
import {
  averageSeamNormals,
  buildReliefPositions,
  buildReliefTopology,
  compressStandingHeight,
  hasFlipJoin,
  partHeightCap,
  partPlacements,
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

test("second-lap frames on Möbius and Klein match (u, 1 - v) with continued normal", () => {
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vecDist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  for (const id of ["mobius", "klein"] as const) {
    const surface = findSurface(id);
    for (const u of [0, 0.12, 0.37, 0.68, 1]) {
      for (const v of [0, 0.15, 0.5, 0.85, 1]) {
        const lap2 = frameAt(surface, u + 1, v);
        const mirrored = frameAt(surface, u, 1 - v);
        assert.ok(vecDist(lap2.at, mirrored.at) < 1e-6, `${id} pos at ${u},${v}`);
        assert.ok(dot(lap2.normal, mirrored.normal) < -0.9999, `${id} normal at ${u},${v}`);
        assert.ok(dot(lap2.along, mirrored.along) > 0.9999, `${id} along at ${u},${v}`);
        assert.ok(dot(lap2.across, mirrored.across) < -0.9999, `${id} across at ${u},${v}`);
      }
    }
    // End of lap 2 returns smoothly to start of lap 1.
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      const lap2End = frameAt(surface, 2, v);
      const lap1Start = frameAt(surface, 0, v);
      assert.ok(vecDist(lap2End.at, lap1Start.at) < 1e-6, `${id} seam pos at v=${v}`);
      assert.ok(dot(lap2End.normal, lap1Start.normal) > 0.9999, `${id} seam normal at v=${v}`);
    }
  }
});

test("partPlacements matches buildReliefPositions for both, flip, and one-way with inside", () => {
  const segs = 16;
  const side = segs + 1;
  const count = side * side;
  const placePos = (
    surface: Surface,
    u: number,
    v: number,
    h: Float32Array,
    mode: "both" | "flip" | "one-way",
    inside: boolean,
  ) => {
    const rawAt = (hu: number, hv: number) =>
      h[Math.round(hv * segs) * side + Math.round(hu * segs)];
    return partPlacements(u, v, surface.joins, mode, inside).map((pl) => {
      const f = frameAt(surface, pl.frameU, pl.frameV);
      const n = pl.flip ? [-f.normal[0], -f.normal[1], -f.normal[2]] : f.normal;
      const raw = rawAt(pl.heightU, pl.heightV);
      const lift = pl.absSignedHeight ? Math.abs(raw * reliefSign(u, v, surface.joins)) : raw;
      return [f.at[0] + n[0] * lift, f.at[1] + n[1] * lift, f.at[2] + n[2] * lift] as const;
    });
  };
  const vertexPos = (positions: Float32Array, idx: number) =>
    [positions[idx * 3], positions[idx * 3 + 1], positions[idx * 3 + 2]] as const;
  const d3 = (a: readonly number[], b: readonly number[]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  for (const id of ["mobius", "klein"] as const) {
    const surface = findSurface(id);
    const { basePoint, baseNormal } = sampleSurface(surface, segs);
    const heights = blendedHeights(surface, segs);
    const i = 12; // u = 0.75 where reliefSign < 0
    const j = 4; // v = 0.25 (distinct from 1 - v = 0.75)
    const u = i / segs;
    const v = j / segs;
    const idx = j * side + i;
    const mIdx = (segs - j) * side + i;

    for (const inside of [false, true]) {
      const both = buildReliefPositions(
        basePoint,
        baseNormal,
        heights,
        segs,
        surface.joins,
        inside,
        "both",
      );
      const bothParts = placePos(surface, u, v, heights, "both", inside);
      assert.equal(bothParts.length, 2);
      assert.ok(d3(bothParts[0], vertexPos(both.positions, idx)) < 1e-5, `${id} both lap1`);
      assert.ok(
        d3(bothParts[1], vertexPos(both.positions, count + mIdx)) < 1e-5,
        `${id} both lap2`,
      );

      const flip = buildReliefPositions(
        basePoint,
        baseNormal,
        heights,
        segs,
        surface.joins,
        inside,
        "flip",
      );
      const flipParts = placePos(surface, u, v, heights, "flip", inside);
      assert.equal(flipParts.length, 1);
      assert.ok(d3(flipParts[0], vertexPos(flip.positions, idx)) < 1e-5, `${id} flip`);

      const oneWay = buildReliefPositions(
        basePoint,
        baseNormal,
        heights,
        segs,
        surface.joins,
        inside,
        "one-way",
      );
      const oneWayParts = placePos(surface, u, v, heights, "one-way", inside);
      assert.equal(oneWayParts.length, 1);
      assert.ok(d3(oneWayParts[0], vertexPos(oneWay.positions, idx)) < 1e-5, `${id} one-way`);
    }
  }

  // v-flip join mirrors u on lap 2 and flips v + 1.
  const vFlip = partPlacements(0.2, 0.3, { u: "open", v: "flip" }, "both", false);
  assert.equal(vFlip.length, 2);
  assert.equal(vFlip[1].frameU, 0.2);
  assert.equal(vFlip[1].frameV, 1.3);
  assert.ok(Math.abs(vFlip[1].heightU - 0.8) < 1e-12);
  assert.equal(vFlip[1].heightV, 0.3);
});

test("height compression is inactive on plane and smoothly bounds curved surfaces while keeping stacks flush", () => {
  const plane = findSurface("plane");
  const planeFrame = frameAt(plane, 0.5, 0.5);
  const planeCap = partHeightCap(planeFrame.stretchU, planeFrame.stretchV, plane.joins);
  assert.equal(planeCap, Number.POSITIVE_INFINITY);
  assert.equal(compressStandingHeight(0.35, planeCap), 0.35);
  assert.equal(compressStandingHeight(12.5, planeCap), 12.5);

  const klein = findSurface("klein");
  let minKleinCap = Number.POSITIVE_INFINITY;
  for (let j = 0; j <= 16; j++) {
    for (let i = 0; i <= 16; i++) {
      const f = frameAt(klein, i / 16, j / 16);
      const cap = partHeightCap(f.stretchU, f.stretchV, klein.joins);
      assert.ok(Number.isFinite(cap) && cap > 0);
      minKleinCap = Math.min(minKleinCap, cap);
      // Tall parts stay strictly below cap, short parts nearly unchanged.
      assert.ok(compressStandingHeight(5, cap) < cap);
      assert.ok(compressStandingHeight(5, cap) > cap * 0.99);
      assert.ok(compressStandingHeight(0.05, cap) / 0.05 > 0.99);
    }
  }
  assert.ok(minKleinCap < 0.5, `expected tight Klein pinch cap, got ${minKleinCap}`);

  // Monotone compression keeps stacked prims flush: top(A) === bot(B).
  const cap = 0.6;
  const aTop = compressStandingHeight(0.4, cap);
  const bBot = compressStandingHeight(0.4, cap);
  const bTop = compressStandingHeight(1.2, cap);
  assert.equal(aTop, bBot);
  assert.ok(bTop > bBot);
});
