// Registry of declared panes, keyed by component key. Same
// exact-then-longest-prefix lookup as src/panel-menu.ts so spawned clones
// ("json-graph-ab12") resolve to their component's strip. No React imports.
//
// Beside the declared panes, a panel can ask for Controls tabs that the host
// renders itself (src/PanelPanes.tsx), by id: "fold" is the containment fold
// tab of bundle viewers (src/chrome/FoldTab.tsx). Like the "Pane" tab, they
// do not count against MAX_AUTHOR_POSITIONS.

import type { PanelPane } from "../panel-manifest.ts";

const strips = new Map<string, PanelPane[]>();

/** Max positions an author may declare; the host adds ⚙ and ⇅ on top. */
export const MAX_AUTHOR_POSITIONS = 4;

/** Controls tabs the host renders itself. */
export type HostTabId = "fold";

const hostTabs = new Map<string, HostTabId[]>();

function lookup<T>(map: Map<string, T>, id: string): T | undefined {
  if (map.has(id)) return map.get(id);
  let best: string | undefined;
  for (const key of map.keys()) {
    if (id.startsWith(`${key}-`) && (!best || key.length > best.length)) best = key;
  }
  return best ? map.get(best) : undefined;
}

export function registerPanes(componentKey: string, strip: PanelPane[] | undefined): void {
  if (strip && strip.length > 0) strips.set(componentKey, strip.slice(0, MAX_AUTHOR_POSITIONS));
}

export function getPanes(id: string): PanelPane[] | undefined {
  return lookup(strips, id);
}

export function registerHostTabs(componentKey: string, tabs: HostTabId[]): void {
  if (tabs.length > 0) hostTabs.set(componentKey, [...new Set(tabs)]);
}

const NO_TABS: HostTabId[] = [];

export function getHostTabs(id: string): HostTabId[] {
  return lookup(hostTabs, id) ?? NO_TABS;
}
