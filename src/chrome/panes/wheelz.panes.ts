// Panes for wheelz. Params from WheelzPanel.tsx (WheelzParams).

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const wheelzPanes: PanelPane[] = [
  {
    id: "player",
    kind: "pane",
    icon: "◎",
    label: "player",
    tooltip: "Chassis layout and host brane audio routing",
    body: {
      layout: "grid",
      cells: [
        {
          type: "segmented",
          param: "view",
          label: "view",
          tooltip: "Switch between the full scroll wheel and the compact strip",
          options: [
            { value: "full", label: "Full wheel" },
            { value: "compact", label: "Compact view" },
          ],
        },
        {
          type: "segmented",
          param: "audioChannel",
          label: "brane bus",
          tooltip: "Shared host audio channel feeding rmix-BAE",
          options: [
            { value: "main", label: "main" },
            { value: "aux", label: "aux" },
            { value: "voice", label: "voice" },
          ],
        },
        {
          type: "dial",
          param: "braneDrive",
          label: "brane send",
          tooltip: "Audio gain routed into the shared host brane input",
          min: 0,
          max: 2,
          step: 0.05,
        },
        {
          type: "dial",
          param: "volume",
          label: "volume",
          tooltip: "Local speaker monitor volume",
          min: 0,
          max: 1,
          step: 0.02,
        },
        {
          type: "toggle",
          param: "monitor",
          label: "monitor",
          tooltip: "Also play audio out of local speakers while driving rmix-BAE",
        },
      ],
    },
  },
];

registerPanes("wheelz", wheelzPanes);
