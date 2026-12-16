import type { PanelManifest } from "../../panel-manifest";
import JsonCytoscapePanel, {
  jsonCytoscapeDefaults,
  type JsonCytoscapeParams,
} from "./JsonCytoscapePanel";

const manifest: PanelManifest<JsonCytoscapeParams> = {
  id: "json-cytoscape",
  toolbar: true,
  title: "cyto",
  component: JsonCytoscapePanel,
  description:
    "Cytoscape.js graph (multi-layout: fcose, cose, breadthfirst, concentric, circle, grid, random). Reads one bundle from the bundle bus as a dyadic graph; supports multi-edge, layer toggles, attribute tooltips.",

  accent: "#b388ff",
  glyph: "⬢",

  // Universal tier: needs nothing from the host (docs/panel-capability-map.md).
  // Reads one bundle from the bundle bus (src/bundle/); the bundles drawer loads the bundles.
  capabilities: [],
  companions: [],

  defaultLayout: { direction: "within", reference: "json-tree" },
  paramsDefault: jsonCytoscapeDefaults,

  npmDependencies: {
    cytoscape: "^3.33.0",
    "cytoscape-fcose": "^2.2.0",
    "@types/cytoscape": "^3.21.0",
  },
};

export default manifest;
