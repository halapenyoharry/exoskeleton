import { expressivePlayerPanes } from "../../chrome/panes/expressive-player.panes";
import type { PanelManifest } from "../../panel-manifest";
import ExpressivePlayerPanel from "./ExpressivePlayerPanel";
import { DEFAULT_EXPRESSIVE_PLAYER_PARAMS, type ExpressivePlayerParams } from "./player-surface";

const manifest: PanelManifest<Partial<ExpressivePlayerParams>> = {
  id: "expressive-player",
  title: "player",
  panes: expressivePlayerPanes,
  component: ExpressivePlayerPanel,
  description:
    "Continuous slide and theremin X/Y performance surface with scale snapping, cross-destination glide, multi-touch, QWERTY keyboard play, destination routing (synth, rmix-BAE, or OSC), and a live hostAudio oscilloscope.",

  accent: "#fb7185",
  glyph: "〰",

  capabilities: ["persistence"],
  optionalCapabilities: ["osc.udp"],
  paramsDefault: DEFAULT_EXPRESSIVE_PLAYER_PARAMS,

  osc: {
    emits: [
      {
        address: "/exoskeleton/player/voice",
        args: ["int", "bool", "float", "float", "float"],
        description:
          "Continuous expression voice [voiceId, gate, midiFloat, amplitude, timbre] sent to synth and OSC listeners.",
      },
      {
        address: "/exoskeleton/piano/note-on",
        args: ["int", "int"],
        description:
          "Integer MIDI note-on emitted in OSC mode when the rounded pitch changes across semitones.",
      },
      {
        address: "/exoskeleton/piano/note-off",
        args: ["int"],
        description:
          "Integer MIDI note-off emitted in OSC mode on pitch step change or voice release.",
      },
    ],
  },
};

export default manifest;
