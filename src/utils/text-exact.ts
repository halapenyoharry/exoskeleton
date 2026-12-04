// Keeping a file's text exactly as it is on disk.
//
// The rule behind the editor: the file on disk is the only truth, and the
// editor never rewrites what was typed. Three places can change text without
// anyone asking, and each is dealt with here:
//
//   1. Reading bytes. A normal UTF-8 decode drops a leading byte-order mark and
//      swaps bytes it cannot read for a replacement character. Either one would
//      be written back on the next save. So reading is strict: the mark stays,
//      and a file that is not valid UTF-8 is refused instead of damaged.
//   2. Line endings. CodeMirror splits lines on every kind of ending and joins
//      them back with one. The separator is chosen per file so a CRLF file
//      comes back CRLF, and a file mixing endings keeps every character.
//   3. The plain text box. A <textarea> turns every CRLF into LF. It is only
//      offered for text it can hold exactly.

import type { Text } from "@codemirror/state";

export type LineEnding = "lf" | "crlf" | "cr" | "mixed";

/**
 * Which line ending a text uses. A text with no line break at all counts as
 * "lf". "mixed" covers every combination that is not one clean kind.
 */
export function detectLineEnding(text: string): LineEnding {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf++;
        i++;
      } else cr++;
    } else if (c === 10) lf++;
  }
  const kinds = (crlf > 0 ? 1 : 0) + (lf > 0 ? 1 : 0) + (cr > 0 ? 1 : 0);
  if (kinds > 1) return "mixed";
  if (crlf > 0) return "crlf";
  if (cr > 0) return "cr";
  return "lf";
}

/**
 * The line separator the editor should split this text on. A clean CRLF or CR
 * file uses its own. Anything else splits on LF and leaves a stray CR in the
 * line, where it is kept (and not shown) so the text round-trips.
 */
export function lineSeparatorFor(text: string): "\n" | "\r\n" | "\r" {
  const ending = detectLineEnding(text);
  if (ending === "crlf") return "\r\n";
  if (ending === "cr") return "\r";
  return "\n";
}

/** Whether a <textarea> can hold this text without changing it. */
export function plainBoxCanHold(text: string): boolean {
  const ending = detectLineEnding(text);
  return ending === "lf" || ending === "crlf";
}

/** The text as a <textarea> shows it (LF line breaks). */
export function toPlainBox(text: string): string {
  return detectLineEnding(text) === "crlf" ? text.replace(/\r\n/g, "\n") : text;
}

/** The text a <textarea> holds, turned back into the file's own line endings. */
export function fromPlainBox(boxText: string, ending: LineEnding): string {
  return ending === "crlf" ? boxText.replace(/\n/g, "\r\n") : boxText;
}

/**
 * Decode bytes as UTF-8 without changing anything: a leading byte-order mark
 * stays as U+FEFF, and bytes that are not valid UTF-8 are refused.
 */
export function decodeUtf8Exact(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(
      "This file is not valid UTF-8 text. It was not opened, so saving cannot damage it.",
    );
  }
}

const BOM = "\uFEFF";

/** A line that is exactly `---` (or `...` when closing), ignoring trailing spaces and CR. */
function fenceLine(line: string, closing: boolean): boolean {
  const body = line.replace(/[ \t\r]+$/, "");
  return body === "---" || (closing && body === "...");
}

export interface FrontmatterBlock {
  /** Offset of the opening `---`. */
  from: number;
  /** Offset just after the closing fence line's text (before its line break). */
  to: number;
  /** Line numbers (1-based), opening and closing fence. */
  firstLine: number;
  lastLine: number;
}

/**
 * The YAML frontmatter block at the very top of a document, if there is one:
 * a first line of `---` and a later line of `---` or `...`. Nothing is parsed
 * or changed; this only says where the block is.
 */
export function frontmatterBlock(doc: Text): FrontmatterBlock | null {
  if (doc.lines < 2) return null;
  const first = doc.line(1);
  const firstText = first.text.startsWith(BOM) ? first.text.slice(1) : first.text;
  if (!fenceLine(firstText, false)) return null;
  const start = first.from + (first.text.startsWith(BOM) ? 1 : 0);
  for (let n = 2; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (fenceLine(line.text, true)) {
      return { from: start, to: line.to, firstLine: 1, lastLine: n };
    }
  }
  return null;
}

export interface TextEdit {
  /** Offsets into the old text. */
  from: number;
  to: number;
  insert: string;
}

/**
 * The smallest single edit that turns `oldText` into `newText`: what to cut
 * from the old text and what to put there. Used to bring changed text into the
 * buffer as one small change, so the cursor and scroll stay where they were.
 * An edit never starts or ends between the CR and LF of a CRLF.
 */
export function editBetween(oldText: string, newText: string): TextEdit {
  const limit = Math.min(oldText.length, newText.length);
  let start = 0;
  while (start < limit && oldText.charCodeAt(start) === newText.charCodeAt(start)) start++;
  if (
    start > 0 &&
    oldText[start - 1] === "\r" &&
    (oldText[start] === "\n" || newText[start] === "\n")
  ) {
    start--;
  }
  let tail = 0;
  while (
    tail < limit - start &&
    oldText.charCodeAt(oldText.length - 1 - tail) === newText.charCodeAt(newText.length - 1 - tail)
  ) {
    tail++;
  }
  const splitsCrlf = (text: string) => {
    const at = text.length - tail;
    return tail > 0 && at > 0 && text[at - 1] === "\r" && text[at] === "\n";
  };
  while (tail > 0 && (splitsCrlf(oldText) || splitsCrlf(newText))) tail--;
  return {
    from: start,
    to: oldText.length - tail,
    insert: newText.slice(start, newText.length - tail),
  };
}

/**
 * A position in the editor's buffer for an offset into the file's text. The
 * buffer counts a line break as one position; the text counts a CRLF as two.
 */
export function toDocPosition(text: string, offset: number, separator: string): number {
  if (separator !== "\r\n") return offset;
  let breaks = 0;
  for (let i = text.indexOf("\r\n"); i !== -1 && i + 1 < offset; i = text.indexOf("\r\n", i + 2)) {
    breaks++;
  }
  return offset - breaks;
}
