import type { PanelManifest } from "../../panel-manifest";
import PipelineGraphPanel, {
  pipelineGraphDefaults,
  type PipelineGraphParams,
} from "./PipelineGraphPanel";

const manifest: PanelManifest<PipelineGraphParams> = {
  id: "pipeline-graph",
  title: "pipeline graph",
  component: PipelineGraphPanel,
  description:
    "Draws a src-bundle's ordered steps, containment phases (such as front doors, shared middle, and bundle writer), and who carries out or governs each step directly from the bundle's precedes, feeds_into, containment, and actor edges.",

  accent: "var(--accent-pipeline-graph)",
  glyph: "⇢",

  capabilities: [],
  companions: [],

  paramsDefault: pipelineGraphDefaults,

  osc: {
    emits: [
      {
        address: "/bundle/*/select",
        args: ["string", "string", "string"],
        description: "Broadcasts hovered or clicked node id, panel id, and label.",
      },
      {
        address: "/bundle/*/focus",
        args: ["string", "string"],
        description: "Broadcasts clicked node id and panel id so sibling views center on it.",
      },
    ],
    listens: [
      {
        address: "/bundle/*/select",
        args: ["string", "string", "string"],
        description: "Highlights the selected step, actor, phase, or artifact and its wires.",
      },
      {
        address: "/bundle/*/focus",
        args: ["string", "string"],
        description: "Centers the stage on the focused card or phase enclosure.",
      },
    ],
  },
};

export default manifest;
