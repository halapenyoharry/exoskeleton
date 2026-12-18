// Panes and header actions for textual-graph.

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const textualGraphStrip: PanelPane[] = [
  {
    id: "layout",
    kind: "pane",
    icon: "⌗",
    label: "layout",
    tooltip: "Edge labels and initial slug layout",
    body: {
      layout: "stack",
      cells: [
        {
          type: "toggle",
          param: "edgeLabels",
          label: "edge labels",
          tooltip: "Show relation labels along graph edges",
        },
        {
          type: "action",
          action: "resetLayout",
          label: "reset layout",
          tooltip: "Recompute initial node positions and reset boxes to slugs",
        },
      ],
    },
  },
  { id: "fit", kind: "action", icon: "⊡", label: "Fit", tooltip: "Fit graph to view" },
];

registerPanes("textual-graph", textualGraphStrip);
