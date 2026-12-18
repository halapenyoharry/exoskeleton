import assert from "node:assert";
import { test } from "node:test";
import { history, undo, undoDepth } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { createEditorState, surfaceCompartment, surfaceFor, textOf } from "./editor-state.ts";
import { buildMarkdownDecorations, type ViewMode } from "./markdown-surface.ts";
import { decodeUtf8Exact } from "../../utils/text-exact.ts";

// Awkward on purpose: every kind of text a tidying editor would "fix".
const awkwardCrlf = [
  "---",
  "title:  Awkward note ",
  "tags: [a, b]",
  "---",
  "",
  "# Heading with closing hashes ##   ",
  "",
  "* star item",
  "- dash item",
  "+ plus item",
  "1) paren ordered",
  "2. dot ordered",
  "",
  "line with two trailing spaces  ",
  "escaped \\*not emphasis\\* and \\_under\\_ and \\[brackets\\]",
  "",
  "\ttabbed code",
  "",
  "```js",
  "const a = 1;  ",
  "```",
  "",
  "> quote",
  ">no space",
  "",
  "- [ ] task",
  "- [x] done",
  "",
  "***",
  "",
  "| a | b |",
  "|---|---|",
  "| 1 | 2 |",
  "",
  'a [link](http://example.com "title") and ![img](a.png) <b>html</b> **bold** _em_ ~~gone~~ `code`',
  "wiki [[other note]] and [[other note#Part|aliased]] with #idea and #nested/tag_1",
  "café 日本語 😀",
  "",
  "",
  "",
  "no newline at end",
].join("\r\n");

const awkwardLf = awkwardCrlf.replace(/\r\n/g, "\n");
const lines = awkwardCrlf.split("\r\n");

const fixtures: Record<string, string> = {
  "CRLF line endings": awkwardCrlf,
  "LF line endings": awkwardLf,
  "lone CR line endings": awkwardCrlf.replace(/\r\n/g, "\r"),
  "mixed line endings": lines.map((l, i) => l + (i % 2 ? "\r\n" : "\n")).join(""),
  "byte-order mark": `\uFEFF${awkwardLf}`,
  "byte-order mark and CRLF frontmatter": `\uFEFF${awkwardCrlf}`,
  "ends with a blank line": `${awkwardLf}\n\n`,
  empty: "",
  "one line break": "\n",
  "one CRLF": "\r\n",
  "frontmatter never closed": "---\ntitle: x\n\ntext\n",
};

const modes: ViewMode[] = ["source", "live", "reading"];
const encode = (s: string) => new TextEncoder().encode(s);

function bytesEqual(a: Uint8Array, b: Uint8Array) {
  assert.deepStrictEqual(Array.from(a), Array.from(b));
}

for (const [label, text] of Object.entries(fixtures)) {
  for (const mode of modes) {
    test(`open then save with no edits is byte-identical: ${label}, ${mode} view`, () => {
      const bytes = encode(text);
      const state = createEditorState(decodeUtf8Exact(bytes), mode);
      bytesEqual(encode(textOf(state)), bytes);
    });
  }

  test(`switching views changes no byte: ${label}`, () => {
    let state = createEditorState(text, "source");
    for (const mode of [...modes, "source" as ViewMode]) {
      state = state.update({ effects: surfaceCompartment.reconfigure(surfaceFor(mode)) }).state;
      assert.strictEqual(textOf(state), text);
    }
  });

  test(`drawing the markdown never changes the text: ${label}`, () => {
    for (const mode of modes) {
      const state = createEditorState(text, mode);
      buildMarkdownDecorations(state, mode, [{ from: 0, to: state.doc.length }]);
      assert.strictEqual(textOf(state), text);
    }
  });
}

test("a typed edit changes only the typed text, and keeps CRLF elsewhere", () => {
  const state = createEditorState(awkwardCrlf, "live");
  const inText = awkwardCrlf.indexOf("star item") + "star".length;
  // The editor counts a CRLF as one position; the file text counts two.
  const at = awkwardCrlf.slice(0, inText).replace(/\r\n/g, "\n").length;
  const next = state.update({ changes: { from: at, insert: "!" } }).state;
  assert.strictEqual(textOf(next), `${awkwardCrlf.slice(0, inText)}!${awkwardCrlf.slice(inText)}`);
});

test("a new line typed into a CRLF file is CRLF; into an LF file is LF", async () => {
  const { insertNewline } = await import("@codemirror/commands");
  for (const [text, expected] of [
    ["one\r\ntwo\r\n", "\r\n"],
    ["one\ntwo\n", "\n"],
  ] as const) {
    let state = createEditorState(text, "source");
    state = state.update({ selection: { anchor: 3 } }).state;
    let next = state;
    insertNewline({ state, dispatch: (tr) => (next = tr.state) });
    assert.strictEqual(textOf(next), `one${expected}${text.slice(3)}`);
  }
});

test("switching views keeps cursor, selection and undo history", () => {
  let state = createEditorState("# one\n\ntwo *three*\n", "source");
  state = state.update({ changes: { from: 5, insert: "!" }, userEvent: "input.type" }).state;
  state = state.update({ changes: { from: 0, insert: "> " }, userEvent: "input.type" }).state;
  state = state.update({ selection: EditorSelection.single(9, 14) }).state;
  const before = {
    selection: state.selection.toJSON(),
    text: textOf(state),
    depth: undoDepth(state),
  };
  assert.ok(before.depth > 0);

  for (const mode of ["live", "reading", "source", "live"] as ViewMode[]) {
    state = state.update({ effects: surfaceCompartment.reconfigure(surfaceFor(mode)) }).state;
    assert.deepStrictEqual(state.selection.toJSON(), before.selection);
    assert.strictEqual(textOf(state), before.text);
    assert.strictEqual(undoDepth(state), before.depth);
  }
  assert.strictEqual(state.readOnly, false);

  // And the history still works after all that switching.
  let undone = state;
  undo({ state, dispatch: (tr) => (undone = tr.state) });
  assert.notStrictEqual(textOf(undone), before.text);
});

test("the reading view is read-only; source and live are not", () => {
  for (const [mode, readOnly] of [
    ["source", false],
    ["live", false],
    ["reading", true],
  ] as const) {
    assert.strictEqual(createEditorState("x", mode).readOnly, readOnly);
  }
});

function replacedRanges(text: string, mode: ViewMode, cursor: number) {
  const state = createEditorState(text, mode).update({ selection: { anchor: cursor } }).state;
  const { decorations } = buildMarkdownDecorations(state, mode, [
    { from: 0, to: state.doc.length },
  ]);
  const found: string[] = [];
  decorations.between(0, state.doc.length, (from, to, value) => {
    if (to > from && value.spec.widget === undefined && !value.spec.class) {
      found.push(state.sliceDoc(from, to));
    }
  });
  return found;
}

test("source view hides nothing", () => {
  assert.deepStrictEqual(replacedRanges("# Title\n\n**bold** [a](b)\n", "source", 0), []);
});

test("live view hides markers except on the cursor's line", () => {
  const text = "# Title\n\n**bold** [a](b)\n";
  // Cursor on the heading: its marker shows, the others on other lines hide.
  assert.deepStrictEqual(replacedRanges(text, "live", 3), ["**", "**", "[", "](b)"]);
  // Cursor on the last line: the heading's marker hides, the line's own show.
  assert.deepStrictEqual(replacedRanges(text, "live", text.length - 2), ["# "]);
});

test("reading view hides every marker, wherever the cursor is", () => {
  const text = "# Title\n\n**bold** [a](b)\n";
  assert.deepStrictEqual(replacedRanges(text, "reading", 3), ["# ", "**", "**", "[", "](b)"]);
});

test("frontmatter is left alone by the drawing in every view", () => {
  const text = "---\ntitle: *x*\n---\n\n**y**\n";
  for (const mode of ["live", "reading"] as ViewMode[]) {
    const hiddenText = replacedRanges(text, mode, text.length);
    assert.ok(!hiddenText.some((s) => s.includes("*x*") || s.includes("---")));
  }
});

test("the history extension is part of every state", () => {
  const state = EditorState.create({ doc: "a", extensions: [history()] });
  assert.strictEqual(undoDepth(state), 0);
});
