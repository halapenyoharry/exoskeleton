// What a tile says and how it breaks into lines. Pure, so it can be tested
// without a browser measuring text.
import type { Thing } from "./model.ts";

/** Every thing starts the same size, the way pictures do in the image browser. */
export const TILE = 112;

export interface TileFace {
  label: string[];
  /** Read when the tile is large enough on screen. */
  about: string[];
}

const LABEL = 13;
const ABOUT = 8.5;
const MAX_CHARS = 14;
const MAX_LINES = 3;

export function wrapLabel(label: string, maxChars = MAX_CHARS, maxLines = MAX_LINES): string[] {
  // a name with underscores can break after one, and keeps it
  const words = label.split(/\s+|(?<=_)(?=[^_])/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line === "") line = word;
    else if (line.length + 1 + word.length <= maxChars)
      line += line.endsWith("_") ? word : ` ${word}`;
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

/** The lines that fit a tile `size` across. */
export function faceOf(thing: Thing, size = TILE): TileFace {
  const label = wrapLabel(thing.label, Math.floor((size - 14) / (LABEL * 0.58)), 4);
  const room = Math.floor((size - 26 - label.length * 16) / 11);
  const about =
    thing.about && room > 0
      ? wrapLabel(thing.about, Math.floor((size - 14) / (ABOUT * 0.58)), Math.min(room, 12))
      : [];
  return { label, about };
}

/** Size of the name on a container's edge. */
export function nameSize(label: string, mark: boolean): { w: number; h: number } {
  const shown = shortName(label);
  return { w: Math.round(shown.length * 7.6 + 18 + (mark ? 20 : 0)), h: 24 };
}

export function shortName(label: string): string {
  return label.length > 34 ? `${label.slice(0, 33)}…` : label;
}
