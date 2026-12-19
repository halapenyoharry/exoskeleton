import assert from "node:assert";
import { test } from "node:test";
import { resolveNodeText } from "../../bundle/fulltext.ts";
import type { LoadedBundle } from "../../bundle/types.ts";
import {
  dirOfPath,
  findHeadingLine,
  resolveWikiLink,
  wikiCandidateNames,
  type WikiResolveDeps,
} from "./wiki-resolve.ts";

function makeBundle(partial: Partial<LoadedBundle> & { id: string; slug: string }): LoadedBundle {
  return {
    id: partial.id,
    slug: partial.slug,
    title: partial.title ?? partial.slug,
    bundleKind: partial.bundleKind ?? "content-included",
    manifest: partial.manifest ?? { rights: "harold" },
    hypergraph: partial.hypergraph ?? { nodes: [], edges: [], incidences: [] },
    inlineText: partial.inlineText,
    resolver: partial.resolver,
    origin: partial.origin,
  };
}

function makeDeps(
  diskFiles: Record<string, string>,
  bundles: LoadedBundle[] = [],
  openEditors: { panelId: string; filePath?: string | null }[] = [],
  tauri = true,
): { deps: WikiResolveDeps; reads: string[] } {
  const reads: string[] = [];
  const deps: WikiResolveDeps = {
    inTauri: () => tauri,
    fileSignature: async (p) => (p in diskFiles ? `1:${diskFiles[p].length}` : null),
    readTextFileAt: async (p) => {
      reads.push(p);
      if (!(p in diskFiles)) throw new Error(`ENOENT: ${p}`);
      return diskFiles[p];
    },
    listBundles: () => bundles,
    resolveNodeText,
    openEditors,
  };
  return { deps, reads };
}

test("wikiCandidateNames tries .md, .markdown, .txt, bare, and dashed fallback", () => {
  assert.deepStrictEqual(wikiCandidateNames("other note"), [
    "other note.md",
    "other note.markdown",
    "other note.txt",
    "other note",
    "other-note.md",
  ]);
  assert.deepStrictEqual(wikiCandidateNames("exact.md"), ["exact.md"]);
  assert.strictEqual(dirOfPath("/Users/harold/notes/index.md"), "/Users/harold/notes");
  assert.strictEqual(dirOfPath("chapter-1/index.md"), "chapter-1");
  assert.strictEqual(dirOfPath("untitled.md"), null);
});

test("resolves against the folder of the open file FIRST on disk before other folders or bundles", async () => {
  const sameFolderBundle = makeBundle({
    id: "b1",
    slug: "other-note",
    inlineText: "# From bundle root\n",
  });
  const { deps } = makeDeps(
    {
      "/vault/other note.md": "# Vault root version\n",
      "/vault/sub/other note.md": "# Subfolder sibling version\n",
    },
    [sameFolderBundle],
  );

  const res = await resolveWikiLink("other note", "/vault/sub/current.md", deps);
  assert.deepStrictEqual(res, {
    kind: "file",
    path: "/vault/sub/other note.md",
    text: "# Subfolder sibling version\n",
  });
});

test("resolves against the folder of the open file FIRST inside a bundle resolver on the web", async () => {
  const files: Record<string, string> = {
    "other note.md": "# Root note\n",
    "notes/daily/other note.md": "# Sibling daily note\n",
  };
  const bundle = makeBundle({
    id: "web-vault",
    slug: "web-vault",
    bundleKind: "structure-only",
    manifest: {
      rights: "harold",
      documents: [
        { file: "notes/daily/today.md", sha256: "a" },
        { file: "notes/daily/other note.md", sha256: "b" },
        { file: "other note.md", sha256: "c" },
      ],
    },
    resolver: {
      readText: async (rel) => files[rel] ?? null,
    },
  });

  const { deps } = makeDeps({}, [bundle], [], false);
  const res = await resolveWikiLink("other note", "notes/daily/today.md", deps);
  assert.deepStrictEqual(res, {
    kind: "file",
    path: "notes/daily/other note.md",
    text: "# Sibling daily note\n",
  });
});

test("focuses an already-open editor panel instead of opening a duplicate", async () => {
  const { deps, reads } = makeDeps(
    { "/vault/other note.md": "# Disk text\n" },
    [],
    [{ panelId: "editor-9f2a", filePath: "/vault/other note.md" }],
  );

  const res = await resolveWikiLink("other note", "/vault/index.md", deps);
  assert.deepStrictEqual(res, {
    kind: "existing-panel",
    panelId: "editor-9f2a",
    path: "/vault/other note.md",
  });
  assert.deepStrictEqual(reads, [], "need not re-read disk when the panel is already open");
});

test("resolves bundle inlineText and hypergraph node text on the bundle bus", async () => {
  const inlineBundle = makeBundle({
    id: "b-inline",
    slug: "field-notes",
    title: "Field Notes",
    inlineText: "# Field Notes\n\nBody.\n",
  });
  const nodeBundle = makeBundle({
    id: "b-nodes",
    slug: "archive",
    hypergraph: {
      nodes: [
        {
          id: "node:architecture",
          attrs: {
            label: "Architecture Sketch",
            "i2t:path": "docs/architecture-sketch.md",
            text: "# Architecture Sketch\n\nDetails here.\n",
          },
        },
      ],
      edges: [],
      incidences: [],
    },
  });

  const { deps } = makeDeps({}, [inlineBundle, nodeBundle], [], false);

  const hitInline = await resolveWikiLink("Field Notes", null, deps);
  assert.deepStrictEqual(hitInline, {
    kind: "file",
    path: "field-notes.md",
    text: "# Field Notes\n\nBody.\n",
  });

  const hitNode = await resolveWikiLink("Architecture Sketch", null, deps);
  assert.deepStrictEqual(hitNode, {
    kind: "file",
    path: "docs/architecture-sketch.md",
    text: "# Architecture Sketch\n\nDetails here.\n",
  });
});

test("returns null and creates nothing when no matching file exists", async () => {
  const diskSnapshot = { "/vault/index.md": "# Index\n" };
  const { deps, reads } = makeDeps(diskSnapshot, [], [], true);

  const res = await resolveWikiLink("nonexistent note", "/vault/index.md", deps);
  assert.strictEqual(res, null);
  assert.deepStrictEqual(reads, []);
  assert.deepStrictEqual(diskSnapshot, { "/vault/index.md": "# Index\n" });
});

test("same-file heading links return kind 'same-file' and findHeadingLine locates ATX & Setext headings", async () => {
  const { deps } = makeDeps({}, [], [], false);
  assert.deepStrictEqual(await resolveWikiLink("", "notes.md", deps), { kind: "same-file" });

  const doc = [
    "---",
    "title: Ignore me",
    "---",
    "",
    "```sh",
    "# Deep Dive",
    "```",
    "",
    "## **Deep Dive** ##",
    "",
    "Setext Part",
    "-----------",
  ].join("\n");

  assert.strictEqual(findHeadingLine(doc, "Deep Dive"), 9);
  assert.strictEqual(findHeadingLine(doc, "deep-dive"), 9);
  assert.strictEqual(findHeadingLine(doc, "Setext Part"), 11);
  assert.strictEqual(findHeadingLine(doc, "Missing Section"), null);
});
