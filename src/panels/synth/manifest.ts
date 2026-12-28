import { synthPanes } from "../../chrome/panes/synth.panes";
import type { PanelManifest } from "../../panel-manifest";
import SynthPanel from "./SynthPanel";
import { DEFAULT_SYNTH_PATCH, type SynthPatch } from "./synth-presets";

const manifest: PanelManifest<Partial<SynthPatch>> = {
  id: "synth",
  title: "synth",
  panes: synthPanes,
  component: SynthPanel,
  description:
    "Pure Web Audio polyphonic synthesizer with dual morphing oscillators, FM/ring mod, resonant multimode filter with dedicated envelope, LFO, drive, stereo delay and reverb, plain-word macros up front, deeper R3 sound-design panels, and OSC/expression input outputting to hostAudio.",

  accent: "#a855f7",
  glyph: "◈",

  capabilities: ["persistence"],
  optionalCapabilities: ["osc.udp"],
  paramsDefault: DEFAULT_SYNTH_PATCH,

  osc: {
    listens: [
      {
        address: "/exoskeleton/piano/note-on",
        args: ["int", "int"],
        description: "MIDI note + velocity to trigger a polyphonic synth voice.",
      },
      {
        address: "/exoskeleton/piano/note-off",
        args: ["int"],
        description: "MIDI note to release an active synth voice.",
      },
      {
        address: "/exoskeleton/player/voice",
        args: ["int", "bool", "float", "float", "float"],
        description:
          "Continuous expression stream [voiceId, gate, midiFloat, amplitude, timbre] from expressive-player.",
      },
      {
        address: "/exo/panel/*/note-on",
        args: ["int", "int"],
        description: "Per-panel MIDI note + velocity trigger.",
      },
      {
        address: "/exo/panel/*/note-off",
        args: ["int"],
        description: "Per-panel MIDI note release.",
      },
      {
        address: "/exo/panel/*/all-notes-off",
        args: [],
        description: "Stop all active voices on this synth instance.",
      },
      {
        address: "/exo/panel/*/voice",
        args: ["int", "bool", "float", "float", "float"],
        description: "Per-panel continuous expression voice stream.",
      },
      {
        address: "/exo/panel/*/macro/*",
        args: ["float"],
        description: "Up-front macro sliders (tone, brightness, motion, space, drive, volume).",
      },
      {
        address: "/exo/panel/*/preset",
        args: ["string"],
        description: "Load a factory preset by id or name.",
      },
    ],
  },
};

export default manifest;
