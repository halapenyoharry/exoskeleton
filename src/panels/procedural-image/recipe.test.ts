import assert from "node:assert/strict";
import { test } from "node:test";
import { conform } from "./generator.ts";
import { findPattern, patternDefaults, patterns } from "./patterns.ts";
import { defaultRecipe, fromHypergraph, newLayer, tidy, toHypergraph } from "./recipe.ts";

test("every pattern has its own id, a way to be applied, and dials with their own ids", () => {
  assert.equal(new Set(patterns.map((p) => p.id)).size, patterns.length);
  for (const p of patterns) {
    assert.ok(p.title && p.summary && p.applies.length > 0, p.id);
    const ids = p.dials.map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length, `${p.id} repeats a dial id`);
  }
});

test("every dial's default is a value the dial itself allows", () => {
  for (const p of patterns) {
    const defaults = patternDefaults(p);
    for (const dial of p.dials) {
      if (dial.type === "trigger") {
        assert.equal(dial.id in defaults, false);
        continue;
      }
      assert.deepEqual(conform(dial, dial.default), dial.default, `${p.id}.${dial.id}`);
    }
  }
});

test("greebles are parts; pictures can be colour or height; the shaders are colour only", () => {
  assert.deepEqual(findPattern("greeble-fill").applies, ["parts"]);
  assert.deepEqual(findPattern("life").applies, ["colour", "height"]);
  assert.deepEqual(findPattern("turmite").applies, ["colour", "height"]);
  assert.deepEqual(findPattern("fractals").applies, ["colour", "height"]);
  assert.deepEqual(findPattern("growth").applies, ["colour", "height"]);
  assert.deepEqual(findPattern("manifold-shaders").applies, ["colour"]);
});

function sample() {
  const recipe = defaultRecipe();
  recipe.surface = "mobius";
  recipe.turning = true;
  recipe.speed = 0.5;
  const life = newLayer("life", "height");
  life.amount = 60;
  life.values.rule = "highlife";
  const shader = newLayer("manifold-shaders");
  shader.on = false;
  recipe.layers = [shader, life, ...recipe.layers];
  return recipe;
}

test("a recipe survives being saved as a hypergraph and read back", () => {
  const recipe = sample();
  const text = JSON.stringify(toHypergraph(recipe));
  assert.deepEqual(fromHypergraph(JSON.parse(text)), recipe);

  for (const mode of ["both", "flip", "one-way"] as const) {
    const r = { ...sample(), oneSidedRelief: mode };
    const g = toHypergraph(r);
    const surfaceNode = g.nodes.find((n) => n.attrs["pi:kind"] === "surface");
    assert.equal(surfaceNode?.attrs["pi:one_sided_relief"], mode);
    assert.deepEqual(fromHypergraph(JSON.parse(JSON.stringify(g))), r);
  }
});

test("older recipes lacking pi:one_sided_relief default to both faces", () => {
  const recipe = sample();
  const g = toHypergraph(recipe);
  const surfaceNode = g.nodes.find((n) => n.attrs["pi:kind"] === "surface");
  assert.ok(surfaceNode);
  delete surfaceNode.attrs["pi:one_sided_relief"];
  const loaded = fromHypergraph(JSON.parse(JSON.stringify(g)));
  assert.equal(loaded.oneSidedRelief, "both");
});

test("the saved hypergraph is well formed: ids are unique and every incidence points at something", () => {
  const g = toHypergraph(sample());
  const nodeIds = new Set(g.nodes.map((n) => n.id));
  const edgeIds = new Set(g.edges.map((e) => e.id));
  assert.equal(nodeIds.size, g.nodes.length);
  assert.equal(edgeIds.size, g.edges.length);
  for (const i of g.incidences) {
    assert.ok(edgeIds.has(i.edge) && nodeIds.has(i.node));
    assert.ok(i.role === "source" || i.role === "target");
  }
  for (const e of g.edges) {
    assert.equal(g.incidences.filter((i) => i.edge === e.id).length, 2);
    assert.equal(e.attrs["i2t:edge_category"], "reference");
  }
  assert.deepEqual(
    g.edges.map((e) => e.attrs["pi:order"]),
    [0, 1, 2],
  );
});

test("reading refuses a file that is something else, and says why", () => {
  assert.throws(() => fromHypergraph({ nodes: [] }), /not a TopoThink hypergraph/);
  assert.throws(
    () => fromHypergraph({ metadata: {}, nodes: [], edges: [], incidences: [] }),
    /not a procedural image recipe/,
  );
});

test("tidy drops unknown patterns and pulls values back inside their dials", () => {
  const r = tidy({
    surface: "pretzel",
    speed: 99,
    layers: [
      { key: "a", pattern: "no-such-pattern", as: "colour", amount: 100, on: true, values: {} },
      {
        key: "b",
        pattern: "greeble-fill",
        as: "colour",
        amount: 900,
        on: true,
        values: { fill: 250 },
      },
    ],
  });
  assert.equal(r.surface, "plane");
  assert.equal(r.oneSidedRelief, "both");
  assert.equal(r.speed, 3);
  assert.equal(r.layers.length, 1);
  assert.equal(r.layers[0].as, "parts");
  assert.equal(r.layers[0].amount, 200);
  assert.equal(r.layers[0].values.fill, 100);
});
