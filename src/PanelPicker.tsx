import { isPanelOffered, isPanelSupported } from "./persistence/layout-engine";
import { useShellConfig } from "./shell/shell-config";
import { panelAccent, panelGlyph } from "./ColoredTab";
import "./PanelPicker.css";

/**
 * Shared component picker: one button per supported, non-deprecated panel registry entry, tinted
 * with the panel's accent. Used by the Watermark (empty grid) and BlankPanel
 * (the header "+"). The caller decides what "choose" means.
 */
export default function PanelPicker({
  onPick,
  variant = "chips",
}: {
  onPick: (id: string) => void;
  variant?: "chips" | "list";
}) {
  const shellConfig = useShellConfig();
  return (
    <div className={`panel-picker panel-picker--${variant}`}>
      {shellConfig.registry
        .filter((entry) => isPanelOffered(entry) && isPanelSupported(entry, undefined, shellConfig))
        .map((entry) => (
          <button
            type="button"
            key={entry.id}
            className="panel-picker-btn watermark-btn"
            style={{ color: panelAccent(entry.id) }}
            onClick={() => onPick(entry.id)}
          >
            {panelGlyph(entry.id)} {entry.id}
          </button>
        ))}
    </div>
  );
}
