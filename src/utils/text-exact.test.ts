import assert from "node:assert";
import { test } from "node:test";
import { Text } from "@codemirror/state";
import {
  decodeUtf8Exact,
  detectLineEnding,
  fromPlainBox,
  frontmatterBlock,
  lineSeparatorFor,
  plainBoxCanHold,
  toPlainBox,
} from "./text-exact.ts";

test("detectLineEnding names clean endings and calls anything else mixed", () => {
  assert.strictEqual(detectLineEnding("a\nb\n"), "lf");
  assert.strictEqual(detectLineEnding("no break"), "lf");
  assert.strictEqual(detectLineEnding(""), "lf");
  assert.strictEqual(detectLineEnding("a\r\nb\r\n"), "crlf");
  assert.strictEqual(detectLineEnding("a\rb\r"), "cr");
  assert.strictEqual(detectLineEnding("a\r\nb\n"), "mixed");
  assert.strictEqual(detectLineEnding("a\r\nb\r"), "mixed");
  assert.strictEqual(detectLineEnding("a\nb\r"), "mixed");
});

test("the separator follows a clean file's ending and splits mixed files on LF", () => {
  assert.strictEqual(lineSeparatorFor("a\r\nb"), "\r\n");
  assert.strictEqual(lineSeparatorFor("a\rb"), "\r");
  assert.strictEqual(lineSeparatorFor("a\nb"), "\n");
  assert.strictEqual(lineSeparatorFor("a\r\nb\nc"), "\n");
});

test("the plain text box is offered only for text it holds exactly", () => {
  assert.strictEqual(plainBoxCanHold("a\nb"), true);
  assert.strictEqual(plainBoxCanHold("a\r\nb"), true);
  assert.strictEqual(plainBoxCanHold("a\rb"), false);
  assert.strictEqual(plainBoxCanHold("a\r\nb\nc"), false);
  const crlf = "x\r\ny\r\n";
  assert.strictEqual(fromPlainBox(toPlainBox(crlf), detectLineEnding(crlf)), crlf);
  const lf = "x\ny\n";
  assert.strictEqual(fromPlainBox(toPlainBox(lf), detectLineEnding(lf)), lf);
});

test("decodeUtf8Exact keeps a byte-order mark and refuses invalid bytes", () => {
  const withMark = new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]);
  const text = decodeUtf8Exact(withMark);
  assert.strictEqual(text, "\uFEFFhi");
  assert.deepStrictEqual(Array.from(new TextEncoder().encode(text)), Array.from(withMark));
  assert.throws(() => decodeUtf8Exact(new Uint8Array([0x68, 0xff, 0xfe, 0x69])), /not valid UTF-8/);
});

const doc = (s: string) => Text.of(s.split("\n"));

test("frontmatterBlock finds a block at the very top and nothing else", () => {
  const found = frontmatterBlock(doc("---\ntitle: x\n---\nbody"));
  assert.deepStrictEqual(found, { from: 0, to: 16, firstLine: 1, lastLine: 3 });
  assert.strictEqual(frontmatterBlock(doc("---\na: 1\n...\nbody"))?.lastLine, 3);
  assert.strictEqual(frontmatterBlock(doc("text\n---\na: 1\n---\n")), null);
  assert.strictEqual(frontmatterBlock(doc("---\nnever closed\n")), null);
  assert.strictEqual(frontmatterBlock(doc("--- x\na: 1\n---\n")), null);
});

test("frontmatterBlock tolerates a byte-order mark, CR and trailing spaces on fences", () => {
  const found = frontmatterBlock(doc("\uFEFF---  \r\na: 1\r\n---\r\nbody"));
  assert.strictEqual(found?.from, 1);
  assert.strictEqual(found?.firstLine, 1);
  assert.strictEqual(found?.lastLine, 3);
});

import { EditorState } from "@codemirror/state";
import { editBetween, toDocPosition } from "./text-exact.ts";

function applyEdit(oldText: string, newText: string): string {
  const sep = lineSeparatorFor(oldText);
  const state = EditorState.create({
    doc: oldText,
    extensions: [EditorState.lineSeparator.of(sep)],
  });
  const edit = editBetween(oldText, newText);
  const next = state.update({
    changes: {
      from: toDocPosition(oldText, edit.from, sep),
      to: toDocPosition(oldText, edit.to, sep),
      insert: edit.insert,
    },
  }).state;
  return next.sliceDoc();
}

test("editBetween finds the one changed stretch", () => {
  assert.deepStrictEqual(editBetween("hello world", "hello brave world"), {
    from: 6,
    to: 6,
    insert: "brave ",
  });
  assert.deepStrictEqual(editBetween("abc", "abc"), { from: 3, to: 3, insert: "" });
  assert.deepStrictEqual(editBetween("abcdef", "abXef"), { from: 2, to: 4, insert: "X" });
});

test("editBetween never splits a CRLF, and applying it gives the new text exactly", () => {
  const pairs: [string, string][] = [
    ["a\r\nb\r\nc", "a\r\nb\r\nc!"],
    ["a\r\nb\r\nc", "a\r\n\r\nb\r\nc"],
    ["a\r\nb", "a\r\nb\r\n"],
    ["one\r\ntwo\r\nthree\r\n", "one\r\nTWO\r\nthree\r\n"],
    ["x\r\n", ""],
    ["", "x\r\ny"],
    ["a\nb\r\nc\rd", "a\nB\r\nc\rd"],
    ["tail\r\n", "tail\r\n\r\n"],
    ["same\r\nsame\r\n", "same\r\nsame\r\nsame\r\n"],
  ];
  for (const [before, after] of pairs) {
    const edit = editBetween(before, after);
    assert.strictEqual(before.slice(0, edit.from) + edit.insert + before.slice(edit.to), after);
    assert.strictEqual(applyEdit(before, after), after, JSON.stringify([before, after]));
  }
});
