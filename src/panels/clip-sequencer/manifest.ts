import { clipSequencerPanes } from "../../chrome/panes/clip-sequencer.panes";
import type { PanelManifest } from "../../panel-manifest";
import ClipSequencerPanel from "./ClipSequencerPanel";
import { DEFAULT_CLIP_SEQUENCER_PARAMS, type ClipSequencerParams } from "./sequencer-model";

const manifest: PanelManifest<Partial<ClipSequencerParams>> = {
  id: "clip-sequencer",
  title: "clips",
  panes: clipSequencerPanes,
  component: ClipSequencerPanel,
  description:
    "Quantized Live-Loops clip grid with track rows routed to synth, rmix-BAE, or OSC, 4 scene launch columns, inline 8/16-step pattern editor, and 24 PPQ tempo-clock sync with stop watchdog.",

  accent: "#34d399",
  glyph: "▦",

  capabilities: ["persistence"],
  optionalCapabilities: ["osc.udp"],
  companions: ["tempo-clock", "synth"],
  paramsDefault: DEFAULT_CLIP_SEQUENCER_PARAMS,

  osc: {
    listens: [
      {
        address: "/exoskeleton/clock/tick",
        args: [],
        description: "24 PPQ master clock tick advancing active clips one step every 6 ticks.",
      },
      {
        address: "/exoskeleton/clock/beat",
        args: ["int"],
        description:
          "Quarter-note beat pulse triggering quantized beat/bar clip launches and stops.",
      },
      {
        address: "/exoskeleton/piano/note-on",
        args: ["int", "int"],
        description: "Live MIDI note-on recorded into the armed clip when Record is enabled.",
      },
      {
        address: "/exoskeleton/player/voice",
        args: ["int", "bool", "float", "float", "float"],
        description:
          "Continuous expressive player voice; rising gate transitions record quantized notes when Record is armed.",
      },
    ],
    emits: [
      {
        address: "/exoskeleton/piano/note-on",
        args: ["int", "int"],
        description:
          "MIDI note + velocity emitted for OSC tracks and synth tracks when synth is mounted.",
      },
      {
        address: "/exoskeleton/piano/note-off",
        args: ["int"],
        description: "Auto-gated MIDI note release emitted before the next step or on clock stop.",
      },
      {
        address: "/exo/panel/synth/note-on",
        args: ["int", "int"],
        description: "Direct synth note-on fallback when no synth panel is mounted.",
      },
      {
        address: "/exo/panel/synth/note-off",
        args: ["int"],
        description: "Direct synth note-off fallback when no synth panel is mounted.",
      },
      {
        address: "/exo/panel/instrument/note-on",
        args: ["int", "int"],
        description:
          "Direct instrument note-on emitted for instrument tracks without double-triggering synth.",
      },
      {
        address: "/exo/panel/instrument/note-off",
        args: ["int"],
        description: "Direct instrument note-off emitted before the next step or on clock stop.",
      },
    ],
  },
};

export default manifest;
