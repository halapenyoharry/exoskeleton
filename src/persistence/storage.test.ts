import { test } from "node:test";
import assert from "node:assert";
import {
  isCompatible,
  CURRENT_VERSION,
  DEFAULT_TEXT_SIZE_PX,
  isStatusBarEnabled,
  normalizePreferences,
  normalizeTextSizePx,
} from "./storage.ts";

test("isCompatible should return false for null and undefined", () => {
  assert.strictEqual(isCompatible(null), false);
  assert.strictEqual(isCompatible(undefined), false);
});

test("isCompatible should return false for non-object types", () => {
  assert.strictEqual(isCompatible("string"), false);
  assert.strictEqual(isCompatible(123), false);
  assert.strictEqual(isCompatible(true), false);
  assert.strictEqual(isCompatible(Symbol("test")), false);
});

test("isCompatible should return false for objects missing the version property", () => {
  assert.strictEqual(isCompatible({}), false);
  assert.strictEqual(isCompatible({ layout: {} }), false);
});

test("isCompatible should return true for any known schema version", () => {
  // Valid v8 (CURRENT_VERSION) state is accepted.
  const validV8 = {
    version: CURRENT_VERSION,
    activeWorkspaceId: "default",
    workspaces: {
      default: { id: "default", name: "Default", layout: {}, updatedAt: 1 },
    },
  };
  assert.strictEqual(isCompatible(validV8), true);
  // Older schema versions (1..7) are accepted too — migrateToV8 brings them
  // up to current on load. Version 1 and 7 must work.
  assert.strictEqual(isCompatible({ version: 7, layout: {} }), true);
  assert.strictEqual(isCompatible({ version: 1 }), true);
});

test("isCompatible should return false for unknown / future / wrong-type versions", () => {
  // Future versions (downgrade) are rejected.
  assert.strictEqual(isCompatible({ version: CURRENT_VERSION + 1 }), false);
  // Non-positive versions are rejected.
  assert.strictEqual(isCompatible({ version: 0 }), false);
  assert.strictEqual(isCompatible({ version: -1 }), false);
  // Non-number versions are rejected.
  assert.strictEqual(isCompatible({ version: "1" }), false);
});

test("normalizeTextSizePx allows 12..16 integer px and defaults invalid inputs to 13", () => {
  for (const px of [12, 13, 14, 15, 16]) {
    assert.strictEqual(normalizeTextSizePx(px), px);
  }
  assert.strictEqual(normalizeTextSizePx(undefined), DEFAULT_TEXT_SIZE_PX);
  assert.strictEqual(normalizeTextSizePx(11), DEFAULT_TEXT_SIZE_PX);
  assert.strictEqual(normalizeTextSizePx(17), DEFAULT_TEXT_SIZE_PX);
  assert.strictEqual(normalizeTextSizePx(13.5), DEFAULT_TEXT_SIZE_PX);
  assert.strictEqual(normalizeTextSizePx("14"), DEFAULT_TEXT_SIZE_PX);
  assert.strictEqual(normalizeTextSizePx(Number.NaN), DEFAULT_TEXT_SIZE_PX);
});

test("isStatusBarEnabled defaults to true and respects explicit false", () => {
  assert.strictEqual(isStatusBarEnabled(undefined), true);
  assert.strictEqual(isStatusBarEnabled({}), true);
  assert.strictEqual(isStatusBarEnabled({ statusBarVisible: true }), true);
  assert.strictEqual(isStatusBarEnabled({ statusBarVisible: false }), false);
});

test("normalizePreferences preserves valid typed fields and normalizes textSizePx", () => {
  assert.deepStrictEqual(normalizePreferences(undefined), {});
  assert.deepStrictEqual(
    normalizePreferences({
      onePaneAtATime: true,
      statusBarVisible: false,
      textSizePx: 15,
    }),
    {
      onePaneAtATime: true,
      statusBarVisible: false,
      textSizePx: 15,
    },
  );
  assert.deepStrictEqual(
    normalizePreferences({
      onePaneAtATime: "yes",
      statusBarVisible: "no",
      textSizePx: 99,
    }),
    {
      textSizePx: 13,
    },
  );
});
