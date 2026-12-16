import type { PanelManifest } from "../../panel-manifest";
import ProceduralImagePanel, {
  proceduralImageDefaults,
  type ProceduralImageParams,
} from "./ProceduralImagePanel";

const manifest: PanelManifest<ProceduralImageParams> = {
  id: "procedural-image",
  title: "procedural image",
  component: ProceduralImagePanel,
  description:
    "One panel that loads any procedural generator from its generators folder: a picker, that generator's own dials beside the picture, and copy and save for settings, descriptions, SVG and PNG. Open it in several panes to compare; panes that share a channel name move dials of the same name together.",

  accent: "#f0b35a",
  glyph: "▚",

  // Needs nothing from the host beyond a place to keep its params.
  capabilities: ["persistence"],
  paramsDefault: proceduralImageDefaults,

  osc: {
    emits: [
      {
        address: "/procedural-image/{channel}/{dial}",
        args: ["float"],
        description: "A dial changed in a pane on this channel (float, string or bool by dial)",
      },
    ],
    listens: [
      {
        address: "/procedural-image/{channel}/*",
        args: ["float"],
        description: "Dials of the same name follow; a message with no value presses a button",
      },
    ],
  },
};

export default manifest;
