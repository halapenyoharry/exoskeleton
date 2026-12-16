// Panes for text-viewer. Params from TextViewerPanel.tsx (TextViewerParams).

import type { PanelPane } from "../../panel-manifest.ts";
import { registerHostTabs, registerPanes } from "../panes-registry.ts";

export const textViewerPanes: PanelPane[] = [
  {
    id: "scroll",
    kind: "pane",
    icon: "⇅",
    label: "scroll",
    tooltip: "When the text scrolls to a node",
    body: {
      layout: "stack",
      cells: [
        {
          type: "toggle",
          param: "scrollOnHover",
          label: "scroll on hover",
          tooltip:
            "Scroll when the pointer moves over a node in a graph; turn off to scroll only on click or tap",
        },
      ],
    },
  },
  {
    id: "show",
    kind: "pane",
    icon: "¶",
    label: "show",
    tooltip: "Which nodes the text shows",
    body: {
      layout: "stack",
      cells: [
        {
          type: "toggle",
          param: "textOnly",
          label: "text only",
          tooltip:
            "Read the document's text: only nodes that carry text, such as a book's paragraphs, without their titles and fields; a node without text scrolls to the first paragraph linked to it",
        },
      ],
    },
  },
];

registerPanes("text-viewer", textViewerPanes);
registerHostTabs("text-viewer", ["fold"]);
