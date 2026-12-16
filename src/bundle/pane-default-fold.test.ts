// A pane that has not folded anything shows the whole graph, and its fold
// tab agrees: both hooks run here as a pane runs them, through one server
// render (render-phase state and memos only; no effects).

import { beforeEach, test } from "node:test";
import assert from "node:assert";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { DockviewPanelApi } from "dockview-react";
import { _resetBundleBusForTests, putBundle } from "./bundle-bus.ts";
import { resetCurrentNodes, setCurrentNode } from "./current-node.ts";
import { defaultClosedEdges } from "./groupings.ts";
import { useBundleView, type BundleView, type BundleViewParams } from "./useBundleView.ts";
import { useNodeFold, type NodeFold } from "./useNodeFold.ts";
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

function fakeApi(): { api: DockviewPanelApi; writes: Record<string, unknown>[] } {
  const writes: Record<string, unknown>[] = [];
  const api = {
    id: "pane-1",
    isVisible: true,
    updateParameters: (patch: Record<string, unknown>) => writes.push(patch),
  };
  return { api: api as unknown as DockviewPanelApi, writes };
}

interface Seen {
  view?: BundleView;
  fold?: NodeFold;
}

/** Runs the pane's hook and its fold tab's hook, and keeps what they return. */
function Probe(props: { api: DockviewPanelApi; params: BundleViewParams; seen: Seen }) {
  props.seen.view = useBundleView(props.api, props.params, {
    component: "json-tree",
    title: "tree",
  });
  props.seen.fold = useNodeFold(props.api, props.params);
  return null;
}

/** What a pane and its fold tab see for `params`, from one render. */
function render(api: DockviewPanelApi, params: BundleViewParams): Required<Seen> {
  const seen: Seen = {};
  renderToString(createElement(Probe, { api, params, seen }));
  const { view, fold } = seen;
  assert.ok(view && fold);
  return { view, fold };
}

beforeEach(() => {
  _resetBundleBusForTests();
  resetCurrentNodes();
  putBundle(bundle());
  setCurrentNode("b", "g");
});

test("a pane with no closedEdges of its own folds nothing, and its fold tab agrees", () => {
  // The bundle has membership edges that the old default would have closed.
  assert.deepStrictEqual(defaultClosedEdges(bundle().hypergraph), ["e:m1", "e:m2"]);

  const { api } = fakeApi();
  const { view, fold } = render(api, {});
  assert.deepStrictEqual(view.closedEdges, []);
  assert.deepStrictEqual(view.dyadic?.nodes.map((n) => n.id).sort(), ["g", "m1", "m2"]);
  assert.strictEqual(view.dyadic?.links.length, 2);
  assert.deepStrictEqual(
    fold.rows.map((r) => [r.edgeId, r.folded]),
    [
      ["e:m1", false],
      ["e:m2", false],
    ],
  );
});

test("a fold made from the fold tab closes only that group", () => {
  const { api, writes } = fakeApi();
  const { fold } = render(api, {});
  fold.setFolded("e:m1", true);
  assert.deepStrictEqual(writes, [{ closedEdges: ["e:m1"] }]);

  // The pane, redrawn with that param, folds that group alone, and the tab shows it.
  const after = render(api, { closedEdges: ["e:m1"] });
  assert.deepStrictEqual(after.view.closedEdges, ["e:m1"]);
  const ids = after.view.dyadic?.nodes.map((n) => n.id) ?? [];
  assert.ok(!ids.includes("m1"));
  assert.ok(ids.includes("m2"));
  assert.deepStrictEqual(
    after.fold.rows.map((r) => [r.edgeId, r.folded]),
    [
      ["e:m1", true],
      ["e:m2", false],
    ],
  );

  // Unfolding it from the tab opens it again and closes nothing else.
  after.fold.setFolded("e:m1", false);
  assert.deepStrictEqual(writes[1], { closedEdges: [] });
});

test("a pane's own closedEdges, even an empty list, are kept as they are", () => {
  const { api } = fakeApi();
  assert.deepStrictEqual(render(api, { closedEdges: [] }).view.closedEdges, []);
  const both = render(api, { closedEdges: ["e:m2", "e:m1"] });
  assert.deepStrictEqual(both.view.closedEdges, ["e:m2", "e:m1"]);
  assert.deepStrictEqual(
    both.fold.rows.map((r) => r.folded),
    [true, true],
  );
});
