import assert from "node:assert/strict";
import { test } from "node:test";
import { conform } from "./generator.ts";
import { findPattern, patternDefaults, patterns } from "./patterns.ts";
import {
  compactRecipeForShare,
  DEFAULT_CAMERA,
  DEFAULT_LIGHT,
  defaultRecipe,
  fromHypergraph,
  newLayer,
  tidy,
  toHypergraph,
} from "./recipe.ts";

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

test("defaultRecipe uses DEFAULT_LIGHT and DEFAULT_CAMERA", () => {
  const r = defaultRecipe();
  assert.deepEqual(r.light, DEFAULT_LIGHT);
  assert.deepEqual(r.camera, DEFAULT_CAMERA);
});

test("non-default light and camera settings round-trip through hypergraph metadata", () => {
  const recipe = sample();
  recipe.light = {
    azimuth: 120,
    elevation: 65,
    intensity: 4.2,
    colour: "#ffaa66",
    ambient: 1.5,
    shadows: false,
    follow: true,
    marker: false,
  };
  recipe.camera = {
    fov: 55,
    exposure: 1.8,
    turnSpeed: -1.5,
    orbit: { azimuth: 35, elevation: 22.5, distance: 14.25 },
  };
  const g = toHypergraph(recipe);
  assert.equal(g.metadata["pi:format_version"], 1);
  assert.deepEqual(g.metadata["pi:light"], recipe.light);
  assert.deepEqual(g.metadata["pi:camera"], recipe.camera);
  assert.deepEqual(fromHypergraph(JSON.parse(JSON.stringify(g))), recipe);
});

test("older recipes lacking pi:light and pi:camera fall back to defaults", () => {
  const g = toHypergraph(sample());
  delete g.metadata["pi:light"];
  delete g.metadata["pi:camera"];
  const loaded = fromHypergraph(JSON.parse(JSON.stringify(g)));
  assert.deepEqual(loaded.light, DEFAULT_LIGHT);
  assert.deepEqual(loaded.camera, DEFAULT_CAMERA);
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

test("tidy clamps light and camera values and rejects malformed colour or orbit", () => {
  const r = tidy({
    light: {
      azimuth: 999,
      elevation: -10,
      intensity: 12,
      colour: "not-a-hex",
      ambient: -1,
      shadows: false,
      follow: true,
      marker: false,
    },
    camera: {
      fov: 120,
      exposure: 9,
      turnSpeed: -20,
      orbit: { azimuth: 200, elevation: 99, distance: 1 },
    },
  });
  assert.deepEqual(r.light, {
    azimuth: 180,
    elevation: 5,
    intensity: 6,
    colour: DEFAULT_LIGHT.colour,
    ambient: 0,
    shadows: false,
    follow: true,
    marker: false,
  });
  assert.deepEqual(r.camera, {
    fov: 90,
    exposure: 3,
    turnSpeed: -5,
    orbit: { azimuth: -160, elevation: 85, distance: 2 },
  });

  const badOrbit = tidy({
    camera: { orbit: { azimuth: Number.NaN, elevation: 20, distance: 10 } },
  });
  assert.equal(badOrbit.camera.orbit, null);
});

test("replay metadata round-trips through hypergraph and compactRecipeForShare omits defaults", () => {
  const recipe = defaultRecipe();
  recipe.surface = "mobius";
  const layer = newLayer("turmite", "height");
  layer.replay = {
    kind: "turmite",
    steps: 420,
    starts: [{ i: 64, j: 32, dir: 0 }],
  };
  recipe.layers = [layer];
  const g = toHypergraph(recipe);
  assert.deepEqual(fromHypergraph(JSON.parse(JSON.stringify(g))), recipe);

  const compact = compactRecipeForShare(recipe);
  assert.equal(compact.surface, "mobius");
  assert.equal("turning" in compact, false);
  assert.equal("light" in compact, false);
  assert.equal("camera" in compact, false);
  const restored = tidy(compact);
  assert.deepEqual(restored, recipe);
});
