// Nested Dockview control pane for the audio player (`component: "wheelz"`).
// Params from WheelzPanel.tsx (WheelzParams).

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const wheelzPanes: PanelPane[] = [
  {
    id: "player",
    kind: "pane",
    icon: "◎",
    label: "Controls",
    tooltip: "Audio bus routing, brane send gain, speaker monitor, and loop",
    body: {
      layout: "grid",
      cells: [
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
          step: 0.01,
        },
        {
          type: "toggle",
          param: "monitor",
          label: "monitor",
          tooltip: "Play audio out of local speakers while driving rmix-BAE",
        },
        {
          type: "toggle",
          param: "loop",
          label: "loop",
          tooltip: "Repeat the active track when playback reaches the end",
        },
      ],
    },
  },
];

registerPanes("wheelz", wheelzPanes);
