import { useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { Segmented, Toolbar } from "../../components/toolbar/Toolbar";
import SettingsJsonView from "./SettingsJsonView";
import SettingsReadableView from "./SettingsReadableView";
import "./SettingsPanel.css";

export type SettingsView = "readable" | "json";

/** The view to show by default: the saved state in words. */
export const DEFAULT_SETTINGS_VIEW: SettingsView = "readable";

// The last choice, kept for this page load only: the panel is rebuilt when a
// workspace opens or JSON is applied, and should come back where it was. A
// reload starts again on the default; nothing is saved.
let lastView: SettingsView = DEFAULT_SETTINGS_VIEW;

const VIEW_OPTIONS = [
  { value: "readable", label: "Readable", title: "Workspaces and preferences in words" },
  {
    value: "json",
    label: "JSON",
    title: "The whole saved state as JSON text, to edit and apply",
  },
] as const;

/**
 * The Settings panel (left edge group, Cmd+B): a switch between two views of
 * the saved app state. The readable view is the default; the JSON view is the
 * raw editor this panel has always been. Both views stay mounted, so unsaved
 * JSON edits survive a flip.
 */
export default function SettingsPanel(props: Partial<IDockviewPanelProps> = {}) {
  const [view, setViewState] = useState<SettingsView>(lastView);
  const setView = (v: SettingsView) => {
    lastView = v;
    setViewState(v);
  };

  return (
    <div className="settings-host">
      <div className="settings-host__switch">
        <Toolbar label="Settings view">
          <Segmented<SettingsView>
            label="Settings view"
            options={VIEW_OPTIONS}
            value={view}
            onChange={setView}
          />
        </Toolbar>
      </div>
      <div className="settings-host__view" hidden={view !== "readable"}>
        <SettingsReadableView {...props} shown={view === "readable"} />
      </div>
      <div className="settings-host__view" hidden={view !== "json"}>
        <SettingsJsonView {...props} shown={view === "json"} />
      </div>
    </div>
  );
}
