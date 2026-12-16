// Controls for json-attention. It declares no panes of its own (its controls
// sit in its own header row); it takes the host's fold tab.

import { registerHostTabs } from "../panes-registry.ts";

registerHostTabs("json-attention", ["fold"]);
