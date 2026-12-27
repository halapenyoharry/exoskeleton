import type { PanelManifest } from "../../panel-manifest.ts";
import WheelzPanel, { wheelzDefaults, type WheelzParams } from "./WheelzPanel.tsx";

const manifest: PanelManifest<WheelzParams> = {
  id: "wheelz",
  title: "wheelz",
  component: WheelzPanel,
  description:
    "1st-gen wireframe scroll-wheel and compact audio player that streams from the local wheelz server (/__wheelz) or plays built-in tones and local audio files straight into rmix-BAE over the shared host Web Audio bus and OSC.",
  accent: "#f59e0b",
  glyph: "◎",
  companions: ["rmix-bae"],
  capabilities: ["persistence"],
  optionalCapabilities: ["osc.udp"],
  paramsDefault: wheelzDefaults,
  osc: {
    listens: [
      {
        address: "/exo/panel/*/playing",
        args: ["bool"],
        description: "Toggle or set wheelz playback state.",
      },
      {
        address: "/exo/panel/*/volume",
        args: ["float"],
        description: "Set local monitor speaker gain (0..1).",
      },
      {
        address: "/exo/panel/*/braneDrive",
        args: ["float"],
        description: "Set audio send gain into the shared host brane bus (0..2).",
      },
      {
        address: "/exo/panel/*/monitor",
        args: ["bool"],
        description: "Toggle local speaker monitor output.",
      },
      {
        address: "/exo/panel/*/view",
        args: ["string"],
        description: "Switch between 'full' wheel and 'compact' strip views.",
      },
      {
        address: "/exo/panel/*/audioChannel",
        args: ["string"],
        description: "Select shared host brane bus channel name.",
      },
      {
        address: "/exo/panel/*/next",
        args: [],
        description: "Advance to next chapter or track.",
      },
      {
        address: "/exo/panel/*/prev",
        args: [],
        description: "Return to previous chapter or track.",
      },
      {
        address: "/exo/panel/*/trackIndex",
        args: ["int"],
        description: "Select track or book by zero-based index.",
      },
      {
        address: "/exo/panel/*/position",
        args: ["float"],
        description: "Seek playback position in seconds.",
      },
    ],
  },
  docs: "./README.md",
};

export default manifest;
