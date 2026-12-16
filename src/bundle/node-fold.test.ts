import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { closeContainment, foldedInto } from "./groupings.ts";
import { foldNodeEdge, isInBundle, labelFor, nodeFoldRows, setEdgeFolded } from "./node-fold.ts";
import {
  getCurrentNode,
  onCurrentNode,
  resetCurrentNodes,
  setCurrentNode,
} from "./current-node.ts";
import type { CanonicalHypergraph } from "./types.ts";

// A house contains a room and a cat; the room contains a lamp; the cat is
// also a member of "pets" (is_a, container is the target); the lamp is lit
// by a sun outside every group.
function sample(): CanonicalHypergraph {
  return {
    nodes: [
      { id: "house", attrs: { label: "House" } },
      { id: "room", attrs: { label: "Room" } },
      { id: "cat", attrs: { label: "Cat" } },
      { id: "lamp", attrs: { label: "Lamp" } },
      { id: "pets", attrs: { label: "Pets" } },
      { id: "sun", attrs: { label: "Sun" } },
    ],
    edges: [
      { id: "h", attrs: { "i2t:predicate": "contains", "i2t:edge_category": "containment" } },
      { id: "r", attrs: { "i2t:predicate": "contains", "i2t:edge_category": "containment" } },
      { id: "p", attrs: { "i2t:predicate": "is_a", "i2t:edge_category": "containment" } },
      { id: "lit", attrs: { "i2t:predicate": "lights" } },
    ],
    incidences: [
      { edge: "h", node: "house", role: "container" },
      { edge: "h", node: "room", role: "member" },
      { edge: "h", node: "cat", role: "member" },
      { edge: "r", node: "room", role: "source" },
      { edge: "r", node: "lamp", role: "target" },
      { edge: "p", node: "cat", role: "source" },
      { edge: "p", node: "pets", role: "target" },
      { edge: "lit", node: "sun", role: "source" },
      { edge: "lit", node: "lamp", role: "target" },
    ],
  };
}

test("nodeFoldRows: the edge itself, then edges held, then edges the node is in", () => {
  const doc = sample();
  const room = nodeFoldRows(doc, "room", ["r"]);
  assert.deepEqual(
    room.map((r) => [r.edgeId, r.relation, r.containerLabel, r.memberCount, r.folded]),
    [
      ["r", "container", "Room", 1, true],
      ["h", "member", "House", 2, false],
    ],
  );
  const cat = nodeFoldRows(doc, "cat", []);
  assert.deepEqual(
    cat.map((r) => [r.edgeId, r.relation, r.containerId, r.predicate]),
    [
      ["h", "member", "house", "contains"],
      ["p", "member", "pets", "is_a"],
    ],
  );
  assert.deepEqual(
    nodeFoldRows(doc, "h", []).map((r) => [r.edgeId, r.relation]),
    [["h", "edge"]],
  );
  assert.deepEqual(nodeFoldRows(doc, "sun", []), []);
  assert.deepEqual(nodeFoldRows(doc, "nowhere", []), []);
});

test("setEdgeFolded keeps order, adds once, removes", () => {
  assert.deepEqual(setEdgeFolded(["a", "b"], "c", true), ["a", "b", "c"]);
  assert.deepEqual(setEdgeFolded(["a", "b"], "a", true), ["b", "a"]);
  assert.deepEqual(setEdgeFolded(["a", "b", "a"], "a", false), ["b"]);
  assert.deepEqual(setEdgeFolded([], "x", false), []);
  const input = ["a"];
  setEdgeFolded(input, "b", true);
  assert.deepEqual(input, ["a"], "input is not changed");
});

test("foldedInto agrees with closeContainment: nearest open container, transitively", () => {
  const doc = sample();
  assert.equal(foldedInto(doc, [], "lamp"), "lamp");
  assert.equal(foldedInto(doc, ["r"], "lamp"), "room");
  assert.equal(foldedInto(doc, ["r", "h"], "lamp"), "house");
  assert.equal(foldedInto(doc, ["h"], "lamp"), "lamp");
  assert.equal(foldedInto(doc, ["h"], "room"), "house");
  assert.equal(foldedInto(doc, ["h"], "house"), "house");
  // A member of two closed edges goes to the first in edge order, as closeContainment does.
  assert.equal(foldedInto(doc, ["p", "h"], "cat"), "house");
  assert.equal(foldedInto(doc, ["p"], "cat"), "pets");
  assert.equal(foldedInto(doc, ["r"], "nowhere"), null);
  for (const closed of [[], ["r"], ["h"], ["r", "h"], ["p"], ["p", "h", "r"]]) {
    const shown = new Set(closeContainment(doc, closed).nodes.map((n) => n.id));
    for (const n of doc.nodes) {
      const at = foldedInto(doc, closed, n.id);
      assert.ok(at !== null && shown.has(at), `${n.id} with ${closed} lands on a shown node`);
      assert.equal(at === n.id, shown.has(n.id), `${n.id} with ${closed}`);
    }
  }
});

test("foldNodeEdge: folding hides the current node, which lands on its container", () => {
  const doc = sample();
  assert.deepEqual(foldNodeEdge(doc, [], "h", true, "cat"), {
    closedEdges: ["h"],
    landOn: "house",
  });
  // Nested: the room already has the lamp folded into it; folding the house
  // then hides the room, which lands on the house.
  assert.deepEqual(foldNodeEdge(doc, ["r"], "h", true, "room"), {
    closedEdges: ["r", "h"],
    landOn: "house",
  });
  assert.deepEqual(foldNodeEdge(doc, [], "r", true, "lamp"), {
    closedEdges: ["r"],
    landOn: "room",
  });
});

test("foldNodeEdge: the current node stays when the fold does not hide it", () => {
  const doc = sample();
  // The container itself stays shown.
  assert.deepEqual(foldNodeEdge(doc, [], "h", true, "house"), { closedEdges: ["h"] });
  // Outside the group.
  assert.deepEqual(foldNodeEdge(doc, [], "h", true, "sun"), { closedEdges: ["h"] });
  // Unfolding never hides anything.
  assert.deepEqual(foldNodeEdge(doc, ["h"], "h", false, "house"), { closedEdges: [] });
  // Already hidden by an earlier fold in this pane: left where it is.
  assert.deepEqual(foldNodeEdge(doc, ["r"], "h", true, "lamp"), { closedEdges: ["r", "h"] });
  // No current node.
  assert.deepEqual(foldNodeEdge(doc, [], "h", true, null), { closedEdges: ["h"] });
});

test("foldNodeEdge: a hyperedge node that folds away lands on its container", () => {
  const doc = sample();
  assert.deepEqual(foldNodeEdge(doc, [], "h", true, "h"), { closedEdges: ["h"], landOn: "house" });
  assert.deepEqual(foldNodeEdge(doc, ["h"], "r", true, "r"), {
    closedEdges: ["h", "r"],
    landOn: "house",
  });
  // A plain relation edge is never folded away.
  assert.deepEqual(foldNodeEdge(doc, [], "h", true, "lit"), { closedEdges: ["h"] });
});

test("foldNodeEdge: a current node missing from the bundle clears", () => {
  assert.deepEqual(foldNodeEdge(sample(), [], "h", true, "gone"), {
    closedEdges: ["h"],
    landOn: null,
  });
});

test("isInBundle and labelFor read nodes and edges", () => {
  const doc = sample();
  assert.equal(isInBundle(doc, "cat"), true);
  assert.equal(isInBundle(doc, "h"), true);
  assert.equal(isInBundle(doc, "gone"), false);
  assert.equal(labelFor(doc, "cat"), "Cat");
  assert.equal(labelFor(doc, "h"), "contains");
  assert.equal(labelFor(doc, "gone"), "gone");
});

test("Berry Thief: Minecraft holds 4; folding it moves the creeper to Minecraft", () => {
  const doc = JSON.parse(
    readFileSync(
      new URL(
        "../fixtures/bundles/berry-thief.src-bundle/berry-thief.hypergraph.topothink.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as CanonicalHypergraph;
  const mc = nodeFoldRows(doc, "minecraft", []);
  assert.deepEqual(
    mc.map((r) => [r.edgeId, r.relation, r.memberCount]),
    [["edge:contains/minecraft", "container", 4]],
  );
  const creeper = nodeFoldRows(doc, "creeper", []);
  assert.deepEqual(
    creeper.map((r) => r.containerLabel),
    ["Minecraft", "MOB (mobile entity)"],
  );
  const r = foldNodeEdge(doc, [], "edge:contains/minecraft", true, "creeper");
  assert.deepEqual(r, { closedEdges: ["edge:contains/minecraft"], landOn: "minecraft" });
  const view = closeContainment(doc, r.closedEdges);
  assert.equal(view.nodes.length, doc.nodes.length - 4);
  assert.ok(!view.nodes.some((n) => n.id === "creeper"));
});

test("current node: set, read, listen, clear, per bundle", () => {
  resetCurrentNodes();
  const heard: (string | null)[] = [];
  const off = onCurrentNode("b1", (id) => heard.push(id));
  assert.equal(getCurrentNode("b1"), null);
  setCurrentNode("b1", "x");
  setCurrentNode("b1", "x");
  setCurrentNode("b2", "y");
  setCurrentNode("b1", null);
  off();
  setCurrentNode("b1", "z");
  assert.deepEqual(heard, ["x", null]);
  assert.equal(getCurrentNode("b1"), "z");
  assert.equal(getCurrentNode("b2"), "y");
  resetCurrentNodes();
  assert.equal(getCurrentNode("b1"), null);
});
