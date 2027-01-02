import { useCallback, useEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { appStorage } from "../../persistence/app-storage";
import { useShellConfig } from "../../shell/shell-config";
import {
  isStatusBarEnabled,
  normalizeTextSizePx,
  TEXT_SIZE_OPTIONS,
  type AppStateV8,
} from "../../persistence/storage";
import { inTauri } from "../../utils/file-io";
import { useMenuActions } from "../menu-context";
import { preferencesWords, workspacesWords } from "./settings-words";

const KNOWN_PREF_KEYS = new Set(["onePaneAtATime", "statusBarVisible", "textSizePx"]);

/** App saves 400ms after the last change; read again once that has settled. */
const SETTLE_MS = 450;

/**
 * The saved app state in words: each workspace by name, which one is open,
 * how many panels it holds and when it was last saved, with the workspace
 * actions the app already has (the same ones as the menu tab, through
 * MenuContext). Reads the same saved state as the JSON view; what has no
 * words here (each layout's groups, sizes and panel settings) stays there.
 */
export default function SettingsReadableView(
  props: Partial<IDockviewPanelProps> & { shown: boolean },
) {
  const { api, containerApi, shown } = props;
  const storage = useShellConfig().storage ?? appStorage;
  const m = useMenuActions();
  const [saved, setSaved] = useState<AppStateV8 | null | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const [confirmReset, setConfirmReset] = useState(false);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const state = await storage.load();
    if (mine !== seq.current) return; // a newer read, or unmounted
    setSaved(state);
    setNow(Date.now());
  }, [storage]);

  const loadSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), SETTLE_MS);
  }, [load]);

  useEffect(
    () => () => {
      seq.current += 1;
      clearTimeout(timer.current);
    },
    [],
  );

  // Read when shown, when the panel becomes visible or active, and after any
  // change to the dock (panels added, moved or closed change the counts).
  useEffect(() => {
    if (!shown) return;
    const sync = () => {
      void load();
      loadSoon();
    };
    sync();
    const d1 = api?.onDidVisibilityChange((e) => {
      if (e.isVisible) sync();
    });
    const d2 = api?.onDidActiveChange((e) => {
      if (e.isActive) sync();
    });
    const d3 = containerApi?.onDidLayoutChange(() => {
      if (api?.isVisible ?? true) loadSoon();
    });
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      d1?.dispose();
      d2?.dispose();
      d3?.dispose();
      clearInterval(tick);
    };
  }, [shown, api, containerApi, load, loadSoon]);

  // The app's workspace actions change its live state first and save a
  // moment later: read again when the live names or the open one change.
  const liveKey = m
    ? `${m.activeWorkspaceId}|${m.workspaces.map((w) => `${w.id}:${w.name}`).join("|")}`
    : "";
  const lastLiveKey = useRef(liveKey);
  useEffect(() => {
    if (lastLiveKey.current === liveKey) return;
    lastLiveKey.current = liveKey;
    if (shown) {
      void load();
      loadSoon();
    }
  });

  if (saved === undefined) return <div className="settings-readable" />;

  const words = saved ? workspacesWords(saved, now, m?.activeWorkspaceId) : [];
  const activePrefs = m?.preferences ?? saved?.preferences;
  const onePaneAtATime =
    typeof activePrefs?.onePaneAtATime === "boolean"
      ? activePrefs.onePaneAtATime
      : (m?.deckOptIn ?? false);
  const statusBarVisible = isStatusBarEnabled(activePrefs);
  const textSizePx = normalizeTextSizePx(activePrefs?.textSizePx);
  const extraPrefsRaw =
    saved?.preferences && typeof saved.preferences === "object"
      ? Object.fromEntries(
          Object.entries(saved.preferences).filter(([k]) => !KNOWN_PREF_KEYS.has(k)),
        )
      : undefined;
  const prefs = saved ? preferencesWords(m ? extraPrefsRaw : saved.preferences) : [];
  const tauri = inTauri();

  return (
    <div className="settings-readable">
      <section className="settings-readable__section">
        <h3 className="settings-readable__heading">Workspaces</h3>
        {saved === null ? (
          <p className="settings-readable__note">Nothing saved yet.</p>
        ) : (
          <ul className="settings-readable__list">
            {words.map((w) => {
              const at = saved.workspaces[w.id]?.updatedAt;
              return (
                <li
                  key={w.id}
                  className={`settings-ws${w.open ? " settings-ws--open" : ""}`}
                  data-workspace-id={w.id}
                >
                  <div className="settings-ws__head">
                    <span className="settings-ws__name">{w.name}</span>
                    {w.open && <span className="settings-ws__badge">Open</span>}
                  </div>
                  {w.panelTitles.length > 0 ? (
                    <details className="settings-ws__panels">
                      <summary>{w.panels}</summary>
                      <ul>
                        {w.panelTitles.map((t, i) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: two panels can share a title
                          <li key={`${i}:${t}`}>{t}</li>
                        ))}
                      </ul>
                    </details>
                  ) : (
                    <div className="settings-ws__fact">{w.panels}</div>
                  )}
                  <div
                    className="settings-ws__fact"
                    title={typeof at === "number" ? new Date(at).toLocaleString() : undefined}
                  >
                    {w.saved}
                  </div>
                  {w.hasPhoneLayout && <div className="settings-ws__fact">Has a phone layout</div>}
                  {m && (
                    <div className="settings-ws__actions">
                      {w.open ? (
                        <>
                          <button
                            type="button"
                            className="settings-btn"
                            title="Rename the open workspace"
                            onClick={() => m.renameWorkspace()}
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            className="settings-btn"
                            title="Save the open workspace as a .exo.json file"
                            onClick={() => m.exportWorkspace()}
                          >
                            Export
                          </button>
                          {words.length > 1 && (
                            <button
                              type="button"
                              className="settings-btn settings-btn--danger"
                              title="Delete the open workspace (asks first)"
                              onClick={() => m.deleteWorkspace()}
                            >
                              Delete
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          className="settings-btn"
                          title="Open this workspace"
                          onClick={() => m.switchWorkspace(w.id)}
                        >
                          Open
                        </button>
                      )}
                      {tauri && (
                        <button
                          type="button"
                          className="settings-btn"
                          title="Open this workspace in a new window"
                          onClick={() => m.openWorkspaceInNewWindow(w.id)}
                        >
                          Open in new window
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {m && (
          <div className="settings-readable__actions">
            <button
              type="button"
              className="settings-btn"
              title="Start a new workspace from the open one's layout"
              onClick={() => m.createWorkspace()}
            >
              New workspace
            </button>
            <button
              type="button"
              className="settings-btn"
              title="Add a workspace from a .exo.json file"
              onClick={() => m.importWorkspace()}
            >
              Import
            </button>
          </div>
        )}
      </section>

      <section className="settings-readable__section" aria-label="Preferences">
        <h3 className="settings-readable__heading">Preferences</h3>
        {m ? (
          <div className="settings-prefs">
            <div className="settings-pref-row">
              <div className="settings-pref-label">
                <span className="settings-pref-title">One pane at a time</span>
                <span className="settings-pref-hint">Phone deck mode</span>
              </div>
              <button
                type="button"
                className={`settings-btn settings-pref-toggle${onePaneAtATime ? " settings-pref-toggle--on" : ""}`}
                data-pref="one-pane-at-a-time"
                aria-pressed={onePaneAtATime}
                onClick={() => m.updatePreferences({ onePaneAtATime: !onePaneAtATime })}
              >
                {onePaneAtATime ? "On" : "Off"}
              </button>
            </div>

            <div className="settings-pref-row">
              <div className="settings-pref-label">
                <span className="settings-pref-title">Status bar</span>
                <span className="settings-pref-hint">Bottom bar on desktop</span>
              </div>
              <button
                type="button"
                className={`settings-btn settings-pref-toggle${statusBarVisible ? " settings-pref-toggle--on" : ""}`}
                data-pref="status-bar"
                aria-pressed={statusBarVisible}
                onClick={() => m.updatePreferences({ statusBarVisible: !statusBarVisible })}
              >
                {statusBarVisible ? "Shown" : "Hidden"}
              </button>
            </div>

            <div className="settings-pref-row settings-pref-row--stack">
              <div className="settings-pref-label">
                <span className="settings-pref-title">Text size</span>
                <span className="settings-pref-hint">Base interface font</span>
              </div>
              <fieldset className="settings-pref-sizes" aria-label="Text size">
                {TEXT_SIZE_OPTIONS.map((px) => (
                  <button
                    key={px}
                    type="button"
                    className={`settings-btn settings-pref-size${textSizePx === px ? " settings-pref-size--active" : ""}`}
                    data-pref-size={px}
                    aria-pressed={textSizePx === px}
                    onClick={() => m.updatePreferences({ textSizePx: px })}
                  >
                    {px}px
                  </button>
                ))}
              </fieldset>
            </div>

            <div className="settings-pref-reset">
              {!confirmReset ? (
                <button
                  type="button"
                  className="settings-btn settings-btn--danger"
                  data-pref="reset-all"
                  onClick={() => setConfirmReset(true)}
                >
                  Reset all settings
                </button>
              ) : (
                <div className="settings-pref-confirm" role="alert">
                  <span className="settings-pref-confirm__text">
                    Clear all saved workspaces and preferences?
                  </span>
                  <div className="settings-pref-confirm__actions">
                    <button
                      type="button"
                      className="settings-btn settings-btn--danger"
                      data-pref="confirm-reset-all"
                      onClick={() => void m.resetAllSettings()}
                    >
                      Confirm reset
                    </button>
                    <button
                      type="button"
                      className="settings-btn"
                      data-pref="cancel-reset-all"
                      onClick={() => setConfirmReset(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : null}
        {prefs.length > 0 ? (
          <dl className="settings-readable__prefs">
            {prefs.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        ) : (
          !m && <p className="settings-readable__note">None yet.</p>
        )}
      </section>

      <p className="settings-readable__note">
        {tauri
          ? "Saved in exoskeleton.json in the app's data folder."
          : "Saved in this browser only."}{" "}
        Each layout's groups, sizes and panel settings are in the JSON view.
      </p>
    </div>
  );
}
