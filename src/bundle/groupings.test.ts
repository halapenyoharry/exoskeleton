import { test } from "node:test";
import assert from "node:assert";
import {
  closeContainment,
  containmentEdgesForNode,
  defaultClosedEdges,
  listContainmentEdges,
} from "./groupings.ts";
import type { CanonicalHypergraph } from "./types.ts";

// Readers' nodes a@1 and a@2 are members of entity A; b is outside; a nested
// containment: scene contains a@1 by an n-ary container/member edge.
function sample(): CanonicalHypergraph {
  return {
    metadata: { title: "groupings sample" },
    nodes: [
      { id: "A", attrs: { label: "Entity A" } },
      { id: "a@1", attrs: { label: "a in chapter 1" } },
      { id: "a@2", attrs: { label: "a in chapter 2" } },
      { id: "b", attrs: { label: "B" } },
      { id: "scene", attrs: { label: "Scene" } },
      { id: "chapter", attrs: { label: "Chapter" } },
    ],
    edges: [
      {
        id: "m1",
        attrs: {
          "i2t:predicate": "i2t:member_of_group",
          "i2t:edge_category": "containment",
          "i2t:grouped_by": "entity table",
        },
      },
      { id: "m2", attrs: { "i2t:predicate": "i2t:member_of_group" } },
      { id: "r1", attrs: { "i2t:predicate": "loves" } },
      { id: "r2", attrs: { "i2t:predicate": "fears" } },
      { id: "r3", attrs: { "i2t:predicate": "meets" } },
      { id: "c1", attrs: { "i2t:predicate": "contains", "i2t:edge_category": "containment" } },
      {
        id: "c2",
        attrs: { "i2t:predicate": "scene_contains", "i2t:edge_category": "containment" },
      },
      { id: "c3", attrs: { "i2t:predicate": "located_in", "i2t:edge_category": "containment" } },
      { id: "c4", attrs: { "i2t:predicate": "nests_in", "i2t:edge_category": "containment" } },
    ],
    incidences: [
      { edge: "m1", node: "a@1", role: "source" },
      { edge: "m1", node: "A", role: "target" },
      { edge: "m2", node: "a@2", role: "source" },
      { edge: "m2", node: "A", role: "target" },
      { edge: "r1", node: "a@1", role: "source" },
      { edge: "r1", node: "b", role: "target" },
      { edge: "r2", node: "a@2", role: "source" },
      { edge: "r2", node: "b", role: "target" },
      { edge: "r3", node: "a@1", role: "source" },
      { edge: "r3", node: "a@2", role: "target" },
      { edge: "c1", node: "scene", role: "container" },
      { edge: "c1", node: "a@1", role: "contained" },
      { edge: "c1", node: "b", role: "contained" },
      { edge: "c2", node: "chapter", role: "source" },
      { edge: "c2", node: "scene", role: "target" },
      { edge: "c3", node: "b", role: "source" },
      { edge: "c3", node: "scene", role: "target" },
      { edge: "c4", node: "b", role: "source" },
      { edge: "c4", node: "chapter", role: "target" },
    ],
  };
}

test("recognizes membership, role, source-container and target-container edges", () => {
  const groups = listContainmentEdges(sample());
  const byId = Object.fromEntries(groups.map((g) => [g.edgeId, g]));
  assert.deepStrictEqual(Object.keys(byId), ["m1", "m2", "c1", "c2", "c3", "c4"]);
  assert.strictEqual(byId.m1.containerId, "A");
  assert.deepStrictEqual(byId.m1.memberIds, ["a@1"]);
  assert.strictEqual(byId.m1.groupedBy, "entity table");
  assert.strictEqual(byId.m1.containerLabel, "Entity A");
  assert.strictEqual(byId.c1.containerId, "scene");
  assert.deepStrictEqual(byId.c1.memberIds, ["a@1", "b"]);
  assert.strictEqual(byId.c2.containerId, "chapter");
  assert.deepStrictEqual(byId.c2.memberIds, ["scene"]);
  assert.strictEqual(byId.c3.containerId, "scene");
  assert.deepStrictEqual(byId.c3.memberIds, ["b"]);
  // unknown containment predicate: container is the target
  assert.strictEqual(byId.c4.containerId, "chapter");
});

test("containmentEdgesForNode lists both sides", () => {
  const { asContainer, asMember } = containmentEdgesForNode(sample(), "scene");
  assert.deepStrictEqual(
    asContainer.map((g) => g.edgeId),
    ["c1", "c3"],
  );
  assert.deepStrictEqual(
    asMember.map((g) => g.edgeId),
    ["c2"],
  );
});

test("defaultClosedEdges closes only member_of_group edges", () => {
  assert.deepStrictEqual(defaultClosedEdges(sample()), ["m1", "m2"]);
});

test("closing nothing gives back the input exactly", () => {
  const doc = sample();
  assert.deepStrictEqual(closeContainment(doc, new Set()), doc);
  assert.deepStrictEqual(closeContainment(doc, ["r1", "not-an-edge"]), doc);
});

test("closing lifts external relations onto the group without changing the input", () => {
  const doc = sample();
  const before = structuredClone(doc);
  const closed = closeContainment(doc, defaultClosedEdges(doc));
  assert.deepStrictEqual(doc, before, "input unchanged");
  const nodeIds = closed.nodes.map((n) => n.id);
  assert.ok(!nodeIds.includes("a@1") && !nodeIds.includes("a@2"));
  assert.ok(nodeIds.includes("A"));
  assert.ok(!closed.edges.some((e) => e.id === "m1" || e.id === "m2"));
  const ends = (edge: string) =>
    closed.incidences.filter((i) => i.edge === edge).map((i) => [i.node, i.role]);
  assert.deepStrictEqual(ends("r1"), [
    ["A", "source"],
    ["b", "target"],
  ]);
  assert.deepStrictEqual(ends("r2"), [
    ["A", "source"],
    ["b", "target"],
  ]);
  // relation between two members joins the group to itself
  assert.deepStrictEqual(ends("r3"), [
    ["A", "source"],
    ["A", "target"],
  ]);
  // a@1 inside scene now shows as A inside scene
  assert.deepStrictEqual(ends("c1"), [
    ["scene", "container"],
    ["A", "contained"],
    ["b", "contained"],
  ]);
});

test("closing nested containment maps to the nearest open container", () => {
  const doc = sample();
  const closed = closeContainment(doc, ["c1", "c2"]);
  const nodeIds = closed.nodes.map((n) => n.id);
  assert.ok(!nodeIds.includes("scene"));
  assert.ok(!nodeIds.includes("a@1"));
  assert.ok(!nodeIds.includes("b"));
  // a@1's membership in A now attaches chapter (scene -> chapter)
  const m1 = closed.incidences.filter((i) => i.edge === "m1").map((i) => i.node);
  assert.deepStrictEqual(m1, ["chapter", "A"]);
});

test("close then reopen gives back exactly the input (G4)", () => {
  const doc = sample();
  const snapshot = structuredClone(doc);
  closeContainment(doc, ["m1", "m2", "c1", "c2", "c3", "c4"]);
  closeContainment(doc, ["c1"]);
  assert.deepStrictEqual(closeContainment(doc, []), snapshot);
});

test("moved incidences deduplicate on edge, node and role", () => {
  const doc: CanonicalHypergraph = {
    nodes: [{ id: "G" }, { id: "x" }, { id: "y" }, { id: "z" }],
    edges: [
      { id: "g", attrs: { "i2t:predicate": "contains", "i2t:edge_category": "containment" } },
      { id: "h", attrs: { "i2t:predicate": "co_occur" } },
    ],
    incidences: [
      { edge: "g", node: "G", role: "container" },
      { edge: "g", node: "x", role: "member" },
      { edge: "g", node: "y", role: "member" },
      { edge: "h", node: "x", role: "member" },
      { edge: "h", node: "y", role: "member" },
      { edge: "h", node: "z", role: "member" },
    ],
  };
  const closed = closeContainment(doc, ["g"]);
  assert.deepStrictEqual(
    closed.incidences.map((i) => [i.edge, i.node, i.role]),
    [
      ["h", "G", "member"],
      ["h", "z", "member"],
    ],
  );
});
