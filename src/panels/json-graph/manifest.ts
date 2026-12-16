import type { PanelManifest } from "../../panel-manifest";
import JsonGraphPanel, { jsonGraphDefaults, type JsonGraphParams } from "./JsonGraphPanel";

const manifest: PanelManifest<JsonGraphParams> = {
  id: "json-graph",
  toolbar: true,
  title: "graph",
  component: JsonGraphPanel,
  description:
    "D3 force-directed graph of one bundle, read from the bundle bus and projected to a dyadic graph. Drag nodes; scroll to zoom; freeze the layout to explore stably.",

  accent: "#06d6a0",
  glyph: "✦",

  // Universal tier: needs nothing from the host (docs/panel-capability-map.md).
  // Reads one bundle from the bundle bus (src/bundle/); the bundles drawer loads the bundles.
  capabilities: [],
  companions: [],

  defaultLayout: { direction: "within", reference: "json-tree" },
  paramsDefault: jsonGraphDefaults,

  npmDependencies: {
    d3: "^7.9.0",
    "@types/d3": "^7.4.3",
  },
};

export default manifest;
