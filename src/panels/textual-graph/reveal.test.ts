import { test } from "node:test";
import assert from "node:assert";
import {
  DOCUMENT_BOX_HEIGHT,
  DOCUMENT_BOX_WIDTH,
  MAX_BOX_HEIGHT,
  MAX_BOX_WIDTH,
  MIN_BOX_HEIGHT,
  MIN_BOX_WIDTH,
  RESIZE_HANDLES,
  SLUG_BOX_HEIGHT,
  SLUG_BOX_WIDTH,
  buildFallbackDocumentText,
  clipEdgeBetweenBoxes,
  clipSegmentToBox,
  discretePassageForLevel,
  extractFirstParagraph,
  extractFirstSentence,
  findPassageSpan,
  fitTextToBox,
  nextRevealLevel,
  resizeBoxFromHandle,
  stepBoxReveal,
  truncateAtWordBoundary,
  type TextualNodeBoxState,
} from "./reveal.ts";

const LONG_PASSAGE = [
  "Eli, no one called her Elinor, didn't plan on stealing a super intelligent machine when she woke before dawn on the ridge above Austin, brushing caliche dust from her knees while the agarita roots finally gave way.",
  "She wrapped the thorny crown in damp burlap and strapped it behind the saddle of her e-bike. By seven o'clock the valley haze was already burning off into white Texas heat.",
  "",
  "The apartment smelled like soil and stale espresso when Rook padded into the kitchen. He nudged her shin twice before sitting beside his empty bowl.",
  "",
  "Later that night she logged into Reddit and direct messaged Zayne about the server logs.",
].join("\n");

test("truncateAtWordBoundary cuts cleanly on word boundaries and appends ellipsis", () => {
  const short = truncateAtWordBoundary("Hello world", 40);
  assert.strictEqual(short.truncated, false);
  assert.strictEqual(short.text, "Hello world");

  const cut = truncateAtWordBoundary(
    "Eli didn't plan on stealing a super intelligent machine when she woke",
    36,
  );
  assert.strictEqual(cut.truncated, true);
  assert.ok(cut.text.endsWith("…"));
  assert.ok(cut.text.length <= 36);
  // Never splits "intelligent" mid-word
  assert.ok(!cut.text.includes("intel…"));
});

test("extractFirstSentence respects abbreviations and quotes", () => {
  const s = extractFirstSentence(
    'Dr. Vance wrote "Rome burns at dawn." Then he closed the notebook.\n\nSecond paragraph.',
  );
  assert.strictEqual(s, 'Dr. Vance wrote "Rome burns at dawn."');
});

test("extractFirstParagraph stops at the first blank line", () => {
  const p = extractFirstParagraph(LONG_PASSAGE);
  assert.ok(p.includes("Eli, no one called her Elinor"));
  assert.ok(p.includes("white Texas heat."));
  assert.ok(!p.includes("The apartment smelled"));
});

test("nextRevealLevel steps slug -> sentence -> paragraph -> section -> document -> slug for multi-paragraph prose", () => {
  const s0 = "slug" as const;
  const s1 = nextRevealLevel(s0, LONG_PASSAGE, "Scene 1");
  assert.strictEqual(s1, "sentence");
  const s2 = nextRevealLevel(s1, LONG_PASSAGE, "Scene 1");
  assert.strictEqual(s2, "paragraph");
  const s3 = nextRevealLevel(s2, LONG_PASSAGE, "Scene 1");
  assert.strictEqual(s3, "section");
  const s4 = nextRevealLevel(s3, LONG_PASSAGE, "Scene 1");
  assert.strictEqual(s4, "document");
  const s5 = nextRevealLevel(s4, LONG_PASSAGE, "Scene 1");
  assert.strictEqual(s5, "slug");
});

test("nextRevealLevel skips duplicate intermediate levels for short nodes and wraps back to slug", () => {
  // Single short sentence: slug === sentence === paragraph === section, so double-tap advances directly to document -> slug
  const shortText = "Eli digs up an agarita and rides home.";
  const l1 = nextRevealLevel("slug", shortText, "Scene 1");
  assert.strictEqual(l1, "document");
  const l2 = nextRevealLevel(l1, shortText, "Scene 1");
  assert.strictEqual(l2, "slug");

  // Single-paragraph multi-sentence text (> 108 chars, first sentence > 108 chars, second sentence adds more):
  // slug -> sentence -> paragraph -> (skips identical section) -> document -> slug
  const onePara =
    "Eli didn't plan on stealing a super intelligent machine when she rode her e-bike down the dusty limestone ridge above Austin before sunrise. Yet by midnight the machine was humming in her closet.";
  assert.strictEqual(nextRevealLevel("slug", onePara, "Node"), "sentence");
  assert.strictEqual(nextRevealLevel("sentence", onePara, "Node"), "paragraph");
  assert.strictEqual(nextRevealLevel("paragraph", onePara, "Node"), "document");
  assert.strictEqual(nextRevealLevel("document", onePara, "Node"), "slug");
});

test("stepBoxReveal keeps box center (x, y) strictly invariant across the entire cycle", () => {
  let box: TextualNodeBoxState = {
    x: -145.5,
    y: 312.25,
    width: SLUG_BOX_WIDTH,
    height: SLUG_BOX_HEIGHT,
    revealLevel: "slug",
  };
  const seenLevels: string[] = [box.revealLevel];
  for (let i = 0; i < 5; i++) {
    box = stepBoxReveal(box, LONG_PASSAGE, "Scene 1", true);
    assert.strictEqual(box.x, -145.5, "center x invariant on double-tap");
    assert.strictEqual(box.y, 312.25, "center y invariant on double-tap");
    seenLevels.push(box.revealLevel);
  }
  assert.deepStrictEqual(seenLevels, [
    "slug",
    "sentence",
    "paragraph",
    "section",
    "document",
    "slug",
  ]);
  assert.strictEqual(box.width, SLUG_BOX_WIDTH);
  assert.strictEqual(box.height, SLUG_BOX_HEIGHT);

  // Document step uses document box dimensions
  const docStep = stepBoxReveal({ ...box, revealLevel: "section" }, LONG_PASSAGE, "Scene 1");
  assert.strictEqual(docStep.revealLevel, "document");
  assert.strictEqual(docStep.width, DOCUMENT_BOX_WIDTH);
  assert.strictEqual(docStep.height, DOCUMENT_BOX_HEIGHT);
});

test("fitTextToBox monotonically reveals more passage words as width or height grows", () => {
  const small = fitTextToBox(LONG_PASSAGE, "Scene 1", 220, 72, false);
  const wider = fitTextToBox(LONG_PASSAGE, "Scene 1", 400, 72, false);
  const taller = fitTextToBox(LONG_PASSAGE, "Scene 1", 400, 220, false);
  const huge = fitTextToBox(LONG_PASSAGE, "Scene 1", 720, 520, false);

  assert.strictEqual(small.truncated, true);
  assert.ok(small.text.endsWith("…"));
  assert.ok(wider.text.length > small.text.length, "wider box reveals more words");
  assert.ok(taller.text.length > wider.text.length, "taller box reveals more lines");
  assert.strictEqual(
    huge.truncated,
    false,
    "large enough box shows entire passage without ellipsis",
  );
  assert.ok(huge.text.includes("direct messaged Zayne"));

  // Label-only node falls back cleanly to its title
  const labelOnly = fitTextToBox(null, "Ring A", 220, 72, false);
  assert.strictEqual(labelOnly.text, "Ring A");
  assert.strictEqual(labelOnly.truncated, false);
  assert.strictEqual(discretePassageForLevel(null, "Ring A", "slug"), "Ring A");
});

test("resizeBoxFromHandle anchors the opposite corner or side across all 8 handles and clamping", () => {
  const start = { x: 100, y: 200, width: 220, height: 80 };
  const left0 = start.x - start.width / 2; // -10
  const right0 = start.x + start.width / 2; // 210
  const top0 = start.y - start.height / 2; // 160
  const bottom0 = start.y + start.height / 2; // 240

  for (const h of RESIZE_HANDLES) {
    const grown = resizeBoxFromHandle(
      start,
      h,
      h.includes("w") ? -50 : 50,
      h.includes("n") ? -40 : 40,
    );
    const l = grown.x - grown.width / 2;
    const r = grown.x + grown.width / 2;
    const t = grown.y - grown.height / 2;
    const b = grown.y + grown.height / 2;

    if (h.includes("e")) assert.strictEqual(l, left0, `${h} anchors left edge`);
    if (h.includes("w")) assert.strictEqual(r, right0, `${h} anchors right edge`);
    if (!h.includes("e") && !h.includes("w")) {
      assert.strictEqual(l, left0, `${h} preserves left`);
      assert.strictEqual(r, right0, `${h} preserves right`);
    }
    if (h.includes("s")) assert.strictEqual(t, top0, `${h} anchors top edge`);
    if (h.includes("n")) assert.strictEqual(b, bottom0, `${h} anchors bottom edge`);
    if (!h.includes("n") && !h.includes("s")) {
      assert.strictEqual(t, top0, `${h} preserves top`);
      assert.strictEqual(b, bottom0, `${h} preserves bottom`);
    }
  }

  // Clamping to min/max still keeps the opposite corner anchored
  const clampedMin = resizeBoxFromHandle(start, "nw", 9999, 9999);
  assert.strictEqual(clampedMin.width, MIN_BOX_WIDTH);
  assert.strictEqual(clampedMin.height, MIN_BOX_HEIGHT);
  assert.strictEqual(clampedMin.x + clampedMin.width / 2, right0);
  assert.strictEqual(clampedMin.y + clampedMin.height / 2, bottom0);

  const clampedMax = resizeBoxFromHandle(start, "se", 9999, 9999);
  assert.strictEqual(clampedMax.width, MAX_BOX_WIDTH);
  assert.strictEqual(clampedMax.height, MAX_BOX_HEIGHT);
  assert.strictEqual(clampedMax.x - clampedMax.width / 2, left0);
  assert.strictEqual(clampedMax.y - clampedMax.height / 2, top0);
});

test("clipSegmentToBox and clipEdgeBetweenBoxes hit exact rectangle boundaries", () => {
  // Box centered at (100, 50), width 200 (x in [0, 200]), height 100 (y in [0, 100])
  const rightHit = clipSegmentToBox(100, 50, 200, 100, 500, 50);
  assert.deepStrictEqual(rightHit, { x: 200, y: 50 });

  const leftHit = clipSegmentToBox(100, 50, 200, 100, -300, 50);
  assert.deepStrictEqual(leftHit, { x: 0, y: 50 });

  const topHit = clipSegmentToBox(100, 50, 200, 100, 100, -200);
  assert.deepStrictEqual(topHit, { x: 100, y: 0 });

  const bottomHit = clipSegmentToBox(100, 50, 200, 100, 100, 400);
  assert.deepStrictEqual(bottomHit, { x: 100, y: 100 });

  // Diagonal through corner (dx = 200, dy = 100 -> t = 0.5 hits (200, 100))
  const cornerHit = clipSegmentToBox(100, 50, 200, 100, 300, 150);
  assert.ok(Math.abs(cornerHit.x - 200) < 1e-9);
  assert.ok(Math.abs(cornerHit.y - 100) < 1e-9);

  // Two separated boxes horizontally
  const edge = clipEdgeBetweenBoxes(
    { x: 0, y: 0, width: 200, height: 80 },
    { x: 500, y: 0, width: 240, height: 100 },
  );
  assert.strictEqual(edge.overlapping, false);
  assert.strictEqual(edge.x1, 100);
  assert.strictEqual(edge.y1, 0);
  assert.strictEqual(edge.x2, 380);
  assert.strictEqual(edge.y2, 0);
});

test("buildFallbackDocumentText and findPassageSpan locate node passage in whole document", () => {
  const blocks = [
    { id: "a", title: "Opening", content: "First paragraph of the chapter." },
    { id: "b", title: "Middle", content: "The apartment smelled like soil and coffee." },
    { id: "c", title: "Closing", content: "She logged into reddit and direct messaged Zayne." },
  ];
  const doc = buildFallbackDocumentText(blocks);
  const span = findPassageSpan(doc, blocks[1].content, blocks[1].title);
  assert.ok(span);
  assert.strictEqual(span.match, "The apartment smelled like soil and coffee.");
  assert.strictEqual(`${span.before}${span.match}${span.after}`, doc);

  // Multi-quote evidence joined by \n\n still highlights the first matching quote in inlineText
  const multiQuote = "The apartment smelled like soil and coffee.\n\nAnother non-contiguous quote.";
  const quoteSpan = findPassageSpan(doc, multiQuote, "Scene 2");
  assert.ok(quoteSpan);
  assert.strictEqual(quoteSpan.match, "The apartment smelled like soil and coffee.");
});
