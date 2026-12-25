import { test } from "node:test";
import assert from "node:assert";
import { combineBundles } from "./combine.ts";
import { resolveNodeText } from "./fulltext.ts";
import type { LoadedBundle } from "./types.ts";

function makeBundle(overrides: Partial<LoadedBundle> & { id: string }): LoadedBundle {
  return {
    slug: overrides.id,
    title: overrides.id,
    bundleKind: "content-included",
    manifest: { slug: overrides.id, title: overrides.id, rights: "harold" },
    hypergraph: { nodes: [], edges: [], incidences: [] },
    ...overrides,
  };
}

test("combineBundles unifies nodes non-destructively without mutating inputs", () => {
  const a = makeBundle({
    id: "alpha",
    title: "Alpha",
    hypergraph: {
      nodes: [
        { id: "shared", attrs: { label: "Shared From A", color: "gold" } },
        { id: "only-a", attrs: { label: "Only A" } },
      ],
      edges: [],
      incidences: [],
    },
  });
  const b = makeBundle({
    id: "beta",
    title: "Beta",
    hypergraph: {
      nodes: [
        { id: "shared", attrs: { label: "Shared From B", weight: 42 } },
        { id: "only-b", attrs: { label: "Only B" } },
      ],
      edges: [],
      incidences: [],
    },
  });

  const combined = combineBundles([a, b]);
  assert.strictEqual(combined.title, "Alpha + Beta");
  assert.strictEqual(combined.id, "combined-alpha+beta");
  assert.deepStrictEqual(combined.manifest["i2t:combined_from"], ["alpha", "beta"]);
  assert.deepStrictEqual(combined.hypergraph.metadata?.["i2t:combined_from"], ["alpha", "beta"]);

  const shared = combined.hypergraph.nodes.find((n) => n.id === "shared");
  assert.deepStrictEqual(shared?.attrs, {
    label: "Shared From A",
    color: "gold",
    weight: 42,
  });
  assert.strictEqual(a.hypergraph.nodes[0].attrs?.weight, undefined, "input A must not be mutated");
  assert.strictEqual(combined.hypergraph.nodes.length, 3);
});

test("combineBundles shares equivalent edges and namespaces colliding edges with differing attrs", () => {
  const a = makeBundle({
    id: "first",
    title: "First",
    hypergraph: {
      nodes: [{ id: "n1" }, { id: "n2" }, { id: "n3" }],
      edges: [
        { id: "e-same", attrs: { "i2t:predicate": "links" } },
        { id: "e1", attrs: { "i2t:predicate": "causes" } },
      ],
      incidences: [
        { edge: "e-same", node: "n1", role: "source" },
        { edge: "e-same", node: "n2", role: "target" },
        { edge: "e1", node: "n1", role: "source" },
        { edge: "e1", node: "n2", role: "target" },
      ],
    },
  });

  const b = makeBundle({
    id: "second",
    title: "Second",
    hypergraph: {
      nodes: [{ id: "n1" }, { id: "n2" }, { id: "n3" }],
      edges: [
        { id: "e-same", attrs: { "i2t:predicate": "links" } },
        { id: "e1", attrs: { "i2t:predicate": "contradicts" } },
      ],
      incidences: [
        { edge: "e-same", node: "n1", role: "source" },
        { edge: "e-same", node: "n2", role: "target" },
        { edge: "e1", node: "n2", role: "source" },
        { edge: "e1", node: "n3", role: "target" },
      ],
    },
  });

  const combined = combineBundles([a, b]);
  assert.deepStrictEqual(
    combined.hypergraph.edges.map((e) => [e.id, e.attrs?.["i2t:predicate"]]),
    [
      ["e-same", "links"],
      ["e1", "causes"],
      ["second:e1", "contradicts"],
    ],
  );
  // Equivalent incidences deduplicated; colliding edge incidences rewritten to second:e1
  assert.deepStrictEqual(
    combined.hypergraph.incidences.map((i) => [i.edge, i.node, i.role]),
    [
      ["e-same", "n1", "source"],
      ["e-same", "n2", "target"],
      ["e1", "n1", "source"],
      ["e1", "n2", "target"],
      ["second:e1", "n2", "source"],
      ["second:e1", "n3", "target"],
    ],
  );
});

test("combineBundles composes inlineText and chains resolvers across sources", async () => {
  const a = makeBundle({
    id: "story",
    title: "Story",
    manifest: { slug: "story", title: "Story", files: { text: "story.md" } },
    inlineText: "Once upon a time.",
    hypergraph: {
      nodes: [{ id: "s1", attrs: { "i2t:path": "story.md" } }],
      edges: [],
      incidences: [],
    },
  });
  const b = makeBundle({
    id: "notes",
    title: "Notes",
    bundleKind: "structure-only",
    manifest: { slug: "notes", title: "Notes", content: { held: "beside the bundle" } },
    hypergraph: {
      nodes: [{ id: "n1", attrs: { "i2t:path": "notes/chap1.md" } }],
      edges: [],
      incidences: [],
    },
    resolver: {
      async readText(rel) {
        return rel === "notes/chap1.md" ? "Chapter one notes." : null;
      },
      async readBytes(rel) {
        return rel === "notes/chap1.md" ? new TextEncoder().encode("Chapter one notes.") : null;
      },
      async resolveObjectUrl(rel) {
        return rel === "notes/cover.png" ? "blob:notes-cover" : null;
      },
    },
  });

  const combined = combineBundles([a, b], {
    title: "Merged Reading",
    existingIds: new Set(["merged-reading"]),
  });
  assert.strictEqual(combined.id, "merged-reading-2");
  assert.strictEqual(combined.slug, "merged-reading-2");
  assert.strictEqual(combined.bundleKind, "content-included");
  assert.strictEqual(combined.inlineText, "Once upon a time.");

  const s1Text = await resolveNodeText(combined, "s1");
  assert.strictEqual(s1Text.content, "Once upon a time.");
  const n1Text = await resolveNodeText(combined, "n1");
  assert.strictEqual(n1Text.content, "Chapter one notes.");
  assert.strictEqual(
    await combined.resolver?.resolveObjectUrl?.("notes/cover.png"),
    "blob:notes-cover",
  );
  const bytes = await combined.resolver?.readBytes?.("story.md");
  assert.ok(bytes instanceof Uint8Array);
  assert.strictEqual(new TextDecoder().decode(bytes), "Once upon a time.");
});

test("combineBundles composes multiple inlineTexts and deduplicates against existingIds", () => {
  const a = makeBundle({ id: "one", inlineText: "First text." });
  const b = makeBundle({ id: "two", inlineText: "Second text." });
  const combined = combineBundles([a, b], { existingIds: new Set(["combined-one+two"]) });
  assert.strictEqual(combined.id, "combined-one+two-2");
  assert.strictEqual(combined.inlineText, "First text.\n\n---\n\nSecond text.");
});
