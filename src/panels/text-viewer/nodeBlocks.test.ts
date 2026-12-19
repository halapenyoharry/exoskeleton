import { test } from "node:test";
import assert from "node:assert";
import {
  blockIdForNode,
  buildNodeBlocks,
  mergeResolvedBlocks,
  shouldFollowNodeBroadcast,
  shouldScrollOnBroadcast,
  visibleBlocks,
} from "./nodeBlocks.ts";
import {
  buildBundleTextBlocks,
  hypergraphToDyadic,
  type LoadedBundle,
} from "../../bundle/index.ts";
import { getPanes } from "../../chrome/panes-registry.ts";
import { textViewerPanes } from "../../chrome/panes/text-viewer.panes.ts";

test("buildNodeBlocks extracts entity nodes and skips synthetic hyperedge rows", () => {
  const dyadic = {
    nodes: [
      { id: "n1", label: "Alice", kind: "node" as const, attrs: { text: "Hello", group: "hero" } },
      { id: "he1", label: "contains", kind: "hyperedge" as const },
      { id: "r1", label: "Saying", kind: "edge-as-node" as const, attrs: { role: "claim" } },
    ],
  };
  const blocks = buildNodeBlocks(dyadic);
  assert.deepStrictEqual(
    blocks.map((b) => b.id),
    ["n1", "r1"],
  );
  assert.strictEqual(blocks[0].content, "Hello");
  assert.strictEqual(blocks[0].allAttrs.group, "hero");
});

test("resolve structure-only i2t:path, source_file offsets, edge i2t:evidence, and attrs.text", async () => {
  const prose = "First paragraph here.\n\nSecond paragraph from offset.";
  const bundle: LoadedBundle = {
    id: "test-bundle",
    slug: "test-bundle",
    title: "Test Bundle",
    bundleKind: "structure-only",
    manifest: {
      slug: "test-bundle",
      files: { text: null },
      content: { held: "beside the bundle" },
    },
    resolver: {
      readText: async (rel) => {
        if (rel === "chapters/ch1.md") return "# Chapter 1\n\nResolved from path.";
        if (rel === "source.md") return prose;
        return null;
      },
    },
    hypergraph: {
      nodes: [
        { id: "path-node", attrs: { label: "Path Node", "i2t:path": "chapters/ch1.md" } },
        {
          id: "offset-node",
          attrs: {
            label: "Offset Node",
            source_file: "source.md",
            source_char_offset: prose.indexOf("Second"),
          },
        },
        { id: "evidence-node", attrs: { label: "Evidence Node" } },
        { id: "inline-node", attrs: { label: "Inline Node", text: "Direct attrs.text" } },
      ],
      edges: [
        {
          id: "e1",
          attrs: {
            "i2t:predicate": "mentions",
            "i2t:evidence": "Quoted evidence from incident edge.",
          },
        },
      ],
      incidences: [
        { edge: "e1", node: "evidence-node", role: "source" },
        { edge: "e1", node: "inline-node", role: "target" },
      ],
    },
  };

  const dyadic = hypergraphToDyadic(bundle.hypergraph);
  const sync = buildNodeBlocks(dyadic);
  const resolved = mergeResolvedBlocks(sync, await buildBundleTextBlocks(bundle, dyadic));

  const byId = new Map(resolved.map((b) => [b.id, b]));
  assert.strictEqual(byId.get("path-node")?.content, "# Chapter 1\n\nResolved from path.");
  assert.strictEqual(byId.get("path-node")?.path, "chapters/ch1.md");
  assert.strictEqual(byId.get("offset-node")?.content, "Second paragraph from offset.");
  assert.strictEqual(byId.get("evidence-node")?.content, "Quoted evidence from incident edge.");
  assert.strictEqual(byId.get("inline-node")?.content, "Direct attrs.text");
});

test("non-graph input yields no blocks", () => {
  assert.deepStrictEqual(buildNodeBlocks({}), []);
  assert.deepStrictEqual(buildNodeBlocks(null), []);
});

test("when scrollOnHover is true (default), both selection (hover) and focus (click) scroll", () => {
  assert.strictEqual(shouldFollowNodeBroadcast("selection", true), true);
  assert.strictEqual(shouldFollowNodeBroadcast("focus", true), true);
  assert.strictEqual(shouldScrollOnBroadcast("selection", "n1", true), true);
  assert.strictEqual(shouldScrollOnBroadcast("focus", "n1", true), true);
  assert.strictEqual(shouldScrollOnBroadcast("selection", null, true), false);
});

test("when scrollOnHover is false (click only), selection (hover) is ignored and focus (click) scrolls", () => {
  assert.strictEqual(shouldFollowNodeBroadcast("selection", false), false);
  assert.strictEqual(shouldFollowNodeBroadcast("focus", false), true);
  assert.strictEqual(shouldScrollOnBroadcast("selection", "n1", false), false);
  assert.strictEqual(shouldScrollOnBroadcast("selection", null, false), false);
  assert.strictEqual(shouldScrollOnBroadcast("focus", "n1", false), true);
  assert.strictEqual(shouldScrollOnBroadcast("focus", null, false), false);
});

test("text-viewer controls pane registers scroll on hover toggle", () => {
  const panes = getPanes("text-viewer");
  assert.deepStrictEqual(panes, textViewerPanes);
  assert.strictEqual(panes?.[0]?.id, "scroll");
  const cell = panes?.[0]?.body?.cells[0];
  assert.strictEqual(cell?.type, "toggle");
  assert.strictEqual(cell?.param, "scrollOnHover");
  assert.strictEqual(cell?.label, "scroll on hover");
});

test("visibleBlocks with textOnly keeps only blocks that carry text, in order", () => {
  const blocks = buildNodeBlocks({
    nodes: [
      { id: "e1", label: "Entity", kind: "node" as const },
      { id: "p1", label: "p1", kind: "node" as const, attrs: { text: "First paragraph." } },
      { id: "p2", label: "p2", kind: "node" as const, attrs: { text: "   " } },
      { id: "p3", label: "p3", kind: "node" as const, attrs: { text: "Third paragraph." } },
    ],
  });
  assert.deepStrictEqual(
    visibleBlocks(blocks, true).map((b) => b.id),
    ["p1", "p3"],
  );
  assert.strictEqual(visibleBlocks(blocks, false).length, 4);
});

test("blockIdForNode finds the node's own block, else the first shown block linked to it", () => {
  const doc = {
    nodes: [
      { id: "e1", label: "Entity", kind: "node" as const },
      { id: "e2", label: "Unmentioned", kind: "node" as const },
      { id: "p1", label: "p1", kind: "node" as const, attrs: { text: "One." } },
      {
        id: "p2",
        label: "p2",
        kind: "node" as const,
        attrs: { text: "Two mentions the entity." },
      },
      { id: "p3", label: "p3", kind: "node" as const, attrs: { text: "Three also does." } },
    ],
    links: [
      { source: "p3", target: "e1" },
      { source: "p2", target: "e1" },
    ],
  };
  const shown = visibleBlocks(buildNodeBlocks(doc), true);
  assert.strictEqual(blockIdForNode("p1", shown, doc.links), "p1");
  assert.strictEqual(blockIdForNode("e1", shown, doc.links), "p2");
  assert.strictEqual(blockIdForNode("e2", shown, doc.links), null);
});

test("text-viewer panes carry the text only toggle", () => {
  const cells = textViewerPanes.flatMap((p) => (p.body && "cells" in p.body ? p.body.cells : []));
  assert.ok(cells.some((c) => "param" in c && c.param === "textOnly"));
});
