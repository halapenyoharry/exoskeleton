import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CanonicalHypergraph } from "../../bundle/types.ts";
import { type Body, createField, type Field } from "./bodies.ts";
import { clearance, corners, edgePoint, type Point } from "./geometry.ts";
import { buildModel } from "./model.ts";
import { faceOf, wrapLabel } from "./tiles.ts";

const load = (slug: string): CanonicalHypergraph =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../fixtures/bundles/${slug}.src-bundle/${slug}.hypergraph.topothink.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );

const tiny: CanonicalHypergraph = {
  nodes: ["app", "left", "right", "a", "b", "c", "lone"].map((id) => ({ id })),
  edges: [
    { id: "e-app", attrs: { "i2t:edge_category": "containment", "i2t:predicate": "contains" } },
    { id: "e-left", attrs: { "i2t:edge_category": "containment", "i2t:predicate": "contains" } },
    { id: "e-right", attrs: { "i2t:edge_category": "containment", "i2t:predicate": "contains" } },
    {
      id: "talks",
      directed: true,
      attrs: { "i2t:edge_category": "interactivity", "i2t:predicate": "talks_to" },
    },
    { id: "trio", attrs: { "i2t:edge_category": "interactivity", "i2t:predicate": "meet" } },
  ],
  incidences: [
    { edge: "e-app", node: "app", role: "container" },
    { edge: "e-app", node: "left", role: "member" },
    { edge: "e-app", node: "right", role: "member" },
    { edge: "e-left", node: "left", role: "container" },
    { edge: "e-left", node: "a", role: "member" },
    { edge: "e-left", node: "b", role: "member" },
    { edge: "e-right", node: "right", role: "container" },
    { edge: "e-right", node: "b", role: "member" },
    { edge: "e-right", node: "c", role: "member" },
    { edge: "talks", node: "a", role: "source" },
    { edge: "talks", node: "lone", role: "target" },
    { edge: "trio", node: "a" },
    { edge: "trio", node: "b" },
    { edge: "trio", node: "c" },
  ],
};

test("the model finds blobs, what is inside them through any depth, and what is shared", () => {
  const m = buildModel(tiny, []);
  const blob = (id: string) => m.blobs.find((b) => b.id === id);
  assert.deepEqual(blob("e-app")?.memberIds, ["left", "right"]);
  assert.deepEqual(
    new Set(blob("e-app")?.insideIds),
    new Set(["left", "right", "a", "b", "c", "relation:trio"]),
  );
  assert.equal(blob("e-app")?.height, 1);
  assert.equal(blob("e-left")?.height, 0);
  assert.equal(m.blobs[0].id, "e-app", "outer blobs come first");
  assert.equal(m.shared, 1, "b is held by left and by right");
  assert.deepEqual(m.tiles.find((t) => t.id === "b")?.heldBy.sort(), ["e-left", "e-right"]);
  assert.deepEqual(m.tiles.find((t) => t.id === "left")?.names, ["e-left"]);
});

test("a relation of two is a line and a relation of three is a tile with a line to each", () => {
  const m = buildModel(tiny, []);
  const talks = m.links.find((l) => l.id === "talks");
  assert.deepEqual(
    [talks?.source, talks?.target, talks?.label, talks?.directed],
    ["a", "lone", "talks_to", true],
  );
  assert.equal(m.tiles.find((t) => t.id === "relation:trio")?.kind, "relation");
  assert.equal(
    m.links.filter((l) => l.source === "relation:trio" || l.target === "relation:trio").length,
    3,
  );
});

test("closing a containment edge leaves its container holding the count, and relations move onto it", () => {
  const m = buildModel(tiny, ["e-left"]);
  assert.equal(
    m.blobs.some((b) => b.id === "e-left"),
    false,
  );
  const left = m.tiles.find((t) => t.id === "left");
  assert.deepEqual([left?.closed, left?.closedCount], [["e-left"], 2]);
  assert.equal(
    m.tiles.some((t) => t.id === "a"),
    false,
  );
  assert.equal(
    m.tiles.some((t) => t.id === "b"),
    false,
    "b folds into the first closed container that holds it",
  );
  const talks = m.links.find((l) => l.id === "talks");
  assert.equal(talks?.source, "left");
  assert.deepEqual(buildModel(tiny, []).allEdgeIds, ["e-app", "e-left", "e-right"]);
});

test("a containment loop does not hang the model", () => {
  const loop: CanonicalHypergraph = {
    nodes: [{ id: "x" }, { id: "y" }],
    edges: [
      { id: "xy", attrs: { "i2t:edge_category": "containment" } },
      { id: "yx", attrs: { "i2t:edge_category": "containment" } },
    ],
    incidences: [
      { edge: "xy", node: "x", role: "container" },
      { edge: "xy", node: "y", role: "member" },
      { edge: "yx", node: "y", role: "container" },
      { edge: "yx", node: "x", role: "member" },
    ],
  };
  assert.equal(buildModel(loop, []).blobs.length, 2);
});

test("geometry: two shapes that touch are told the shortest way apart, and an edge point lands on the edge", () => {
  const a = corners({ x: 0, y: 0, w: 40, h: 20 });
  const b = corners({ x: 35, y: 2, w: 40, h: 20 });
  assert.deepEqual(clearance(a, b, 0), [5, 0]);
  assert.equal(clearance(a, corners({ x: 60, y: 0, w: 40, h: 20 }), 0), null);
  assert.deepEqual(edgePoint({ x: 0, y: 0, w: 40, h: 20 }, [100, 0]), [20, 0]);
  assert.deepEqual(edgePoint({ x: 0, y: 0, w: 40, h: 20 }, [0, -50]), [0, -10]);
});

test("labels wrap to a few short lines", () => {
  assert.deepEqual(wrapLabel("The Operator"), ["The Operator"]);
  assert.equal(
    wrapLabel("one two three four five six seven eight nine ten eleven twelve thirteen").length,
    3,
  );
  assert.ok(
    wrapLabel(
      "one two three four five six seven eight nine ten eleven twelve thirteen",
    )[2].endsWith("…"),
  );
});

const overlapping = (bodies: Body[]) => {
  let n = 0;
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      const ox = (a.w + b.w) / 2 - Math.abs(a.x - b.x);
      const oy = (a.h + b.h) / 2 - Math.abs(a.y - b.y);
      if (ox > 1 && oy > 1) n++;
    }
  }
  return n;
};
const where = (f: Field) => new Map<string, Point>(f.bodies.map((b) => [b.id, [b.x, b.y]]));
const quiet = (f: Field) => {
  let n = 0;
  while (f.step() > 0.05 && n < 400) n++;
  return n;
};
const face = (t: Parameters<typeof faceOf>[0]) => faceOf(t);

for (const slug of ["exoskeleton-system", "berry-thief", "state-chain"]) {
  test(`${slug}: no tile overlaps another, and containers overlap only where they share`, () => {
    const model = buildModel(load(slug), []);
    const t0 = performance.now();
    const f = createField(model, face);
    const ms = Math.round(performance.now() - t0);
    const steps = quiet(f);
    console.log(
      `  ${slug}: ${f.bodies.length} tiles, ${f.groups.length} containers, laid out in ${ms} ms, ${steps} more steps to rest, tiles overlapping ${overlapping(f.bodies)}, false overlaps ${JSON.stringify(f.crossings())}`,
    );
    assert.equal(overlapping(f.bodies), 0);
    assert.deepEqual(f.crossings(), []);
    assert.ok(steps < 400, "it comes to rest");
  });

  test(`${slug}: moving a container moves all it holds together, and the rest makes room`, () => {
    const f = createField(buildModel(load(slug), []), face);
    quiet(f);
    const g = f.groups[f.groups.length - 1];
    const before = where(f);
    f.grab(g.id);
    for (let i = 0; i < 40; i++) {
      f.dragBy(9, 4);
      f.step();
    }
    f.letGo();
    quiet(f);
    const inside = [...f.carriedBy(g.id)];
    assert.ok(inside.length > 1);
    // Once let go it may give way a little; what it holds keeps its arrangement.
    const moves = inside.map((id) => {
      const b = f.body(id);
      const was = before.get(id);
      return b && was ? [b.x - was[0], b.y - was[1]] : [0, 0];
    });
    for (const m of moves) {
      assert.ok(Math.hypot(m[0] - moves[0][0], m[1] - moves[0][1]) < 12, `${slug} ${g.id}`);
    }
    assert.ok(Math.hypot(moves[0][0], moves[0][1]) > 200);
    assert.equal(overlapping(f.bodies), 0);
    assert.deepEqual(f.crossings(), []);
  });

  test(`${slug}: whatever is dragged, and however far, nothing is flung away`, () => {
    const f = createField(buildModel(load(slug), []), face);
    quiet(f);
    const things = [
      ...f.groups.map((g) => g.id),
      ...f.bodies.filter((b) => b.tile.heldBy.length > 0).map((b) => b.id),
    ];
    for (const id of things) {
      const reach = () => Math.max(...f.bodies.map((b) => Math.hypot(b.x, b.y)));
      const before = reach();
      f.grab(id);
      for (let i = 0; i < 30; i++) {
        f.dragBy(i < 15 ? -20 : 20, i < 15 ? 12 : -12);
        f.step();
      }
      f.letGo();
      assert.ok(quiet(f) < 400, `${id} does not come to rest`);
      assert.ok(
        reach() < before + 500,
        `dragging ${id} threw something from ${before} to ${reach()}`,
      );
      assert.deepEqual(f.crossings(), [], id);
      assert.equal(overlapping(f.bodies), 0, id);
    }
  });

  test(`${slug}: closing a container moves nothing else, and opening it puts everything back`, () => {
    const doc = load(slug);
    const open = createField(buildModel(doc, []), face);
    quiet(open);
    const start = where(open);
    const g = open.groups[open.groups.length - 1];
    const closed = createField(buildModel(doc, g.edgeIds), face, start);
    quiet(closed);
    const names = new Set(open.groups.map((x) => x.id));
    for (const b of closed.bodies) {
      const was = start.get(b.id);
      if (!was || names.has(b.id)) continue; // an outer container's name follows its shape
      assert.ok(Math.hypot(b.x - was[0], b.y - was[1]) < 1, `${b.id} moved on close`);
    }
    const again = createField(buildModel(doc, []), face, where(closed), open.offsets());
    quiet(again);
    for (const b of again.bodies) {
      const was = start.get(b.id);
      assert.ok(was && Math.hypot(b.x - was[0], b.y - was[1]) < 2, `${b.id} did not come back`);
    }
  });
}

test("closing everything and opening it again puts everything back", () => {
  for (const slug of ["exoskeleton-system", "berry-thief", "state-chain"]) {
    const doc = load(slug);
    const model = buildModel(doc, []);
    const open = createField(model, face);
    quiet(open);
    const start = where(open);
    const closed = createField(buildModel(doc, model.allEdgeIds), face, start);
    quiet(closed);
    const again = createField(model, face, where(closed), open.offsets());
    quiet(again);
    for (const b of again.bodies) {
      const was = start.get(b.id);
      const d = was ? Math.hypot(b.x - was[0], b.y - was[1]) : 0;
      assert.ok(d < 12, `${slug}: ${b.id} came back ${Math.round(d)} away`);
    }
  }
});

test("the same bundle is laid out the same way twice", () => {
  const run = () => [...where(createField(buildModel(load("berry-thief"), []), face))];
  assert.deepEqual(run(), run());
});
