import type { PanelManifest } from "../../panel-manifest";
import JsonContainmentPanel, {
  jsonContainmentDefaults,
  type JsonContainmentParams,
} from "./JsonContainmentPanel";

const manifest: PanelManifest<JsonContainmentParams> = {
  id: "json-containment",
  toolbar: true,
  title: "containment",
  component: JsonContainmentPanel,
  description:
    "One bundle as tiles that never overlap, with every container drawn as a blob round whatever it holds and its name as a tile on the blob's outline. Blobs nest, and overlap where a node is held by more than one container. Relations that are not containment are lines across the blobs. Drag a tile and it stays; the mark on a name tile closes the container into that one tile or opens it again.",

  accent: "#5ad1f0",
  glyph: "◍",

  // Universal tier: needs nothing from the host. Reads one bundle from the
  // bundle bus (src/bundle/); the bundles drawer loads the bundles.
  capabilities: [],
  companions: [],

  defaultLayout: { direction: "within", reference: "json-tree" },
  paramsDefault: jsonContainmentDefaults,

  npmDependencies: {
    d3: "^7.9.0",
    "@types/d3": "^7.4.3",
  },
};

export default manifest;
