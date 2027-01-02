import type { PanelManifest } from "../../panel-manifest";
import JsonContainmentPanel, {
  jsonContainmentDefaults,
  type JsonContainmentParams,
} from "./JsonContainmentPanel";

const manifest: PanelManifest<JsonContainmentParams> = {
  id: "json-containment",
  title: "containment",
  component: JsonContainmentPanel,
  description:
    "One file, folder or bundle as what it contains. The file is the outside of everything; in it are its containers, each a shape round what it holds, and the things that are loose, all the same size and packed to fill the pane. Drag a container anywhere and all it holds comes along while the rest makes room; click a thing to look at it. Pictures show as pictures. Relations that are not containment are off until turned on in Controls.",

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
