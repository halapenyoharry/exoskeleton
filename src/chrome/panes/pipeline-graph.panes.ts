// Panes and header actions for pipeline-graph.

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const pipelineGraphStrip: PanelPane[] = [
  {
    id: "layout",
    kind: "pane",
    icon: "⇢",
    label: "layout",
    tooltip: "Flow direction, callables, artifacts, and wires",
    body: {
      layout: "stack",
      cells: [
        {
          type: "segmented",
          param: "flow",
          label: "flow",
          options: [
            { value: "wrapped", label: "wrapped" },
            { value: "horizontal", label: "L → R" },
            { value: "vertical", label: "T ↓ B" },
          ],
        },
        {
          type: "toggle",
          param: "showCalls",
          label: "callable function",
          tooltip: "Show i2t:calls module#function on step cards",
        },
        {
          type: "toggle",
          param: "showArtifacts",
          label: "artifacts",
          tooltip: "Show artifacts produced and read along the pipeline",
        },
        {
          type: "segmented",
          param: "wireMode",
          label: "wires",
          options: [
            { value: "order", label: "order" },
            { value: "all", label: "all" },
          ],
        },
        {
          type: "toggle",
          param: "edgeLabels",
          label: "edge labels",
          tooltip: "Show relation predicate names along wires",
        },
        {
          type: "action",
          action: "resetLayout",
          label: "reset layout",
          tooltip: "Clear dragged card positions and re-derive from the bundle",
        },
      ],
    },
  },
  { id: "fit", kind: "action", icon: "⊡", label: "Fit", tooltip: "Fit graph to view" },
];

registerPanes("pipeline-graph", pipelineGraphStrip);
