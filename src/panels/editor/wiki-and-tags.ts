// Obsidian-style wiki links ([[other note]], [[note|label]], [[note#heading]])
// and tags (#idea, #project/exoskeleton) recognized over raw Markdown text.
//
// Pure and read-only: scanning only reports character offsets into the buffer
// and never changes a single byte of the file text.

import type { Text } from "@codemirror/state";

export interface TextSpan {
  from: number;
  to: number;
}

export interface WikiLinkMatch {
  /** Start of the opening `[[` in document coordinates. */
  from: number;
  /** End of the closing `]]` in document coordinates. */
  to: number;
  /** Trimmed target note name (empty only for same-file heading links `[[#section]]`). */
  target: string;
  /** Optional heading anchor after `#`. */
  heading?: string;
  /** Optional display alias after `|`. */
  alias?: string;
  /** Document offset where the visible label begins (`from + 2` or after `|`). */
  displayFrom: number;
  /** Document offset where the visible label ends (`to - 2`). */
  displayTo: number;
}

export interface TagMatch {
  /** Document offset of the leading `#`. */
  from: number;
  /** Document offset just past the last character of the tag. */
  to: number;
  /** Tag name without the leading `#` (e.g. `"idea"`, `"project/exoskeleton"`). */
  name: string;
}

export interface ScannedWikiAndTags {
  wikiLinks: WikiLinkMatch[];
  tags: TagMatch[];
}

/**
 * Seam for a future "show everything with this tag" action.
 * Today tags are recognized and styled, and activating one is a deliberate no-op;
 * wire the tag search / filter handler here when that panel action lands.
 */
export type TagActivationHandler = (tag: string) => void;

export const noopTagActivation: TagActivationHandler = (_tag: string) => {
  // Intentionally empty until "show everything with this tag" is wired.
};

const TAG_BODY_RE = /^[\p{L}\p{N}_/-]+/u;
const HAS_NON_DIGIT_RE = /[^\p{N}]/u;
const HAS_WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function isEscapedAt(line: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && line[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
}

function mergeSpans(spans: readonly TextSpan[]): TextSpan[] {
  if (spans.length === 0) return [];
  const sorted = [...spans]
    .filter((s) => s.to > s.from)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  if (sorted.length === 0) return [];
  const merged: TextSpan[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.from <= last.to) {
      if (cur.to > last.to) last.to = cur.to;
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function overlapsAny(from: number, to: number, merged: readonly TextSpan[]): boolean {
  let lo = 0;
  let hi = merged.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = merged[mid];
    if (s.to <= from) lo = mid + 1;
    else if (s.from >= to) hi = mid - 1;
    else return true;
  }
  return false;
}

function validTagPreceder(line: string, index: number): boolean {
  if (index === 0) return true;
  const prev = line[index - 1];
  if (prev === "\uFEFF" || /\s/.test(prev)) return true;
  // Allow `(#tag)` in prose, while excluding Markdown link targets `[text](#anchor)`.
  if (prev === "(" && (index < 2 || line[index - 2] !== "]")) return true;
  return false;
}

/**
 * Scan a single line (with no `\n` inside; any stray trailing `\r` ignored) for
 * wiki links and Obsidian-style `#tags`, skipping any span in `mergedExcluded`.
 */
export function scanLineWikiLinksAndTags(
  rawLine: string,
  lineFrom = 0,
  mergedExcluded: readonly TextSpan[] = [],
): ScannedWikiAndTags {
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  const wikiLinks: WikiLinkMatch[] = [];
  const tags: TagMatch[] = [];

  // 1. Scan wiki links first so `#heading` or `#word` inside `[[...]]` is never a tag.
  for (let i = 0; i < line.length - 3; i++) {
    if (line[i] !== "[" || line[i + 1] !== "[") continue;
    if (isEscapedAt(line, i)) continue;
    // Skip Obsidian image/note embeds `![[...]]` unless the `!` itself was escaped.
    if (i > 0 && line[i - 1] === "!" && !isEscapedAt(line, i - 1)) continue;

    // Find the matching `]]` on this same line, stopping if another `[` or single `]` intrudes.
    let close = -1;
    for (let j = i + 2; j < line.length - 1; j++) {
      if (line[j] === "]" && line[j + 1] === "]" && !isEscapedAt(line, j)) {
        close = j;
        break;
      }
      if ((line[j] === "[" || line[j] === "]") && !isEscapedAt(line, j)) {
        break;
      }
    }
    if (close === -1) continue;

    const from = lineFrom + i;
    const to = lineFrom + close + 2;
    if (overlapsAny(from, to, mergedExcluded)) {
      i = close + 1;
      continue;
    }

    const inner = line.slice(i + 2, close);
    const pipeIdx = inner.indexOf("|");
    let rawRef: string;
    let alias: string | undefined;
    let displayFrom: number;
    const displayTo = to - 2;

    if (pipeIdx !== -1) {
      // Support both `[[note|alias]]` and table-escaped `[[note\|alias]]`.
      rawRef =
        pipeIdx > 0 && inner[pipeIdx - 1] === "\\"
          ? inner.slice(0, pipeIdx - 1)
          : inner.slice(0, pipeIdx);
      const rawAlias = inner.slice(pipeIdx + 1);
      if (rawAlias.trim() === "") {
        i = close + 1;
        continue;
      }
      alias = rawAlias.trim();
      displayFrom = lineFrom + i + 2 + pipeIdx + 1;
    } else {
      rawRef = inner;
      displayFrom = from + 2;
    }

    const hashIdx = rawRef.indexOf("#");
    const target = (hashIdx === -1 ? rawRef : rawRef.slice(0, hashIdx)).trim();
    const rawHeading = hashIdx === -1 ? undefined : rawRef.slice(hashIdx + 1).trim();
    const heading = rawHeading && rawHeading.length > 0 ? rawHeading : undefined;

    // Reject empty `[[]]`, `[[   ]]`, and bare `[[#]]` with neither target nor heading.
    if (target === "" && heading === undefined) {
      i = close + 1;
      continue;
    }
    // Reject `[[#]]` when `#` was written with nothing after it (`[[note#]]` keeps `target`).
    if (displayFrom >= displayTo) {
      i = close + 1;
      continue;
    }

    const match: WikiLinkMatch = {
      from,
      to,
      target,
      displayFrom,
      displayTo,
    };
    if (heading !== undefined) match.heading = heading;
    if (alias !== undefined) match.alias = alias;
    wikiLinks.push(match);
    i = close + 1;
  }

  const blocked = mergeSpans([...mergedExcluded, ...wikiLinks]);

  // 2. Scan `#tags` outside excluded regions and wiki links.
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i] !== "#") continue;
    if (isEscapedAt(line, i)) continue;
    if (!validTagPreceder(line, i)) continue;

    const match = TAG_BODY_RE.exec(line.slice(i + 1));
    if (!match) continue;
    // Trim any trailing `/` so `#topic/` never ends on a dangling separator.
    const body = match[0].replace(/\/+$/, "");
    if (body.length === 0 || body.startsWith("/")) continue;
    // Obsidian rule: a tag cannot be purely numeric (`#123`) and cannot be pure punctuation (`#---`).
    if (!HAS_NON_DIGIT_RE.test(body) || !HAS_WORD_CHAR_RE.test(body)) {
      i += match[0].length;
      continue;
    }

    const from = lineFrom + i;
    const to = from + 1 + body.length;
    if (!overlapsAny(from, to, blocked)) {
      tags.push({ from, to, name: body });
    }
    i += match[0].length;
  }

  return { wikiLinks, tags };
}

/**
 * Scan every line touched by `ranges` in a CodeMirror `Text` document,
 * returning exact CodeMirror buffer coordinates regardless of LF/CRLF/CR endings.
 */
export function scanDocWikiLinksAndTags(
  doc: Text,
  ranges: readonly TextSpan[],
  excluded: readonly TextSpan[] = [],
): ScannedWikiAndTags {
  const merged = mergeSpans(excluded);
  const wikiLinks: WikiLinkMatch[] = [];
  const tags: TagMatch[] = [];
  const seenLines = new Set<number>();

  for (const r of ranges) {
    const startPos = Math.max(0, Math.min(r.from, doc.length));
    const endPos = Math.max(startPos, Math.min(r.to, doc.length));
    const firstLine = doc.lineAt(startPos).number;
    const lastLine = doc.lineAt(endPos).number;
    for (let n = firstLine; n <= lastLine; n++) {
      if (seenLines.has(n)) continue;
      seenLines.add(n);
      const line = doc.line(n);
      if (
        overlapsAny(line.from, line.to, merged) &&
        merged.some((s) => s.from <= line.from && s.to >= line.to)
      ) {
        continue;
      }
      const found = scanLineWikiLinksAndTags(line.text, line.from, merged);
      wikiLinks.push(...found.wikiLinks);
      tags.push(...found.tags);
    }
  }

  return { wikiLinks, tags };
}

/**
 * Convenience scanner over a plain JS string (character offsets into `text`).
 */
export function scanWikiLinksAndTags(
  text: string,
  excluded: readonly TextSpan[] = [],
): ScannedWikiAndTags {
  const merged = mergeSpans(excluded);
  const wikiLinks: WikiLinkMatch[] = [];
  const tags: TagMatch[] = [];

  let lineStart = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = i < text.length ? text.charCodeAt(i) : -1;
    if (c === 10 || c === 13 || c === -1) {
      const lineText = text.slice(lineStart, i);
      const found = scanLineWikiLinksAndTags(lineText, lineStart, merged);
      wikiLinks.push(...found.wikiLinks);
      tags.push(...found.tags);
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
      lineStart = i + 1;
    }
  }

  return { wikiLinks, tags };
}
