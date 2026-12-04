import { EditorView } from "@codemirror/view";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useRef, useState } from "react";
import { onPanelMenu } from "../panel-menu";
import {
  errorText,
  fileNameFor,
  inTauri,
  openTextFiles,
  readTextFileAt,
  saveTextFile,
} from "../utils/file-io";
import {
  detectLineEnding,
  editBetween,
  fromPlainBox,
  type LineEnding,
  plainBoxCanHold,
  toDocPosition,
  toPlainBox,
} from "../utils/text-exact";
import { useFlash } from "../utils/useFlash";
import {
  createEditorState,
  surfaceCompartment,
  surfaceFor,
  textOf,
  type ViewMode,
} from "./editor/editor-state";
import "./editor/editor-tokens.css";
import "./EditorPanel.css";

// The one rule of this panel: the file on disk is the only truth, and the
// editor never rewrites what was typed. Markdown is drawn over the raw text
// (see editor/markdown-surface.ts); the text itself is never converted into
// another document and back, so opening a file and saving it with no edits
// leaves it byte for byte the same.

/** The views of the one buffer, plus the plain text box kept as a fallback. */
export type EditorMode = ViewMode | "plain";

const MODES: { id: EditorMode; label: string; hint: string }[] = [
  { id: "source", label: "source", hint: "Every Markdown symbol visible, coloured" },
  { id: "live", label: "live", hint: "Symbols hide except on the line the cursor is on" },
  { id: "reading", label: "reading", hint: "Fully rendered, read-only" },
  { id: "plain", label: "plain", hint: "The plain text box, no Markdown drawing" },
];

/** The view a panel opens in until the person picks another. */
export const DEFAULT_MODE: EditorMode = "live";

function modeFrom(value: unknown): EditorMode {
  return MODES.some((m) => m.id === value) ? (value as EditorMode) : DEFAULT_MODE;
}

/** Persisted via Dockview params (same pattern as LanWebview's url):
 *  the open file's PATH and the chosen view survive restarts; unsaved buffer
 *  contents don't. */
export interface EditorParams {
  filePath?: string;
  viewMode?: EditorMode;
}

const UNTITLED = "# untitled\n\nstart writing.\n";

export default function EditorPanel(props: IDockviewPanelProps<EditorParams>) {
  const [path, setPath] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<EditorMode>(() => modeFrom(props.params?.viewMode));
  const [plainText, setPlainText] = useState("");
  const { flash, show, clear } = useFlash();

  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  /** The text as last read from or written to the file. */
  const savedTextRef = useRef(UNTITLED);
  const endingRef = useRef<LineEnding>("lf");
  const modeRef = useRef<EditorMode>(mode);
  /** The drawing to return to when leaving the plain text box. */
  const drawnModeRef = useRef<ViewMode>(mode === "plain" ? "live" : mode);
  const plainRef = useRef("");

  /** The text as it should be written to disk right now. */
  function currentText(): string {
    if (modeRef.current === "plain") return fromPlainBox(plainRef.current, endingRef.current);
    const view = viewRef.current;
    return view ? textOf(view.state) : savedTextRef.current;
  }

  const onDocChanged = useRef((_text: string) => {});
  onDocChanged.current = (text) => setDirty(text !== savedTextRef.current);

  function stateFor(text: string) {
    return createEditorState(text, drawnModeRef.current, [
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onDocChanged.current(textOf(u.state));
      }),
    ]);
  }

  // One CodeMirror view for the life of the panel. Opening a file gives it a
  // fresh state; switching views only reconfigures the same state.
  // biome-ignore lint/correctness/useExhaustiveDependencies: created once; later changes go through refs
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({ state: stateFor(savedTextRef.current), parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  /** Put a whole file's text into the buffer as the new saved baseline. */
  function loadText(text: string) {
    savedTextRef.current = text;
    endingRef.current = detectLineEnding(text);
    viewRef.current?.setState(stateFor(text));
    plainRef.current = toPlainBox(text);
    setPlainText(plainRef.current);
    setDirty(false);
    if (modeRef.current === "plain" && !plainBoxCanHold(text)) {
      show(
        "info",
        "This file's line endings can't live in the plain text box, so it opened in the source view.",
      );
      applyMode(drawnModeRef.current);
    }
  }

  // Reopen the persisted file on mount. If it's gone (moved/deleted),
  // fall back to the untitled buffer and drop the stale param.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once on mount
  useEffect(() => {
    const initial = props.params?.filePath;
    if (!initial || !inTauri()) return;
    readTextFileAt(initial, { exact: true })
      .then((content) => {
        setPath(initial);
        loadText(content);
      })
      .catch((e) => {
        show("error", `Couldn't reopen ${initial}: ${errorText(e)}`);
        props.api.updateParameters({ filePath: undefined });
      });
  }, []);

  /** Switch the view without touching the text, cursor, scroll or history. */
  function applyMode(next: EditorMode) {
    const view = viewRef.current;
    const leavingPlain = modeRef.current === "plain" && next !== "plain";
    if (leavingPlain && view) {
      // Bring edits made in the plain box back into the one buffer, as a
      // change only where the text differs (so the cursor stays put).
      const edited = fromPlainBox(plainRef.current, endingRef.current);
      const before = textOf(view.state);
      if (edited !== before) {
        const edit = editBetween(before, edited);
        const sep = view.state.lineBreak;
        view.dispatch({
          changes: {
            from: toDocPosition(before, edit.from, sep),
            to: toDocPosition(before, edit.to, sep),
            insert: edit.insert,
          },
        });
      }
    }
    if (next === "plain") {
      plainRef.current = toPlainBox(currentText());
      setPlainText(plainRef.current);
    } else {
      drawnModeRef.current = next;
      view?.dispatch({ effects: surfaceCompartment.reconfigure(surfaceFor(next)) });
    }
    modeRef.current = next;
    setMode(next);
    props.api.updateParameters({ viewMode: next });
  }

  function chooseMode(next: EditorMode) {
    if (next === modeRef.current) return;
    if (next === "plain" && !plainBoxCanHold(currentText())) {
      show(
        "error",
        "The plain text box can't hold this file's line endings exactly, so it stays in the editor.",
      );
      return;
    }
    applyMode(next);
    if (next !== "plain") window.requestAnimationFrame(() => viewRef.current?.focus());
  }

  function rememberPath(picked: string) {
    setPath(picked);
    props.api.updateParameters({ filePath: picked });
  }

  async function openFile() {
    try {
      const [file] = await openTextFiles(
        [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }],
        false,
        { exact: true },
      );
      if (!file) return;
      if (file.path) rememberPath(file.path);
      else setPath(file.name);
      loadText(file.text);
      show("ok", `Opened ${file.name}`);
    } catch (err) {
      show("error", errorText(err));
    }
  }

  async function saveFile(asNew = false) {
    try {
      const text = currentText();
      const result = await saveTextFile(
        text,
        fileNameFor(path?.split(/[/\\]/).pop() ?? "untitled", "md"),
        [{ name: "Markdown", extensions: ["md"] }],
        inTauri() && !asNew ? path : null,
      );
      if (!result) return;
      if (result.method === "dialog") rememberPath(result.path);
      savedTextRef.current = text;
      // Anything typed while the save was in flight is still unsaved.
      setDirty(currentText() !== text);
      show(
        "ok",
        result.method === "dialog" ? `Saved to ${result.path}` : `Downloaded ${result.path}`,
      );
    } catch (err) {
      show("error", errorText(err));
    }
  }

  // Menu + toolbar items. Latest handlers via ref so state is never stale.
  const newFile = () => {
    setPath(null);
    loadText("");
    props.api.updateParameters({ filePath: undefined });
  };
  const actions = {
    openFile,
    newFile,
    saveFile: () => {
      if (!dirty && path) return;
      return saveFile();
    },
    saveAs: () => saveFile(true),
  };
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  useEffect(
    () =>
      onPanelMenu(props.api.id, (id) => {
        if (id === "open") void actionsRef.current.openFile();
        else if (id === "save") void actionsRef.current.saveFile();
        else if (id === "saveAs" || id === "download") void actionsRef.current.saveAs();
        else if (id === "new") actionsRef.current.newFile();
      }),
    [props.api.id],
  );

  // Pure content — the host wraps this in PanelRoot via exoPanel().
  return (
    <>
      {/* Inline buttons; hidden by CSS when the host renders the slim toolbar. */}
      <div className="panel-toolbar">
        <button type="button" onClick={openFile}>
          open
        </button>
        <button type="button" onClick={() => void saveFile()} disabled={!dirty && !!path}>
          save
        </button>
      </div>
      {/* Status line lives in the content, not the toolbar, so it stays
          visible when the toolbar is replaced by header actions. The view
          picker lives here for the same reason. */}
      <div className="editor-status">
        <span style={{ flex: 1, color: "#4a6a78", fontStyle: dirty ? "italic" : "normal" }}>
          {path ?? "untitled"}
          {dirty ? " •" : ""}
        </span>
        {flash && (
          // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: transient status flash dismissed on click
          <span
            onClick={clear}
            title="Click to dismiss"
            style={{ cursor: "pointer", color: flash.kind === "error" ? "#ff6b6b" : "#7ee2a8" }}
          >
            {flash.kind === "error" ? "⚠ " : "✓ "}
            {flash.text}
          </span>
        )}
        <fieldset className="editor-modes" aria-label="View">
          {MODES.map((m) => (
            <button
              type="button"
              key={m.id}
              title={m.hint}
              aria-pressed={mode === m.id}
              className={mode === m.id ? "editor-mode editor-mode-on" : "editor-mode"}
              onClick={() => chooseMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="exo-editor editor-body">
        <div
          ref={hostRef}
          className="editor-host"
          style={{ display: mode === "plain" ? "none" : undefined }}
        />
        {mode === "plain" && (
          <textarea
            className="editor-textarea"
            value={plainText}
            onChange={(e) => {
              plainRef.current = e.target.value;
              setPlainText(e.target.value);
              setDirty(fromPlainBox(e.target.value, endingRef.current) !== savedTextRef.current);
            }}
            spellCheck={false}
          />
        )}
      </div>
    </>
  );
}
