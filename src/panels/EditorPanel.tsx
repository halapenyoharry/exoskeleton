import { Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useRef, useState } from "react";
import { resolveComponentKey } from "../ColoredTab";
import { onPanelMenu } from "../panel-menu";
import { spawnPanelInstance } from "../persistence/default-layout";
import {
  errorText,
  fileNameFor,
  fileSignature,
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
  lineSeparatorFor,
  plainBoxCanHold,
  toDocPosition,
  toPlainBox,
} from "../utils/text-exact";
import { useFlash } from "../utils/useFlash";
import { decideOnDiskChange, decideOnSave } from "./editor/disk-sync";
import {
  createEditorState,
  surfaceCompartment,
  surfaceFor,
  textOf,
  type ViewMode,
} from "./editor/editor-state";
import {
  EDITOR_FONTS,
  type EditorFont,
  editorFontFrom,
  initialEditorFont,
  writeStoredEditorFont,
} from "./editor/font-choice";
import { noopTagActivation, type TagActivationHandler } from "./editor/wiki-and-tags";
import {
  defaultWikiResolveDeps,
  findHeadingLine,
  type OpenEditorSummary,
  resolveWikiLink,
} from "./editor/wiki-resolve";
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
 *  the open file's PATH, the chosen view and the chosen body font survive
 *  restarts; unsaved buffer contents don't. */
export interface EditorParams {
  filePath?: string;
  viewMode?: EditorMode;
  font?: EditorFont;
  /** Transient text supplied when opening a resolved wiki link; cleared right after load. */
  initialText?: string;
  /** Transient heading anchor (`[[note#heading]]`) scrolled to after load, then cleared. */
  initialHeading?: string;
}

const UNTITLED = "# untitled\n\nstart writing.\n";

export default function EditorPanel(props: IDockviewPanelProps<EditorParams>) {
  const [path, setPath] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<EditorMode>(() => modeFrom(props.params?.viewMode));
  const [font, setFont] = useState<EditorFont>(() => initialEditorFont(props.params?.font));
  const [plainText, setPlainText] = useState("");
  /** Set while the file on disk differs from the buffer's unsaved edits: the
   *  text now on disk, waiting for the person to choose. */
  const [conflict, setConflict] = useState<{ disk: string } | null>(null);
  const { flash, show, clear } = useFlash();

  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  /** The text as last read from or written to the file. */
  const savedTextRef = useRef(UNTITLED);
  const endingRef = useRef<LineEnding>("lf");
  const modeRef = useRef<EditorMode>(mode);
  const fontRef = useRef<EditorFont>(font);
  fontRef.current = font;
  /** The drawing to return to when leaving the plain text box. */
  const drawnModeRef = useRef<ViewMode>(mode === "plain" ? "live" : mode);
  const plainRef = useRef("");
  const pathRef = useRef<string | null>(null);
  pathRef.current = path;
  /** Modified time and size when the file was last looked at. */
  const signatureRef = useRef<string | null>(null);
  const checkingRef = useRef(false);

  /** The text as it should be written to disk right now. */
  function currentText(): string {
    if (modeRef.current === "plain") return fromPlainBox(plainRef.current, endingRef.current);
    const view = viewRef.current;
    return view ? textOf(view.state) : savedTextRef.current;
  }

  const onDocChanged = useRef((_text: string) => {});
  onDocChanged.current = (text) => setDirty(text !== savedTextRef.current);

  const onWikiLinkRef = useRef<(target: string, heading?: string) => Promise<void>>(async () => {});
  // Clear seam for a future "show everything with this tag" action.
  const onTagRef = useRef<TagActivationHandler>(noopTagActivation);

  function scrollToHeadingInBuffer(heading: string): boolean {
    const view = viewRef.current;
    if (!view) return false;
    const lineNo = findHeadingLine(textOf(view.state), heading);
    if (lineNo === null || lineNo < 1 || lineNo > view.state.doc.lines) return false;
    const pos = view.state.doc.line(lineNo).from;
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "start" }),
    });
    return true;
  }

  async function activateWikiLink(target: string, heading?: string) {
    const openEditors: OpenEditorSummary[] = props.containerApi.panels
      .filter((p) => resolveComponentKey(p.id) === "editor")
      .map((p) => ({
        panelId: p.id,
        filePath:
          p.id === props.api.id
            ? pathRef.current
            : ((p.params as EditorParams | undefined)?.filePath ?? null),
      }));

    const resolved = await resolveWikiLink(
      target,
      pathRef.current,
      defaultWikiResolveDeps(openEditors),
    );

    if (!resolved) {
      show("error", `No file found for [[${target}]].`);
      return;
    }

    if (resolved.kind === "same-file") {
      if (heading && !scrollToHeadingInBuffer(heading)) {
        show("error", `No heading "#${heading}" in this file.`);
      }
      return;
    }

    if (resolved.kind === "existing-panel") {
      if (resolved.panelId === props.api.id) {
        if (heading && !scrollToHeadingInBuffer(heading)) {
          show("error", `No heading "#${heading}" in this file.`);
        }
        return;
      }
      const existing = props.containerApi.getPanel(resolved.panelId);
      if (heading) existing?.api.updateParameters({ initialHeading: heading });
      existing?.api.setActive();
      return;
    }

    spawnPanelInstance(props.containerApi, "editor", {
      params: {
        filePath: resolved.path,
        initialText: resolved.text,
        ...(heading ? { initialHeading: heading } : {}),
        viewMode: drawnModeRef.current,
        font: fontRef.current,
      },
    });
  }
  onWikiLinkRef.current = activateWikiLink;

  const wikiDomHandlers = EditorView.domEventHandlers({
    mousedown: (event) => {
      if (event.button !== 0) return false;
      const targetEl = event.target instanceof Element ? event.target : null;
      const wikiEl = targetEl?.closest(".cm-md-wikilink");
      if (wikiEl) {
        const rendered = wikiEl.getAttribute("data-wiki-rendered") === "true";
        const mod = event.metaKey || event.ctrlKey;
        if (rendered || (modeRef.current === "live" && mod)) {
          // Stop CodeMirror from moving the cursor onto an inactive line and
          // replacing the rendered link span before `click` arrives.
          event.preventDefault();
          return true;
        }
      }
      return false;
    },
    click: (event) => {
      if (event.button !== 0) return false;
      const targetEl = event.target instanceof Element ? event.target : null;
      const wikiEl = targetEl?.closest(".cm-md-wikilink");
      if (wikiEl) {
        const rendered = wikiEl.getAttribute("data-wiki-rendered") === "true";
        const mod = event.metaKey || event.ctrlKey;
        if (rendered || (modeRef.current === "live" && mod)) {
          event.preventDefault();
          const wikiTarget = wikiEl.getAttribute("data-wiki-target") ?? "";
          const wikiHeading = wikiEl.getAttribute("data-wiki-heading") ?? undefined;
          void onWikiLinkRef.current(wikiTarget, wikiHeading);
          return true;
        }
      }
      const tagEl = targetEl?.closest(".cm-md-tag");
      if (tagEl && modeRef.current === "reading") {
        const tagName = tagEl.getAttribute("data-tag");
        if (tagName) onTagRef.current(tagName);
      }
      return false;
    },
  });

  function stateFor(text: string) {
    return createEditorState(text, drawnModeRef.current, [
      wikiDomHandlers,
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
    setConflict(null);
    signatureRef.current = null;
    if (modeRef.current === "plain" && !plainBoxCanHold(text)) {
      show(
        "info",
        "This file's line endings can't live in the plain text box, so it opened in the source view.",
      );
      applyMode(drawnModeRef.current);
    }
  }

  /**
   * Take new disk text into the buffer without losing the place: one small
   * change where the text differs, so the cursor and scroll stay as close as
   * they were. Not an undo step: it is the file's change, not the person's.
   */
  function reloadInPlace(text: string) {
    const view = viewRef.current;
    if (!view || modeRef.current === "plain" || lineSeparatorFor(text) !== view.state.lineBreak) {
      // The plain box, or a file whose line endings changed kind: start the
      // buffer over, keeping the cursor and scroll where they can be kept.
      const head = view?.state.selection.main.head ?? 0;
      const top = view?.scrollDOM.scrollTop ?? 0;
      loadText(text);
      if (view && modeRef.current !== "plain") {
        const next = viewRef.current;
        next?.dispatch({ selection: { anchor: Math.min(head, next.state.doc.length) } });
        if (next) next.scrollDOM.scrollTop = top;
      }
      return;
    }
    const before = textOf(view.state);
    const edit = editBetween(before, text);
    const sep = view.state.lineBreak;
    savedTextRef.current = text;
    endingRef.current = detectLineEnding(text);
    view.dispatch({
      changes: {
        from: toDocPosition(before, edit.from, sep),
        to: toDocPosition(before, edit.to, sep),
        insert: edit.insert,
      },
      annotations: Transaction.addToHistory.of(false),
    });
    plainRef.current = toPlainBox(text);
    setPlainText(plainRef.current);
    setDirty(false);
    setConflict(null);
  }

  /**
   * Look at the open file on disk and act on what changed (desktop app only;
   * a browser tab has no way to watch a file and does without).
   */
  async function checkDisk(force: boolean) {
    const filePath = pathRef.current;
    if (!filePath || !inTauri() || checkingRef.current) return;
    checkingRef.current = true;
    try {
      const signature = await fileSignature(filePath);
      if (signature === null || (!force && signature === signatureRef.current)) return;
      const disk = await readTextFileAt(filePath, { exact: true });
      signatureRef.current = signature;
      const decision = decideOnDiskChange({
        disk,
        known: savedTextRef.current,
        buffer: currentText(),
      });
      if (decision === "reload") {
        reloadInPlace(disk);
        show("info", "Reloaded: the file changed on disk.");
      } else if (decision === "adopt") {
        savedTextRef.current = disk;
        setDirty(false);
        setConflict(null);
      } else if (decision === "ask") {
        setConflict({ disk });
      } else {
        setConflict(null);
      }
    } catch {
      // Unreadable right now (being written, or gone): look again later.
    } finally {
      checkingRef.current = false;
    }
  }
  const checkDiskRef = useRef(checkDisk);
  checkDiskRef.current = checkDisk;

  // Notice changes made by another editor, a droid, or git switching branches:
  // look every moment or two, and straight away when the window comes back.
  useEffect(() => {
    if (!path || !inTauri()) return;
    const look = (force: boolean) => void checkDiskRef.current(force);
    const timer = window.setInterval(() => look(false), 1500);
    const onFocus = () => look(true);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [path]);

  function chooseReload() {
    if (!conflict) return;
    reloadInPlace(conflict.disk);
    show("info", "Reloaded from disk; your edits were dropped.");
  }

  function chooseKeepEdits() {
    if (!conflict) return;
    // The disk version becomes the baseline, so the next save writes the
    // edits over it, and a further change on disk asks again.
    savedTextRef.current = conflict.disk;
    setDirty(currentText() !== conflict.disk);
    setConflict(null);
    show("info", "Keeping your edits; the next save writes them over the file on disk.");
  }

  // Sync defaults into panel params so Controls segmented cells reflect active values,
  // and load transient initialText or reopen a persisted filePath on mount.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once on mount
  useEffect(() => {
    const paramPatch: Partial<EditorParams> = {};
    if (props.params?.font !== fontRef.current) paramPatch.font = fontRef.current;
    if (props.params?.viewMode !== modeRef.current) paramPatch.viewMode = modeRef.current;

    const suppliedText = props.params?.initialText;
    const initial = props.params?.filePath;
    const heading = props.params?.initialHeading;

    if (typeof suppliedText === "string") {
      if (initial) setPath(initial);
      loadText(suppliedText);
      paramPatch.initialText = undefined;
      paramPatch.initialHeading = undefined;
      props.api.updateParameters(paramPatch);
      if (heading) {
        window.requestAnimationFrame(() => {
          scrollToHeadingInBuffer(heading);
        });
      }
      return;
    }

    if (Object.keys(paramPatch).length > 0) {
      props.api.updateParameters(paramPatch);
    }

    if (!initial) return;
    if (inTauri()) {
      readTextFileAt(initial, { exact: true })
        .then((content) => {
          setPath(initial);
          loadText(content);
          if (heading) {
            props.api.updateParameters({ initialHeading: undefined });
            window.requestAnimationFrame(() => {
              scrollToHeadingInBuffer(heading);
            });
          }
        })
        .catch((e) => {
          show("error", `Couldn't reopen ${initial}: ${errorText(e)}`);
          props.api.updateParameters({ filePath: undefined, initialHeading: undefined });
        });
      return;
    }

    // In a browser, reopen from a loaded bundle on the bus when available.
    void resolveWikiLink(initial, null, defaultWikiResolveDeps()).then((res) => {
      if (res && res.kind === "file") {
        setPath(res.path);
        loadText(res.text);
        if (heading) {
          props.api.updateParameters({ initialHeading: undefined });
          window.requestAnimationFrame(() => {
            scrollToHeadingInBuffer(heading);
          });
        }
      }
    });
  }, []);

  // Scroll when another panel activates this already-open panel with a heading anchor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to incoming initialHeading param updates
  useEffect(() => {
    const heading = props.params?.initialHeading;
    if (!heading || props.params?.initialText !== undefined) return;
    scrollToHeadingInBuffer(heading);
    props.api.updateParameters({ initialHeading: undefined });
  }, [props.params?.initialHeading, props.params?.initialText]);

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

  function chooseMode(next: EditorMode, focusEditor = true) {
    if (next === modeRef.current) return;
    if (next === "plain" && !plainBoxCanHold(currentText())) {
      show(
        "error",
        "The plain text box can't hold this file's line endings exactly, so it stays in the editor.",
      );
      if (props.params?.viewMode === "plain") {
        props.api.updateParameters({ viewMode: modeRef.current });
      }
      return;
    }
    applyMode(next);
    if (focusEditor && next !== "plain")
      window.requestAnimationFrame(() => viewRef.current?.focus());
  }

  function chooseFont(next: EditorFont) {
    writeStoredEditorFont(next);
    if (next === fontRef.current && props.params?.font === next) return;
    fontRef.current = next;
    setFont(next);
    props.api.updateParameters({ font: next });
  }

  // Follow changes made through the Controls pane's segmented font and view cells.
  useEffect(() => {
    if (props.params?.font === undefined) return;
    const next = editorFontFrom(props.params.font);
    if (next !== fontRef.current) {
      fontRef.current = next;
      setFont(next);
      writeStoredEditorFont(next);
    }
  }, [props.params?.font]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: follows external viewMode param updates
  useEffect(() => {
    if (props.params?.viewMode === undefined) return;
    const next = modeFrom(props.params.viewMode);
    if (next !== modeRef.current) {
      chooseMode(next, false);
    }
  }, [props.params?.viewMode]);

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
      if (inTauri() && !asNew && path) {
        // Never silently overwrite a file that changed on disk since it was
        // opened or last saved.
        const disk = await readTextFileAt(path, { exact: true }).catch(() => null);
        if (decideOnSave({ disk, known: savedTextRef.current, buffer: text }) === "ask") {
          setConflict({ disk: disk ?? "" });
          show("error", "Not saved: the file changed on disk. Choose what to keep first.");
          return;
        }
      }
      const result = await saveTextFile(
        text,
        fileNameFor(path?.split(/[/\\]/).pop() ?? "untitled", "md"),
        [{ name: "Markdown", extensions: ["md"] }],
        inTauri() && !asNew ? path : null,
      );
      if (!result) return;
      if (result.method === "dialog") rememberPath(result.path);
      savedTextRef.current = text;
      signatureRef.current = null;
      setConflict(null);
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
    <div className="exo-editor editor-root" data-ed-font={font}>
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
          visible when the toolbar is replaced by header actions. The font
          and view pickers live here for the same reason. */}
      <div className="editor-status">
        <span className={dirty ? "editor-path editor-path-dirty" : "editor-path"}>
          {path ?? "untitled"}
          {dirty ? " •" : ""}
        </span>
        {flash && (
          // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: transient status flash dismissed on click
          <span
            onClick={clear}
            title="Click to dismiss"
            className={
              flash.kind === "error"
                ? "editor-flash editor-flash-error"
                : "editor-flash editor-flash-ok"
            }
          >
            {flash.kind === "error" ? "⚠ " : "✓ "}
            {flash.text}
          </span>
        )}
        <fieldset className="editor-modes editor-fonts" aria-label="Font">
          {EDITOR_FONTS.map((f) => (
            <button
              type="button"
              key={f.id}
              title={f.hint}
              aria-pressed={font === f.id}
              className={font === f.id ? "editor-mode editor-mode-on" : "editor-mode"}
              onClick={() => chooseFont(f.id)}
            >
              {f.shortLabel}
            </button>
          ))}
        </fieldset>
        <span className="editor-status-sep" aria-hidden="true" />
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
      {conflict && (
        <div className="editor-conflict" role="alert">
          <span>This file changed on disk, and you have unsaved edits.</span>
          <button type="button" onClick={chooseReload}>
            reload from disk (drops my edits)
          </button>
          <button type="button" onClick={chooseKeepEdits}>
            keep my edits (next save writes them)
          </button>
        </div>
      )}
      <div className="editor-body">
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
    </div>
  );
}
