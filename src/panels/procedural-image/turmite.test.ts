import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addAntAt,
  makeField,
  parseRule,
  placeAnts,
  replayTurmiteField,
  stepAnt,
  stepField,
  TURMITE_MAX_REPLAY_STEPS,
} from "./turmite.ts";

test("parseRule cleans invalid characters, clamps length, and falls back to RL", () => {
  assert.equal(parseRule("rl"), "RL");
  assert.equal(parseRule(" l r - n x u 9 "), "LRNU");
  assert.equal(parseRule("R"), "RL");
  assert.equal(parseRule(""), "RL");
  assert.equal(parseRule("12345"), "RL");
  assert.equal(parseRule("RLRLRLRLRLRLRLRLRLRL").length, 16);
});

test("RL on a blank wrap field returns to start after 4 steps with 4 coloured cells", () => {
  const field = makeField(16, 16);
  const ant = { i: 8, j: 8, dir: 0 as const, mirrored: false };
  field.ants = [ant];
  const joins = { u: "wrap" as const, v: "wrap" as const };
  for (let k = 0; k < 4; k++) stepAnt(field, ant, "RL", joins);
  assert.equal(ant.i, 8);
  assert.equal(ant.j, 8);
  assert.equal(ant.dir, 0);
  let coloured = 0;
  for (let k = 0; k < field.cells.length; k++) if (field.cells[k] !== 0) coloured++;
  assert.equal(coloured, 4);
});

test("open edge turns the walker around and keeps it inside the grid", () => {
  const field = makeField(8, 8);
  const ant = { i: 0, j: 4, dir: 2 as const, mirrored: false };
  // cell 0 + R turns dir 2 (down) -> 3 (left), stepping off u=0 open edge
  stepAnt(field, ant, "RL", { u: "open", v: "open" });
  assert.equal(ant.i, 0);
  assert.equal(ant.j, 4);
  assert.equal(ant.dir, 1); // turned around from left (3) to right (1)
});

test("crossing a flip join toggles mirrored and reverses future turns", () => {
  const field = makeField(8, 8);
  const ant = { i: 0, j: 2, dir: 2 as const, mirrored: false };
  stepAnt(field, ant, "RL", { u: "flip", v: "open" });
  assert.equal(ant.i, 7);
  assert.equal(ant.j, 5);
  assert.equal(ant.mirrored, true);

  // Next cell is 0 ("R"), but mirrored flips R -> L (-1): dir 3 -> 2
  const antBefore = ant.dir;
  stepAnt(field, ant, "RL", { u: "flip", v: "open" });
  assert.equal(ant.dir, (antBefore + 3) % 4);
});

test("classic RL builds a road and leaves a 40-cell box within 11,000 steps deterministically", () => {
  const run = () => {
    const field = makeField(128, 128);
    placeAnts(field, 1);
    stepField(field, "RL", { u: "wrap", v: "wrap" }, 11000);
    return field;
  };
  const a = run();
  const b = run();
  assert.equal(a.ants[0].i, b.ants[0].i);
  assert.equal(a.ants[0].j, b.ants[0].j);
  assert.deepEqual(a.cells, b.cells);

  let maxDist = 0;
  for (let j = 0; j < a.rows; j++) {
    for (let i = 0; i < a.cols; i++) {
      if (a.cells[j * a.cols + i] !== 0) {
        const d = Math.max(Math.abs(i - 64), Math.abs(j - 64));
        if (d > maxDist) maxDist = d;
      }
    }
  }
  assert.ok(maxDist > 20, `Expected ant road to leave 40-cell box around start, got ${maxDist}`);
});

test("replayTurmiteField reproduces exact grid including mid-run added walker and respects cap", () => {
  const joins = { u: "flip" as const, v: "open" as const };
  const orig = makeField(48, 32);
  placeAnts(orig, 1);
  stepField(orig, "RLR", joins, 150);
  addAntAt(orig, 12, 10);
  stepField(orig, "RLR", joins, 220);

  const replayed = makeField(48, 32);
  const res = replayTurmiteField(replayed, "RLR", joins, orig.starts, orig.steps);
  assert.deepEqual(res, { replayed: 370, capped: false });
  assert.equal(replayed.steps, orig.steps);
  assert.deepEqual(replayed.cells, orig.cells);
  assert.deepEqual(replayed.ants, orig.ants);

  const capped = makeField(48, 32);
  const cappedRes = replayTurmiteField(
    capped,
    "RLR",
    joins,
    orig.starts,
    TURMITE_MAX_REPLAY_STEPS + 1,
  );
  assert.equal(cappedRes.capped, true);
  assert.equal(capped.steps, 0);
});
