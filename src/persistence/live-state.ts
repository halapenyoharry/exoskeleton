import type { SerializedDockview } from "dockview-react";
import { type AppStateV8, updateActiveWorkspaceLayout } from "./storage.ts";
import { stripTransientPanels } from "./strip-transient.ts";

/**
 * The saved state with the open workspace's layout as it is on screen right
 * now. `live` is what the panel grid serializes to (undefined before it
 * exists); `deck` says which slot the screen is showing (phone deck or grid).
 * Anything that leaves, copies or exports the open workspace builds from this,
 * never from a state captured when the workspace was opened.
 */
export function captureLiveLayout(
  current: AppStateV8 | null,
  live: SerializedDockview | undefined,
  deck: boolean,
): AppStateV8 | null {
  if (!current) return null;
  if (!live) return current;
  return updateActiveWorkspaceLayout(
    current,
    stripTransientPanels(live),
    deck ? "mobileLayout" : "layout",
  );
}
