import type { PanelManifest } from "../../panel-manifest";
import JsonMassPanel, { jsonMassDefaults, type JsonMassParams } from "./JsonMassPanel";

const manifest: PanelManifest<JsonMassParams> = {
  id: "json-mass",
  toolbar: true,
  title: "mass",
  component: JsonMassPanel,
  description:
    "The dyadic graph of one bundle as nested circles, like circles, with each leaf weighed by its node's mass attribute when the node has one (evenly otherwise) and coloured by its substrate attribute.",

  accent: "#ffd166",
  glyph: "M",

  // Universal tier: needs nothing from the host (docs/panel-capability-map.md).
  // Reads one bundle from the bundle bus (src/bundle/); the bundles drawer loads the bundles.
  capabilities: [],
  companions: [],

  defaultLayout: { direction: "within", reference: "json-tree" },
  paramsDefault: jsonMassDefaults,

  npmDependencies: {
    d3: "^7.9.0",
    "@types/d3": "^7.4.3",
  },
};

export default manifest;
