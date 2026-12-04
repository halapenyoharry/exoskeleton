// The editor's state: one buffer that can be drawn three ways.
//
// A file's text goes in once, when the file is opened. After that it only
// changes when someone types, pastes, undoes or deletes. Switching between
// source, live and reading reconfigures this same state through a compartment,
// so the cursor, selection, scroll position and undo history are untouched.

import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightSpecialChars,
  keymap,
} from "@codemirror/view";
import { editorTheme } from "./editor-theme.ts";
import { markdownLanguageSupport, markdownSurface, type ViewMode } from "./markdown-surface.ts";
import { lineSeparatorFor } from "../../utils/text-exact.ts";

export type { ViewMode } from "./markdown-surface.ts";

/** Holds whichever drawing the current view mode needs. */
export const surfaceCompartment = new Compartment();

/** What changes when the view changes: the drawing, and whether typing is allowed. */
export function surfaceFor(mode: ViewMode): Extension {
  return [EditorState.readOnly.of(mode === "reading"), markdownSurface(mode)];
}

/**
 * Show a line's stray CR (left over in a file that mixes line endings) and a
 * byte-order mark as nothing. They stay in the text and in the saved file.
 */
function hiddenControlCharacters(code: number, description: string | null, placeholder: string) {
  const el = document.createElement("span");
  if (code === 13 || code === 0xfeff) {
    el.style.display = "none";
    return el;
  }
  el.className = "cm-specialChar";
  el.textContent = placeholder;
  if (description) el.title = description;
  return el;
}

/**
 * The state for one file's text in one view mode. The line separator is set
 * per file so a CRLF file stays CRLF, and a new line typed into it is CRLF too.
 */
export function createEditorState(
  text: string,
  mode: ViewMode,
  extra: readonly Extension[] = [],
): EditorState {
  return EditorState.create({
    doc: text,
    extensions: [
      EditorState.lineSeparator.of(lineSeparatorFor(text)),
      history(),
      drawSelection(),
      dropCursor(),
      highlightSpecialChars({ render: hiddenControlCharacters }),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ spellcheck: "false" }),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      editorTheme,
      markdownLanguageSupport,
      surfaceCompartment.of(surfaceFor(mode)),
      ...extra,
    ],
  });
}

/**
 * The file text for a state, exactly as it should be written: the buffer's
 * lines joined with the file's own line ending.
 */
export function textOf(state: EditorState): string {
  return state.sliceDoc();
}
