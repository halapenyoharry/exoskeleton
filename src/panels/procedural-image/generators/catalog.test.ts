import assert from "node:assert/strict";
import { test } from "node:test";
import { conform, defaultsOf } from "../generator.ts";
import { DEFAULT_GENERATOR, findGenerator, generators } from "./index.ts";
import { subdivisionSvg } from "./recursive-subdivision.ts";

test("every generator has its own id and dials with their own ids", () => {
  const ids = generators.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const g of generators) {
    assert.ok(g.title && g.summary, `${g.id} has a title and a summary`);
    const dialIds = g.dials.map((d) => d.id);
    assert.equal(new Set(dialIds).size, dialIds.length, `${g.id} repeats a dial id`);
  }
});

test("every dial's default is a value the dial itself allows", () => {
  for (const g of generators) {
    const defaults = defaultsOf(g);
    for (const dial of g.dials) {
      if (dial.type === "trigger") {
        assert.equal(dial.id in defaults, false);
        continue;
      }
      assert.deepEqual(conform(dial, dial.default), dial.default, `${g.id}.${dial.id}`);
      if (dial.type === "range") {
        assert.ok(dial.min < dial.max && dial.step > 0, `${g.id}.${dial.id} range`);
      }
      if (dial.type === "choice") {
        assert.ok(dial.options.length > 1, `${g.id}.${dial.id} offers a choice`);
      }
    }
  }
});

test("conform pulls values back inside the dial and refuses nonsense", () => {
  const fill = findGenerator("greeble-fill");
  const dial = (id: string) => {
    const found = fill.dials.find((d) => d.id === id);
    if (!found) throw new Error(`greeble-fill has no ${id} dial`);
    return found;
  };
  assert.equal(conform(dial("fill"), 250), 100);
  assert.equal(conform(dial("fill"), "40"), 40);
  assert.equal(conform(dial("fill"), "lots"), undefined);
  assert.equal(conform(dial("origin"), "centre"), "centre");
  assert.equal(conform(dial("origin"), "the moon"), undefined);
  assert.equal(conform(dial("seed"), -12.7), 12);
});

test("an unknown generator id falls back to the first one", () => {
  assert.equal(findGenerator("no-such-thing").id, generators[0].id);
  assert.equal(findGenerator(DEFAULT_GENERATOR).id, DEFAULT_GENERATOR);
});

test("recursive subdivision: same dials give the same SVG, a new seed a new one", () => {
  const values = defaultsOf(findGenerator("recursive-subdivision"));
  const a = subdivisionSvg(values);
  assert.equal(a, subdivisionSvg(values));
  assert.notEqual(a, subdivisionSvg({ ...values, seed: 2 }));
  assert.ok(a.startsWith("<svg") && a.endsWith("</svg>"));
});
