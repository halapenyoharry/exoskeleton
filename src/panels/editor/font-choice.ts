// The editor's body font choice and how it persists across restarts.

export type EditorFont = "sans" | "serif" | "dyslexic";

export interface EditorFontOption {
  id: EditorFont;
  label: string;
  shortLabel: string;
  hint: string;
}

export const EDITOR_FONTS: readonly EditorFontOption[] = [
  { id: "sans", label: "Sans", shortLabel: "sans", hint: "Sans-serif body typeface (default)" },
  { id: "serif", label: "Serif", shortLabel: "serif", hint: "Serif body typeface" },
  {
    id: "dyslexic",
    label: "OpenDyslexic",
    shortLabel: "dyslexic",
    hint: "OpenDyslexic dyslexia-friendly typeface",
  },
];

export const DEFAULT_EDITOR_FONT: EditorFont = "sans";
export const EDITOR_FONT_STORAGE_KEY = "exo.editor.font";

export interface FontStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): FontStorageLike | null {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function isEditorFont(value: unknown): value is EditorFont {
  return value === "sans" || value === "serif" || value === "dyslexic";
}

export function editorFontFrom(
  value: unknown,
  fallback: EditorFont = DEFAULT_EDITOR_FONT,
): EditorFont {
  return isEditorFont(value) ? value : fallback;
}

export function readStoredEditorFont(
  storage: FontStorageLike | null = defaultStorage(),
): EditorFont {
  if (!storage) return DEFAULT_EDITOR_FONT;
  try {
    return editorFontFrom(storage.getItem(EDITOR_FONT_STORAGE_KEY));
  } catch {
    return DEFAULT_EDITOR_FONT;
  }
}

export function writeStoredEditorFont(
  font: EditorFont,
  storage: FontStorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(EDITOR_FONT_STORAGE_KEY, font);
  } catch {
    // Storage disabled or full (e.g. private browsing); Dockview params still hold it.
  }
}

/** Pick the starting font for a panel: its saved param if valid, else the
 *  remembered choice from storage, else the sans default. */
export function initialEditorFont(
  paramFont: unknown,
  storage: FontStorageLike | null = defaultStorage(),
): EditorFont {
  if (isEditorFont(paramFont)) return paramFont;
  return readStoredEditorFont(storage);
}
