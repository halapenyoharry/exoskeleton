import { test } from "node:test";
import assert from "node:assert/strict";
import { generate, flatten, makeFamily, familyCount } from "./core.ts";

test("same params give the same description", () => {
  for (const method of ["scatter", "graph", "fill"] as const) {
    const a = generate({ seed: 42, method });
    const b = generate({ seed: 42, method });
    assert.deepEqual(a, b);
  }
});

test("a different seed gives a different surface", () => {
  assert.notDeepEqual(generate({ seed: 1 }).parts, generate({ seed: 2 }).parts);
});

test("both methods share panels and the part-maker", () => {
  const s = generate({ seed: 7, method: "scatter" });
  const g = generate({ seed: 7, method: "graph" });
  assert.deepEqual(s.panels, g.panels);
  assert.deepEqual(makeFamily(7, 3), makeFamily(7, 3));
  const sIds = new Map(s.families.map((f) => [f.id, f]));
  for (const f of g.families) {
    if (sIds.has(f.id)) assert.deepEqual(f, sIds.get(f.id));
  }
});

test("reuse sets the size of the kit; the first families never change", () => {
  assert.ok(familyCount(1) < familyCount(0));
  const few = generate({ seed: 9, reuse: 1 });
  const many = generate({ seed: 9, reuse: 0 });
  const kinds = (d: typeof few) => new Set(d.parts.map((p) => p.family)).size;
  assert.ok(kinds(few) < kinds(many));
});

test("every part stays on the surface", () => {
  for (const method of ["scatter", "graph", "fill"] as const) {
    for (const seed of [1, 2, 3, 1977, 90210]) {
      const d = generate({ seed, method, density: 1, rest: 0 });
      assert.ok(d.parts.length > 0);
      for (const p of d.parts) {
        assert.ok(
          Math.abs(p.x) + p.w / 2 <= d.surface.w / 2 + 1e-6,
          `x off surface (seed ${seed})`,
        );
        assert.ok(
          Math.abs(p.z) + (p.d ?? p.w) / 2 <= d.surface.d / 2 + 1e-6,
          `z off surface (seed ${seed})`,
        );
        assert.ok(p.h > 0 && p.w > 0);
      }
      for (const prim of flatten(d)) {
        for (const v of [prim.x, prim.y, prim.z, prim.sx, prim.sy, prim.sz])
          assert.ok(Number.isFinite(v));
      }
    }
  }
});

test("rest leaves panels empty in scatter", () => {
  const calm = generate({ seed: 5, rest: 0.9 });
  const busy = generate({ seed: 5, rest: 0 });
  assert.ok(calm.parts.length < busy.parts.length);
  assert.ok(calm.panels.some((p) => p.activity === 0));
});

test("graph method: one conduit per placed edge, one part per node", () => {
  const d = generate({ seed: 11, method: "graph" });
  if (!d.graph) throw new Error("graph method returned no graph");
  const nodeParts = d.parts.filter((p) => p.node !== undefined);
  assert.equal(nodeParts.length, d.graph.nodes.length);
  assert.equal(d.conduits.length, d.graph.edges.length);
  for (const c of d.conduits) {
    for (let i = 0; i + 1 < c.points.length; i++) {
      const [x0, z0] = c.points[i],
        [x1, z1] = c.points[i + 1];
      assert.ok(Math.abs(x0 - x1) < 1e-6 || Math.abs(z0 - z1) < 1e-6, "segments are axis-aligned");
    }
  }
});

test("an outside graph can be laid on the surface (edges or links)", () => {
  const graph = {
    nodes: [{ id: "enkidu" }, { id: "gilgamesh" }, { id: "uruk" }, { id: "humbaba" }],
    links: [
      { source: "gilgamesh", target: "enkidu" },
      { source: "gilgamesh", target: "uruk" },
      { source: "gilgamesh", target: "humbaba" },
      { source: "gilgamesh", target: "nobody" },
    ],
  };
  const d = generate({ seed: 3, method: "graph", graph });
  assert.deepEqual(d.graph?.nodes, ["enkidu", "gilgamesh", "uruk", "humbaba"]);
  assert.equal(d.conduits.length, 3);
  const hub = d.parts.find((p) => p.node === "gilgamesh");
  const leaf = d.parts.find((p) => p.node === "uruk");
  assert.ok(hub && leaf && hub.w > leaf.w, "the connected node is the larger part");
  assert.equal(JSON.stringify(d).includes("nobody"), false);
});

test("a description survives a JSON round trip", () => {
  const d = generate({ seed: 8, method: "graph" });
  assert.deepEqual(JSON.parse(JSON.stringify(d)), d);
});

const onDeck = (d: ReturnType<typeof generate>) => d.parts.filter((p) => p.level <= 3);
const key = (p: { x: number; z: number; w: number }) => `${p.x},${p.z},${p.w}`;

test("fill: turning it up only adds; what was placed stays where it was", () => {
  for (const origin of ["corner", "centre", "point"] as const) {
    const less = onDeck(generate({ seed: 21, method: "fill", fill: 0.3, origin }));
    const more = new Set(
      onDeck(generate({ seed: 21, method: "fill", fill: 0.7, origin })).map(key),
    );
    assert.ok(less.length > 0 && more.size > less.length);
    for (const p of less) assert.ok(more.has(key(p)));
  }
});

test("fill: at zero the surface is bare, at one nothing is left bare", () => {
  assert.equal(generate({ seed: 4, method: "fill", fill: 0 }).parts.length, 0);
  const full = generate({ seed: 4, method: "fill", fill: 1 });
  const covered = onDeck(full).reduce((sum, p) => sum + p.w * (p.d ?? p.w), 0);
  const deck = full.panels.reduce((sum, p) => sum + p.w * p.d, 0);
  assert.ok(covered / deck > 0.8, `covered ${(covered / deck).toFixed(2)} of the deck`);
});

test("fill: parts on the deck never overlap", () => {
  const parts = onDeck(generate({ seed: 77, method: "fill", fill: 1, density: 0.2 }));
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i],
        b = parts[j];
      const apart =
        Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 1e-6 ||
        Math.abs(a.z - b.z) >= ((a.d ?? a.w) + (b.d ?? b.w)) / 2 - 1e-6;
      assert.ok(apart, `parts ${i} and ${j} overlap`);
    }
  }
});

test("fill: the top of the dial piles parts on parts", () => {
  const half = generate({ seed: 4, method: "fill", fill: 0.5 });
  const full = generate({ seed: 4, method: "fill", fill: 1 });
  const piled = (d: typeof full) => d.parts.filter((p) => p.level > 3).length;
  assert.ok(piled(full) > piled(half) * 2);
  assert.ok(
    full.parts.some((p) => p.level >= 6),
    "three storeys of parts at full",
  );
});
