import { beforeEach, test } from "node:test";
import assert from "node:assert";
import {
  _resetBundleBusForTests,
  getBundle,
  getDefaultBundleId,
  listBundles,
  listPaneBindings,
  onBundleChange,
  onBundleListChange,
  onPaneBindingsChange,
  onPaneBundleRequest,
  putBundle,
  registerPaneBinding,
  removeBundle,
  unregisterPaneBinding,
  updatePaneBundle,
} from "./bundle-bus.ts";
import type { LoadedBundle } from "./types.ts";

function b(id: string, title = id): LoadedBundle {
  return {
    id,
    slug: id,
    title,
    bundleKind: "content-included",
    manifest: { rights: "harold" },
    hypergraph: { nodes: [], edges: [], incidences: [] },
  };
}

beforeEach(() => _resetBundleBusForTests());

test("holds several bundles and picks the first as default", () => {
  assert.strictEqual(getDefaultBundleId(), undefined);
  putBundle(b("one"));
  putBundle(b("two"));
  assert.deepStrictEqual(
    listBundles().map((x) => x.id),
    ["one", "two"],
  );
  assert.strictEqual(getDefaultBundleId(), "one");
  assert.ok(removeBundle("one"));
  assert.strictEqual(getDefaultBundleId(), "two");
  assert.strictEqual(getBundle("one"), undefined);
  assert.strictEqual(removeBundle("one"), false);
});

test("fans out synchronously, only to the bundle's own subscribers", () => {
  const seen: string[] = [];
  onBundleChange("one", (x) => seen.push(`one:${x?.title ?? "gone"}`));
  onBundleChange("two", (x) => seen.push(`two:${x?.title ?? "gone"}`));
  let lists = 0;
  onBundleListChange(() => lists++);
  putBundle(b("one", "First"));
  assert.deepStrictEqual(seen, ["one:First"], "synchronous");
  putBundle(b("one", "First again"));
  removeBundle("one");
  assert.deepStrictEqual(seen, ["one:First", "one:First again", "one:gone"]);
  assert.strictEqual(lists, 3);
});

test("a throwing subscriber does not stop the others", () => {
  const errors: unknown[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => errors.push(a);
  try {
    let reached = false;
    onBundleChange("one", () => {
      throw new Error("boom");
    });
    onBundleChange("one", () => {
      reached = true;
    });
    putBundle(b("one"));
    assert.ok(reached);
    assert.strictEqual(errors.length, 1);
  } finally {
    console.error = orig;
  }
});

test("unsubscribe stops delivery", () => {
  let n = 0;
  const off = onBundleChange("one", () => n++);
  putBundle(b("one"));
  off();
  putBundle(b("one"));
  assert.strictEqual(n, 1);
});

test("pane bindings register, change and unregister", () => {
  let changes = 0;
  onPaneBindingsChange(() => changes++);
  registerPaneBinding({ panelId: "p1", component: "json-graph", title: "Graph", bundleId: "one" });
  registerPaneBinding({ panelId: "p1", component: "json-graph", title: "Graph", bundleId: "one" });
  assert.strictEqual(changes, 1, "an identical binding is not a change");
  registerPaneBinding({
    panelId: "p2",
    component: "json-graph",
    title: "Graph 2",
    bundleId: "two",
    closedEdgeCount: 3,
  });
  assert.deepStrictEqual(
    listPaneBindings().map((x) => [x.panelId, x.bundleId]),
    [
      ["p1", "one"],
      ["p2", "two"],
    ],
  );
  // no handler: binding updated directly
  updatePaneBundle("p1", "two");
  assert.strictEqual(listPaneBindings()[0].bundleId, "two");
  unregisterPaneBinding("p1");
  assert.deepStrictEqual(
    listPaneBindings().map((x) => x.panelId),
    ["p2"],
  );
  assert.strictEqual(changes, 4);
});

test("updatePaneBundle asks the pane when it listens", () => {
  registerPaneBinding({ panelId: "p1", component: "json-graph", title: "Graph", bundleId: "one" });
  const asked: string[] = [];
  const off = onPaneBundleRequest("p1", (id) => asked.push(id));
  onPaneBundleRequest("p2", () => asked.push("wrong pane"));
  updatePaneBundle("p1", "two");
  assert.deepStrictEqual(asked, ["two"]);
  assert.strictEqual(listPaneBindings()[0].bundleId, "one", "the pane re-registers itself");
  off();
});
