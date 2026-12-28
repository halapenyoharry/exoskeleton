import { test } from "node:test";
import assert from "node:assert";
import { buildBundleEnvelope, joinPath, loadBundleFromFiles } from "./io.ts";
import { checkBundle, saveBundleProjection, serializeJson, sha256Hex } from "./stamp.ts";
import { resolveNodeText } from "./fulltext.ts";
import { bundleFromJsonText } from "./from-json.ts";

const enc = (s: string) => new TextEncoder().encode(s);

/** In-memory folder: each read is counted so the tests can see what was touched. */
function folder(files: Record<string, string | Uint8Array>) {
  const reads: string[] = [];
  const entries = new Map<string, () => Promise<Uint8Array>>();
  for (const [path, body] of Object.entries(files)) {
    entries.set(path, async () => {
      reads.push(path);
      return typeof body === "string" ? enc(body) : body;
    });
  }
  return { entries, reads };
}

const graph = {
  metadata: { title: "Tiny" },
  nodes: [
    { id: "a", attrs: { label: "A", source_file: "tiny.md", source_line: 1 } },
    { id: "b", attrs: { label: "B" } },
  ],
  edges: [{ id: "e", attrs: { "i2t:predicate": "knows" } }],
  incidences: [
    { edge: "e", node: "a", role: "source" },
    { edge: "e", node: "b", role: "target" },
  ],
};

test("joinPath normalizes and may leave the root", () => {
  assert.strictEqual(joinPath("x.src-bundle", "..", "poems/one.md"), "poems/one.md");
  assert.strictEqual(joinPath("", "..", "one.md"), "../one.md");
  assert.strictEqual(joinPath("./a//b/", "./c"), "a/b/c");
});

test("loads a picked .src-bundle folder that holds its content", async () => {
  const graphText = JSON.stringify(graph, null, 1);
  const { entries } = folder({
    "manifest.json": JSON.stringify({
      rights: "harold",
      title: "Tiny",
      sha256: { "tiny.hypergraph.topothink.json": await sha256Hex(graphText) },
      locked: { hypergraph: "no change without Harold" },
      projections: { svg: { file: "tiny.svg" } },
    }),
    "tiny.hypergraph.topothink.json": graphText,
    "tiny.md": "First line.\nSecond.",
    "tiny.svg": "<svg/>",
  });
  const b = await loadBundleFromFiles(entries, "tiny.src-bundle");
  assert.strictEqual(b.id, "tiny");
  assert.strictEqual(b.slug, "tiny");
  assert.strictEqual(b.title, "Tiny");
  assert.strictEqual(b.bundleKind, "content-included");
  assert.deepStrictEqual(b.hypergraph, graph);
  assert.strictEqual(b.inlineText, "First line.\nSecond.");
  assert.strictEqual(b.projectionsData?.svg, "<svg/>");
  assert.strictEqual(b.origin, "folder:tiny.src-bundle");
  // the locked graph is unchanged: its fingerprint is that of the bytes read
  assert.deepStrictEqual((await checkBundle(b)).errors, []);
  assert.strictEqual((await resolveNodeText(b, "a")).content, "First line.\nSecond.");
});

test("loads a .topothink library by joining its shards", async () => {
  const shard = (id: string, place: string) =>
    JSON.stringify({
      nodes: [
        { id: "lib", attrs: { label: "library" } },
        { id, attrs: { label: id, "i2t:path": place } },
      ],
      edges: [{ id: `in:${id}`, attrs: { "i2t:predicate": "located_in" } }],
      incidences: [
        { edge: `in:${id}`, node: id, role: "source" },
        { edge: `in:${id}`, node: "lib", role: "target" },
      ],
    });
  const { entries, reads } = folder({
    ".topothink/manifest.json": JSON.stringify({
      "i2t:library": "lib-1",
      "i2t:adapter": "adapters/folder_to_hypergraph.py",
      shards: {
        "folders/b.hypergraph.topothink.json": "x",
        "folders/a.hypergraph.topothink.json": "y",
      },
    }),
    ".topothink/folders/a.hypergraph.topothink.json": shard("A", "Book A"),
    ".topothink/folders/b.hypergraph.topothink.json": shard("B", "Book B"),
    "Book A/track01.mp3": new Uint8Array([1, 2, 3]),
    "Book B/cover.jpg": new Uint8Array([4, 5]),
  });
  const b = await loadBundleFromFiles(entries, "Media");
  assert.strictEqual(b.bundleKind, "topothink-library");
  assert.strictEqual(b.id, "lib-1");
  assert.strictEqual(b.title, "library graph of Media");
  assert.deepStrictEqual(
    b.hypergraph.nodes.map((n) => n.id),
    ["lib", "A", "B"],
  );
  assert.strictEqual(b.hypergraph.incidences.length, 4);
  assert.ok(!reads.some((r) => !r.startsWith(".topothink/")), "media never read");
  const bytes = await b.resolver?.readBytes?.("Book A/track01.mp3");
  assert.deepStrictEqual(bytes, new Uint8Array([1, 2, 3]));
  assert.deepStrictEqual(reads.slice(-1), ["Book A/track01.mp3"]);
});

test("loads a structure-only bundle from the folder that holds it, reading content lazily", async () => {
  const poemGraph = {
    nodes: [{ id: "p1", attrs: { label: "One", "i2t:path": "one.md" } }],
    edges: [],
    incidences: [],
  };
  const { entries, reads } = folder({
    "humans.src-bundle/manifest.json": JSON.stringify({
      rights: "harold",
      kind: "collection",
      content: { held: "beside the bundle", root: ".." },
      files: { text: null },
    }),
    "humans.src-bundle/humans.hypergraph.topothink.json": JSON.stringify(poemGraph),
    "one.md": "A poem.",
    "two.md": "Another.",
  });
  const b = await loadBundleFromFiles(entries, "humans-me-you");
  assert.strictEqual(b.slug, "humans");
  assert.strictEqual(b.bundleKind, "structure-only");
  assert.strictEqual(b.inlineText, null);
  assert.ok(!reads.includes("one.md") && !reads.includes("two.md"), "content not read on load");
  assert.strictEqual((await resolveNodeText(b, "p1")).content, "A poem.");
  assert.ok(reads.includes("one.md"));
  assert.ok(!reads.includes("two.md"));
});

test("a picked bundle folder with content beside it reads through readOutside", async () => {
  const { entries } = folder({
    "manifest.json": JSON.stringify({ content: { held: "beside the bundle" } }),
    "solo.hypergraph.topothink.json": JSON.stringify({
      nodes: [{ id: "p", attrs: { "i2t:path": "p.md" } }],
      edges: [],
      incidences: [],
    }),
  });
  const asked: string[] = [];
  const b = await loadBundleFromFiles(entries, "solo.src-bundle", async (p) => {
    asked.push(p);
    return p === "../p.md" ? enc("beside") : null;
  });
  assert.strictEqual((await resolveNodeText(b, "p")).content, "beside");
  assert.deepStrictEqual(asked, ["../p.md"]);
  const without = await loadBundleFromFiles(entries, "solo.src-bundle");
  assert.strictEqual((await resolveNodeText(without, "p")).content, null);
});

test("a folder with no bundle in it is shown as the folder it is", async () => {
  const { entries } = folder({ "notes.txt": "hi" });
  const b = await loadBundleFromFiles(entries, "Desktop");
  assert.strictEqual(b.title, "Desktop");
  assert.strictEqual(await b.resolver?.readText("notes.txt"), "hi");
});

test("buildBundleEnvelope includes projections and round-trips through bundleFromJsonText intact", async () => {
  const { entries } = folder({
    "manifest.json": JSON.stringify({
      slug: "tiny",
      rights: "harold",
      title: "Tiny",
    }),
    "tiny.hypergraph.topothink.json": JSON.stringify(graph),
    "tiny.md": "First line.\nSecond.",
  });
  const loaded = await loadBundleFromFiles(entries, "tiny.src-bundle");
  const withProj = await saveBundleProjection(
    loaded,
    "textual-graph",
    {
      kind: "exoskeleton.textual-graph.v1",
      nodes: { a: { x: 100, y: 150, width: 280, height: 96, revealLevel: "sentence" } },
    },
    {
      file: "projections/textual-graph.projection.json",
      madeBy: "exoskeleton:textual-graph",
      versioned: true,
    },
  );

  const envelope = buildBundleEnvelope(withProj);
  assert.deepStrictEqual(envelope.projections, withProj.projectionsData);
  assert.strictEqual(envelope.text, "First line.\nSecond.");

  const parsed = bundleFromJsonText(serializeJson(envelope), "tiny.src-bundle.json", () => false);
  assert.ok(parsed.ok);
  assert.strictEqual(parsed.shape, "envelope");
  assert.strictEqual(parsed.bundle.id, "tiny");
  assert.strictEqual(parsed.bundle.inlineText, "First line.\nSecond.");
  assert.deepStrictEqual(parsed.bundle.manifest, withProj.manifest);
  assert.deepStrictEqual(parsed.bundle.hypergraph, withProj.hypergraph);
  assert.deepStrictEqual(parsed.bundle.projectionsData, withProj.projectionsData);
  assert.deepStrictEqual((await checkBundle(parsed.bundle)).errors, []);
});

test("buildBundleEnvelope fills manifest.slug from bundle.slug when missing", async () => {
  const { entries } = folder({
    "manifest.json": JSON.stringify({
      rights: "harold",
      title: "No Slug",
    }),
    "no-slug.hypergraph.topothink.json": JSON.stringify(graph),
  });
  const loaded = await loadBundleFromFiles(entries, "no-slug.src-bundle");
  assert.strictEqual(loaded.manifest.slug, undefined);
  assert.strictEqual(loaded.slug, "no-slug");

  const envelope = buildBundleEnvelope(loaded);
  assert.strictEqual(envelope.manifest.slug, "no-slug");
  // Original manifest object is not mutated.
  assert.strictEqual(loaded.manifest.slug, undefined);
});
