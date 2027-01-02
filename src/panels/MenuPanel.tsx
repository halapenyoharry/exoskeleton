import type { IDockviewPanelProps } from "dockview-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import PanelPicker from "../PanelPicker";
import { useShellConfig } from "../shell/shell-config";
import { useMenuActions } from "./menu-context";
import "./MenuPanel.css";

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * Menu panel — lives in a Dockview edge group, toggled by the left edge tab.
 * Add panel, workspaces, export/import, reset, and About.
 */
export default function MenuPanel(_props: IDockviewPanelProps) {
  const m = useMenuActions();
  const { appInfo, documentTab } = useShellConfig();
  if (!m) return null;

  return (
    <div className="menu-panel">
      <div className="menu-panel__scroll">
        <section className="menu-section">
          <h3 className="menu-heading">Workspaces</h3>
          <div className="menu-list">
            {m.workspaces.map((ws) => (
              <div key={ws.id} className="menu-row-group">
                <button
                  type="button"
                  className={`menu-row menu-row--grow${ws.id === m.activeWorkspaceId ? " menu-row--active" : ""}`}
                  onClick={() => m.switchWorkspace(ws.id)}
                >
                  <span className="menu-row-label">{ws.name}</span>
                  {ws.id === m.activeWorkspaceId && <span className="menu-row-mark">●</span>}
                </button>
                {inTauri() && (
                  <button
                    type="button"
                    className="menu-row menu-row--icon"
                    title="Open workspace in new window"
                    onClick={() => m.openWorkspaceInNewWindow(ws.id)}
                  >
                    ❐
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="menu-actions">
            <button type="button" className="menu-row" onClick={m.createWorkspace}>
              + New
            </button>
            <button type="button" className="menu-row" onClick={m.renameWorkspace}>
              Rename
            </button>
            <button type="button" className="menu-row menu-row--danger" onClick={m.deleteWorkspace}>
              Delete
            </button>
          </div>
          <div className="menu-actions">
            <button type="button" className="menu-row" onClick={m.exportWorkspace}>
              Export
            </button>
            <button type="button" className="menu-row" onClick={m.importWorkspace}>
              Import
            </button>
            <button type="button" className="menu-row" onClick={m.shareWorkspace}>
              Share This Workspace
            </button>
          </div>
        </section>

        {documentTab !== null && (
          <section className="menu-section">
            <div className="menu-list">
              <button
                type="button"
                className="menu-row"
                onClick={m.toggleDocument}
                aria-pressed={m.isDocumentOpen()}
                title="The loaded document — edit, switch, or load from the Library (⌘J)"
              >
                <span className="menu-row-label">{documentTab.menuLabel ?? "Document"}</span>
                <span className="menu-row-mark">{m.isDocumentOpen() ? "●" : "○"}</span>
              </button>
            </div>
          </section>
        )}

        <section className="menu-section">
          <h3 className="menu-heading">Add panel</h3>
          <PanelPicker variant="list" onPick={m.addPanel} />
        </section>

        {m.phone && (
          <section className="menu-section">
            <h3 className="menu-heading">Deck</h3>
            <button
              type="button"
              className="menu-row"
              onClick={m.toggleDeck}
              aria-pressed={m.deckOptIn}
            >
              <span className="menu-row-label">One pane at a time</span>
              <span className="menu-row-mark">{m.deckOptIn ? "●" : "○"}</span>
            </button>
            {m.deckMode && (
              <button type="button" className="menu-row" onClick={m.toggleStatusBar}>
                <span className="menu-row-label">Status bar</span>
                <span className="menu-row-mark">{m.statusBarVisible ? "●" : "○"}</span>
              </button>
            )}
            <button type="button" className="menu-row" onClick={m.toggleSettings}>
              <span className="menu-row-label">Settings</span>
            </button>
          </section>
        )}

        <section className="menu-section">
          <button type="button" className="menu-row menu-row--danger" onClick={m.resetLayout}>
            ↺ Reset layout...
          </button>
        </section>

        <section className="menu-section menu-about">
          <h3 className="menu-heading">About</h3>
          <div className="menu-about-line">
            {appInfo.name}
            {appInfo.version && <span className="menu-dim"> v{appInfo.version}</span>}
          </div>
          {appInfo.repoUrl && (
            <a
              className="menu-row menu-link"
              href={appInfo.repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (inTauri()) {
                  e.preventDefault();
                  openUrl(appInfo.repoUrl!).catch((err) =>
                    console.error("[exoskeleton] openUrl failed:", err),
                  );
                }
              }}
            >
              Source on GitHub
            </a>
          )}
          {appInfo.license && <div className="menu-dim">License: {appInfo.license}</div>}
        </section>
      </div>
    </div>
  );
}
