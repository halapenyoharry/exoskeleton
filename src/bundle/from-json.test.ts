import { test } from "node:test";
import assert from "node:assert";
import { bundleFromJsonText, slugFromName, uniqueId } from "./from-json.ts";

const none = () => false;

const canonical = {
  metadata: { title: "Tiny canon" },
  nodes: [{ id: "a" }, { id: "b" }],
  edges: [{ id: "e" }],
  incidences: [
    { edge: "e", node: "a", role: "source" },
    { edge: "e", node: "b", role: "target" },
  ],
};

const dyadic = {
  nodes: [
    { id: "x", label: "X", kind: "node" },
    { id: "y", label: "Y", kind: "node" },
  ],
  links: [{ source: "x", target: "y", label: "knows" }],
};

test("a canonical hypergraph is taken as it is", () => {
  const r = bundleFromJsonText(JSON.stringify(canonical), "whatever.json", none);
  assert.ok(r.ok);
  assert.equal(r.shape, "canonical");
  assert.deepEqual(r.bundle.hypergraph, canonical);
  assert.equal(r.bundle.title, "Tiny canon");
  assert.equal(r.bundle.bundleKind, "content-included");
  assert.equal(r.bundle.id, "added-tiny-canon");
});

test("a dyadic projection becomes a canonical hypergraph", () => {
  const r = bundleFromJsonText(JSON.stringify(dyadic), "two nodes.json", none);
  assert.ok(r.ok);
  assert.equal(r.shape, "dyadic");
  assert.equal(r.bundle.title, "two nodes");
  assert.equal(r.bundle.hypergraph.nodes.length, 2);
  assert.equal(r.bundle.hypergraph.edges.length, 1);
  assert.equal(r.bundle.hypergraph.incidences.length, 2);
});

test("the title comes from metadata, else the file name, else a plain default", () => {
  const withMeta = bundleFromJsonText(
    JSON.stringify({ ...dyadic, metadata: { title: "From meta" } }),
    "file.json",
    none,
  );
  assert.ok(withMeta.ok);
  assert.equal(withMeta.bundle.title, "From meta");
  const pasted = bundleFromJsonText(JSON.stringify(dyadic), undefined, none);
  assert.ok(pasted.ok);
  assert.equal(pasted.bundle.title, "Pasted graph");
  assert.equal(pasted.bundle.origin, "pasted text");
});

test("ids never collide with taken ids", () => {
  const taken = new Set(["added-tiny-canon", "added-tiny-canon-2"]);
  const r = bundleFromJsonText(JSON.stringify(canonical), undefined, (id) => taken.has(id));
  assert.ok(r.ok);
  assert.equal(r.bundle.id, "added-tiny-canon-3");
  assert.equal(r.bundle.slug, r.bundle.id);
  assert.equal(
    uniqueId("a", () => false),
    "a",
  );
});

test("things that are not graphs are refused with a sentence", () => {
  const cases: [string, string][] = [
    ["", "empty"],
    ["{not json", "not valid JSON"],
    ["[1,2]", "not a graph"],
    ['{"hello":1}', "not a graph I know"],
    ['{"nodes":[{"label":"x"}],"links":[]}', "none of its nodes has an id"],
    ['{"nodes":[{"id":"a"}],"edges":[{"x":1}],"incidences":[]}', "edges entry 1 has no id"],
    [
      '{"nodes":[{"id":"a"}],"edges":[{"id":"e"}],"incidences":[{"edge":"e"}]}',
      "needs an edge and a node",
    ],
  ];
  for (const [text, expect] of cases) {
    const r = bundleFromJsonText(text, "bad.json", none);
    assert.ok(!r.ok, text);
    assert.ok(r.reason.startsWith("bad.json: "), r.reason);
    assert.ok(r.reason.includes(expect), `${expect} in ${r.reason}`);
  }
});

test("slugFromName", () => {
  assert.equal(slugFromName("Berry Thief.json"), "berry-thief");
  assert.equal(slugFromName("berry-thief.src-bundle.json"), "berry-thief");
  assert.equal(slugFromName("berry-thief.hypergraph.topothink.json"), "berry-thief");
  assert.equal(slugFromName("berry-thief.normalized-dyadic.json"), "berry-thief");
  assert.equal(slugFromName("x.dyadic.json"), "x");
  assert.equal(slugFromName("!!!.json"), "");
});

test("an exported .src-bundle.json envelope restores manifest, hypergraph, text and projections", () => {
  const envelope = {
    manifest: {
      slug: "tiny-story",
      title: "Tiny Story",
      rights: "harold",
      version: 2,
      files: { text: "tiny-story.md", hypergraph: "tiny-story.hypergraph.topothink.json" },
      projections: {
        "textual-graph": {
          file: "projections/textual-graph.projection.json",
          made_by: "exoskeleton:textual-graph",
          versioned: true,
        },
      },
    },
    hypergraph: canonical,
    text: "Once upon a time.",
    projections: {
      "textual-graph": {
        kind: "exoskeleton.textual-graph.v1",
        nodes: { a: { x: 120, y: 240, width: 340, height: 160, revealLevel: "paragraph" } },
      },
    },
  };

  const r = bundleFromJsonText(JSON.stringify(envelope), "tiny-story.src-bundle.json", none);
  assert.ok(r.ok);
  assert.equal(r.shape, "envelope");
  assert.equal(r.bundle.id, "tiny-story");
  assert.equal(r.bundle.slug, "tiny-story");
  assert.equal(r.bundle.title, "Tiny Story");
  assert.equal(r.bundle.inlineText, "Once upon a time.");
  assert.deepEqual(r.bundle.manifest, envelope.manifest);
  assert.deepEqual(r.bundle.hypergraph, canonical);
  assert.deepEqual(r.bundle.projectionsData, envelope.projections);

  // When tiny-story is already taken on the bus, id gets deduplicated with uniqueId
  const rDup = bundleFromJsonText(
    JSON.stringify(envelope),
    "tiny-story.src-bundle.json",
    (id) => id === "tiny-story",
  );
  assert.ok(rDup.ok);
  assert.equal(rDup.bundle.id, "tiny-story-2");
  assert.equal(rDup.bundle.slug, "tiny-story");
  assert.deepEqual(rDup.bundle.projectionsData, envelope.projections);
});
