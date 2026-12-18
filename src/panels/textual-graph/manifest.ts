import type { PanelManifest } from "../../panel-manifest";
import TextualGraphPanel, {
  textualGraphDefaults,
  type TextualGraphParams,
} from "./TextualGraphPanel";

const manifest: PanelManifest<TextualGraphParams> = {
  id: "textual-graph",
  title: "textual-graph",
  component: TextualGraphPanel,
  description:
    "2D pan/zoom graph where every node is rendered directly as its source passage box: drag any border or corner to reveal more words in document order, or double-tap to step slug → sentence → paragraph → section → document.",

  accent: "var(--accent-textual-graph)",
  glyph: "¶",

  capabilities: [],
  companions: [],

  paramsDefault: textualGraphDefaults,

  osc: {
    emits: [
      {
        address: "/bundle/*/select",
        args: ["string", "string", "string"],
        description: "Broadcasts selected node id, panel id, and label on single click.",
      },
      {
        address: "/bundle/*/focus",
        args: ["string", "string"],
        description: "Broadcasts focused node id and panel id on single click.",
      },
    ],
    listens: [
      {
        address: "/bundle/*/select",
        args: ["string", "string", "string"],
        description: "Highlights matching text-as-node box border without changing box size.",
      },
      {
        address: "/bundle/*/focus",
        args: ["string", "string"],
        description: "Highlights matching text-as-node box border without changing box size.",
      },
    ],
  },
};

export default manifest;
