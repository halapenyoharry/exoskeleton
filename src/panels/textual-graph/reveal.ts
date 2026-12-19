// Pure geometry, discrete reveal stepping, size-driven word-boundary passage
// truncation, and full-document highlight matching for textual-graph.
//
// Coordinate convention:
//   Every node box stores its CENTER `(x, y)` in graph world coordinates and
//   its dimensions `(width, height)`. Its axis-aligned rectangle is therefore
//   `[x - width / 2, x + width / 2] × [y - height / 2, y + height / 2]`.
//   - Stepping discrete reveal levels via double-tap keeps `(x, y)` fixed.
//   - Dragging any of the 4 sides or 4 corners anchors the opposite side or
//     corner strictly in place and updates `(x, y, width, height)`.

import type { RevealLevel } from "../../bundle/projections.ts";

export type { RevealLevel };

export const REVEAL_ORDER: readonly RevealLevel[] = [
  "slug",
  "sentence",
  "paragraph",
  "section",
  "document",
] as const;

export type ResizeHandle = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

export const RESIZE_HANDLES: readonly ResizeHandle[] = [
  "n",
  "s",
  "e",
  "w",
  "nw",
  "ne",
  "sw",
  "se",
] as const;

export const SLUG_BOX_WIDTH = 220;
export const SLUG_BOX_HEIGHT = 72;

export const MIN_BOX_WIDTH = 132;
export const MIN_BOX_HEIGHT = 48;
export const MAX_BOX_WIDTH = 960;
export const MAX_BOX_HEIGHT = 760;

export const DOCUMENT_BOX_WIDTH = 520;
export const DOCUMENT_BOX_HEIGHT = 400;

// Typography constants matching TextualGraphPanel.css (font-size: 12.5px, line-height: 18px).
// Font size NEVER scales when resizing a node box; larger boxes reveal more words/lines.
export const BOX_LINE_HEIGHT = 18;
export const BOX_PAD_X = 20;
export const BOX_PAD_Y = 16;
export const BOX_HEADER_HEIGHT = 20;
export const BOX_AVG_CHAR_WIDTH = 7.15;
export const SLUG_MAX_CHARS = 108;

export interface TextualBoxGeometry {
  /** Center X in graph world coordinates. */
  x: number;
  /** Center Y in graph world coordinates. */
  y: number;
  width: number;
  height: number;
}

export interface TextualNodeBoxState extends TextualBoxGeometry {
  revealLevel: RevealLevel;
  /** True after a manual border/corner resize so passage reveal tracks box size continuously. */
  customSized?: boolean;
}

const ABBREVIATIONS = new Set([
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "st",
  "vs",
  "etc",
  "fig",
  "no",
  "ch",
  "act",
  "vol",
  "inc",
  "ltd",
  "jr",
  "sr",
]);

function normalizeCompare(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function stripTrailingJoinPunct(s: string): string {
  return s.replace(/[\s,;:\-–—]+$/u, "");
}

/**
 * Truncate `text` cleanly at a word boundary at or before `maxChars`,
 * appending `…` whenever characters were omitted.
 */
export function truncateAtWordBoundary(
  text: string,
  maxChars: number,
): { text: string; truncated: boolean } {
  const clean = text.trim();
  const limit = Math.max(4, Math.floor(maxChars));
  if (clean.length <= limit) {
    return { text: clean, truncated: false };
  }
  const budget = Math.max(3, limit - 1);
  const slice = clean.slice(0, budget + 1);
  // Find last whitespace within budget so we do not cut mid-word.
  let breakIdx = -1;
  for (let i = Math.min(budget, slice.length - 1); i >= 0; i--) {
    if (/\s/u.test(slice[i])) {
      breakIdx = i;
      break;
    }
  }
  if (breakIdx >= Math.floor(budget * 0.35)) {
    const prefix = stripTrailingJoinPunct(slice.slice(0, breakIdx));
    if (prefix.length > 0) {
      return { text: `${prefix}…`, truncated: true };
    }
  }
  // Single unbroken token (e.g. a long identifier or URL)
  return { text: `${stripTrailingJoinPunct(clean.slice(0, budget))}…`, truncated: true };
}

/** First non-empty paragraph (up to a blank line `\n\s*\n`). */
export function extractFirstParagraph(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(/\n\s*\n/u);
  for (const part of parts) {
    const p = part.trim();
    if (p) return p;
  }
  return trimmed;
}

/** First full sentence of `text` (bounded by the first paragraph). */
export function extractFirstSentence(text: string): string {
  const para = extractFirstParagraph(text);
  if (!para) return "";

  for (let i = 0; i < para.length; i++) {
    const ch = para[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;

    // Skip ellipsis "..." or decimal numbers "3.14"
    if (ch === "." && (para[i + 1] === "." || para[i - 1] === ".")) continue;
    if (ch === "." && i > 0 && /\d/u.test(para[i - 1]) && /\d/u.test(para[i + 1] ?? "")) {
      continue;
    }

    // Check word immediately preceding "." for common abbreviations / initials
    if (ch === ".") {
      const before = para.slice(0, i);
      const wordMatch = /([A-Za-z.]+)$/u.exec(before);
      const word = wordMatch?.[1] ?? "";
      const lower = word.toLowerCase();
      if (ABBREVIATIONS.has(lower) || lower === "e.g" || lower === "i.e" || /^[A-Z]$/u.test(word)) {
        continue;
      }
    }

    let end = i + 1;
    while (end < para.length && /["'”’)\]]/u.test(para[end])) {
      end++;
    }
    if (end >= para.length || /\s/u.test(para[end])) {
      return para.slice(0, end).trim();
    }
  }
  return para;
}

/**
 * Compute the discrete text shown at `level` (for all non-document levels).
 * Falls back to `fallbackTitle` when a node has no longer passage.
 */
export function discretePassageForLevel(
  passage: string | null | undefined,
  fallbackTitle: string,
  level: Exclude<RevealLevel, "document">,
): string {
  const base = passage && passage.trim() !== "" ? passage.trim() : fallbackTitle.trim();
  if (!base) return "";
  switch (level) {
    case "slug": {
      const singleLine = base.replace(/\s+/g, " ");
      return truncateAtWordBoundary(singleLine, SLUG_MAX_CHARS).text;
    }
    case "sentence":
      return extractFirstSentence(base);
    case "paragraph":
      return extractFirstParagraph(base);
    case "section":
      return base;
  }
}

/**
 * Advance to the next distinct discrete reveal level:
 *   `slug` → `sentence` → `paragraph` → `section` → `document` → `slug`
 * Consecutive passage levels with identical text are skipped so double-tapping
 * always produces a visible advance, and `document` always wraps back to `slug`.
 */
export function nextRevealLevel(
  current: RevealLevel,
  passage: string | null | undefined,
  fallbackTitle: string,
): RevealLevel {
  if (current === "document") return "slug";
  const idx = REVEAL_ORDER.indexOf(current);
  const currentNorm = normalizeCompare(discretePassageForLevel(passage, fallbackTitle, current));

  const passageLevels: Exclude<RevealLevel, "document">[] = [
    "slug",
    "sentence",
    "paragraph",
    "section",
  ];
  for (let i = idx + 1; i < passageLevels.length; i++) {
    const candidate = passageLevels[i];
    const candidateNorm = normalizeCompare(
      discretePassageForLevel(passage, fallbackTitle, candidate),
    );
    if (candidateNorm !== currentNorm) {
      return candidate;
    }
  }
  return "document";
}

function wrapWordsIntoLines(text: string, charsPerLine: number): string[][] {
  const paragraphs = text.split(/\n+/u);
  const lines: string[][] = [];
  for (let p = 0; p < paragraphs.length; p++) {
    const rawPara = paragraphs[p].trim();
    if (!rawPara) continue;
    const words = rawPara.split(/\s+/u).filter(Boolean);
    let currentLine: string[] = [];
    let currentLen = 0;
    for (const word of words) {
      const added = currentLine.length === 0 ? word.length : currentLen + 1 + word.length;
      if (currentLine.length > 0 && added > charsPerLine) {
        lines.push(currentLine);
        currentLine = [word];
        currentLen = word.length;
      } else {
        currentLine.push(word);
        currentLen = added;
      }
    }
    if (currentLine.length > 0) {
      lines.push(currentLine);
    }
  }
  return lines;
}

/**
 * Reveal as much of `passage` (or `fallbackTitle`) in document order as fits
 * inside `(width, height)` at the fixed typography metrics, truncating cleanly
 * at a word boundary with `…` when the passage exceeds the box.
 */
export function fitTextToBox(
  passage: string | null | undefined,
  fallbackTitle: string,
  width: number,
  height: number,
  hasHeader = false,
): { text: string; truncated: boolean; maxLines: number; charsPerLine: number } {
  const base = passage && passage.trim() !== "" ? passage.trim() : fallbackTitle.trim();
  const innerW = Math.max(36, width - BOX_PAD_X);
  const headerOffset = hasHeader ? BOX_HEADER_HEIGHT : 0;
  const innerH = Math.max(BOX_LINE_HEIGHT, height - BOX_PAD_Y - headerOffset);
  const charsPerLine = Math.max(8, Math.floor(innerW / BOX_AVG_CHAR_WIDTH));
  const maxLines = Math.max(1, Math.floor(innerH / BOX_LINE_HEIGHT));

  if (!base) {
    return { text: "", truncated: false, maxLines, charsPerLine };
  }

  // Walk paragraphs while preserving paragraph breaks where they fit.
  const paragraphs = base
    .split(/\n\s*\n/u)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const renderedLines: string[] = [];
  let truncated = false;

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const paraLines = wrapWordsIntoLines(paragraphs[pIdx], charsPerLine);
    for (let lIdx = 0; lIdx < paraLines.length; lIdx++) {
      if (renderedLines.length >= maxLines) {
        truncated = true;
        break;
      }
      const lineStr = paraLines[lIdx].join(" ");
      const isLastAvailableLine = renderedLines.length === maxLines - 1;
      const moreInThisPara = lIdx < paraLines.length - 1;
      const moreParas = pIdx < paragraphs.length - 1;
      if (isLastAvailableLine && (moreInThisPara || moreParas)) {
        // Fit within charsPerLine including trailing ellipsis
        const fitted = truncateAtWordBoundary(lineStr, charsPerLine);
        const withEllipsis = fitted.truncated
          ? fitted.text
          : lineStr.length >= charsPerLine
            ? truncateAtWordBoundary(lineStr, Math.max(4, charsPerLine - 1)).text
            : `${stripTrailingJoinPunct(lineStr)}…`;
        renderedLines.push(withEllipsis);
        truncated = true;
        break;
      }
      if (lineStr.length > charsPerLine) {
        // Single long unbroken word on this line
        if (isLastAvailableLine) {
          renderedLines.push(truncateAtWordBoundary(lineStr, charsPerLine).text);
          if (lineStr.length > charsPerLine) truncated = true;
        } else {
          renderedLines.push(lineStr);
        }
      } else {
        renderedLines.push(lineStr);
      }
    }
    if (truncated) break;
    // Account for blank visual spacer between paragraphs if more paragraphs follow
    if (pIdx < paragraphs.length - 1) {
      if (renderedLines.length >= maxLines) {
        const last = renderedLines[renderedLines.length - 1] ?? "";
        if (!last.endsWith("…")) {
          renderedLines[renderedLines.length - 1] = `${stripTrailingJoinPunct(last)}…`;
        }
        truncated = true;
        break;
      }
      renderedLines.push("");
    }
  }

  // Reconstruct text preserving paragraph breaks (`""` entries become `\n\n`, adjacent lines join with ` `)
  const outParas: string[] = [];
  let buf: string[] = [];
  for (const line of renderedLines) {
    if (line === "") {
      if (buf.length > 0) {
        outParas.push(buf.join(" "));
        buf = [];
      }
    } else {
      buf.push(line);
    }
  }
  if (buf.length > 0) outParas.push(buf.join(" "));

  return {
    text: outParas.join("\n\n"),
    truncated,
    maxLines,
    charsPerLine,
  };
}

/**
 * Natural box dimensions `(width, height)` for a discrete reveal level so the
 * level's target text fits comfortably at the fixed font size.
 */
export function boxSizeForDiscreteLevel(
  passage: string | null | undefined,
  fallbackTitle: string,
  level: RevealLevel,
  hasHeader = false,
): { width: number; height: number } {
  if (level === "slug") {
    return { width: SLUG_BOX_WIDTH, height: SLUG_BOX_HEIGHT };
  }
  if (level === "document") {
    return { width: DOCUMENT_BOX_WIDTH, height: DOCUMENT_BOX_HEIGHT };
  }

  const text = discretePassageForLevel(passage, fallbackTitle, level);
  const targetWidth = level === "sentence" ? 300 : level === "paragraph" ? 380 : 450;
  const innerW = Math.max(40, targetWidth - BOX_PAD_X);
  const charsPerLine = Math.max(10, Math.floor(innerW / BOX_AVG_CHAR_WIDTH));

  const paragraphs = text
    .split(/\n\s*\n/u)
    .map((p) => p.trim())
    .filter(Boolean);
  let totalLines = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    totalLines += Math.max(1, wrapWordsIntoLines(paragraphs[i], charsPerLine).length);
    if (i < paragraphs.length - 1) totalLines += 1;
  }
  totalLines = Math.max(1, totalLines);

  const headerOffset = hasHeader ? BOX_HEADER_HEIGHT : 0;
  const rawHeight = totalLines * BOX_LINE_HEIGHT + BOX_PAD_Y + headerOffset + 8;
  const maxDiscreteHeight = level === "section" ? 460 : 360;
  return {
    width: targetWidth,
    height: Math.max(SLUG_BOX_HEIGHT, Math.min(maxDiscreteHeight, rawHeight)),
  };
}

/**
 * Step a node box to its next discrete reveal level via double-tap, keeping
 * its center `(x, y)` strictly invariant.
 */
export function stepBoxReveal(
  box: TextualNodeBoxState,
  passage: string | null | undefined,
  fallbackTitle: string,
  hasHeader = false,
): TextualNodeBoxState {
  const revealLevel = nextRevealLevel(box.revealLevel, passage, fallbackTitle);
  const { width, height } = boxSizeForDiscreteLevel(passage, fallbackTitle, revealLevel, hasHeader);
  return {
    x: box.x,
    y: box.y,
    width,
    height,
    revealLevel,
    customSized: false,
  };
}

/**
 * Resize `box` from one of its 4 sides or 4 corners by `(dxWorld, dyWorld)` in
 * graph world coordinates, keeping the opposite side/corner strictly anchored.
 */
export function resizeBoxFromHandle(
  box: TextualBoxGeometry,
  handle: ResizeHandle,
  dxWorld: number,
  dyWorld: number,
): TextualBoxGeometry {
  const left0 = box.x - box.width / 2;
  const right0 = box.x + box.width / 2;
  const top0 = box.y - box.height / 2;
  const bottom0 = box.y + box.height / 2;

  let left = left0;
  let right = right0;
  let top = top0;
  let bottom = bottom0;

  if (handle.includes("e")) {
    right = Math.min(left0 + MAX_BOX_WIDTH, Math.max(left0 + MIN_BOX_WIDTH, right0 + dxWorld));
  } else if (handle.includes("w")) {
    left = Math.max(right0 - MAX_BOX_WIDTH, Math.min(right0 - MIN_BOX_WIDTH, left0 + dxWorld));
  }

  if (handle.includes("s")) {
    bottom = Math.min(top0 + MAX_BOX_HEIGHT, Math.max(top0 + MIN_BOX_HEIGHT, bottom0 + dyWorld));
  } else if (handle.includes("n")) {
    top = Math.max(bottom0 - MAX_BOX_HEIGHT, Math.min(bottom0 - MIN_BOX_HEIGHT, top0 + dyWorld));
  }

  const width = right - left;
  const height = bottom - top;
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width,
    height,
  };
}

/**
 * Exact intersection point of the ray from box center `(cx, cy)` toward
 * `(targetX, targetY)` with the rectangle boundary
 * `[cx - w / 2, cx + w / 2] × [cy - h / 2, cy + h / 2]`.
 */
export function clipSegmentToBox(
  cx: number,
  cy: number,
  w: number,
  h: number,
  targetX: number,
  targetY: number,
): { x: number; y: number } {
  const hw = Math.max(1, w) / 2;
  const hh = Math.max(1, h) / 2;
  const dx = targetX - cx;
  const dy = targetY - cy;

  if (dx === 0 && dy === 0) {
    return { x: cx + hw, y: cy };
  }

  const tx = dx === 0 ? Number.POSITIVE_INFINITY : hw / Math.abs(dx);
  const ty = dy === 0 ? Number.POSITIVE_INFINITY : hh / Math.abs(dy);
  const t = Math.min(tx, ty);

  return {
    x: cx + t * dx,
    y: cy + t * dy,
  };
}

/**
 * Compute clipped endpoints `(x1, y1)` on `source`'s border and `(x2, y2)` on
 * `target`'s border for the segment connecting their centers.
 */
export function clipEdgeBetweenBoxes(
  source: TextualBoxGeometry,
  target: TextualBoxGeometry,
): { x1: number; y1: number; x2: number; y2: number; overlapping: boolean } {
  const overlapping =
    Math.abs(target.x - source.x) < (source.width + target.width) / 2 &&
    Math.abs(target.y - source.y) < (source.height + target.height) / 2;

  if (overlapping) {
    return {
      x1: source.x,
      y1: source.y,
      x2: target.x,
      y2: target.y,
      overlapping: true,
    };
  }

  const start = clipSegmentToBox(
    source.x,
    source.y,
    source.width,
    source.height,
    target.x,
    target.y,
  );
  const end = clipSegmentToBox(target.x, target.y, target.width, target.height, source.x, source.y);
  return {
    x1: start.x,
    y1: start.y,
    x2: end.x,
    y2: end.y,
    overlapping: false,
  };
}

/**
 * Assemble a whole-document string from passage blocks in document order when
 * the bundle has no standalone `inlineText` or external `.md` file.
 */
export function buildFallbackDocumentText(
  blocks: ReadonlyArray<{ id: string; title: string; content: string | null }>,
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const b of blocks) {
    const body = b.content?.trim();
    if (body) {
      if (!seen.has(body)) {
        seen.add(body);
        parts.push(body);
      }
    }
  }
  if (parts.length > 0) {
    return parts.join("\n\n");
  }
  // If no blocks carry body content, list block titles in document order
  return blocks
    .map((b) => b.title.trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Locate `passage` (or its opening paragraph/quote, or `fallbackTitle`) inside
 * `documentText` so `document` reveal mode can wrap the matching span in `<mark>`
 * and scroll directly to it.
 */
export function findPassageSpan(
  documentText: string,
  passage: string | null | undefined,
  fallbackTitle?: string,
): { before: string; match: string; after: string } | null {
  if (!documentText) return null;

  const candidates: string[] = [];
  if (passage && passage.trim() !== "") {
    const trimmed = passage.trim();
    candidates.push(trimmed);
    for (const para of trimmed.split(/\n\s*\n/u)) {
      const p = para.trim();
      if (p && p !== trimmed) candidates.push(p);
    }
    const firstSentence = extractFirstSentence(trimmed);
    if (firstSentence && !candidates.includes(firstSentence)) {
      candidates.push(firstSentence);
    }
  }
  if (fallbackTitle && fallbackTitle.trim() !== "") {
    candidates.push(fallbackTitle.trim());
  }

  for (const needle of candidates) {
    if (!needle) continue;
    const idx = documentText.indexOf(needle);
    if (idx !== -1) {
      return {
        before: documentText.slice(0, idx),
        match: documentText.slice(idx, idx + needle.length),
        after: documentText.slice(idx + needle.length),
      };
    }
    // Try whitespace-flexible regex match for passages whose line breaks differ from the source file
    if (needle.length >= 6) {
      const escaped = needle
        .split(/\s+/u)
        .filter(Boolean)
        .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("\\s+");
      if (escaped) {
        const m = new RegExp(escaped, "iu").exec(documentText);
        if (m && m[0].length > 0) {
          return {
            before: documentText.slice(0, m.index),
            match: m[0],
            after: documentText.slice(m.index + m[0].length),
          };
        }
      }
    }
  }

  return null;
}
