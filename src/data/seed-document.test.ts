import { test } from "node:test";
import assert from "node:assert";
import { seedDocumentTitle, seedDocumentUrl } from "./seed-document.ts";

test("seedDocumentUrl is undefined unless a build sets one", () => {
  assert.strictEqual(seedDocumentUrl(""), undefined);
  assert.strictEqual(seedDocumentUrl("   "), undefined);
  assert.strictEqual(seedDocumentUrl(" doc.json "), "doc.json");
});

test("seedDocumentTitle reads an i2t file's title, else the fallback", () => {
  assert.strictEqual(seedDocumentTitle({ metadata: { title: "A title" } }, "f"), "A title");
  assert.strictEqual(
    seedDocumentTitle({ metadata: { "source-metadata": { "schema:name": "Bundle" } } }, "f"),
    "Bundle",
  );
  assert.strictEqual(seedDocumentTitle({ nodes: [] }, "fallback.json"), "fallback.json");
  assert.strictEqual(seedDocumentTitle(null, "fallback.json"), "fallback.json");
});

test("needsSeed is true for a missing or empty stored document only", async () => {
  const { needsSeed } = await import("./seed-document.ts");
  for (const v of [undefined, null, "", [], {}]) assert.strictEqual(needsSeed(v), true);
  assert.strictEqual(needsSeed({ nodes: [] }), false);
  assert.strictEqual(needsSeed([1]), false);
});
