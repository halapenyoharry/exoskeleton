// Panes for json-tree. Params from JsonTreePanel.tsx (JsonTreeParams).

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const jsonTreeStrip: PanelPane[] = [
  {
    id: "layout",
    kind: "pane",
    icon: "⌗",
    label: "layout",
    tooltip: "Tree layout and orientation",
    body: {
      layout: "grid",
      cells: [
        {
          type: "segmented",
          param: "layout",
          label: "layout",
          tooltip: "Tree layout: indented rows like an outline, cluster, or tidy",
          span: [3, 1],
          options: [
            { value: "indented", label: "indented" },
            { value: "cluster", label: "cluster" },
            { value: "tidy", label: "tidy" },
          ],
        },
        {
          type: "segmented",
          param: "direction",
          label: "orientation",
          tooltip: "Reading direction of the cluster and tidy layouts",
          span: [3, 1],
          options: [
            { value: "LR", label: "L→R" },
            { value: "RL", label: "R→L" },
            { value: "TB", label: "T↓B" },
            { value: "BT", label: "B↑T" },
          ],
        },
        {
          type: "toggle",
          param: "fitOnLoad",
          label: "fit on load",
          tooltip: "Fit the tree to the pane when drawn or the document changes",
        },
      ],
    },
  },
  { id: "reset", kind: "action", icon: "⤢", label: "reset", tooltip: "Reset view" },
];

registerPanes("json-tree", jsonTreeStrip);
