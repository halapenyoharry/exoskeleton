// Panes for clip-sequencer. Params from ClipSequencerParams (sequencer-model.ts).

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const clipSequencerPanes: PanelPane[] = [
  {
    id: "transport",
    kind: "pane",
    icon: "▦",
    label: "Sequencer",
    tooltip: "Quantization boundary, steps per bar, and tempo clock follow mode",
    body: {
      layout: "grid",
      cells: [
        {
          type: "segmented",
          param: "quantize",
          label: "quantize",
          tooltip: "Launch and stop clips on the next quarter-note beat or full bar boundary",
          options: [
            { value: "beat", label: "Beat" },
            { value: "bar", label: "Bar" },
          ],
        },
        {
          type: "stepper",
          param: "stepsPerBar",
          label: "steps / bar",
          tooltip: "16th-note steps per bar used for bar quantization boundaries",
          min: 4,
          max: 32,
          step: 4,
        },
        {
          type: "toggle",
          param: "followClock",
          label: "follow clock",
          tooltip: "Sync quantized launches and 24 PPQ step playback to /exoskeleton/clock/*",
        },
      ],
    },
  },
];

registerPanes("clip-sequencer", clipSequencerPanes);
