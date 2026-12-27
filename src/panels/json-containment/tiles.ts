// How big a tile is and how its label breaks into lines. Pure, so the
// physics can be tested without a browser measuring text.
import type { Tile } from "./model.ts";

export interface TileFace {
  lines: string[];
  w: number;
  h: number;
  /** Text size in px. */
  font: number;
  /** Room kept at the right for the open / close mark. */
  mark: number;
}

const MAX_CHARS = 18;
const MAX_LINES = 3;

export function wrapLabel(label: string, maxChars = MAX_CHARS, maxLines = MAX_LINES): string[] {
  const words = label.replace(/[_]+/g, " ").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line === "") line = word;
    else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== "") lines.push(line);
  if (lines.length === 0) return [""];
  const clipped = lines
    .slice(0, maxLines)
    .map((l) => (l.length > maxChars + 4 ? `${l.slice(0, maxChars + 3)}…` : l));
  if (lines.length > maxLines)
    clipped[maxLines - 1] = `${clipped[maxLines - 1].replace(/…$/, "")}…`;
  return clipped;
}

export function faceOf(tile: Tile): TileFace {
  const relation = tile.kind === "relation";
  const font = relation ? 10.5 : 12;
  const lines = wrapLabel(tile.label, relation ? 22 : MAX_CHARS, relation ? 2 : MAX_LINES);
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const mark = tile.names.length > 0 || tile.closed.length > 0 ? 20 : 0;
  const w = Math.max(relation ? 30 : 44, longest * font * 0.62 + 16 + mark);
  const h = lines.length * (font + 3) + (relation ? 7 : 11);
  return { lines, w: Math.round(w), h: Math.round(h), font, mark };
}
