import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { folderToBundle } from "../../bundle/folder-bundle.ts";
import type { CanonicalHypergraph } from "../../bundle/types.ts";
import { type Body, createField, type Field, type Start } from "./bodies.ts";
import { clearance, corners, edgePoint } from "./geometry.ts";
import { buildModel, type ContainmentModel, FILE_ID } from "./model.ts";
import { packInto, packToAspect } from "./pack.ts";
import { faceOf, nameFace, nameSize, SMALLEST, TILE, wrapLabel } from "./tiles.ts";

const SAMPLES = ["exoskeleton-system", "berry-thief", "state-chain"];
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

const contains = (id: string, container: string, ...members: string[]) => ({
  edge: { id, attrs: { "i2t:edge_category": "containment", "i2t:predicate": "contains" } },
  incidences: [
    { edge: id, node: container, role: "container" },
    ...members.map((node) => ({ edge: id, node, role: "member" })),
  ],
});
const graph = (nodes: string[], ...held: ReturnType<typeof contains>[]): CanonicalHypergraph => ({
  nodes: nodes.map((id) => ({ id })),
  edges: held.map((h) => h.edge),
  incidences: held.flatMap((h) => h.incidences),
});

const fieldOf = (model: ContainmentModel, start?: Start) => {
  const label = new Map(model.containers.map((c) => [c.id, c.label]));
  return createField(
    model,
    (id, container) =>
      container ? nameSize(label.get(id) ?? id, id !== model.fileId) : { w: TILE, h: TILE },
    start,
  );
};
const quiet = (f: Field) => {
  let n = 0;
  while (f.step() > 0.05 && n < 400) n++;
  return n;
};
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

test("the file is the outside of everything, whoever says they hold it", () => {
  const m = buildModel(load("berry-thief"), "Berry Thief", []);
  assert.equal(m.fileId, "source-text", "the node that is the chapter stands for the file");
  assert.equal(m.containers[0].id, m.fileId);
  assert.equal(m.containers[0].insideIds.length, m.things.length);
  assert.ok(m.containers[0].memberIds.includes("scene-1"));
  assert.ok(m.containers[0].memberIds.includes("attic"), "a loose thing is in the file");
  // The narrator frames the chapter; in a picture of the chapter it is in it.
  assert.ok(m.containers[0].memberIds.includes("narrator"));
  assert.ok(!m.containers.some((c) => c.id === "narrator"));
});

test("a graph with no node for the file gets the bundle's own name round it", () => {
  const m = buildModel(load("state-chain"), "State chain", []);
  assert.deepEqual([m.fileId, m.containers[0].label], [FILE_ID, "State chain"]);
  assert.deepEqual(m.containers[0].memberIds.length, 3);
});

test("containers nest, and a thing can be in two", () => {
  const doc = graph(
    ["app", "left", "right", "a", "b", "c", "lone"],
    contains("e1", "app", "left", "right"),
    contains("e2", "left", "a", "b"),
    contains("e3", "right", "b", "c"),
  );
  const m = buildModel(doc, "T", []);
  assert.deepEqual(m.containers[0].memberIds.sort(), ["app", "lone"]);
  assert.deepEqual(new Set(m.containers[1].insideIds), new Set(["left", "right", "a", "b", "c"]));
  assert.equal(m.shared, 1);
  const closed = buildModel(doc, "T", ["e2"]);
  const left = closed.things.find((t) => t.id === "left");
  assert.deepEqual([left?.closed, left?.closedCount], [["e2"], 2]);
  assert.ok(!closed.things.some((t) => t.id === "a"));
});

test("two containers that hold each other do not hang it", () => {
  const m = buildModel(
    graph(["x", "y"], contains("xy", "x", "y"), contains("yx", "y", "x")),
    "T",
    [],
  );
  assert.equal(m.containers.length, 3);
  fieldOf(m);
});

test("packing: equal squares are rows, and the shape follows the pane", () => {
  const squares = Array.from({ length: 12 }, () => ({ w: 10, h: 10 }));
  const p = packInto(squares, 40);
  assert.deepEqual([p.w, p.h], [40, 30]);
  assert.deepEqual(p.at[5], [10, 10]);
  assert.ok(packToAspect(squares, 3).w > packToAspect(squares, 0.5).w);
});

test("geometry: the shortest way apart, and where a line meets a tile", () => {
  const a = corners({ x: 0, y: 0, w: 40, h: 20 });
  assert.deepEqual(clearance(a, corners({ x: 35, y: 2, w: 40, h: 20 }), 0), [5, 0]);
  assert.equal(clearance(a, corners({ x: 60, y: 0, w: 40, h: 20 }), 0), null);
  assert.deepEqual(edgePoint({ x: 0, y: 0, w: 40, h: 20 }, [100, 0]), [20, 0]);
});

test("labels wrap to a few short lines", () => {
  assert.deepEqual(wrapLabel("The Operator"), ["The Operator"]);
  assert.ok(wrapLabel("one two three four five six seven eight nine ten eleven")[2].endsWith("…"));
});

test("type is never smaller than can be read, stays in its tile, and says more with more room", () => {
  const said =
    "Eli digs up an agarita with its roots, wraps it, and rides home with it in the trailer.";
  for (const label of [
    "Eli",
    "home automation routines",
    "the landlords' garden",
    "METADATA_CAPABILITIES.md",
  ]) {
    let words = 0;
    for (const across of [30, 38, 60, 90, 140, 260, 600]) {
      const f = faceOf(label, said, across);
      assert.ok(f.size >= SMALLEST && f.size <= 16);
      assert.ok(f.label.length > 0, `${label} says something at ${across}`);
      for (const l of f.label) assert.ok(l.length * f.size * 0.6 <= across, `${l} at ${across}`);
      for (const l of f.about) assert.ok(l.length * f.aboutSize * 0.6 <= across);
      assert.ok((f.label.length * f.size + f.about.length * f.aboutSize) * 1.22 <= across);
      const now = f.about.join(" ").length;
      assert.ok(now >= words, "more room, more said");
      words = now;
    }
  }
  assert.deepEqual(faceOf("home automation routines", "", 112).label, [
    "home",
    "automation",
    "routines",
  ]);
});

test("a container's name is cut to the container and stays readable", () => {
  const far = nameFace("Avatar: The Last Airbender", 60, 0.3, true);
  assert.ok(far.size >= 10 && far.text.endsWith("…"));
  assert.equal(
    nameFace("Avatar: The Last Airbender", 400, 1.5, true).text,
    "Avatar: The Last Airbender",
  );
});

for (const slug of SAMPLES) {
  test(`${slug}: fills its frame, nothing overlaps, and containers cross only where they share`, () => {
    const f = fieldOf(buildModel(load(slug), slug, []));
    assert.equal(quiet(f), 0, "it is at rest from the start");
    assert.equal(overlapping(f.bodies), 0);
    assert.deepEqual(f.crossings(), []);
    const [x0, y0, x1, y1] = f.extent();
    const tiles = f.bodies.filter((b) => b.w === TILE).length;
    const filled = (tiles * TILE * TILE) / ((x1 - x0) * (y1 - y0));
    console.log(`  ${slug}: ${Math.round(filled * 100)}% of the file's area is things`);
    assert.ok(filled > 0.3);
  });

  test(`${slug}: whatever is dragged, what it holds keeps its arrangement and nothing is flung`, () => {
    const model = buildModel(load(slug), slug, []);
    const f = fieldOf(model);
    for (const c of model.containers.slice(1)) {
      const before = f.places();
      f.grab(c.id);
      for (let i = 0; i < 30; i++) {
        f.dragBy(-12, 7);
        f.step();
      }
      const moves = c.insideIds.map((id) => {
        const b = f.places().get(id);
        const was = before.get(id);
        return b && was ? [b[0] - was[0], b[1] - was[1]] : [0, 0];
      });
      for (const m of moves) {
        assert.ok(Math.hypot(m[0] - moves[0][0], m[1] - moves[0][1]) < 1, `${c.id} came apart`);
      }
      f.letGo();
      assert.ok(quiet(f) < 400, `${c.id} does not come to rest`);
      assert.deepEqual(f.crossings(), [], c.id);
      assert.equal(overlapping(f.bodies), 0, c.id);
      for (const [id, p] of f.places()) {
        const was = before.get(id) ?? p;
        assert.ok(Math.hypot(p[0] - was[0], p[1] - was[1]) < 1500, `${id} was flung`);
      }
    }
  });

  test(`${slug}: closing moves nothing else, and opening puts everything back`, () => {
    const doc = load(slug);
    const model = buildModel(doc, slug, []);
    const open = fieldOf(model);
    const start = open.places();
    const smallest = model.containers[model.containers.length - 1];
    for (const ids of [smallest.edgeIds, model.closable]) {
      const shut = fieldOf(buildModel(doc, slug, ids), { seed: start, remembered: open.offsets() });
      quiet(shut);
      // as the panel does: an unmoved container opens where it was
      const seed = shut.places();
      for (const c of model.containers) seed.set(c.id, start.get(c.id) ?? [0, 0]);
      const again = fieldOf(model, { seed, remembered: open.offsets() });
      quiet(again);
      for (const [id, p] of again.places()) {
        const was = start.get(id) ?? [0, 0];
        const d = Math.hypot(p[0] - was[0], p[1] - was[1]);
        assert.ok(d < 14, `${id} came back ${Math.round(d)} away`);
      }
    }
  });
}

test("a folder of five hundred pictures packs quickly", () => {
  const paths = Array.from({ length: 500 }, (_, i) => `${i % 5 ? `day ${i % 5}/` : ""}${i}.jpg`);
  const b = folderToBundle(paths, "Trip", { readText: async () => null });
  const m = buildModel(b.hypergraph, b.title, []);
  assert.deepEqual([m.containers[0].label, m.containers.length], ["Trip", 5]);
  const t = performance.now();
  const f = fieldOf(m);
  const ms = performance.now() - t;
  console.log(`  500 pictures packed in ${Math.round(ms)} ms`);
  assert.ok(ms < 3000);
  assert.equal(overlapping(f.bodies), 0);
});
