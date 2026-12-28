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
    "One bundle as tiles that never overlap, with every container drawn as a shape round whatever it holds and its name on the top edge. Drag a container anywhere and all it holds comes along while its neighbours make room; drag a tile and only the tile moves. Containers nest, and overlap only where they hold something in common. Relations that are not containment are lines across. The mark on a name closes the container into that one tile, or opens it with everything back where it was.",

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
