import type { IWatermarkPanelProps } from "dockview-react";
import { buildPreset, spawnPanelInstance } from "./persistence/layout-engine";
import { useShellConfig } from "./shell/shell-config";
import PanelPicker from "./PanelPicker";
import "./Watermark.css";

export default function Watermark(props: IWatermarkPanelProps) {
  const api = props.containerApi;
  const shellConfig = useShellConfig();

  function applyPreset(presetId: string) {
    api.clear();
    buildPreset(api, presetId, {}, shellConfig);
  }

  return (
    <div className="watermark">
      <div className="watermark-card">
        <h2>the grid is empty</h2>
        <p>Choose a layout preset to begin or restore your workspace:</p>

        <div className="watermark-presets">
          {shellConfig.presets
            .filter((p) => p.id !== shellConfig.defaultPresetId)
            .map((preset) => (
              <button
                type="button"
                key={preset.id}
                className="watermark-preset-btn"
                onClick={() => applyPreset(preset.id)}
              >
                <div className="watermark-preset-name">{preset.name}</div>
                <div className="watermark-preset-desc">{preset.description}</div>
              </button>
            ))}
        </div>

        <p className="watermark-hint">or summon one panel at a time:</p>
        <PanelPicker onPick={(id) => spawnPanelInstance(api, id, undefined, shellConfig)} />
      </div>
    </div>
  );
}
