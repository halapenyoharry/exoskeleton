import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameOriginPath, upsertImportedWorkspace } from "./import-workspace.ts";
import type { AppStateV8, Workspace } from "./storage.ts";

function makeLayout() {
  return {
    grid: {
      root: { type: "branch", data: [], size: 0 },
      width: 0,
      height: 0,
      orientation: 0,
    },
    panels: {},
  } as unknown as Workspace["layout"];
}

test("isSameOriginPath accepts single-slash relative paths and rejects remote or relative forms", () => {
  assert.equal(isSameOriginPath("/local/a.exo.json"), true);
  assert.equal(isSameOriginPath("/__smoke/import.exo.json"), true);
  assert.equal(isSameOriginPath("http://example.com/a.exo.json"), false);
  assert.equal(isSameOriginPath("https://example.com/a.exo.json"), false);
  assert.equal(isSameOriginPath("//example.com/a.exo.json"), false);
  assert.equal(isSameOriginPath("local/a.exo.json"), false);
  assert.equal(isSameOriginPath("/\\evil.com/a.exo.json"), false);
  assert.equal(isSameOriginPath(""), false);
});

test("upsertImportedWorkspace creates a fresh AppStateV8 when state is null", () => {
  const ws: Workspace = {
    id: "look-on-dev",
    name: "look on dev",
    layout: makeLayout(),
    updatedAt: 1,
  };
  const next = upsertImportedWorkspace(null, ws);
  assert.equal(next.version, 8);
  assert.equal(next.activeWorkspaceId, "look-on-dev");
  assert.deepEqual(next.preferences, {});
  assert.equal(next.workspaces["look-on-dev"]?.name, "look on dev");
  assert.ok(next.workspaces["look-on-dev"].updatedAt >= 1);
});

test("upsertImportedWorkspace replaces same id, activates it, and preserves other workspaces", () => {
  const existing: AppStateV8 = {
    version: 8,
    activeWorkspaceId: "default",
    workspaces: {
      default: { id: "default", name: "Default", layout: makeLayout(), updatedAt: 10 },
      "look-on-dev": { id: "look-on-dev", name: "old name", layout: makeLayout(), updatedAt: 20 },
    },
    preferences: { textSizePx: 14 },
  };
  const updated: Workspace = {
    id: "look-on-dev",
    name: "new name",
    layout: makeLayout(),
    updatedAt: 30,
  };
  const next = upsertImportedWorkspace(existing, updated);
  assert.equal(next.activeWorkspaceId, "look-on-dev");
  assert.equal(next.workspaces.default?.name, "Default");
  assert.equal(next.workspaces["look-on-dev"]?.name, "new name");
  assert.deepEqual(next.preferences, { textSizePx: 14 });
});
