// Panes for the editor: file actions, body typeface, and view mode.
// Action ids match onPanelMenu in EditorPanel.tsx; value cells bind to EditorParams.

import type { PanelPane } from "../../panel-manifest.ts";
import { registerPanes } from "../panes-registry.ts";

export const editorPanes: PanelPane[] = [
  {
    id: "file",
    kind: "pane",
    icon: "◆",
    label: "file",
    tooltip: "Open and save the file",
    body: {
      layout: "grid",
      cells: [
        { type: "action", action: "open", icon: "⤒", label: "Open", tooltip: "Open a file" },
        { type: "action", action: "save", icon: "⤓", label: "Save", tooltip: "Save the file" },
        { type: "action", action: "saveAs", icon: "⇲", label: "Save As", tooltip: "Save as…" },
      ],
    },
  },
  {
    id: "look",
    kind: "pane",
    icon: "◐",
    label: "look",
    tooltip: "Body font and view of the file",
    body: {
      layout: "grid",
      cells: [
        {
          type: "segmented",
          param: "font",
          label: "font",
          tooltip: "Typeface for the editor body",
          options: [
            { value: "sans", label: "Sans" },
            { value: "serif", label: "Serif" },
            { value: "dyslexic", label: "OpenDyslexic" },
          ],
        },
        {
          type: "segmented",
          param: "viewMode",
          label: "view",
          tooltip: "How Markdown is drawn over the file text",
          options: [
            { value: "source", label: "source" },
            { value: "live", label: "live" },
            { value: "reading", label: "reading" },
            { value: "plain", label: "plain" },
          ],
        },
      ],
    },
  },
];

registerPanes("editor", editorPanes);
