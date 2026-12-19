import { beforeEach, test } from "node:test";
import assert from "node:assert";
import { _resetBundleBusForTests, getBundle, onBundleChange, putBundle } from "./bundle-bus.ts";
import { checkBundle } from "./stamp.ts";
import {
  JSON_GRAPH_PROJECTION_KEY,
  JSON_GRAPH_PROJECTION_OPTS,
  TEXTUAL_GRAPH_PROJECTION_KEY,
  TEXTUAL_GRAPH_PROJECTION_OPTS,
  promoteVersionedProjection,
  readBundleProjection,
  recordDerivedProjection,
  type JsonGraphProjectionData,
  type TextualGraphProjectionData,
} from "./projections.ts";
import { projectionEntries } from "../panels/bundle-drawer/drawer-model.ts";
import type { LoadedBundle } from "./types.ts";

function makeBundle(id = "demo"): LoadedBundle {
  return {
    id,
    slug: id,
    title: "Demo Bundle",
    bundleKind: "content-included",
    manifest: {
      slug: id,
      title: "Demo Bundle",
      rights: "harold",
      files: { text: `${id}.md`, hypergraph: `${id}.hypergraph.topothink.json` },
    },
    hypergraph: {
      nodes: [
        { id: "n1", attrs: { label: "One" } },
        { id: "n2", attrs: { label: "Two" } },
      ],
      edges: [{ id: "e1", attrs: { "i2t:predicate": "links_to" } }],
      incidences: [
        { edge: "e1", node: "n1", role: "source" },
        { edge: "e1", node: "n2", role: "target" },
      ],
    },
    inlineText: "One links to Two.",
  };
}

beforeEach(() => _resetBundleBusForTests());

test("readBundleProjection returns null when bundle or projection is absent", () => {
  assert.strictEqual(readBundleProjection(undefined, TEXTUAL_GRAPH_PROJECTION_KEY), null);
  const b = makeBundle();
  assert.strictEqual(readBundleProjection(b, TEXTUAL_GRAPH_PROJECTION_KEY), null);
});

test("recordDerivedProjection saves versioned:false, is idempotent, and shows as derived in drawer", async () => {
  const initial = makeBundle();
  putBundle(initial);

  let emissions = 0;
  const off = onBundleChange("demo", () => {
    emissions++;
  });

  const payload: TextualGraphProjectionData = {
    kind: "exoskeleton.textual-graph.v1",
    nodes: {
      n1: { x: 100, y: 200, width: 220, height: 72, revealLevel: "slug" },
      n2: { x: 420, y: 200, width: 220, height: 72, revealLevel: "slug" },
    },
  };

  const saved = await recordDerivedProjection(
    "demo",
    TEXTUAL_GRAPH_PROJECTION_KEY,
    payload,
    TEXTUAL_GRAPH_PROJECTION_OPTS,
  );
  assert.ok(saved);
  assert.strictEqual(emissions, 1);
  assert.strictEqual(saved.hypergraph, initial.hypergraph, "hypergraph reference preserved");

  const read = readBundleProjection<TextualGraphProjectionData>(
    getBundle("demo"),
    TEXTUAL_GRAPH_PROJECTION_KEY,
  );
  assert.ok(read);
  assert.strictEqual(read.versioned, false);
  assert.deepStrictEqual(read.data, payload);

  const entries = projectionEntries(saved);
  assert.strictEqual(entries.length, 1);
  assert.strictEqual(entries[0].key, "textual-graph");
  assert.strictEqual(entries[0].projectionClass, "derived");
  assert.strictEqual(entries[0].madeBy, "exoskeleton:textual-graph");

  // Calling recordDerivedProjection again with identical data does not re-emit
  const again = await recordDerivedProjection(
    "demo",
    TEXTUAL_GRAPH_PROJECTION_KEY,
    payload,
    TEXTUAL_GRAPH_PROJECTION_OPTS,
  );
  assert.strictEqual(again, saved);
  assert.strictEqual(emissions, 1);

  assert.deepStrictEqual((await checkBundle(saved)).errors, []);
  off();
});

test("promoteVersionedProjection promotes to versioned:true and recordDerivedProjection never clobbers it", async () => {
  const initial = makeBundle();
  putBundle(initial);

  const derivedPayload: JsonGraphProjectionData = {
    kind: "exoskeleton.json-graph.v1",
    nodes: {
      n1: { x: 10, y: 20 },
      n2: { x: 110, y: 20 },
    },
  };
  await recordDerivedProjection(
    "demo",
    JSON_GRAPH_PROJECTION_KEY,
    derivedPayload,
    JSON_GRAPH_PROJECTION_OPTS,
  );

  const draggedPayload: JsonGraphProjectionData = {
    kind: "exoskeleton.json-graph.v1",
    nodes: {
      n1: { x: 250, y: 310, pinned: true },
      n2: { x: 110, y: 20 },
    },
  };
  const promoted = await promoteVersionedProjection(
    "demo",
    JSON_GRAPH_PROJECTION_KEY,
    draggedPayload,
    JSON_GRAPH_PROJECTION_OPTS,
  );
  assert.ok(promoted);
  assert.strictEqual(promoted.hypergraph, initial.hypergraph, "hypergraph reference preserved");

  const entries = projectionEntries(promoted);
  assert.strictEqual(entries.length, 1);
  assert.strictEqual(entries[0].projectionClass, "versioned");

  // A subsequent derived layout attempt MUST NOT overwrite the versioned projection
  let emissionsAfter = 0;
  const off = onBundleChange("demo", () => {
    emissionsAfter++;
  });
  const afterDerivedAttempt = await recordDerivedProjection(
    "demo",
    JSON_GRAPH_PROJECTION_KEY,
    {
      kind: "exoskeleton.json-graph.v1",
      nodes: { n1: { x: 0, y: 0 }, n2: { x: 50, y: 50 } },
    },
    JSON_GRAPH_PROJECTION_OPTS,
  );
  assert.strictEqual(afterDerivedAttempt, promoted);
  assert.strictEqual(emissionsAfter, 0);

  const read = readBundleProjection<JsonGraphProjectionData>(
    getBundle("demo"),
    JSON_GRAPH_PROJECTION_KEY,
  );
  assert.ok(read);
  assert.strictEqual(read.versioned, true);
  assert.deepStrictEqual(read.data, draggedPayload);
  off();
});

test("multiple viewer projections coexist on the same bundle", async () => {
  putBundle(makeBundle());
  await recordDerivedProjection(
    "demo",
    JSON_GRAPH_PROJECTION_KEY,
    { kind: "exoskeleton.json-graph.v1", nodes: { n1: { x: 1, y: 2 } } },
    JSON_GRAPH_PROJECTION_OPTS,
  );
  const both = await promoteVersionedProjection(
    "demo",
    TEXTUAL_GRAPH_PROJECTION_KEY,
    {
      kind: "exoskeleton.textual-graph.v1",
      nodes: { n1: { x: 40, y: 80, width: 320, height: 140, revealLevel: "paragraph" } },
    },
    TEXTUAL_GRAPH_PROJECTION_OPTS,
  );
  assert.ok(both);
  const entries = projectionEntries(both);
  assert.deepStrictEqual(
    entries.map((e) => [e.key, e.projectionClass]),
    [
      ["json-graph", "derived"],
      ["textual-graph", "versioned"],
    ],
  );
  assert.deepStrictEqual((await checkBundle(both)).errors, []);
});
