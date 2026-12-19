import assert from "node:assert";
import { test } from "node:test";
import { createEditorState, textOf } from "./editor-state.ts";
import { buildMarkdownDecorations, type ViewMode } from "./markdown-surface.ts";
import { noopTagActivation, scanWikiLinksAndTags } from "./wiki-and-tags.ts";

test("scans wiki links in plain, aliased, heading, and same-file heading forms", () => {
  const text =
    "See [[other note]], [[other note|that note]], [[plan#Step 2]], [[plan#Step 2|second step]], and [[#Intro]].";
  const { wikiLinks, tags } = scanWikiLinksAndTags(text);

  assert.deepStrictEqual(tags, []);
  assert.strictEqual(wikiLinks.length, 5);

  assert.strictEqual(wikiLinks[0].target, "other note");
  assert.strictEqual(wikiLinks[0].heading, undefined);
  assert.strictEqual(wikiLinks[0].alias, undefined);
  assert.strictEqual(text.slice(wikiLinks[0].displayFrom, wikiLinks[0].displayTo), "other note");

  assert.strictEqual(wikiLinks[1].target, "other note");
  assert.strictEqual(wikiLinks[1].alias, "that note");
  assert.strictEqual(text.slice(wikiLinks[1].displayFrom, wikiLinks[1].displayTo), "that note");

  assert.strictEqual(wikiLinks[2].target, "plan");
  assert.strictEqual(wikiLinks[2].heading, "Step 2");
  assert.strictEqual(wikiLinks[2].alias, undefined);
  assert.strictEqual(text.slice(wikiLinks[2].displayFrom, wikiLinks[2].displayTo), "plan#Step 2");

  assert.strictEqual(wikiLinks[3].target, "plan");
  assert.strictEqual(wikiLinks[3].heading, "Step 2");
  assert.strictEqual(wikiLinks[3].alias, "second step");
  assert.strictEqual(text.slice(wikiLinks[3].displayFrom, wikiLinks[3].displayTo), "second step");

  assert.strictEqual(wikiLinks[4].target, "");
  assert.strictEqual(wikiLinks[4].heading, "Intro");
  assert.strictEqual(text.slice(wikiLinks[4].displayFrom, wikiLinks[4].displayTo), "#Intro");
});

test("supports table-escaped pipe aliases and Unicode names, and rejects malformed wiki links", () => {
  const good = "| [[café 日本語\\|my café]] |";
  const foundGood = scanWikiLinksAndTags(good);
  assert.strictEqual(foundGood.wikiLinks.length, 1);
  assert.strictEqual(foundGood.wikiLinks[0].target, "café 日本語");
  assert.strictEqual(foundGood.wikiLinks[0].alias, "my café");
  assert.strictEqual(
    good.slice(foundGood.wikiLinks[0].displayFrom, foundGood.wikiLinks[0].displayTo),
    "my café",
  );

  const bad = [
    "[[]]",
    "[[   ]]",
    "[[#]]",
    "[[note|   ]]",
    "\\[[escaped note]]",
    "![[embedded-image.png]]",
    "[[across\nlines]]",
  ].join("\n");
  assert.deepStrictEqual(scanWikiLinksAndTags(bad).wikiLinks, []);
});

test("scans Obsidian-style tags and ignores headings, pure numbers, URLs, and escaped hashes", () => {
  const text = [
    "# Heading One",
    "#idea and (#nested/topic_1) plus #2026/12 and #phase-2",
    "Not tags: #123 #--- ##double \\#escaped word#mid [jump](#anchor) https://exo.org/#frag",
    "Trailing slash trimmed: #project/",
    "\uFEFF#bomtag",
  ].join("\n");

  const { tags } = scanWikiLinksAndTags(text);
  assert.deepStrictEqual(
    tags.map((t) => ({ name: t.name, slice: text.slice(t.from, t.to) })),
    [
      { name: "idea", slice: "#idea" },
      { name: "nested/topic_1", slice: "#nested/topic_1" },
      { name: "2026/12", slice: "#2026/12" },
      { name: "phase-2", slice: "#phase-2" },
      { name: "project", slice: "#project" },
      { name: "bomtag", slice: "#bomtag" },
    ],
  );
});

function collectDecorations(text: string, mode: ViewMode, cursor = 0) {
  const state = createEditorState(text, mode).update({ selection: { anchor: cursor } }).state;
  const { decorations } = buildMarkdownDecorations(state, mode, [
    { from: 0, to: state.doc.length },
  ]);
  const marks: { cls: string; slice: string; attrs: Record<string, string> }[] = [];
  const hidden: string[] = [];
  decorations.between(0, state.doc.length, (from, to, value) => {
    if (to > from) {
      if (value.spec.class) {
        marks.push({
          cls: value.spec.class as string,
          slice: state.sliceDoc(from, to),
          attrs: (value.spec.attributes as Record<string, string> | undefined) ?? {},
        });
      } else if (value.spec.widget === undefined) {
        hidden.push(state.sliceDoc(from, to));
      }
    }
  });
  return { state, marks, hidden };
}

test("source view leaves wiki links and tags as plain text with zero link, tag or hidden decorations", () => {
  const text = "Read [[other note|label]] and #idea today.\n";
  const { state, marks, hidden } = collectDecorations(text, "source", 0);
  assert.strictEqual(textOf(state), text);
  assert.deepStrictEqual(hidden, []);
  assert.deepStrictEqual(
    marks.filter((m) => m.cls === "cm-md-wikilink" || m.cls === "cm-md-tag"),
    [],
  );
});

test("live view hides wiki-link brackets off the cursor line, shows quiet brackets on the cursor line, and styles tags", () => {
  const text = "# Intro\n\nRead [[other note|my label]] about #idea\n";

  // Cursor on line 1 ("# Intro"): line 3's wiki-link prefix & closing brackets hide.
  const inactive = collectDecorations(text, "live", 2);
  assert.deepStrictEqual(inactive.hidden, ["[[other note|", "]]"]);
  assert.deepStrictEqual(
    inactive.marks.filter((m) => m.cls === "cm-md-wikilink"),
    [
      {
        cls: "cm-md-wikilink",
        slice: "my label",
        attrs: { "data-wiki-target": "other note", "data-wiki-rendered": "true" },
      },
    ],
  );
  assert.deepStrictEqual(
    inactive.marks.filter((m) => m.cls === "cm-md-tag"),
    [{ cls: "cm-md-tag", slice: "#idea", attrs: { "data-tag": "idea" } }],
  );

  // Cursor on line 3: brackets stay visible in quiet markup color; heading `# ` on line 1 hides.
  const active = collectDecorations(text, "live", text.indexOf("my label"));
  assert.deepStrictEqual(active.hidden, ["# "]);
  const markupSlices = active.marks.filter((m) => m.cls === "cm-md-markup").map((m) => m.slice);
  assert.ok(markupSlices.includes("[[other note|"));
  assert.ok(markupSlices.includes("]]"));
  assert.deepStrictEqual(
    active.marks.filter((m) => m.cls === "cm-md-wikilink"),
    [
      {
        cls: "cm-md-wikilink",
        slice: "my label",
        attrs: { "data-wiki-target": "other note" },
      },
    ],
  );
});

test("reading view hides all wiki-link brackets and styles links and tags everywhere", () => {
  const text = "See [[other note#Section]] and #topic/sub\n";
  const reading = collectDecorations(text, "reading", 5);
  assert.deepStrictEqual(reading.hidden, ["[[", "]]"]);
  assert.deepStrictEqual(
    reading.marks.filter((m) => m.cls === "cm-md-wikilink"),
    [
      {
        cls: "cm-md-wikilink",
        slice: "other note#Section",
        attrs: {
          "data-wiki-target": "other note",
          "data-wiki-heading": "Section",
          "data-wiki-rendered": "true",
        },
      },
    ],
  );
  assert.deepStrictEqual(
    reading.marks.filter((m) => m.cls === "cm-md-tag"),
    [{ cls: "cm-md-tag", slice: "#topic/sub", attrs: { "data-tag": "topic/sub" } }],
  );
});

test("ignores wiki links and tags inside frontmatter, code blocks, inline code, HTML, and Markdown URLs", () => {
  const text = [
    "---",
    "title: [[frontmatter note]] #fronttag",
    "---",
    "",
    "Inline `[[code link]] #codetag` and [md](https://example.com/#urltag) and <!-- [[html]] #htmltag -->",
    "",
    "```md",
    "[[fenced link]] #fencedtag",
    "```",
    "",
    "Real [[real note]] and #realtag",
  ].join("\n");

  for (const mode of ["live", "reading"] as ViewMode[]) {
    const { state, marks } = collectDecorations(text, mode, 0);
    assert.strictEqual(textOf(state), text);
    assert.deepStrictEqual(
      marks.filter((m) => m.cls === "cm-md-wikilink").map((m) => m.slice),
      ["real note"],
    );
    assert.deepStrictEqual(
      marks.filter((m) => m.cls === "cm-md-tag").map((m) => m.slice),
      ["#realtag"],
    );
  }
});

test("CRLF files and emphasis characters inside wiki links align cleanly and never throw or alter bytes", () => {
  const crlf = [
    "# Heading with [[*bold* _note_ ~~one~~|clean label]] #alpha",
    "",
    "- [ ] Task linking [[second_note]] #beta/1",
    "| [[table_note\\|cell]] | #gamma |",
  ].join("\r\n");

  for (const mode of ["source", "live", "reading"] as ViewMode[]) {
    for (const cursor of [0, 10, crlf.length - 5]) {
      const state = createEditorState(crlf, mode);
      const pos = Math.min(cursor, state.doc.length);
      const moved = state.update({ selection: { anchor: pos } }).state;
      assert.doesNotThrow(() => {
        buildMarkdownDecorations(moved, mode, [{ from: 0, to: moved.doc.length }]);
      });
      assert.strictEqual(textOf(moved), crlf);
    }
  }

  const reading = collectDecorations(crlf, "reading", 0);
  assert.deepStrictEqual(
    reading.marks.filter((m) => m.cls === "cm-md-wikilink").map((m) => m.slice),
    ["clean label", "second_note", "cell"],
  );
  assert.deepStrictEqual(
    reading.marks.filter((m) => m.cls === "cm-md-tag").map((m) => m.slice),
    ["#alpha", "#beta/1", "#gamma"],
  );
});

test("noopTagActivation placeholder accepts a tag name and performs no side effects", () => {
  assert.strictEqual(noopTagActivation("idea"), undefined);
});
