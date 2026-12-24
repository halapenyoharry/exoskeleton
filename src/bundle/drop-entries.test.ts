import { test } from "node:test";
import assert from "node:assert";
import { collectDroppedEntries, type DropEntry, type DropFile } from "./drop-entries.ts";
import { loadBundleFromFiles } from "./io.ts";

function fakeFile(name: string, content: string): DropFile {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    text: async () => content,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

function fileEntry(name: string, content: string): DropEntry {
  return {
    name,
    isFile: true,
    isDirectory: false,
    file: (resolve) => resolve(fakeFile(name, content)),
  };
}

/** Fake directory whose reader yields entries across multiple batches to exercise the loop. */
function dirEntry(name: string, children: DropEntry[], batchSize = 1): DropEntry {
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      let idx = 0;
      return {
        readEntries: (resolve) => {
          if (idx >= children.length) {
            resolve([]);
            return;
          }
          const slice = children.slice(idx, idx + batchSize);
          idx += batchSize;
          resolve(slice);
        },
      };
    },
  };
}

test("collectDroppedEntries walks nested folders across readEntries batches", async () => {
  const manifest = JSON.stringify({
    slug: "tiny",
    title: "Tiny",
    rights: "harold",
    projections: {
      layout: { file: "projections/layout.json" },
    },
  });
  const graph = JSON.stringify({
    nodes: [{ id: "a", attrs: { label: "A" } }],
    edges: [],
    incidences: [],
  });
  const proj = JSON.stringify({ nodes: { a: { x: 1, y: 2 } } });

  const dropped = dirEntry(
    "tiny.src-bundle",
    [
      fileEntry("manifest.json", manifest),
      fileEntry("tiny.hypergraph.topothink.json", graph),
      dirEntry("projections", [fileEntry("layout.json", proj)], 1),
    ],
    2,
  );

  const collected = await collectDroppedEntries([dropped, fileEntry("extra.json", "{}")]);
  assert.deepStrictEqual(collected.errors, []);
  assert.strictEqual(collected.folders.length, 1);
  assert.strictEqual(collected.files.length, 1);
  assert.strictEqual(collected.files[0].name, "extra.json");

  const folder = collected.folders[0];
  assert.strictEqual(folder.name, "tiny.src-bundle");
  assert.deepStrictEqual([...folder.entries.keys()].sort(), [
    "manifest.json",
    "projections/layout.json",
    "tiny.hypergraph.topothink.json",
  ]);

  const loaded = await loadBundleFromFiles(folder.entries, folder.name);
  assert.strictEqual(loaded.slug, "tiny");
  assert.strictEqual(loaded.title, "Tiny");
  assert.deepStrictEqual(loaded.projectionsData, { layout: { nodes: { a: { x: 1, y: 2 } } } });
});

test("collectDroppedEntries preserves child bundle folder prefix inside a parent folder", async () => {
  const manifest = JSON.stringify({ slug: "poems", title: "Poems", rights: "harold" });
  const graph = JSON.stringify({ nodes: [{ id: "p1" }], edges: [], incidences: [] });
  const parent = dirEntry("library", [
    dirEntry("poems.src-bundle", [
      fileEntry("manifest.json", manifest),
      fileEntry("poems.hypergraph.topothink.json", graph),
    ]),
  ]);

  const collected = await collectDroppedEntries([parent]);
  assert.deepStrictEqual(collected.errors, []);
  const folder = collected.folders[0];
  assert.deepStrictEqual([...folder.entries.keys()].sort(), [
    "poems.src-bundle/manifest.json",
    "poems.src-bundle/poems.hypergraph.topothink.json",
  ]);
  const loaded = await loadBundleFromFiles(folder.entries, folder.name);
  assert.strictEqual(loaded.slug, "poems");
  assert.strictEqual(loaded.title, "Poems");
});
