import { test } from "node:test";
import assert from "node:assert";
import { dyadicToTree } from "../../bundle/graph-tree.ts";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  getSelectedNodeForBundle,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels/index.ts";
import {
  applyOscNodeHighlight,
  jsonTreeDefaults,
  layoutTreeEntries,
  type JsonTreeDirection,
  type OscHighlightRoot,
  type OscHighlightTarget,
} from "./tree-layout.ts";

interface FakeSvgNode extends OscHighlightTarget {
  nodeId: string | null;
  classes: Set<string>;
}

function fakeSvg(nodeIds: (string | null)[]): { root: OscHighlightRoot; nodes: FakeSvgNode[] } {
  const nodes: FakeSvgNode[] = nodeIds.map((nodeId) => {
    const classes = new Set<string>();
    return {
      nodeId,
      classes,
      getAttribute: (name: string) => (name === "data-node-id" ? nodeId : null),
      classList: {
        toggle: (token: string, force?: boolean) => {
          const on = force === undefined ? !classes.has(token) : force;
          if (on) classes.add(token);
          else classes.delete(token);
          return on;
        },
      },
    };
  });
  return {
    nodes,
    root: {
      querySelectorAll: (sel: string) =>
        sel === "[data-node-id]" ? nodes.filter((n) => n.nodeId !== null) : [],
    },
  };
}

test("applyOscNodeHighlight toggles is-osc-active on primary and repeat occurrences, including colon ids", () => {
  const tree = dyadicToTree(
    {
      nodes: [
        { id: "being:harold", label: "Harold", kind: "node" },
        { id: "being:session", label: "Session", kind: "node" },
        { id: "edge:work", label: "Work", kind: "node" },
      ],
      links: [
        { source: "being:harold", target: "edge:work" },
        { source: "being:session", target: "edge:work" },
      ],
    },
    "DROIDZ",
  );
  // Top root has id undefined; edge:work appears twice (once full, once repeat).
  const ids: (string | null)[] = [];
  const walk = (n: typeof tree) => {
    ids.push(n.id ?? null);
    for (const c of n.children ?? []) walk(c);
  };
  walk(tree);
  assert.deepStrictEqual(ids, [null, "being:harold", "edge:work", "being:session", "edge:work"]);

  const { root, nodes } = fakeSvg(ids);
  applyOscNodeHighlight(root, "edge:work");
  assert.deepStrictEqual(
    nodes.map((n) => n.classes.has("is-osc-active")),
    [false, false, true, false, true],
  );

  applyOscNodeHighlight(root, "being:harold");
  assert.deepStrictEqual(
    nodes.map((n) => n.classes.has("is-osc-active")),
    [false, true, false, false, false],
  );

  applyOscNodeHighlight(root, null);
  assert.deepStrictEqual(
    nodes.map((n) => n.classes.has("is-osc-active")),
    [false, false, false, false, false],
  );
});

test("per-bundle OSC hover and click sync isolates bundles and updates matching tree/circle nodes", () => {
  const treePane = fakeSvg([null, "n1", "n2", "n1"]);
  const circlesPane = fakeSvg(["n1", "n2", "n1"]);
  const otherBundlePane = fakeSvg(["n1", "n2"]);
  const focusedInCircles: string[] = [];
  const focusedInOther: string[] = [];

  const unsubCirclesSel = onBundleSelection((e) => {
    if (e.sourcePanelId === "json-circles") return;
    applyOscNodeHighlight(circlesPane.root, e.nodeId);
  }, "bundle-a");
  const unsubCirclesFocus = onBundleFocus((e) => {
    if (e.sourcePanelId === "json-circles") return;
    focusedInCircles.push(e.nodeId);
    applyOscNodeHighlight(circlesPane.root, e.nodeId);
  }, "bundle-a");
  const unsubOtherSel = onBundleSelection((e) => {
    applyOscNodeHighlight(otherBundlePane.root, e.nodeId);
  }, "bundle-b");
  const unsubOtherFocus = onBundleFocus((e) => {
    focusedInOther.push(e.nodeId);
  }, "bundle-b");

  try {
    // Hover n1 in json-tree on bundle-a -> json-circles highlights both primary & repeat n1; bundle-b untouched.
    broadcastBundleSelection("bundle-a", "n1", "json-tree", "Node 1");
    assert.strictEqual(getSelectedNodeForBundle("bundle-a").nodeId, "n1");
    assert.deepStrictEqual(
      circlesPane.nodes.map((n) => n.classes.has("is-osc-active")),
      [true, false, true],
    );
    assert.deepStrictEqual(
      otherBundlePane.nodes.map((n) => n.classes.has("is-osc-active")),
      [false, false],
    );

    // Mouseout in json-tree clears selection on bundle-a.
    broadcastBundleSelection("bundle-a", null, "json-tree");
    assert.strictEqual(getSelectedNodeForBundle("bundle-a").nodeId, null);
    assert.deepStrictEqual(
      circlesPane.nodes.map((n) => n.classes.has("is-osc-active")),
      [false, false, false],
    );

    // Click n2 in json-tree broadcasts selection + focus on bundle-a.
    applyOscNodeHighlight(treePane.root, "n2");
    broadcastBundleSelection("bundle-a", "n2", "json-tree", "Node 2");
    broadcastBundleFocus("bundle-a", "n2", "json-tree");
    assert.deepStrictEqual(focusedInCircles, ["n2"]);
    assert.deepStrictEqual(focusedInOther, []);
    assert.deepStrictEqual(
      circlesPane.nodes.map((n) => n.classes.has("is-osc-active")),
      [false, true, false],
    );
  } finally {
    unsubCirclesSel();
    unsubCirclesFocus();
    unsubOtherSel();
    unsubOtherFocus();
    broadcastBundleSelection("bundle-a", null, "cleanup");
  }
});

test("cluster layout places all leaves at equal depth across LR, RL, TB, and BT directions", () => {
  const tree = dyadicToTree(
    {
      nodes: [
        { id: "a", label: "A", kind: "node" },
        { id: "b", label: "B", kind: "node" },
        { id: "c", label: "C", kind: "node" },
      ],
      links: [{ source: "a", target: "b" }],
    },
    "Root",
  );
  // Leaves are B (depth 2) and C (depth 1). Cluster layout aligns all leaves on the depth axis.
  const coordsFor = (direction: JsonTreeDirection) => {
    const geom = layoutTreeEntries(tree, {
      ...jsonTreeDefaults,
      layout: "cluster",
      direction,
    });
    const topPos = geom.at.get(geom.root) as [number, number];
    const leafPositions = geom.root.leaves().map((l) => geom.at.get(l) as [number, number]);
    return { geom, topPos, leafPositions };
  };

  const lr = coordsFor("LR");
  assert.strictEqual(lr.geom.isVertical, false);
  assert.strictEqual(lr.geom.mirrored, false);
  assert.strictEqual(lr.leafPositions[0][0], lr.leafPositions[1][0]);
  assert.ok(lr.leafPositions[0][0] > lr.topPos[0], "LR grows left to right (+x)");

  const rl = coordsFor("RL");
  assert.strictEqual(rl.geom.isVertical, false);
  assert.strictEqual(rl.geom.mirrored, true);
  assert.strictEqual(rl.leafPositions[0][0], rl.leafPositions[1][0]);
  assert.ok(rl.leafPositions[0][0] < rl.topPos[0], "RL grows right to left (-x)");
  assert.strictEqual(rl.leafPositions[0][0], -lr.leafPositions[0][0]);

  const tb = coordsFor("TB");
  assert.strictEqual(tb.geom.isVertical, true);
  assert.strictEqual(tb.leafPositions[0][1], tb.leafPositions[1][1]);
  assert.ok(tb.leafPositions[0][1] > tb.topPos[1], "TB grows top to bottom (+y)");

  const bt = coordsFor("BT");
  assert.strictEqual(bt.geom.isVertical, true);
  assert.strictEqual(bt.leafPositions[0][1], bt.leafPositions[1][1]);
  assert.ok(bt.leafPositions[0][1] < bt.topPos[1], "BT grows bottom to top (-y)");
  assert.strictEqual(bt.leafPositions[0][1], -tb.leafPositions[0][1]);
});
