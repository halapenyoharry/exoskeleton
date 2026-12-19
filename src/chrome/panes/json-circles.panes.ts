// Panes for json-circles. Its only control is the reset button; the [N]
// toggle went when the pane stopped drawing JSON keys.
import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const jsonCirclesStrip: PanelPane[] = [
  { id: "reset", kind: "action", icon: "⤢", label: "reset", tooltip: "Reset view" },
];

registerPanes("json-circles", jsonCirclesStrip);
