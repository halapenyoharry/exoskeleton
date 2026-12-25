import { test } from "node:test";
import assert from "node:assert";

import {
  buildDrillDown,
  buildPatchbayView,
  buildTopView,
  bundleCounts,
  groupContainment,
  kindBadge,
  lockEntries,
  manifestSummary,
  projectionEntries,
  toggleClosedEdge,
} from "./drawer-model.ts";
import type { ContainmentGroup, LoadedBundle, PaneBinding } from "./types.ts";

function spinoza(): LoadedBundle {
  return {
    id: "spinoza-ethics",
    slug: "spinoza-ethics",
    title: "Ethics",
    bundleKind: "content-included",
    manifest: {
      slug: "spinoza-ethics",
      title: "Ethics, Demonstrated in Geometrical Order",
      author: "Baruch Spinoza",
      year: 1677,
      kind: "book",
      rights: "public-domain",
      version: 3,
      content: { held: "in the bundle" },
      locked: {
        "spinoza-ethics.md": true,
        "spinoza-ethics.hypergraph.topothink.json":
          "hand-read by Harold, 2026-12-01: do not regenerate",
        "notes.md": false,
      },
      projections: {
        dyadic: {
          file: "spinoza-ethics.normalized-dyadic.json",
          made_by: "hypergraph_to_dyadic.py",
        },
        reading: {
          file: "reading.json",
          made_by: "harold",
          made_from: "spinoza-ethics.hypergraph.topothink.json",
          versioned: true,
        },
      },
    },
    hypergraph: {
      nodes: [{ id: "p1" }, { id: "p2" }, { id: "part-1" }],
      edges: [{ id: "e1" }, { id: "g1" }],
      incidences: [
        { edge: "e1", node: "p1" },
        { edge: "e1", node: "p2" },
        { edge: "g1", node: "part-1" },
        { edge: "g1", node: "p1" },
      ],
    },
  };
}

function humans(): LoadedBundle {
  return {
    id: "humans-me-you",
    slug: "humans-me-you",
    title: "humans, me, you",
    bundleKind: "structure-only",
    manifest: {
      title: null,
      author: "Harold Young",
      content: { held: "beside the bundle", root: ".." },
    },
    hypergraph: { nodes: [{ id: "you" }], edges: [], incidences: [] },
  };
}

function library(): LoadedBundle {
  return {
    id: "/Volumes/Media/.topothink",
    slug: "media",
    title: "",
    bundleKind: "topothink-library",
    manifest: { shards: { a: "shards/a.json", b: "shards/b.json", c: "shards/c.json" } },
    hypergraph: { nodes: [], edges: [], incidences: [] },
  };
}

const panes: PaneBinding[] = [
  {
    panelId: "json-graph3d-inspect-a1",
    component: "json-graph3d-inspect",
    title: "3d inspect",
    bundleId: "spinoza-ethics",
  },
  {
    panelId: "json-dyadic-b2",
    component: "json-dyadic",
    title: "dyadic",
    bundleId: "humans-me-you",
  },
  {
    panelId: "text-viewer",
    component: "text-viewer",
    title: "text",
    bundleId: "spinoza-ethics",
    closedEdgeCount: 2,
  },
  { panelId: "json-tree-x9", component: "json-tree", title: "tree", bundleId: "gone-bundle" },
];

// --- Top view ---------------------------------------------------------------

test("kind badges are plain words for the three bundle kinds", () => {
  assert.strictEqual(kindBadge("content-included"), "bundle");
  assert.strictEqual(kindBadge("structure-only"), "structure-only");
  assert.strictEqual(kindBadge("topothink-library"), "library");
});

test("counts read nodes, edges, incidences and shards", () => {
  assert.deepStrictEqual(bundleCounts(spinoza()), { nodes: 3, edges: 2, incidences: 4, shards: 0 });
  assert.deepStrictEqual(bundleCounts(library()), { nodes: 0, edges: 0, incidences: 0, shards: 3 });
});

test("top view lists each bundle with its bound panes, and unbound panes apart", () => {
  const view = buildTopView([spinoza(), humans(), library()], panes);
  assert.deepStrictEqual(
    view.cards.map((c) => [c.bundleId, c.kindBadge, c.panes.map((p) => p.panelId)]),
    [
      ["spinoza-ethics", "bundle", ["json-graph3d-inspect-a1", "text-viewer"]],
      ["humans-me-you", "structure-only", ["json-dyadic-b2"]],
      ["/Volumes/Media/.topothink", "library", []],
    ],
  );
  assert.deepStrictEqual(
    view.unboundPanes.map((p) => p.panelId),
    ["json-tree-x9"],
  );
});

test("a card falls back to slug when a bundle has no title", () => {
  const view = buildTopView([library()], []);
  assert.strictEqual(view.cards[0].title, "media");
});

test("with nothing loaded, every pane is unbound", () => {
  const view = buildTopView([], panes);
  assert.deepStrictEqual(view.cards, []);
  assert.strictEqual(view.unboundPanes.length, panes.length);
});

// --- Drill-down -------------------------------------------------------------

test("manifest summary reads title, author, year, kind, rights, version, content held", () => {
  assert.deepStrictEqual(manifestSummary(spinoza()), {
    title: "Ethics, Demonstrated in Geometrical Order",
    author: "Baruch Spinoza",
    year: "1677",
    kind: "book",
    rights: "public-domain",
    version: 3,
    contentHeld: "in the bundle",
    contentRoot: null,
    counts: { nodes: 3, edges: 2, incidences: 4, shards: 0 },
  });
});

test("manifest summary falls back to the bundle title and nulls what is missing", () => {
  const s = manifestSummary(humans());
  assert.strictEqual(s.title, "humans, me, you");
  assert.strictEqual(s.year, null);
  assert.strictEqual(s.version, null);
  assert.strictEqual(s.contentHeld, "beside the bundle");
  assert.strictEqual(s.contentRoot, "..");
});

test("locks: true is locked with no note, a string is the note verbatim, false is open", () => {
  assert.deepStrictEqual(lockEntries(spinoza()), {
    locks: [
      { file: "spinoza-ethics.md", note: null },
      {
        file: "spinoza-ethics.hypergraph.topothink.json",
        note: "hand-read by Harold, 2026-12-01: do not regenerate",
      },
    ],
    openFiles: ["notes.md"],
  });
  assert.deepStrictEqual(lockEntries(humans()), { locks: [], openFiles: [] });
});

test("projections are versioned only when the flag is true; otherwise derived", () => {
  assert.deepStrictEqual(projectionEntries(spinoza()), [
    {
      key: "dyadic",
      file: "spinoza-ethics.normalized-dyadic.json",
      madeBy: "hypergraph_to_dyadic.py",
      madeFrom: null,
      projectionClass: "derived",
    },
    {
      key: "reading",
      file: "reading.json",
      madeBy: "harold",
      madeFrom: "spinoza-ethics.hypergraph.topothink.json",
      projectionClass: "versioned",
    },
  ]);
});

const groups: ContainmentGroup[] = [
  {
    edgeId: "g1",
    containerId: "part-1",
    containerLabel: "Part I",
    predicate: "i2t:member_of_group",
    memberIds: ["p1", "p2"],
  },
  {
    edgeId: "g2",
    containerId: "ch-1",
    containerLabel: "Chapter 1",
    predicate: "contains",
    groupedBy: "chapter",
    memberIds: ["p1"],
  },
  {
    edgeId: "g3",
    containerId: "part-2",
    containerLabel: "Part II",
    predicate: "i2t:member_of_group",
    memberIds: ["p3", "p4", "p5"],
  },
];

test("containment groups are grouped by predicate with member counts", () => {
  assert.deepStrictEqual(groupContainment(groups), [
    {
      predicate: "i2t:member_of_group",
      memberTotal: 5,
      groups: [
        {
          edgeId: "g1",
          containerId: "part-1",
          containerLabel: "Part I",
          groupedBy: null,
          memberCount: 2,
        },
        {
          edgeId: "g3",
          containerId: "part-2",
          containerLabel: "Part II",
          groupedBy: null,
          memberCount: 3,
        },
      ],
    },
    {
      predicate: "contains",
      memberTotal: 1,
      groups: [
        {
          edgeId: "g2",
          containerId: "ch-1",
          containerLabel: "Chapter 1",
          groupedBy: "chapter",
          memberCount: 1,
        },
      ],
    },
  ]);
});

test("drill-down gathers summary, locks, projections, containment and that bundle's panes", () => {
  const d = buildDrillDown(spinoza(), groups, panes);
  assert.strictEqual(d.bundleId, "spinoza-ethics");
  assert.strictEqual(d.locks.length, 2);
  assert.deepStrictEqual(d.openFiles, ["notes.md"]);
  assert.strictEqual(d.projections.length, 2);
  assert.strictEqual(d.containment.length, 2);
  assert.deepStrictEqual(
    d.panes.map((p) => p.panelId),
    ["json-graph3d-inspect-a1", "text-viewer"],
  );
});

test("toggling a containment edge closes an open one and opens a closed one", () => {
  assert.deepStrictEqual(toggleClosedEdge([], "g1"), ["g1"]);
  assert.deepStrictEqual(toggleClosedEdge(["g1", "g2"], "g1"), ["g2"]);
  const original = ["g1"];
  toggleClosedEdge(original, "g2");
  assert.deepStrictEqual(original, ["g1"], "does not mutate its input");
});

// --- Patch bay view & v4 projections ----------------------------------------

test("patchbay view formats unbound panes as '<Kind>:', bound panes as '<Kind>: <Bundle>', and numbers duplicates", () => {
  const b1 = spinoza();
  const b2 = humans();
  const patchPanes: PaneBinding[] = [
    {
      panelId: "json-graph3d-inspect-b",
      component: "json-graph3d-inspect",
      title: "3D-Inspect",
      bundleId: "spinoza-ethics",
    },
    {
      panelId: "json-graph3d-inspect-a",
      component: "json-graph3d-inspect",
      title: "3D-Inspect",
      bundleId: "spinoza-ethics",
    },
    {
      panelId: "json-graph3d-inspect-unbound",
      component: "json-graph3d-inspect",
      title: "3D-Inspect",
      bundleId: "",
    },
    {
      panelId: "json-tree-1",
      component: "json-tree",
      title: "tree",
      bundleId: "humans-me-you",
    },
  ];
  const view = buildPatchbayView([b1, b2], patchPanes);
  assert.strictEqual(view.cards.length, 2);
  assert.deepStrictEqual(
    view.panes.map((r) => [r.panelId, r.bound, r.label]),
    [
      ["json-graph3d-inspect-a", true, "3D-Inspect: Ethics"],
      ["json-graph3d-inspect-b", true, "3D-Inspect: Ethics · 2"],
      ["json-graph3d-inspect-unbound", false, "3D-Inspect:"],
      ["json-tree-1", true, "tree: humans, me, you"],
    ],
  );
});

test("projectionEntries handles v4 folder/files projections and state: 'versioned'", () => {
  const v4Bundle: LoadedBundle = {
    id: "pipeline",
    slug: "pipeline",
    title: "Pipeline",
    bundleKind: "content-included",
    manifest: {
      slug: "pipeline",
      projections: {
        comfyui: {
          folder: "comfyui",
          files: {
            workflow: "comfyui/workflow.json",
            readme: "comfyui/README.md",
          },
          state: "versioned",
          made_by: "harold",
        },
        legacy: {
          folder: "legacy-dir/",
        },
      },
    },
    hypergraph: { nodes: [], edges: [], incidences: [] },
  };
  assert.deepStrictEqual(projectionEntries(v4Bundle), [
    {
      key: "comfyui",
      file: "comfyui/ (2 files)",
      madeBy: "harold",
      madeFrom: null,
      projectionClass: "versioned",
    },
    {
      key: "legacy",
      file: "legacy-dir/",
      madeBy: null,
      madeFrom: null,
      projectionClass: "derived",
    },
  ]);
});
