// The words the readable Settings view shows for the saved app state: each
// workspace by name, whether it is open, how many panels it holds, when it
// was last saved. Pure functions over AppStateV8 / SerializedDockview, so
// node tests load this file directly (type imports from dockview only).

import type { SerializedDockview } from "dockview-react";
import { leaves, type GridNode, type LeafData } from "../../persistence/deck.ts";
import { DOCUMENT_PANEL_ID, EDGE_TAB_IDS } from "../../persistence/document-edge.ts";
import {
  listWorkspaces,
  normalizeTextSizePx,
  type AppStateV8,
  type Workspace,
} from "../../persistence/storage.ts";

/** Panels every workspace carries as chrome: the document (bundles drawer,
 *  and its pre-rename id json-edit), the settings and menu tabs beside it in
 *  the left edge group, and the status bar. They are left out of the count. */
export const CHROME_PANEL_IDS: ReadonlySet<string> = new Set([
  DOCUMENT_PANEL_ID,
  "json-edit",
  ...EDGE_TAB_IDS,
  "status-bar",
]);

export interface PanelSummary {
  /** Panel titles (the id when a panel has no title), in layout order. */
  titles: string[];
  /** Groups holding at least one counted panel: grid, floating, popout, edge. */
  groups: number;
}

type GroupLike = { views?: unknown };

function viewsOf(group: GroupLike | undefined): string[] {
  const v = group?.views;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Groups of a floating or popout entry: one (`data`) or a nested grid (`grid`). */
function windowGroups(entry: { data?: unknown; grid?: { root?: unknown } }): GroupLike[] {
  if (entry.data) return [entry.data as GroupLike];
  const root = entry.grid?.root as GridNode | undefined;
  return root ? (leaves(root) as LeafData[]) : [];
}

/** The panels a layout holds, chrome left out, and how many groups hold them. */
export function panelSummary(layout: SerializedDockview | undefined): PanelSummary {
  const titles: string[] = [];
  let groups = 0;
  if (!layout) return { titles, groups };
  const panels = layout.panels ?? {};
  const seen = new Set<string>();
  const all: GroupLike[] = [];
  all.push(...leaves(layout.grid?.root as unknown as GridNode | undefined));
  for (const f of layout.floatingGroups ?? []) all.push(...windowGroups(f));
  for (const p of layout.popoutGroups ?? []) all.push(...windowGroups(p));
  const edges = (layout.edgeGroups ?? {}) as Record<string, { group?: GroupLike } | undefined>;
  for (const pos of ["top", "bottom", "left", "right"]) {
    const g = edges[pos]?.group;
    if (g) all.push(g);
  }
  for (const g of all) {
    let counted = false;
    for (const id of viewsOf(g)) {
      if (CHROME_PANEL_IDS.has(id) || seen.has(id) || !panels[id]) continue;
      seen.add(id);
      titles.push(panels[id].title || id);
      counted = true;
    }
    if (counted) groups += 1;
  }
  return { titles, groups };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "4 panels in 4 groups", "1 panel in 1 group", "No panels". */
export function panelsWords(summary: PanelSummary): string {
  const n = summary.titles.length;
  if (n === 0) return "No panels";
  return `${plural(n, "panel", "panels")} in ${plural(summary.groups, "group", "groups")}`;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2:05 pm", "12:00 am" in local time. */
export function clockWords(d: Date): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "am" : "pm"}`;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * When a workspace was last saved, relative to `now` in local time:
 * "Saved just now", "Saved 5 minutes ago", "Saved today at 2:05 pm",
 * "Saved yesterday at 9:10 am", "Saved on December 1, 2026".
 */
export function savedWords(updatedAt: unknown, now: number): string {
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt) || updatedAt <= 0) {
    return "Save time unknown";
  }
  const ago = now - updatedAt;
  if (ago < 60_000) return "Saved just now"; // also a clock that runs ahead
  if (ago < 3_600_000) {
    return `Saved ${plural(Math.floor(ago / 60_000), "minute", "minutes")} ago`;
  }
  const then = new Date(updatedAt);
  const today = new Date(now);
  if (sameDay(then, today)) return `Saved today at ${clockWords(then)}`;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (sameDay(then, yesterday)) return `Saved yesterday at ${clockWords(then)}`;
  return `Saved on ${MONTHS[then.getMonth()]} ${then.getDate()}, ${then.getFullYear()}`;
}

/**
 * Which workspace to mark open. The app's live choice wins when it names a
 * saved workspace (the saved one trails it by the app's save delay, and the
 * actions on the open workspace act on the live one); otherwise the saved.
 */
export function openWorkspaceId(saved: AppStateV8, liveActiveId?: string): string {
  if (liveActiveId && saved.workspaces[liveActiveId]) return liveActiveId;
  return saved.activeWorkspaceId;
}

export interface WorkspaceWords {
  id: string;
  name: string;
  open: boolean;
  /** Panel titles behind the panels line. */
  panelTitles: string[];
  panels: string;
  saved: string;
  /** The workspace also holds a phone layout (one group, every panel a tab). */
  hasPhoneLayout: boolean;
}

export function workspaceWords(ws: Workspace, open: boolean, now: number): WorkspaceWords {
  const summary = panelSummary(ws.layout);
  return {
    id: ws.id,
    name: typeof ws.name === "string" && ws.name.trim() ? ws.name : "Untitled workspace",
    open,
    panelTitles: summary.titles,
    panels: panelsWords(summary),
    saved: savedWords(ws.updatedAt, now),
    hasPhoneLayout: !!ws.mobileLayout,
  };
}

/** Every saved workspace in words, most recently saved first (the menu's order). */
export function workspacesWords(
  saved: AppStateV8,
  now: number,
  liveActiveId?: string,
): WorkspaceWords[] {
  const open = openWorkspaceId(saved, liveActiveId);
  return listWorkspaces(saved).map((ws) => workspaceWords(ws, ws.id === open, now));
}

export const PREFERENCE_LABELS: Readonly<Record<string, string>> = {
  onePaneAtATime: "One pane at a time",
  statusBarVisible: "Status bar",
  textSizePx: "Text size",
};

/** Saved preferences as [name, value in words]; known keys map to plain labels. */
export function preferencesWords(prefs: unknown): Array<[string, string]> {
  if (!prefs || typeof prefs !== "object") return [];
  const rows: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(prefs as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (k === "onePaneAtATime") {
      rows.push([PREFERENCE_LABELS.onePaneAtATime, v === true ? "On" : "Off"]);
    } else if (k === "statusBarVisible") {
      rows.push([PREFERENCE_LABELS.statusBarVisible, v === false ? "Hidden" : "Shown"]);
    } else if (k === "textSizePx") {
      rows.push([PREFERENCE_LABELS.textSizePx, `${normalizeTextSizePx(v)}px`]);
    } else {
      rows.push([k, typeof v === "string" ? v : (JSON.stringify(v) ?? String(v))]);
    }
  }
  return rows;
}
