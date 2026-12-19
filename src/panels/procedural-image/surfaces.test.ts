import assert from "node:assert/strict";
import { test } from "node:test";
import { clear, makeGrid, neighbourTable, population, RULES, SHAPES, stamp, step } from "./life.ts";
import { cellAt, findSurface, frameAt, surfaces } from "./surfaces.ts";

const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) < tol;

test("every surface has its own id and gives finite points and unit directions", () => {
  assert.equal(new Set(surfaces.map((s) => s.id)).size, surfaces.length);
  for (const s of surfaces) {
    for (const [u, v] of [
      [0, 0],
      [0.5, 0.5],
      [1, 1],
      [0.25, 0.9],
      [0.99, 0.01],
    ]) {
      const f = frameAt(s, u, v);
      for (const vec of [f.at, f.along, f.normal, f.across]) {
        for (const x of vec) assert.ok(Number.isFinite(x), `${s.id} at ${u},${v}`);
      }
      assert.ok(near(Math.hypot(...f.normal), 1), `${s.id} normal is unit`);
      assert.ok(near(Math.hypot(...f.along), 1), `${s.id} along is unit`);
    }
  }
});

test("each surface's points agree with the joining rule it declares", () => {
  for (const s of surfaces) {
    for (const t of [0.1, 0.37, 0.8]) {
      const same = (a: number[], b: number[]) => a.every((x, i) => near(x, b[i], 1e-6));
      if (s.joins.u === "wrap") assert.ok(same(s.point(0, t), s.point(1, t)), `${s.id} u wrap`);
      if (s.joins.u === "flip") assert.ok(same(s.point(0, t), s.point(1, 1 - t)), `${s.id} u flip`);
      if (s.joins.v === "wrap") assert.ok(same(s.point(t, 0), s.point(t, 1)), `${s.id} v wrap`);
      if (s.joins.u === "open") assert.ok(!same(s.point(0, t), s.point(1, t)), `${s.id} u open`);
    }
  }
});

test("the plane's normal points up and its frame is right-handed", () => {
  const f = frameAt(findSurface("plane"), 0.3, 0.6);
  assert.ok(near(f.normal[1], 1));
  assert.ok(near(f.along[0], 1));
  assert.ok(near(f.across[2], 1));
  assert.ok(near(f.stretchU, 12) && near(f.stretchV, 12));
});

test("cellAt follows open, wrap and flip", () => {
  const open = { u: "open", v: "open" } as const;
  const torus = { u: "wrap", v: "wrap" } as const;
  const mobius = { u: "flip", v: "open" } as const;
  assert.equal(cellAt(-1, 2, 10, 6, open), -1);
  assert.equal(cellAt(10, 2, 10, 6, torus), 2 * 10 + 0);
  assert.equal(cellAt(3, -1, 10, 6, torus), 5 * 10 + 3);
  // off the right end of a Möbius strip: back at the left, on the mirrored row
  assert.equal(cellAt(10, 1, 10, 6, mobius), 4 * 10 + 0);
  assert.equal(cellAt(-1, 0, 10, 6, mobius), 5 * 10 + 9);
  assert.equal(cellAt(4, 6, 10, 6, mobius), -1);
});

function run(joinsOf: string, cols: number, rows: number, steps: number) {
  const joins = findSurface(joinsOf).joins;
  const grid = makeGrid(cols, rows);
  clear(grid);
  stamp(grid, SHAPES.glider.cells, 2, 2, joins);
  const table = neighbourTable(cols, rows, joins);
  for (let i = 0; i < steps; i++) step(grid, table, RULES.life.rule);
  return grid;
}

test("life: a glider leaves the plane, and goes round the torus for good", () => {
  assert.equal(population(run("torus", 12, 12, 400)), 5);
  assert.ok(population(run("plane", 12, 12, 400)) !== 5);
});

test("life: a glider on the torus is back where it started after one full lap", () => {
  const joins = findSurface("torus").joins;
  const grid = makeGrid(12, 12);
  stamp(grid, SHAPES.glider.cells, 2, 2, joins);
  const start = Array.from(grid.cells);
  const table = neighbourTable(12, 12, joins);
  // a glider moves one cell diagonally every 4 steps; 12 cells is 48 steps
  for (let i = 0; i < 48; i++) step(grid, table, RULES.life.rule);
  assert.deepEqual(Array.from(grid.cells), start);
});

test("life: on a flip join a cell's neighbours across the seam are on the mirrored row", () => {
  const joins = findSurface("mobius").joins;
  const cols = 10;
  const rows = 6;
  const table = neighbourTable(cols, rows, joins);
  const right = 1 * cols + (cols - 1); // last column, row 1
  const seen = Array.from(table.slice(right * 8, right * 8 + 8));
  // its right-hand neighbours are column 0 of rows 5, 4 and 3 (mirror of rows 0, 1, 2)
  for (const row of [5, 4, 3]) assert.ok(seen.includes(row * cols), `row ${row}`);
});

test("the sphere and the cylinder point their normals outward, so parts stand on the outside", () => {
  for (const id of ["sphere", "cylinder"]) {
    const surface = findSurface(id);
    for (const [u, v] of [
      [0.1, 0.3],
      [0.6, 0.5],
      [0.85, 0.7],
    ]) {
      const f = frameAt(surface, u, v);
      // distance from the centre (sphere) or from the axis (cylinder)
      const far = (p: number[]) =>
        id === "sphere" ? Math.hypot(p[0], p[1], p[2]) : Math.hypot(p[0], p[2]);
      const stepped = f.at.map((c, k) => c + f.normal[k] * 0.2);
      assert.ok(far(stepped) > far(f.at), `${id} at ${u},${v}`);
    }
  }
});
