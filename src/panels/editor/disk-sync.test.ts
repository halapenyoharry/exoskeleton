import assert from "node:assert";
import { test } from "node:test";
import { decideOnDiskChange, decideOnSave } from "./disk-sync.ts";

test("changed on disk and no unsaved edits: reload", () => {
  assert.strictEqual(decideOnDiskChange({ disk: "new", known: "old", buffer: "old" }), "reload");
});

test("changed on disk and unsaved edits: ask, change nothing", () => {
  assert.strictEqual(decideOnDiskChange({ disk: "new", known: "old", buffer: "mine" }), "ask");
});

test("disk unchanged: nothing to do, edits or not", () => {
  assert.strictEqual(decideOnDiskChange({ disk: "old", known: "old", buffer: "old" }), "none");
  assert.strictEqual(decideOnDiskChange({ disk: "old", known: "old", buffer: "mine" }), "none");
});

test("disk now equals the editor's text: only the baseline moves", () => {
  assert.strictEqual(decideOnDiskChange({ disk: "mine", known: "old", buffer: "mine" }), "adopt");
});

test("a save writes when the disk still matches what was opened or last saved", () => {
  assert.strictEqual(decideOnSave({ disk: "old", known: "old", buffer: "mine" }), "write");
});

test("a save never silently overwrites a file that changed on disk", () => {
  assert.strictEqual(decideOnSave({ disk: "theirs", known: "old", buffer: "mine" }), "ask");
});

test("a save may write when the disk already holds the same text, or the file is gone", () => {
  assert.strictEqual(decideOnSave({ disk: "mine", known: "old", buffer: "mine" }), "write");
  assert.strictEqual(decideOnSave({ disk: null, known: "old", buffer: "mine" }), "write");
});
