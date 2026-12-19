import { test } from "node:test";
import assert from "node:assert";
import { dyadicToCanonical, graphStats, hypergraphToDyadic } from "./dyadic.ts";
import type { CanonicalHypergraph } from "./types.ts";

function sample(): CanonicalHypergraph {
  return {
    metadata: { title: "dyadic sample" },
    nodes: [
      { id: "a", attrs: { "schema:name": "Alice", note: "first" } },
      { id: "b", attrs: { label: "Bob" } },
      { id: "c" },
      { id: "d", attrs: { kind: "thing" } },
      { id: "R", attrs: { label: "Alice's saying", "i2t:reified": true } },
    ],
    edges: [
      { id: "e1", attrs: { "i2t:predicate": "loves", label: "Alice loves Bob" } },
      { id: "e2", directed: false, attrs: { "i2t:predicate": "co_occur" } },
      {
        id: "e3",
        attrs: { "i2t:predicate": "contains", "i2t:edge_category": "containment" },
      },
      { id: "R", attrs: { "i2t:predicate": "says", "i2t:edge_category": "reference" } },
      { id: "e5", attrs: { "i2t:predicate": "precedes" } },
      { id: "e6" },
    ],
    incidences: [
      { edge: "e1", node: "b", role: "target" },
      { edge: "e1", node: "a", role: "source" },
      { edge: "e2", node: "c", role: "member" },
      { edge: "e2", node: "d", role: "member" },
      { edge: "e3", node: "a", role: "container" },
      { edge: "e3", node: "b", role: "member" },
      { edge: "e3", node: "c", role: "member", attrs: { weight: 2 } },
      { edge: "R", node: "a", role: "source" },
      { edge: "R", node: "b", role: "target" },
      { edge: "e5", node: "c", role: "predecessor" },
      { edge: "e5", node: "d", role: "successor" },
      { edge: "e6", node: "d" },
      { edge: "e6", node: "a" },
      { edge: "e6", node: "b" },
    ],
  };
}

test("projects like normalize in hypergraph_to_dyadic.py", () => {
  const d = hypergraphToDyadic(sample());
  assert.deepStrictEqual(d.metadata, {
    format: "normalized-dyadic",
    flavor: "dyadic-projection-from-hypergraph",
    "i2t:relation_to_canonical": "dyadic-projection",
    originalCounts: { nodes: 5, edges: 6, incidences: 14 },
    "source-metadata": { title: "dyadic sample" },
  });
  const byId = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
  assert.strictEqual(byId.a.label, "Alice");
  assert.strictEqual(byId.b.label, "Bob");
  assert.strictEqual(byId.c.label, "c", "label falls back to id");
  assert.strictEqual(byId.c.attrs, undefined);
  assert.strictEqual(byId.R.kind, "edge-as-node");
  assert.strictEqual(byId.R.label, "Alice's saying");
  assert.strictEqual(byId.R.attrs?.["i2t:predicate"], "says");
  assert.strictEqual(byId.e3.kind, "hyperedge");
  assert.strictEqual(byId.e3.label, "contains");
  assert.strictEqual(byId.e6.kind, "hyperedge");
  assert.strictEqual(byId.e6.label, "e6");
  for (const n of d.nodes) assert.strictEqual(typeof n.label, "string");

  const e1 = d.links[0];
  assert.deepStrictEqual(e1, {
    source: "a",
    target: "b",
    directed: true,
    label: "Alice loves Bob",
    layer: "loves",
    source_role: "source",
    target_role: "target",
    attrs: { "i2t:predicate": "loves", label: "Alice loves Bob", "i2t:edge_id": "e1" },
  });
  const e2 = d.links[1];
  assert.strictEqual(e2.directed, false);
  assert.strictEqual(e2.source_role, "member");
  // e3: one link per incidence, hyperedge -> node for non-source roles
  const e3 = d.links.filter((l) => l.source === "e3");
  assert.strictEqual(e3.length, 3);
  assert.deepStrictEqual(e3[2].attrs, { weight: 2 });
  // R: reified, source role points into the edge-as-node
  assert.ok(d.links.some((l) => l.source === "a" && l.target === "R" && l.role === "source"));
  assert.ok(d.links.some((l) => l.source === "R" && l.target === "b" && l.role === "target"));
});

test("hypergraph -> dyadic -> canonical -> dyadic is stable", () => {
  const d1 = hypergraphToDyadic(sample());
  const c1 = dyadicToCanonical(d1);
  const d2 = hypergraphToDyadic(c1);
  assert.deepStrictEqual(d2, d1);
  const c2 = dyadicToCanonical(d2);
  assert.deepStrictEqual(c2, c1);
});

test("plain links without an edge id get deterministic ids", () => {
  const c = dyadicToCanonical({
    nodes: [
      { id: "x", kind: "node", label: "X" },
      { id: "y", kind: "node" },
    ],
    links: [
      { source: "x", target: "y", label: "knows" },
      { source: "x", target: "y", layer: "met" },
    ],
  });
  assert.deepStrictEqual(
    c.edges.map((e) => e.id),
    ["edge:x->y#0", "edge:x->y#1"],
  );
  assert.deepStrictEqual(c.nodes[0], { id: "x", attrs: { label: "X" } });
  assert.deepStrictEqual(c.edges[0].attrs, { label: "knows" });
  assert.deepStrictEqual(c.edges[1].attrs, { "i2t:predicate": "met" });
  assert.deepStrictEqual(
    c.incidences.map((i) => [i.edge, i.node, i.role]),
    [
      ["edge:x->y#0", "x", "source"],
      ["edge:x->y#0", "y", "target"],
      ["edge:x->y#1", "x", "source"],
      ["edge:x->y#1", "y", "target"],
    ],
  );
});

test("legacy TopoThink dyadic document converts and keeps every node", () => {
  const raw = {
    title: "State chain",
    nodes: [
      { id: "enc1", kind: "node", label: "Enclosure 1" },
      { id: "s1", kind: "node", label: "State 1" },
      { id: "s2", kind: "node", label: "State 2" },
      {
        id: "he:contains",
        kind: "hyperedge",
        label: "contains",
        attrs: { "i2t:predicate": "contains", "i2t:edge_category": "containment" },
      },
      {
        id: "he:step",
        kind: "hyperedge",
        label: "leads_to",
        attrs: { "i2t:predicate": "leads_to", "i2t:edge_category": "state_change" },
      },
    ],
    links: [
      { source: "he:contains", target: "enc1", role: "container", layer: "contains" },
      { source: "he:contains", target: "s1", role: "member", layer: "contains" },
      { source: "he:contains", target: "s2", role: "member", layer: "contains" },
      { source: "s1", target: "he:step", role: "source", layer: "leads_to" },
      { source: "he:step", target: "s2", role: "target", layer: "leads_to" },
    ],
  };
  const c = dyadicToCanonical(raw);
  const kinds = raw.nodes.map((n) => n.kind);
  assert.strictEqual(c.nodes.length, kinds.filter((k) => k === "node").length);
  assert.strictEqual(c.edges.length, kinds.filter((k) => k === "hyperedge").length);
  assert.strictEqual(c.incidences.length, raw.links.length);
  assert.strictEqual(c.metadata?.title, raw.title);
  const d = hypergraphToDyadic(c);
  assert.deepStrictEqual(hypergraphToDyadic(dyadicToCanonical(d)), d);
});

test("graphStats is cached per projection", () => {
  const d = hypergraphToDyadic(sample());
  const s = graphStats(d);
  assert.deepStrictEqual(s, { nodeCount: d.nodes.length, linkCount: d.links.length });
  assert.strictEqual(graphStats(d), s);
});
