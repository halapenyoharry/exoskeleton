import type { PanelManifest } from "../../panel-manifest";
import BundleDrawerPanel from "./BundleDrawerPanel";

const manifest: PanelManifest = {
  // identity
  id: "bundle-drawer",
  title: "bundles",
  component: BundleDrawerPanel,
  description:
    "Every loaded bundle and the panes wired to each; click a bundle for its manifest, locks, projections and containment groups. Lives in the left edge group.",

  // chrome
  accent: "#59b8ff",
  glyph: "▤",

  // Runs anywhere; opening a folder goes through the driver, which picks the
  // browser or Tauri path.
  capabilities: [],
  optionalCapabilities: ["fs"],

  // layout — like json-edit before it, the drawer lives in the left edge
  // group, not the grid, so it has no `defaultLayout`.
};

export default manifest;
