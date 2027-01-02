// Panes and header actions for json-containment.

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const jsonContainmentStrip: PanelPane[] = [
  {
    id: "show",
    kind: "pane",
    icon: "◐",
    label: "show",
    tooltip: "What is drawn besides containment",
    body: {
      layout: "stack",
      cells: [
        {
          type: "toggle",
          param: "showRelations",
          label: "relations",
          tooltip: "Draw the links that are not containment",
        },
        {
          type: "toggle",
          param: "showAbout",
          label: "descriptions",
          tooltip: "Say what a thing is under its name when there is room to read it",
        },
        { type: "text", textFrom: "count", label: "count" },
      ],
    },
  },
  {
    id: "arrange",
    kind: "pane",
    icon: "⊞",
    label: "arrange",
    tooltip: "Lay out, close and open",
    body: {
      layout: "grid",
      cells: [
        {
          type: "action",
          action: "tidy",
          icon: "▦",
          label: "tidy",
          tooltip: "Pack everything again to fill the pane",
        },
        {
          type: "action",
          action: "closeAll",
          icon: "⊟",
          label: "close all",
          tooltip: "Fold every container into one tile",
        },
        {
          type: "action",
          action: "openAll",
          icon: "⊞",
          label: "open all",
          tooltip: "Open every container, with everything back where it was",
        },
      ],
    },
  },
  { id: "fit", kind: "action", icon: "⊡", label: "Fit", tooltip: "Fill the pane with the file" },
];

registerPanes("json-containment", jsonContainmentStrip);
