import type { PanelManifest } from "../../panel-manifest";
import JsonTreePanel, { jsonTreeDefaults, type JsonTreeParams } from "./JsonTreePanel";

const manifest: PanelManifest<JsonTreeParams> = {
  // identity
  id: "json-tree",
  toolbar: true,
  title: "tree",
  component: JsonTreePanel,
  description:
    "The dyadic graph of one bundle as a tree: the bundle's title on top, the nodes no link points to beneath it, each node's links leading to their targets in order with the link's text on the way; a node met again is a ring and goes no further. Indented, cluster or tidy layout; drag to pan, scroll to zoom.",

  // chrome
  accent: "#00e5ff",
  glyph: "ϟ",

  // Universal tier: needs nothing from the host (docs/panel-capability-map.md).
  // Reads one bundle from the bundle bus (src/bundle/); the bundles drawer loads the bundles.
  capabilities: [],
  companions: [],

  // layout — splits right of the editor on first launch; sibling viewer
  // panels (graph, cyto, 3d, circles, mass) tab into this group.
  defaultLayout: { direction: "right", reference: "terminal" },
  paramsDefault: jsonTreeDefaults,

  npmDependencies: {
    d3: "^7.9.0",
    "@types/d3": "^7.4.3",
  },
};

export default manifest;
