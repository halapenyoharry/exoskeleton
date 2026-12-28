// Nested Dockview control panes for instrument. Params from InstrumentParams (soundfonts.ts).

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const instrumentPanes: PanelPane[] = [
  {
    id: "tone",
    kind: "pane",
    icon: "♪",
    label: "Tone & Envelope",
    tooltip: "Attack, release, low-pass brightness, and fine detune",
    body: {
      layout: "grid",
      cells: [
        {
          type: "dial",
          param: "attack",
          label: "attack",
          tooltip: "Fade-in envelope time (normalized 0..1)",
          min: 0,
          max: 1,
          step: 0.01,
        },
        {
          type: "dial",
          param: "release",
          label: "release",
          tooltip: "Release tail decay time (normalized 0..1)",
          min: 0,
          max: 1,
          step: 0.01,
        },
        {
          type: "dial",
          param: "brightness",
          label: "brightness",
          tooltip: "Low-pass filter cutoff frequency (normalized 0..1)",
          min: 0,
          max: 1,
          step: 0.01,
        },
        {
          type: "dial",
          param: "detune",
          label: "detune",
          tooltip: "Fine pitch tuning (-50 to +50 cents around 0.50)",
          min: 0,
          max: 1,
          step: 0.01,
        },
      ],
    },
  },
  {
    id: "space",
    kind: "pane",
    icon: "◈",
    label: "Space & Tuning",
    tooltip: "Stereo ambience, master level, sample root MIDI note, and sustain loop",
    body: {
      layout: "grid",
      cells: [
        {
          type: "dial",
          param: "space",
          label: "space",
          tooltip: "Stereo delay and hall reverb blend (normalized 0..1)",
          min: 0,
          max: 1,
          step: 0.01,
        },
        {
          type: "dial",
          param: "volume",
          label: "volume",
          tooltip: "Master output gain (normalized 0..1)",
          min: 0,
          max: 1,
          step: 0.01,
        },
        {
          type: "stepper",
          param: "rootMidi",
          label: "root note",
          tooltip: "MIDI root pitch for loaded audio samples (36 = C2 .. 84 = C6)",
          min: 36,
          max: 84,
          step: 1,
        },
        {
          type: "toggle",
          param: "sampleLoop",
          label: "sustain loop",
          tooltip: "Loop loaded audio samples while a note is held",
        },
      ],
    },
  },
  {
    id: "routing",
    kind: "pane",
    icon: "∿",
    label: "Routing",
    tooltip: "Shared host audio bus channel and speaker monitor toggle",
    body: {
      layout: "grid",
      cells: [
        {
          type: "segmented",
          param: "audioChannel",
          label: "bus",
          tooltip: "Shared host audio channel feeding rmix-BAE and scope",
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
          tooltip: "Also play instrument audio out of local speakers",
        },
      ],
    },
  },
];

registerPanes("instrument", instrumentPanes);
