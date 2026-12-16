import { test } from "node:test";
import assert from "node:assert";
import { mergeHypergraphShards } from "./shards.ts";
import {
  checkBundle,
  recordHumanReading,
  rememberLoadedSha,
  saveBundleProjection,
  serializeJson,
  sha256Hex,
  stampBundle,
} from "./stamp.ts";
import { buildBundleTextBlocks, resolveNodeText } from "./fulltext.ts";
import { hypergraphToDyadic } from "./dyadic.ts";
import type { CanonicalHypergraph, ContentResolver, LoadedBundle } from "./types.ts";

function graph(): CanonicalHypergraph {
  return {
    metadata: { title: "ops" },
    nodes: [
      { id: "a", attrs: { label: "A", text: "A's own words." } },
      { id: "b", attrs: { label: "B", "i2t:evidence": "b said so" } },
      { id: "c", attrs: { label: "C" } },
    ],
    edges: [{ id: "e1", attrs: { "i2t:predicate": "sees", "i2t:evidence": "c saw a" } }],
    incidences: [
      { edge: "e1", node: "c", role: "source" },
      { edge: "e1", node: "a", role: "target" },
    ],
  };
}

function bundle(over: Partial<LoadedBundle> = {}): LoadedBundle {
  return {
    id: "ops",
    slug: "ops",
    title: "Ops",
    bundleKind: "content-included",
    manifest: { rights: "harold", title: "Ops" },
    hypergraph: graph(),
    inlineText: "Chapter one.\n\nSecond paragraph.\n\nThird.",
    ...over,
  };
}

test("sha256Hex matches a known digest", async () => {
  assert.strictEqual(
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("mergeHypergraphShards joins by id without changing the shards", () => {
  const s1: CanonicalHypergraph = {
    metadata: { "i2t:library": "lib" },
    nodes: [{ id: "x", attrs: { a: 1 } }, { id: "y" }],
    edges: [{ id: "e", attrs: { "i2t:predicate": "in" } }],
    incidences: [
      { edge: "e", node: "x", role: "source" },
      { edge: "e", node: "y", role: "target" },
    ],
  };
  const s2: CanonicalHypergraph = {
    nodes: [{ id: "x", attrs: { a: 2, b: 3 } }, { id: "z" }],
    edges: [{ id: "e", attrs: { "i2t:predicate": "other" } }],
    incidences: [
      { edge: "e", node: "x", role: "source" },
      { edge: "e", node: "z", role: "target" },
    ],
  };
  const before = structuredClone([s1, s2]);
  const m = mergeHypergraphShards([s1, s2]);
  assert.deepStrictEqual([s1, s2], before);
  assert.deepStrictEqual(
    m.nodes.map((n) => n.id),
    ["x", "y", "z"],
  );
  assert.deepStrictEqual(m.nodes[0].attrs, { a: 1, b: 3 });
  assert.strictEqual(m.edges.length, 1);
  assert.strictEqual(m.edges[0].attrs?.["i2t:predicate"], "in");
  assert.strictEqual(m.incidences.length, 3);
  assert.strictEqual(m.metadata?.["i2t:library"], "lib");
});

test("stampBundle writes counts, fingerprints and identity, and is idempotent", async () => {
  const b = bundle();
  const s1 = await stampBundle(b);
  assert.notStrictEqual(s1, b);
  assert.strictEqual(b.manifest.sha256, undefined, "input unchanged");
  assert.deepStrictEqual(s1.manifest.counts, { nodes: 3, edges: 1, incidences: 2 });
  assert.strictEqual(s1.hypergraph.metadata?.["i2t:bundle"], "ops");
  assert.strictEqual(s1.hypergraph.metadata?.["schema:name"], "Ops");
  assert.strictEqual(
    s1.manifest.sha256?.["ops.hypergraph.topothink.json"],
    await sha256Hex(serializeJson(s1.hypergraph)),
  );
  assert.strictEqual(s1.manifest.sha256?.["ops.md"], await sha256Hex(b.inlineText as string));
  const s2 = await stampBundle(s1);
  assert.deepStrictEqual(s2.manifest, s1.manifest);
  assert.deepStrictEqual((await checkBundle(s2)).errors, []);
});

test("a graph read from disk keeps the fingerprint of its bytes", async () => {
  const doc = graph();
  rememberLoadedSha(doc, "f".repeat(64));
  const b = bundle({
    hypergraph: doc,
    manifest: {
      rights: "harold",
      sha256: { "ops.hypergraph.topothink.json": "f".repeat(64) },
      locked: { hypergraph: true },
    },
  });
  const r = await checkBundle(b);
  assert.deepStrictEqual(r.errors, []);
});

test("changing a locked file needs a reason, quoting the lock note", async () => {
  const note = "spelling may be corrected against the printed book; no other change";
  const stamped = await stampBundle(bundle());
  const locked: LoadedBundle = {
    ...stamped,
    manifest: { ...stamped.manifest, locked: { text: note } },
  };
  const edited: LoadedBundle = { ...locked, inlineText: "Chapter one, changed." };
  await assert.rejects(stampBundle(edited), (err: Error) => {
    assert.ok(err.message.includes(note));
    assert.ok(err.message.includes("ops.md"));
    return true;
  });
  const check = await checkBundle(edited);
  assert.strictEqual(check.ok, false);
  assert.ok(check.errors[0].includes(note));

  const changed = await stampBundle(edited, { changeLockedReason: "typo", by: "harold" });
  assert.deepStrictEqual(changed.manifest.locked, { text: note }, "lock kept");
  const h = changed.manifest.history?.slice(-1)[0];
  assert.strictEqual(h?.by, "harold");
  assert.ok(String(h?.what).includes("typo"));
  assert.strictEqual(h?.sha256_before, stamped.manifest.sha256?.["ops.md"]);
  assert.strictEqual(h?.sha256_after, await sha256Hex("Chapter one, changed."));
  assert.strictEqual((await checkBundle(changed)).ok, true);
});

test("a changed graph bumps the version", async () => {
  const s = await stampBundle(bundle({ manifest: { rights: "harold", version: 1 } }));
  const edited = recordHumanReading(s, {
    by: "harold",
    editor: "json-edit",
    date: "2026-12-16",
    add: { nodes: [{ id: "d" }] },
  });
  const s2 = await stampBundle(edited);
  assert.strictEqual(s2.manifest.version, 2);
  assert.strictEqual(s2.hypergraph.metadata?.["i2t:bundle_version"], 2);
});

test("saveBundleProjection records where a projection came from", async () => {
  const b = await stampBundle(bundle());
  const svg = "<svg/>";
  const p = await saveBundleProjection(b, "svg", svg, {
    file: "ops.svg",
    madeBy: "exoskeleton json-graph",
    versioned: false,
  });
  const entry = p.manifest.projections?.svg;
  assert.strictEqual(entry?.file, "ops.svg");
  assert.strictEqual(entry?.made_by, "exoskeleton json-graph");
  assert.strictEqual(entry?.made_from, "ops.hypergraph.topothink.json");
  assert.strictEqual(entry?.made_from_sha256, b.manifest.sha256?.["ops.hypergraph.topothink.json"]);
  assert.strictEqual(entry?.sha256, await sha256Hex(svg));
  assert.strictEqual(entry?.versioned, false);
  assert.strictEqual(p.projectionsData?.svg, svg);
  assert.strictEqual(b.manifest.projections, undefined, "input unchanged");
  assert.deepStrictEqual((await checkBundle(p)).warnings, []);
  const missing = { ...p, projectionsData: {} };
  assert.ok((await checkBundle(missing)).errors[0].includes("ops.svg"));
});

test("recordHumanReading adds a reading with who, with what and when", () => {
  const b = bundle();
  const r = recordHumanReading(b, {
    by: "harold",
    editor: "json-dyadic",
    date: "2026-12-16",
    add: {
      nodes: [{ id: "d", attrs: { label: "D" } }],
      edges: [{ id: "e2", attrs: { "i2t:predicate": "knows" } }],
      incidences: [
        { edge: "e2", node: "d", role: "source" },
        { edge: "e2", node: "b", role: "target" },
      ],
    },
    remove: { edges: ["e1"] },
  });
  assert.deepStrictEqual(b.hypergraph, graph(), "input unchanged");
  const d = r.hypergraph.nodes.find((n) => n.id === "d");
  assert.deepStrictEqual(d?.attrs, {
    "i2t:asserted_by": "harold",
    "i2t:edited_with": "json-dyadic",
    "i2t:asserted_on": "2026-12-16",
    label: "D",
  });
  assert.ok(!r.hypergraph.edges.some((e) => e.id === "e1"));
  assert.ok(!r.hypergraph.incidences.some((i) => i.edge === "e1"));
  assert.strictEqual(r.hypergraph.incidences.length, 2);
  const h = r.manifest.history?.slice(-1)[0];
  assert.strictEqual(h?.by, "harold");
  assert.ok(String(h?.what).includes("json-dyadic"));
});

test("node text: path through the resolver, with drift", async () => {
  const files: Record<string, string> = { "poems/one.md": "A poem.\n" };
  const reads: string[] = [];
  const resolver: ContentResolver = {
    async readText(p) {
      reads.push(p);
      return files[p] ?? null;
    },
  };
  const doc: CanonicalHypergraph = {
    nodes: [
      {
        id: "p1",
        attrs: {
          label: "One",
          "i2t:path": "poems/one.md",
          "i2t:sha256": await sha256Hex("A poem.\n"),
        },
      },
      { id: "p2", attrs: { label: "Two", "i2t:path": "poems/one.md", "i2t:sha256": "0" } },
      { id: "p3", attrs: { label: "Gone", "i2t:path": "poems/gone.md" } },
    ],
    edges: [],
    incidences: [],
  };
  const b = bundle({ bundleKind: "structure-only", hypergraph: doc, inlineText: null, resolver });
  const r1 = await resolveNodeText(b, "p1");
  assert.deepStrictEqual(r1, {
    nodeId: "p1",
    title: "One",
    content: "A poem.\n",
    path: "poems/one.md",
    sha256Drifted: false,
  });
  assert.strictEqual((await resolveNodeText(b, "p2")).sha256Drifted, true);
  const gone = await resolveNodeText(b, "p3");
  assert.strictEqual(gone.content, null);
  assert.strictEqual(gone.path, "poems/gone.md");
  assert.deepStrictEqual(reads, ["poems/one.md", "poems/one.md", "poems/gone.md"]);
});

test("node text: a failing resolver falls back to evidence", async () => {
  const resolver: ContentResolver = {
    async readText() {
      throw new Error("offline");
    },
  };
  const doc = graph();
  doc.nodes[1].attrs = { ...doc.nodes[1].attrs, "i2t:path": "b.md" };
  const b = bundle({ hypergraph: doc, resolver });
  const r = await resolveNodeText(b, "b");
  assert.strictEqual(r.content, "b said so");
});

test("node text: source_file excerpts from the inline text", async () => {
  const doc = graph();
  doc.nodes.push(
    { id: "p", attrs: { source_file: "ops.md", source_char_offset: 14 } },
    { id: "q", attrs: { source_file: "ops.md", source_line: 5 } },
    { id: "w", attrs: { source_file: "ops.md" } },
  );
  const b = bundle({ hypergraph: doc });
  assert.strictEqual((await resolveNodeText(b, "p")).content, "Second paragraph.");
  assert.strictEqual((await resolveNodeText(b, "q")).content, "Third.");
  assert.strictEqual((await resolveNodeText(b, "w")).content, b.inlineText);
});

test("node text: own text, then own and incident evidence, then null", async () => {
  const b = bundle();
  assert.strictEqual((await resolveNodeText(b, "a")).content, "A's own words.");
  assert.strictEqual((await resolveNodeText(b, "c")).content, "c saw a");
  assert.strictEqual((await resolveNodeText(b, "missing")).content, null);
});

test("buildBundleTextBlocks makes one block per entity node", async () => {
  const b = bundle();
  const blocks = await buildBundleTextBlocks(b, hypergraphToDyadic(b.hypergraph));
  assert.deepStrictEqual(
    blocks.map((x) => [x.id, x.title, x.content]),
    [
      ["a", "A", "A's own words."],
      ["b", "B", "b said so"],
      ["c", "C", "c saw a"],
    ],
  );
  assert.strictEqual(blocks[0].color, null);
  assert.deepStrictEqual(blocks[0].allAttrs, b.hypergraph.nodes[0].attrs);
});
