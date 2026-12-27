import { beforeEach, test } from "node:test";
import assert from "node:assert";
import type { DockviewApi } from "dockview-react";
import { createBundleDrawerDriver } from "./drawer-driver.ts";
import {
  _resetBundleBusForTests,
  listPaneBindings,
  onPaneBundleRequest,
  putBundle,
  registerPaneBinding,
} from "./bundle-bus.ts";
import type { LoadedBundle } from "./types.ts";

interface FakePanel {
  id: string;
  title: string;
  params: Record<string, unknown>;
  view: { contentComponent: string };
  api: {
    location: { type: string };
    setActive: () => void;
    updateParameters: (next: Record<string, unknown>) => void;
  };
}

function fakeDockview() {
  const panels = new Map<string, FakePanel>();
  let activeId: string | undefined;

  const api = {
    get panels() {
      return [...panels.values()];
    },
    get activePanel() {
      return activeId ? panels.get(activeId) : undefined;
    },
    getPanel: (id: string) => panels.get(id),
    getEdgeGroup: () => undefined,
    addPanel: (opts: {
      id: string;
      component: string;
      title?: string;
      params?: Record<string, unknown>;
    }) => {
      const panel = {
        id: opts.id,
        title: opts.title ?? opts.id,
        params: opts.params ? { ...opts.params } : {},
        view: { contentComponent: opts.component },
        api: {
          location: { type: "grid" },
          setActive: () => {
            activeId = opts.id;
          },
          updateParameters: (next: Record<string, unknown>) => {
            panel.params = { ...(panel.params ?? {}), ...next };
          },
        },
      };
      panels.set(opts.id, panel);
      activeId = opts.id;
      return panel;
    },
  };

  return {
    api: api as unknown as DockviewApi,
    getActiveId: () => activeId,
    panels,
  };
}

function testBundle(id: string, title: string): LoadedBundle {
  return {
    id,
    slug: id,
    title,
    bundleKind: "content-included",
    manifest: { slug: id, title },
    hypergraph: {
      nodes: [
        { id: "g1", attrs: { label: "Group 1" } },
        { id: "m1", attrs: { label: "Member 1" } },
        { id: "m2", attrs: { label: "Member 2" } },
      ],
      edges: [
        {
          id: "e:group",
          attrs: {
            "i2t:predicate": "i2t:member_of_group",
            "i2t:edge_category": "containment",
            "i2t:grouped_by": "scene",
          },
        },
      ],
      incidences: [
        { edge: "e:group", node: "m1", role: "source" },
        { edge: "e:group", node: "g1", role: "target" },
      ],
    },
  };
}

beforeEach(() => _resetBundleBusForTests());

test("driver lists samples, view components, bundles, and containment groups", async () => {
  const dock = fakeDockview();
  const driver = createBundleDrawerDriver(() => dock.api);

  const samples = driver.sampleSlugs();
  assert.ok(samples.some((s) => s.slug === "berry-thief"));

  const views = driver.viewComponents();
  assert.ok(views.some((v) => v.id === "json-graph3d-inspect"));
  assert.ok(views.some((v) => v.id === "text-viewer"));
  assert.ok(!views.some((v) => v.id === "bundle-drawer"));

  await driver.openSample("state-chain");
  assert.strictEqual(driver.listBundles().length, 1);
  assert.strictEqual(driver.listBundles()[0].id, "state-chain");
  assert.ok(driver.listContainmentGroups("state-chain").length > 0);
});

test("driver spawns multiple independent views, rewires panes, focuses, and toggles closedEdges", () => {
  const dock = fakeDockview();
  const driver = createBundleDrawerDriver(() => dock.api);

  putBundle(testBundle("bundle-a", "Bundle A"));
  putBundle(testBundle("bundle-b", "Bundle B"));

  driver.spawnView("json-graph3d-inspect", "bundle-a");
  driver.spawnView("json-graph3d-inspect", "bundle-b");

  const spawned = [...dock.panels.values()];
  assert.strictEqual(spawned.length, 2);
  assert.strictEqual(spawned[0].id, "json-graph3d-inspect");
  assert.strictEqual(spawned[0].params.bundleId, "bundle-a");
  assert.ok(spawned[1].id.startsWith("json-graph3d-inspect-"));
  assert.strictEqual(spawned[1].params.bundleId, "bundle-b");

  // Register pane binding for first pane
  registerPaneBinding({
    panelId: spawned[0].id,
    component: "json-graph3d-inspect",
    title: "3D-Inspect",
    bundleId: "bundle-a",
    closedEdgeCount: 0,
  });

  // A pane that has not folded anything has nothing closed, though the
  // bundle has an i2t:member_of_group edge.
  assert.strictEqual(spawned[0].params.closedEdges, undefined);
  assert.deepStrictEqual(driver.getPaneClosedEdges(spawned[0].id), []);

  let bindingFires = 0;
  const offBindings = driver.onPaneBindingsChange(() => bindingFires++);

  // Closing the containment edge updates panel params and fires onPaneBindingsChange
  driver.setPaneClosedEdges(spawned[0].id, ["e:group"]);
  assert.deepStrictEqual(driver.getPaneClosedEdges(spawned[0].id), ["e:group"]);
  assert.strictEqual(bindingFires, 1);
  assert.strictEqual(listPaneBindings()[0].closedEdgeCount, 1);

  // Opening it again
  driver.setPaneClosedEdges(spawned[0].id, []);
  assert.deepStrictEqual(driver.getPaneClosedEdges(spawned[0].id), []);
  assert.strictEqual(bindingFires, 2);
  assert.strictEqual(listPaneBindings()[0].closedEdgeCount, 0);

  // Rewiring updates panel parameters and notifies pane bundle request listener
  let requestedBundle = "";
  const offReq = onPaneBundleRequest(spawned[0].id, (bId) => {
    requestedBundle = bId;
  });
  driver.rewirePane(spawned[0].id, "bundle-b");
  assert.strictEqual(requestedBundle, "bundle-b");
  assert.strictEqual(spawned[0].params.bundleId, "bundle-b");
  assert.strictEqual(spawned[0].params.closedEdges, undefined);
  offReq();
  offBindings();

  // Focus activates the target pane
  driver.focusPane(spawned[0].id);
  assert.strictEqual(dock.getActiveId(), spawned[0].id);

  // Removing a bundle removes it from the bus
  driver.removeBundle("bundle-a");
  assert.deepStrictEqual(
    driver.listBundles().map((b) => b.id),
    ["bundle-b"],
  );
});

test("driver disconnects panes (clearing closedEdges) and combines bundles onto the bus", () => {
  const dock = fakeDockview();
  const driver = createBundleDrawerDriver(() => dock.api);

  putBundle(testBundle("bundle-a", "Bundle A"));
  putBundle(testBundle("bundle-b", "Bundle B"));

  driver.spawnView("json-graph3d-inspect", "bundle-a");
  const panel = [...dock.panels.values()][0];
  registerPaneBinding({
    panelId: panel.id,
    component: "json-graph3d-inspect",
    title: "3D-Inspect",
    bundleId: "bundle-a",
    closedEdgeCount: 1,
  });
  driver.setPaneClosedEdges(panel.id, ["e:group"]);

  // Disconnect pane -> sets bundleId: "" and clears closedEdges
  driver.disconnectPane(panel.id);
  assert.strictEqual(panel.params.bundleId, "");
  assert.strictEqual(panel.params.closedEdges, undefined);
  assert.strictEqual(listPaneBindings()[0].bundleId, "");
  assert.strictEqual(listPaneBindings()[0].closedEdgeCount, 0);

  // Combine < 2 bundles fails gracefully
  const bad = driver.combineBundles(["bundle-a"]);
  assert.strictEqual(bad.ok, false);

  // Combine 2 bundles puts merged bundle onto the bus
  const combined = driver.combineBundles(["bundle-a", "bundle-b"]);
  assert.strictEqual(combined.ok, true);
  if (combined.ok) {
    assert.strictEqual(combined.title, "Bundle A + Bundle B");
    assert.ok(driver.listBundles().some((b) => b.id === combined.bundleId));
  }
});
