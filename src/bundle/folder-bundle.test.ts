import assert from "node:assert/strict";
import { test } from "node:test";
import { FOLDER_FILE_LIMIT, folderToBundle } from "./folder-bundle.ts";
import { listContainmentEdges } from "./groupings.ts";

const none = { readText: async () => null };

test("a folder is a container of what is in it, through any depth", () => {
  const b = folderToBundle(
    ["b.txt", "pics/two.png", "pics/10.png", "pics/old/x.jpg"],
    "Trip",
    none,
  );
  const held = new Map(
    listContainmentEdges(b.hypergraph).map((g) => [g.containerLabel, g.memberIds]),
  );
  assert.deepEqual(held.get("Trip"), ["file:b.txt", "folder:pics"]);
  assert.deepEqual(held.get("old"), ["file:pics/old/x.jpg"]);
  assert.deepEqual(
    new Set(held.get("pics")),
    new Set(["file:pics/two.png", "file:pics/10.png", "folder:pics/old"]),
  );
  const png = b.hypergraph.nodes.find((n) => n.id === "file:pics/two.png");
  assert.equal(png?.attrs?.["schema:encodingFormat"], "image/png");
  assert.equal(png?.attrs?.["i2t:path"], "pics/two.png");
});

test("hidden files are left out, and an empty or enormous folder says so", () => {
  const b = folderToBundle([".DS_Store", "a.md", ".git/HEAD", "node_modules/x/y.js"], "P", none);
  assert.equal(b.hypergraph.nodes.length, 2);
  assert.throws(() => folderToBundle([".DS_Store"], "Empty", none), /no files/);
  const many = Array.from({ length: FOLDER_FILE_LIMIT + 1 }, (_, i) => `${i}.txt`);
  assert.throws(() => folderToBundle(many, "Big", none), /Open a folder inside it/);
});
