import type { PanelManifest } from "../../panel-manifest";
import RmixBaePanel, { rmixBaeDefaults, type RmixBaeParams } from "./RmixBaePanel";

const manifest: PanelManifest<RmixBaeParams> = {
  id: "rmix-bae",
  title: "rmix-BAE",
  component: RmixBaePanel,
  description:
    "2D wave-equation membrane audio and visual environment hosted directly as a component: actuator spheres coupled to a Three.js membrane mesh, shared Web Audio input bus, OSCQuery-described controls, hidden-tab frame pause, and clean WebGL teardown.",

  accent: "#22d3ee",
  glyph: "≋",

  capabilities: ["persistence"],
  optionalCapabilities: ["osc.udp"],
  paramsDefault: rmixBaeDefaults,

  osc: {
    emits: [
      {
        address: "/exo/panel/*/out/energy",
        args: ["float"],
        description: "Normalized RMS membrane energy (0..1) sampled at ~25 Hz while running.",
      },
      {
        address: "/exo/panel/*/out/peak",
        args: ["float"],
        description:
          "Normalized peak membrane displacement (0..1) sampled at ~25 Hz while running.",
      },
      {
        address: "/brane/out/energy",
        args: ["float"],
        description: "Broadcast normalized RMS membrane energy (0..1) from active brane panels.",
      },
      {
        address: "/brane/out/peak",
        args: ["float"],
        description: "Broadcast normalized peak membrane displacement (0..1) from active branes.",
      },
    ],
    listens: [
      {
        address: "/exo/panel/*/*",
        args: ["float"],
        description: "Per-panel OSCQuery control writes and triggers for this brane instance.",
      },
      {
        address: "/exo/panel/*/synth/*",
        args: ["float"],
        description: "Per-panel synth patch parameters and noteOn/noteOff triggers.",
      },
      {
        address: "/exo/panel/*/mod/set",
        args: ["string"],
        description: "JSON array or single modulation route object configuring membrane sends.",
      },
      {
        address: "/exo/panel/*/mod/clear",
        args: [],
        description: "Clears all configured modulation routes on this brane instance.",
      },
      {
        address: "/brane/*",
        args: ["float"],
        description: "Broadcast rmix-BAE membrane, ball, camera, and transport controls.",
      },
      {
        address: "/brane/synth/*",
        args: ["float"],
        description: "Broadcast rmix-BAE synth controls and triggers.",
      },
      {
        address: "/exoskeleton/piano/note-on",
        args: ["int", "int"],
        description: "Routes in-app piano notes into the shared host audio brane input bus.",
      },
      {
        address: "/exoskeleton/piano/note-off",
        args: ["int"],
        description: "Releases held piano notes on the shared host audio brane input bus.",
      },
    ],
  },

  npmDependencies: {
    "rmix-brane-audio-environment": "github:halapenyoharry/rmix-brane-audio-environment#main",
    three: "^0.184.0",
  },
};

export default manifest;
