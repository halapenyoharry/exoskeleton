import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CanonicalHypergraph } from "../../bundle/types.ts";
import { edgePoint, nearestOn, outline } from "./geometry.ts";
import { buildModel } from "./model.ts";
import { createField } from "./physics.ts";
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

test("geometry: an outline clears its boxes, and the nearest point and edge point land where they should", () => {
  const boxes = [
    { x: 0, y: 0, w: 40, h: 20 },
    { x: 100, y: 10, w: 40, h: 20 },
  ];
  const poly = outline(boxes, 10);
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  assert.ok(Math.min(...xs) <= -30 && Math.max(...xs) >= 130);
  assert.ok(Math.min(...ys) <= -20 && Math.max(...ys) >= 30);
  const q = nearestOn(poly, [50, -200]);
  assert.ok(q[1] < 0 && q[1] > -30);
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

for (const slug of ["exoskeleton-system", "berry-thief", "state-chain"]) {
  test(`${slug}: after settling no two tiles overlap and every name tile is at its blob's outline`, () => {
    const model = buildModel(load(slug), []);
    const field = createField(model, (t) => faceOf(t));
    for (let i = 0; i < 500; i++) field.step();
    let overlaps = 0;
    for (let i = 0; i < field.bodies.length; i++) {
      for (let j = i + 1; j < field.bodies.length; j++) {
        const a = field.bodies[i];
        const b = field.bodies[j];
        const ox = (a.w + b.w) / 2 - Math.abs(a.x - b.x);
        const oy = (a.h + b.h) / 2 - Math.abs(a.y - b.y);
        if (ox > 1 && oy > 1) overlaps++;
      }
    }
    const strays = field.strays();
    let far = 0;
    for (const blob of model.blobs) {
      if (blob.secondary) continue;
      const poly = field.outlines.get(blob.id);
      const c = field.body(blob.containerId);
      if (!poly || !c) continue;
      const q = nearestOn(poly, [c.x, c.y]);
      if (Math.hypot(q[0] - c.x, q[1] - c.y) > Math.max(c.w, c.h)) far++;
    }
    console.log(
      `  ${slug}: ${field.bodies.length} tiles, ${model.blobs.length} blobs, ${model.shared} shared, overlaps ${overlaps}, strays ${strays.length}, names off the outline ${far}`,
    );
    assert.equal(overlaps, 0);
    assert.equal(far, 0);
    for (const b of field.bodies) assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y));
  });
}

test("the same bundle settles the same way twice", () => {
  const run = () => {
    const field = createField(buildModel(load("state-chain"), []), (t) => faceOf(t));
    for (let i = 0; i < 200; i++) field.step();
    return field.bodies.map((b) => [b.id, Math.round(b.x), Math.round(b.y)]);
  };
  assert.deepEqual(run(), run());
});
