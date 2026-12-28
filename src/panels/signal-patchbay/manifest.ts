import type { PanelManifest } from "../../panel-manifest";
import SignalPatchbayPanel, { type SignalPatchbayParams } from "./SignalPatchbayPanel";

const manifest: PanelManifest<SignalPatchbayParams> = {
  id: "signal-patchbay",
  title: "signals",
  component: SignalPatchbayPanel,
  description:
    "Live modular audio and signal routing patch bay showing players, clocks, sound makers, audio buses, and brane modulation routes with instant rewiring.",

  accent: "#2dd4bf",
  glyph: "⇄",

  capabilities: ["persistence"],
  optionalCapabilities: ["osc.udp"],
  paramsDefault: {},
};

export default manifest;
