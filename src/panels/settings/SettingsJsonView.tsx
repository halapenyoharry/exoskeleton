import { useCallback, useEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { appStorage } from "../../persistence/app-storage";
import { useShellConfig } from "../../shell/shell-config";

/**
 * A raw JSON editor showing the full app state on disk
 * (~/Library/Application Support/dev.harold.exoskeleton/exoskeleton.json in
 * the desktop app, localStorage in a browser tab).
 *
 * Allows viewing, editing, and live-applying changes to layout and preferences.
 * This was the whole Settings panel until the readable view was added beside
 * it (SettingsPanel.tsx switches between the two); its behaviour is unchanged.
 *
 * `shown` is false while the switch shows the readable view: the editor stays
 * mounted (unsaved edits survive a flip) and re-reads, unless dirty, each
 * time it is shown again.
 */
export default function SettingsJsonView(
  props: Partial<IDockviewPanelProps> & { shown?: boolean } = {},
) {
  const shown = props.shown ?? true;
  const storage = useShellConfig().storage ?? appStorage;
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);

  const loadFromDisk = useCallback(async () => {
    dirtyRef.current = false;
    const state = await storage.load();
    setText(JSON.stringify(state ?? {}, null, 2));
    setError(null);
    setDirty(false);
  }, [storage]);

  const loadIfClean = useCallback(async () => {
    if (dirtyRef.current) return;
    const state = await storage.load();
    if (dirtyRef.current) return;
    setText(JSON.stringify(state ?? {}, null, 2));
    setError(null);
    setDirty(false);
  }, [storage]);

  // Re-read whenever the panel mounts, becomes visible, or becomes active
  // (plus after App's 400ms debounced save settles), unless unsaved edits exist.
  useEffect(() => {
    if (!shown) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      void loadIfClean();
      clearTimeout(timer);
      timer = setTimeout(() => void loadIfClean(), 450);
    };
    sync();
    const d1 = props.api?.onDidVisibilityChange((ev) => {
      if (ev.isVisible) sync();
    });
    const d2 = props.api?.onDidActiveChange((ev) => {
      if (ev.isActive) sync();
    });
    return () => {
      clearTimeout(timer);
      d1?.dispose();
      d2?.dispose();
    };
  }, [props.api, loadIfClean, shown]);

  function onChange(next: string) {
    dirtyRef.current = true;
    setText(next);
    setDirty(true);
    try {
      JSON.parse(next);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function apply() {
    try {
      const parsed = JSON.parse(text);
      await storage.save(parsed);
      dirtyRef.current = false;
      setDirty(false);
      setError(null);
      window.dispatchEvent(new CustomEvent("exoskeleton:state-applied", { detail: parsed }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="settings-panel">
      <div className="settings-panel__toolbar">
        <button type="button" onClick={loadFromDisk} title="reread state from disk">
          refresh
        </button>
        <button
          type="button"
          onClick={apply}
          disabled={!dirty || error !== null}
          title="parse + write state back to disk and apply live"
        >
          apply
        </button>
        <span className="settings-panel__status">
          {error ? (
            <span className="settings-panel__error">{error}</span>
          ) : dirty ? (
            <span className="settings-panel__dirty">unsaved</span>
          ) : (
            <span className="settings-panel__clean">in sync</span>
          )}
        </span>
      </div>
      <textarea
        className="settings-panel__textarea"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
      />
      <div className="settings-panel__hint">
        Edits to workspace layout and preferences take effect live on apply.
      </div>
    </div>
  );
}
