// What a tile says and how it breaks into lines. Pure, so it can be tested
// without a browser measuring text.
/** Every thing starts the same size, the way pictures do in the image browser. */
export const TILE = 112;

/** Type sizes are in pixels on the screen, whatever the magnification. */
export const SMALLEST = 8;
const LABEL_MOST = 16;
const ABOUT_SIZE = 11;
const LINE = 1.22;

export interface TileFace {
  label: string[];
  size: number;
  about: string[];
  aboutSize: number;
}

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

/** Break words that are too long for a line, evenly and with a hyphen; the last line says when there was more. */
function squeeze(label: string, chars: number, maxLines: number): string[] {
  const lines: string[] = [];
  for (const word of label.split(/\s+/).filter(Boolean)) {
    let rest = word;
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + rest.length <= chars) {
      lines[lines.length - 1] = `${last} ${rest}`;
      continue;
    }
    while (rest.length > chars) {
      const parts = Math.ceil(rest.length / Math.max(1, chars - 1));
      const cut = Math.min(Math.max(1, chars - 1), Math.ceil(rest.length / parts));
      lines.push(`${rest.slice(0, cut)}-`);
      rest = rest.slice(cut);
    }
    lines.push(rest);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, chars - 1)}…`;
  return kept;
}

/**
 * What a tile `across` pixels wide on screen says: its name as large as fits,
 * never smaller than can be read, then as much of what is said of it as there
 * is room for. `ch` is the width of a character as a share of the type size.
 */
export function faceOf(label: string, about: string, across: number, ch = 0.6): TileFace {
  const pad = Math.min(8, across * 0.04);
  const room = across - pad * 2;
  const fits = (size: number) => ({
    chars: Math.floor(room / (size * ch)),
    lines: Math.floor(room / (size * LINE)),
  });
  let size = SMALLEST;
  let lines: string[] | undefined;
  // whole words first, from large to small
  for (let s = Math.min(LABEL_MOST, Math.max(SMALLEST, across * 0.17)); s >= SMALLEST; s -= 0.5) {
    const f = fits(s);
    if (f.chars < 1) continue;
    const wrapped = wrapLabel(label, f.chars, 99);
    if (wrapped.length <= Math.min(5, f.lines) && wrapped.every((l) => l.length <= f.chars)) {
      size = s;
      lines = wrapped;
      break;
    }
  }
  if (!lines) {
    const f = fits(SMALLEST);
    lines = f.chars >= 3 && f.lines >= 1 ? squeeze(label, f.chars, f.lines) : [];
  }
  const left = Math.floor((room - lines.length * size * LINE - 6) / (ABOUT_SIZE * LINE));
  const chars = Math.floor(room / (ABOUT_SIZE * ch));
  const said =
    about && lines.length > 0 && left > 0 && chars >= 9 ? squeeze(about, chars, left) : [];
  return { label: lines, size, about: said, aboutSize: ABOUT_SIZE };
}

/** A container's name in at most `across` pixels, and whether its mark has room. */
export function nameFace(
  label: string,
  across: number,
  k: number,
  mark: boolean,
  ch = 0.6,
): { text: string; size: number; w: number; h: number; mark: boolean } {
  const size = Math.min(LABEL_MOST, Math.max(10.5, 12 * k));
  const withMark = mark && across >= 44;
  const extra = 12 + (withMark ? size + 8 : 0);
  const chars = Math.max(3, Math.floor((across - extra) / (size * ch)));
  const text = label.length > chars ? `${label.slice(0, chars - 1).trimEnd()}…` : label;
  return { text, size, w: text.length * size * ch + extra, h: size + 6, mark: withMark };
}

/** Room kept for the name on a container's edge, in tile units. */
export function nameSize(label: string, mark: boolean): { w: number; h: number } {
  return { w: Math.round(Math.min(34, label.length) * 7.6 + 18 + (mark ? 20 : 0)), h: 24 };
}
