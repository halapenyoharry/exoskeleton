// Panes for expressive-player. Params from ExpressivePlayerParams (player-surface.ts).

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const expressivePlayerPanes: PanelPane[] = [
  {
    id: "routing",
    kind: "pane",
    icon: "〰",
    label: "Routing",
    tooltip: "Output destination, shared host audio bus channel, and monitor toggle",
    body: {
      layout: "grid",
      cells: [
        {
          type: "segmented",
          param: "destination",
          label: "destination",
          tooltip: "Route voices to synth, directly into rmix-BAE, or broadcast to OSC listeners",
          options: [
            { value: "synth", label: "Synth" },
            { value: "rmix-bae", label: "rmix-BAE" },
            { value: "osc", label: "OSC" },
          ],
        },
        {
          type: "segmented",
          param: "audioChannel",
          label: "bus",
          tooltip: "Shared host audio channel drawn on the live oscilloscope and fed to rmix-BAE",
          options: [
            { value: "main", label: "main" },
            { value: "aux", label: "aux" },
            { value: "voice", label: "voice" },
          ],
        },
        {
          type: "toggle",
          param: "monitor",
          label: "monitor",
          tooltip: "Monitor direct audio out of local speakers when targeting rmix-BAE",
        },
      ],
    },
  },
  {
    id: "surface",
    kind: "pane",
    icon: "⌖",
    label: "Surface",
    tooltip: "Pitch range, scale snapping, and glide",
    body: {
      layout: "grid",
      cells: [
        {
          type: "select",
          param: "scale",
          label: "scale",
          tooltip: "Scale snapping mode (Free for continuous theremin/trombone slide)",
          options: [
            { value: "free", label: "Free" },
            { value: "chromatic", label: "Chromatic" },
            { value: "major", label: "Major" },
            { value: "minor", label: "Minor" },
            { value: "pentatonic", label: "Pentatonic" },
            { value: "dorian", label: "Dorian" },
            { value: "blues", label: "Blues" },
          ],
        },
        {
          type: "dial",
          param: "snapStrength",
          label: "snap",
          tooltip: "Scale pull strength (0 = continuous, 1 = locked to scale degrees)",
          min: 0,
          max: 1,
          step: 0.05,
        },
        {
          type: "dial",
          param: "glide",
          label: "glide",
          tooltip: "Trombone-style pitch glide time in seconds across all destinations",
          min: 0,
          max: 1,
          step: 0.01,
        },
        {
          type: "stepper",
          param: "minMidi",
          label: "min MIDI",
          tooltip: "Lowest MIDI note at the left edge of the playing surface",
          min: 12,
          max: 108,
          step: 1,
        },
        {
          type: "stepper",
          param: "maxMidi",
          label: "max MIDI",
          tooltip: "Highest MIDI note at the right edge of the playing surface",
          min: 24,
          max: 120,
          step: 1,
        },
      ],
    },
  },
];

registerPanes("expressive-player", expressivePlayerPanes);
