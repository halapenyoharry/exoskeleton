import { test } from "node:test";
import assert from "node:assert";
import { createBundleDrawerDriver } from "../../bundle/drawer-driver.ts";
import { hypergraphToDyadic } from "../../bundle/dyadic.ts";
import { openSampleBundle } from "../../bundle/sample-bundles.ts";
import { getPanes } from "../../chrome/panes-registry.ts";
import "../../chrome/panes/textual-graph.panes.ts";
import { buildNodeBlocks } from "../text-viewer/nodeBlocks.ts";
import { SLUG_BOX_HEIGHT, SLUG_BOX_WIDTH } from "./reveal.ts";
import {
  buildTextualGraphModel,
  computeFitTransform,
  computeInitialTextualLayout,
  toTextualProjectionData,
  zoomAroundPoint,
} from "./layout.ts";

test("buildTextualGraphModel projects direct links and unreified hyperedges onto text boxes without circle hubs", async () => {
  const stateChain = await openSampleBundle("state-chain");
  const dyadic = hypergraphToDyadic(stateChain.hypergraph);
  const blocks = buildNodeBlocks(dyadic);

  // Every rendered node is an entity/reified node (no synthetic kind="hyperedge" hubs)
  assert.strictEqual(blocks.length, 12); // 9 states + 3 rings
  const model = buildTextualGraphModel(dyadic, blocks);
  assert.strictEqual(model.blocks.length, 12);

  // Direct state transitions (S0 -> S1 -> ... -> S8) AND hyperedge containment (Ring A -> S0, S1, S2) are present
  assert.ok(
    model.edges.some(
      (e) =>
        e.source === "engine:ring-a" &&
        e.target === "engine:s0" &&
        e.category === "containment" &&
        e.label === "contains",
    ),
    "hyperedge containment connects Ring A directly to S0",
  );
  assert.ok(
    model.edges.some((e) => e.category === "state_change"),
    "state_change edges preserved",
  );
});

test("computeInitialTextualLayout places slug boxes deterministically without overlaps and restores saved projections", () => {
  const ids = ["n1", "n2", "n3", "n4", "n5", "n6"];
  const edges = [
    { source: "n1", target: "n2" },
    { source: "n2", target: "n3" },
    { source: "n3", target: "n4" },
    { source: "n4", target: "n5" },
    { source: "n5", target: "n6" },
  ];

  const first = computeInitialTextualLayout(ids, edges);
  const second = computeInitialTextualLayout(ids, edges);
  assert.deepStrictEqual(first, second, "initial layout is deterministic");

  for (const id of ids) {
    const b = first[id];
    assert.ok(b);
    assert.strictEqual(b.width, SLUG_BOX_WIDTH);
    assert.strictEqual(b.height, SLUG_BOX_HEIGHT);
    assert.strictEqual(b.revealLevel, "slug");
  }

  // No two initial slug boxes overlap
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = first[ids[i]];
      const b = first[ids[j]];
      const overlapX = Math.abs(a.x - b.x) < (a.width + b.width) / 2;
      const overlapY = Math.abs(a.y - b.y) < (a.height + b.height) / 2;
      assert.ok(!(overlapX && overlapY), `boxes ${ids[i]} and ${ids[j]} should not overlap`);
    }
  }

  // Restoring from a saved projection preserves positions, sizes, and reveal levels verbatim
  const proj = toTextualProjectionData({
    ...first,
    n2: { x: 777, y: -333, width: 380, height: 180, revealLevel: "paragraph" },
  });
  const restored = computeInitialTextualLayout([...ids, "n7"], edges, { saved: proj.nodes });
  assert.strictEqual(restored.n2.x, 777);
  assert.strictEqual(restored.n2.y, -333);
  assert.strictEqual(restored.n2.width, 380);
  assert.strictEqual(restored.n2.height, 180);
  assert.strictEqual(restored.n2.revealLevel, "paragraph");
  // Newly added node n7 also receives a valid slug box without moving n2
  assert.ok(Number.isFinite(restored.n7.x) && Number.isFinite(restored.n7.y));
  assert.strictEqual(restored.n7.revealLevel, "slug");
});

test("computeFitTransform centers bounding box and zoomAroundPoint keeps cursor world point stationary", () => {
  const boxes = [
    { x: -200, y: -100, width: 200, height: 80 },
    { x: 400, y: 300, width: 200, height: 80 },
  ];
  // Center of bounds is (100, 100)
  const fit = computeFitTransform(boxes, 1000, 800, { padding: 50 });
  const screenCenterX = fit.tx + 100 * fit.scale;
  const screenCenterY = fit.ty + 100 * fit.scale;
  assert.ok(Math.abs(screenCenterX - 500) < 1e-6);
  assert.ok(Math.abs(screenCenterY - 400) < 1e-6);

  // Zooming around cursor (320, 240) preserves the exact world point under (320, 240)
  const worldBeforeX = (320 - fit.tx) / fit.scale;
  const worldBeforeY = (240 - fit.ty) / fit.scale;
  const zoomed = zoomAroundPoint(fit, 320, 240, 1.5);
  const worldAfterX = (320 - zoomed.tx) / zoomed.scale;
  const worldAfterY = (240 - zoomed.ty) / zoomed.scale;
  assert.ok(Math.abs(worldBeforeX - worldAfterX) < 1e-6);
  assert.ok(Math.abs(worldBeforeY - worldAfterY) < 1e-6);
});

test("textual-graph is registered in bundle drawer viewComponents and panes registry", () => {
  const driver = createBundleDrawerDriver(() => null);
  const views = driver.viewComponents();
  assert.ok(
    views.some((v) => v.id === "textual-graph"),
    "bundle drawer offers textual-graph as a bundle view",
  );

  const panes = getPanes("textual-graph-clone1");
  assert.ok(panes);
  assert.ok(panes.some((p) => p.kind === "action" && p.id === "fit" && p.icon === "⊡"));
  assert.ok(panes.some((p) => p.kind === "pane" && p.id === "layout"));
});
