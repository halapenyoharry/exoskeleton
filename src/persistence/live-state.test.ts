import assert from "node:assert";
import { test } from "node:test";
import type { SerializedDockview } from "dockview-react";
import { captureLiveLayout } from "./live-state.ts";
import {
  type AppStateV8,
  createWorkspace,
  getActiveWorkspace,
  switchWorkspace,
} from "./storage.ts";

function layoutWith(ids: string[]): SerializedDockview {
  return {
    grid: {
      root: { type: "branch", data: [] },
      height: 100,
      width: 100,
      orientation: "HORIZONTAL",
    },
    panels: Object.fromEntries(ids.map((id) => [id, { id, contentComponent: id, title: id }])),
  } as unknown as SerializedDockview;
}

function stateOpenedWith(ids: string[]): AppStateV8 {
  return {
    version: 8,
    activeWorkspaceId: "a",
    workspaces: {
      a: { id: "a", name: "A", layout: layoutWith(ids), updatedAt: 1 },
      b: { id: "b", name: "B", layout: layoutWith(["x"]), updatedAt: 1 },
    },
    preferences: {},
  };
}

const count = (s: AppStateV8, id: string) => Object.keys(s.workspaces[id].layout.panels).length;

test("capture writes the on-screen layout into the open workspace", () => {
  const opened = stateOpenedWith(["p1", "p2", "p3", "p4"]);
  const next = captureLiveLayout(opened, layoutWith(["p1", "p2", "p3"]), false);
  assert.ok(next);
  assert.strictEqual(count(next, "a"), 3);
  assert.strictEqual(count(opened, "a"), 4, "the input state is not changed");
});

test("leaving a workspace keeps its changes", () => {
  const opened = stateOpenedWith(["p1", "p2", "p3", "p4"]);
  const live = captureLiveLayout(opened, layoutWith(["p1", "p2", "p3"]), false);
  assert.ok(live);
  const left = switchWorkspace(live, "b");
  assert.strictEqual(count(left, "a"), 3);
});

test("New workspace starts from the layout as it is now", () => {
  const opened = stateOpenedWith(["p1", "p2", "p3", "p4"]);
  const live = captureLiveLayout(opened, layoutWith(["p1", "p2"]), false);
  assert.ok(live);
  const { workspace } = createWorkspace(live, "Copy");
  assert.strictEqual(Object.keys(workspace.layout.panels).length, 2);
});

test("the deck slot is written when the phone deck is showing", () => {
  const opened = stateOpenedWith(["p1", "p2"]);
  const next = captureLiveLayout(opened, layoutWith(["p1"]), true);
  assert.ok(next);
  assert.strictEqual(count(next, "a"), 2, "grid slot untouched");
  assert.strictEqual(Object.keys(getActiveWorkspace(next).mobileLayout?.panels ?? {}).length, 1);
});

test("no grid yet leaves the state as it is; no state gives null", () => {
  const opened = stateOpenedWith(["p1"]);
  assert.strictEqual(captureLiveLayout(opened, undefined, false), opened);
  assert.strictEqual(captureLiveLayout(null, layoutWith(["p1"]), false), null);
});
