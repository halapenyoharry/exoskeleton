// End-to-end wiring test for the per-bundle OSC coordination channels.

import { test } from "node:test";
import assert from "node:assert";

import {
  broadcastBundleSelection,
  onBundleSelection,
  getSelectedNodeForBundle,
  broadcastBundleFocus,
  onBundleFocus,
  type BundleSelectionEvent,
  type BundleFocusEvent,
  ADDR,
} from "./index.ts";
import { sendOsc } from "../index.ts";
import { clearRetained } from "../retainer.ts";
import { beginBridgeDispatch, endBridgeDispatch, resetLocalSources } from "../local-sources.ts";
import type { OscArg } from "../types.ts";

function sendOscForTest(address: string, args: OscArg[]): void {
  void sendOsc(address, args);
}

function reset() {
  clearRetained();
  resetLocalSources();
}

const A = "spinoza-ethics";
const B = "humans-me-you";

test("two bundles retain their selection independently", () => {
  reset();
  broadcastBundleSelection(A, "prop-1", "graph-a1", "Proposition 1");
  broadcastBundleSelection(B, "you", "tree-b2");
  assert.deepStrictEqual(getSelectedNodeForBundle(A), {
    bundleId: A,
    nodeId: "prop-1",
    label: "Proposition 1",
  });
  assert.deepStrictEqual(getSelectedNodeForBundle(B), { bundleId: B, nodeId: "you" });
  // Without a bundle id: the most recent, in whichever bundle it happened.
  assert.deepStrictEqual(getSelectedNodeForBundle(), { bundleId: B, nodeId: "you" });
  broadcastBundleSelection(A, "prop-2", "graph-a1");
  assert.deepStrictEqual(getSelectedNodeForBundle(), { bundleId: A, nodeId: "prop-2" });
  assert.strictEqual(getSelectedNodeForBundle(B).nodeId, "you", "B kept its own selection");
});

test("a handler reading getSelectedNodeForBundle() sees the value that triggered it", () => {
  reset();
  broadcastBundleSelection(A, "old", "graph-a1");
  let observed: string | null = "unset";
  const off = onBundleSelection(() => {
    observed = getSelectedNodeForBundle(A).nodeId;
  }, A);
  broadcastBundleSelection(A, "new", "graph-a1");
  off();
  assert.strictEqual(observed, "new");
});

test("clearing one bundle's selection leaves the other", () => {
  reset();
  broadcastBundleSelection(A, "prop-1", "graph-a1");
  broadcastBundleSelection(B, "you", "tree-b2");
  broadcastBundleSelection(A, null, "graph-a1");
  assert.strictEqual(getSelectedNodeForBundle(A).nodeId, null);
  assert.strictEqual(getSelectedNodeForBundle(B).nodeId, "you");
});

test("with nothing retained, bundle selection reads as empty", () => {
  reset();
  assert.deepStrictEqual(getSelectedNodeForBundle(), { nodeId: null });
  assert.deepStrictEqual(getSelectedNodeForBundle(A), { bundleId: A, nodeId: null });
});

test("a subscriber filtered to one bundle hears only that bundle", () => {
  reset();
  const onA: BundleSelectionEvent[] = [];
  const onB: BundleSelectionEvent[] = [];
  const onAll: string[] = [];
  const offs = [
    onBundleSelection((e) => onA.push(e), A),
    onBundleSelection((e) => onB.push(e), B),
    onBundleSelection((e) => onAll.push(e.bundleId)),
  ];
  broadcastBundleSelection(A, "prop-1", "graph-a1");
  broadcastBundleSelection(B, "you", "tree-b2", "you");
  for (const off of offs) off();
  assert.deepStrictEqual(onA, [{ bundleId: A, nodeId: "prop-1", sourcePanelId: "graph-a1" }]);
  assert.deepStrictEqual(onB, [
    { bundleId: B, nodeId: "you", sourcePanelId: "tree-b2", label: "you" },
  ]);
  assert.deepStrictEqual(onAll, [A, B]);
});

test("unsubscribing is synchronous — no handler fires after it returns", () => {
  reset();
  let calls = 0;
  const off = onBundleSelection(() => calls++, A);
  off();
  broadcastBundleSelection(A, "prop-1", "graph-a1");
  assert.strictEqual(calls, 0);
});

test("a bundle id with a slash survives the round trip on the bus", () => {
  reset();
  const id = "/Volumes/Media/.topothink";
  const seen: string[] = [];
  const off = onBundleSelection((e) => seen.push(e.bundleId), id);
  broadcastBundleSelection(id, "shard-1", "graph-a1");
  off();
  assert.deepStrictEqual(seen, [id]);
  assert.strictEqual(getSelectedNodeForBundle(id).nodeId, "shard-1");
});

test("bundle focus reaches only its bundle's subscribers", () => {
  reset();
  const onA: BundleFocusEvent[] = [];
  const onB: BundleFocusEvent[] = [];
  const offs = [onBundleFocus((e) => onA.push(e), A), onBundleFocus((e) => onB.push(e), B)];
  broadcastBundleFocus(A, "prop-1", "graph-a1");
  for (const off of offs) off();
  assert.deepStrictEqual(onA, [{ bundleId: A, nodeId: "prop-1", sourcePanelId: "graph-a1" }]);
  assert.deepStrictEqual(onB, []);
});

test("bundle focus is NOT retained and does not leak into selection", () => {
  reset();
  const seenSelect: unknown[] = [];
  const offSelect = onBundleSelection((e) => seenSelect.push(e));
  broadcastBundleFocus(A, "prop-1", "graph-a1");
  offSelect();
  assert.deepStrictEqual(seenSelect, []);

  const seenFocus: unknown[] = [];
  const offFocus = onBundleFocus((e) => seenFocus.push(e));
  offFocus();
  assert.deepStrictEqual(seenFocus, []);
  assert.deepStrictEqual(getSelectedNodeForBundle(), { nodeId: null });
});

test("our own bundle selection and focus coming back over the bridge are dropped", () => {
  reset();
  const seenSelect: unknown[] = [];
  const seenFocus: unknown[] = [];
  const offSelect = onBundleSelection((e) => seenSelect.push(e), A);
  const offFocus = onBundleFocus((e) => seenFocus.push(e), A);

  broadcastBundleSelection(A, "prop-1", "graph-a1");
  broadcastBundleFocus(A, "prop-1", "graph-a1");
  beginBridgeDispatch();
  broadcastBundleSelection(A, "prop-1", "graph-a1");
  broadcastBundleFocus(A, "prop-1", "graph-a1");
  endBridgeDispatch();

  offSelect();
  offFocus();
  assert.strictEqual(seenSelect.length, 1);
  assert.strictEqual(seenFocus.length, 1);
});

test("an external controller's bundle selection is delivered and retained", () => {
  reset();
  broadcastBundleSelection(A, "prop-1", "graph-a1");
  const seen: string[] = [];
  const off = onBundleSelection((e) => seen.push(e.sourcePanelId), A);

  beginBridgeDispatch();
  sendOscForTest(ADDR.bundleSelect(A), [{ type: "string", value: "prop-9" }]);
  endBridgeDispatch();
  off();

  assert.deepStrictEqual(seen, ["external"]);
  assert.strictEqual(getSelectedNodeForBundle(A).nodeId, "prop-9");
});
