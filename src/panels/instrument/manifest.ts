import { instrumentPanes } from "../../chrome/panes/instrument.panes";
import type { PanelManifest } from "../../panel-manifest";
import InstrumentPanel from "./InstrumentPanel";
import { DEFAULT_INSTRUMENT_PARAMS, type InstrumentParams } from "./soundfonts";

const manifest: PanelManifest<Partial<InstrumentParams>> = {
  id: "instrument",
  title: "instrument",
  panes: instrumentPanes,
  component: InstrumentPanel,
  description:
    "Free SoundFont instrument and audio sample loader with lazy WebAudioFont decoding, chromatic root-note sample pitching, plain-word descriptor-driven controls, nested Dockview tone and routing panes, and OSC/expression input outputting to hostAudio.",

  accent: "#38bdf8",
  glyph: "♪",

  capabilities: ["persistence"],
  optionalCapabilities: ["osc.udp"],
  paramsDefault: DEFAULT_INSTRUMENT_PARAMS,

  osc: {
    listens: [
      {
        address: "/exoskeleton/piano/note-on",
        args: ["int", "int"],
        description: "MIDI note + velocity to trigger a polyphonic instrument voice.",
      },
      {
        address: "/exoskeleton/piano/note-off",
        args: ["int"],
        description: "MIDI note to release an active instrument voice.",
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
        description: "Silence all active voices on this instrument instance.",
      },
      {
        address: "/exo/panel/*/voice",
        args: ["int", "bool", "float", "float", "float"],
        description: "Per-panel continuous expression voice stream.",
      },
      {
        address: "/exo/panel/*/macro/*",
        args: ["float"],
        description:
          "Normalized 0..1 macro sliders (attack, release, brightness, detune, space, volume).",
      },
      {
        address: "/exo/panel/*/preset",
        args: ["string"],
        description: "Load a built-in SoundFont preset or custom-sample mode by id or name.",
      },
    ],
  },
};

export default manifest;
