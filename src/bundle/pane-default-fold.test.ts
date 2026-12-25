// Every bundle viewer pane starts with zero closed containment edges, both in
// useBundleView (the pane's own render hook) and in createBundleDrawerDriver
// (what the bundles drawer reads and updates).

import { beforeEach, test } from "node:test";
import assert from "node:assert";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { DockviewApi, DockviewPanelApi } from "dockview-react";
import {
  _resetBundleBusForTests,
  listPaneBindings,
  putBundle,
  registerPaneBinding,
} from "./bundle-bus.ts";
import { createBundleDrawerDriver } from "./drawer-driver.ts";
import { defaultClosedEdges } from "./groupings.ts";
import {
  resolvePaneBundleId,
  resolvePaneTabTitle,
  useBundleView,
  type BundleView,
  type BundleViewParams,
} from "./useBundleView.ts";
import type { LoadedBundle } from "./types.ts";

const membership = (id: string, member: string, group: string) => ({
  edge: { id, attrs: { "i2t:predicate": "i2t:member_of_group" } },
  incidences: [
    { edge: id, node: member, role: "source" },
    { edge: id, node: group, role: "target" },
  ],
});

function bundle(): LoadedBundle {
  const m1 = membership("e:m1", "m1", "g");
  const m2 = membership("e:m2", "m2", "g");
  return {
    id: "b",
    slug: "b",
    title: "B",
    bundleKind: "content-included",
    manifest: { slug: "b", title: "B" },
    hypergraph: {
      nodes: [
        { id: "g", attrs: { label: "Group" } },
        { id: "m1", attrs: { label: "Member 1" } },
        { id: "m2", attrs: { label: "Member 2" } },
      ],
      edges: [m1.edge, m2.edge],
      incidences: [...m1.incidences, ...m2.incidences],
    },
  };
}

function fakePane(): {
  api: DockviewPanelApi;
  dockApi: DockviewApi;
  getParams: () => BundleViewParams;
  writes: Record<string, unknown>[];
} {
  let currentParams: BundleViewParams = {};
  const writes: Record<string, unknown>[] = [];
  const api = {
    id: "pane-1",
    isVisible: true,
    updateParameters: (patch: Record<string, unknown>) => {
      writes.push(patch);
      currentParams = { ...currentParams, ...patch };
    },
  };
  const dockApi = {
    getPanel: (id: string) =>
      id === "pane-1"
        ? {
            id: "pane-1",
            api,
            get params() {
              return currentParams;
            },
          }
        : undefined,
  };
  return {
    api: api as unknown as DockviewPanelApi,
    dockApi: dockApi as unknown as DockviewApi,
    getParams: () => currentParams,
    writes,
  };
}

/** Runs the pane's hook through one server render and returns what it sees. */
function Probe(props: {
  api: DockviewPanelApi;
  params: BundleViewParams;
  seen: { view?: BundleView };
}) {
  props.seen.view = useBundleView(props.api, props.params, {
    component: "json-tree",
    title: "tree",
  });
  return null;
}

function render(api: DockviewPanelApi, params: BundleViewParams): BundleView {
  const seen: { view?: BundleView } = {};
  renderToString(createElement(Probe, { api, params, seen }));
  assert.ok(seen.view);
  return seen.view;
}

beforeEach(() => {
  _resetBundleBusForTests();
  putBundle(bundle());
});

test("a pane with no closedEdges of its own folds nothing, and the drawer driver agrees", () => {
  // The bundle has membership edges that the old default would have closed.
  assert.deepStrictEqual(defaultClosedEdges(bundle().hypergraph), ["e:m1", "e:m2"]);

  const { api, dockApi } = fakePane();
  const driver = createBundleDrawerDriver(() => dockApi);
  const view = render(api, {});
  assert.deepStrictEqual(view.closedEdges, []);
  assert.deepStrictEqual(view.dyadic?.nodes.map((n) => n.id).sort(), ["g", "m1", "m2"]);
  assert.strictEqual(view.dyadic?.links.length, 2);
  assert.deepStrictEqual(driver.getPaneClosedEdges("pane-1"), []);
  assert.deepStrictEqual(
    driver.listContainmentGroups("b").map((g) => g.edgeId),
    ["e:m1", "e:m2"],
  );
});

test("closing a containment edge from the bundles drawer folds only that group in the pane", () => {
  const { api, dockApi, getParams, writes } = fakePane();
  registerPaneBinding({
    panelId: "pane-1",
    component: "json-tree",
    title: "tree",
    bundleId: "b",
    closedEdgeCount: 0,
  });
  const driver = createBundleDrawerDriver(() => dockApi);

  driver.setPaneClosedEdges("pane-1", ["e:m1"]);
  assert.deepStrictEqual(writes, [{ closedEdges: ["e:m1"] }]);
  assert.deepStrictEqual(driver.getPaneClosedEdges("pane-1"), ["e:m1"]);
  assert.strictEqual(listPaneBindings()[0]?.closedEdgeCount, 1);

  const after = render(api, getParams());
  assert.deepStrictEqual(after.closedEdges, ["e:m1"]);
  const ids = after.dyadic?.nodes.map((n) => n.id) ?? [];
  assert.ok(!ids.includes("m1"));
  assert.ok(ids.includes("m2"));

  // Unfolding it from the drawer opens it again and closes nothing else.
  driver.setPaneClosedEdges("pane-1", []);
  assert.deepStrictEqual(writes[1], { closedEdges: [] });
  assert.deepStrictEqual(driver.getPaneClosedEdges("pane-1"), []);
  assert.strictEqual(listPaneBindings()[0]?.closedEdgeCount, 0);
});

test("a pane's own closedEdges, even an empty list, are kept as they are", () => {
  const { api } = fakePane();
  assert.deepStrictEqual(render(api, { closedEdges: [] }).closedEdges, []);
  const both = render(api, { closedEdges: ["e:m2", "e:m1"] });
  assert.deepStrictEqual(both.closedEdges, ["e:m2", "e:m1"]);
});

test("explicit bundleId === '' stays disconnected and falls back tab title to meta.title", () => {
  const { api } = fakePane();
  // With bundle "b" as bus default, undefined follows "b", while "" stays unbound.
  assert.strictEqual(resolvePaneBundleId(undefined, "b"), "b");
  assert.strictEqual(resolvePaneBundleId("", "b"), undefined);

  const unboundView = render(api, { bundleId: "" });
  assert.strictEqual(unboundView.bundleId, undefined);
  assert.strictEqual(unboundView.bundle, undefined);
  assert.strictEqual(unboundView.dyadic, undefined);

  assert.strictEqual(resolvePaneTabTitle(bundle(), "3D-Inspect"), "b");
  assert.strictEqual(resolvePaneTabTitle(undefined, "3D-Inspect"), "3D-Inspect");
});
