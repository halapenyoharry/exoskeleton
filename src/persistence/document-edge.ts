// The document edge: the loaded bundles are not a grid pane, they are the
// topology plugged into the shell. They live in a Dockview edge group on the
// LEFT of the shell, holding the canonical `bundle-drawer` panel alongside
// `settings` and `menu`.
//
// This file owns three things, kept together so the contract is in one place:
//   1. the ids/sizes that name the edge (constants);
//   2. a pure layout migration over SerializedDockview (node-testable):
//      upgrades legacy `json-edit` to `bundle-drawer`, moves `bundle-drawer` /
//      `settings` / `menu` found in the grid/floating/popout to the document
//      edge, and folds any legacy left/right settings edge into it;
//   3. small DockviewApi helpers (ensure / open / collapse / toggle).
//
// Only type imports from dockview: node tests load this file directly.

import type { DockviewApi, IDockviewPanel, SerializedDockview } from "dockview-react";
import { getDefaultShellConfig, type ShellDocumentTabConfig } from "../shell/shell-config.ts";
import { DECK_QUERY, leaves, pruneRoot, type GridNode, type LeafData } from "./deck.ts";
import { isWebRuntime } from "./presets.ts";

/** The canonical bundle drawer panel on the left edge. */
export const DOCUMENT_PANEL_ID = "bundle-drawer";
const LEGACY_DOCUMENT_PANEL_ID = "json-edit";
export const DOCUMENT_EDGE = "left" as const;
export const DOCUMENT_EDGE_ID = "document-edge";

/** The other tabs that live in the document edge beside `bundle-drawer`:
 *  settings (Cmd+B) and the menu (add panel / workspaces). */
export const EDGE_TAB_IDS = ["settings", "menu"] as const;
export type EdgeTabId = (typeof EDGE_TAB_IDS)[number];
const EDGE_TAB_TITLES: Record<EdgeTabId, string> = { settings: "Settings", menu: "Exo-skeleton" };

export const DOCUMENT_EDGE_SIZE = 360;
export const DOCUMENT_EDGE_MIN = 280;
export const DOCUMENT_COLLAPSED_SIZE = 26;
export const DOCUMENT_COLLAPSED_SIZE_PHONE = 26;

/** Phone: web runtime and a viewport matching DECK_QUERY (`(max-width: 600px), (pointer: coarse) and (max-height: 500px)`). */
export function isPhoneWidth(): boolean {
  return (
    isWebRuntime() &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(DECK_QUERY).matches
  );
}

// ---------------------------------------------------------------- migration

type EdgePosition = "top" | "bottom" | "left" | "right";
type EdgeGroupState = { id: string; views: string[]; activeView?: string; [k: string]: unknown };
type EdgeEntry = { size: number; visible: boolean; collapsed?: boolean; group?: EdgeGroupState };
type EdgeMap = Partial<Record<EdgePosition, EdgeEntry>>;

function gridHas(layout: SerializedDockview, id: string): boolean {
  const root = layout.grid?.root as unknown as GridNode | undefined;
  const all = root ? leaves(root) : [];
  return all.some((l: LeafData) => l.views.includes(id));
}

/** Remove panel `id` from the grid, floating and popout groups (never edges). */
function removeFromNonEdge(
  layout: SerializedDockview,
  id: string,
): { layout: SerializedDockview; found: boolean } {
  let found = false;
  let out: SerializedDockview = layout;

  if (gridHas(layout, id)) {
    found = true;
    out = { ...out, grid: pruneRoot(out, new Set([id])) };
  }
  // Dockview 8: a floating/popout entry carries either `data` (one group) or
  // `grid` (nested layout); only the `data` form can hold the document.
  const strip = <T extends { data?: { views: string[]; activeView?: string } }>(
    groups: T[] | undefined,
  ) =>
    groups
      ?.map((g) => {
        if (!g.data?.views.includes(id)) return g;
        found = true;
        const views = g.data.views.filter((v) => v !== id);
        const activeView =
          g.data.activeView && views.includes(g.data.activeView) ? g.data.activeView : views[0];
        return { ...g, data: { ...g.data, views, activeView } };
      })
      .filter((g) => !g.data || g.data.views.length > 0);
  if (layout.floatingGroups) out = { ...out, floatingGroups: strip(layout.floatingGroups) };
  if (layout.popoutGroups) out = { ...out, popoutGroups: strip(layout.popoutGroups) };

  if (found && out.activeGroup) {
    const gridIds = new Set(
      leaves(out.grid?.root as unknown as GridNode | undefined).map((l: LeafData) => l.id),
    );
    const otherIds = new Set<string>([
      ...(out.floatingGroups ?? []).map((g) => g.data?.id ?? ""),
      ...(out.popoutGroups ?? []).map((g) => g.data?.id ?? ""),
      ...Object.values((out.edgeGroups ?? {}) as EdgeMap).map((e) => e?.group?.id ?? ""),
    ]);
    if (!gridIds.has(out.activeGroup) && !otherIds.has(out.activeGroup)) {
      const first = [...gridIds][0];
      out = { ...out };
      if (first) out.activeGroup = first;
      else delete out.activeGroup;
    }
  }
  return { layout: out, found };
}

function upgradeLegacyPanelEntry(raw: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...raw,
    id: DOCUMENT_PANEL_ID,
    title: "bundles",
  };
  if ("contentComponent" in next || !("view" in next)) {
    next.contentComponent = DOCUMENT_PANEL_ID;
  }
  if (next.view && typeof next.view === "object") {
    const view = next.view as Record<string, unknown>;
    const content =
      view.content && typeof view.content === "object"
        ? { ...(view.content as Record<string, unknown>), id: DOCUMENT_PANEL_ID }
        : { id: DOCUMENT_PANEL_ID };
    next.view = { ...view, content };
  }
  delete next.params;
  return next;
}

/**
 * Bring a saved layout in line with the document-edge arrangement. Idempotent
 * and pure; returns the SAME object when nothing needs to change.
 *
 *  - upgrades legacy `json-edit` panel/view entries to `bundle-drawer` when
 *    `layout.panels["json-edit"]` existed (or strips dangling `json-edit` view
 *    references so `ensureDocumentEdge` creates `bundle-drawer`);
 *  - the document edge (left) holds `bundle-drawer`, `settings` and `menu`;
 *  - any other left edge group (the pre-change Cmd+B settings group,
 *    id "side-grid") and any right edge group fold into it: their views join
 *    the document edge and the group goes away;
 *  - `bundle-drawer` / `json-edit` / `settings` / `menu` found in the grid, a
 *    floating group or a popout move to the document edge (empty grid groups
 *    are pruned);
 *  - on a phone the document edge always starts collapsed (it opens as a sheet).
 *
 * The status bar entry, sizes and collapsed flags survive untouched.
 */
export function migrateEdgeLayout(
  layout: SerializedDockview,
  opts: { phone?: boolean } = {},
): SerializedDockview {
  const edges: EdgeMap = { ...((layout.edgeGroups ?? {}) as EdgeMap) };
  let changed = false;
  let stripped: SerializedDockview = layout;
  const hadLegacyPanel = Boolean(layout.panels?.[LEGACY_DOCUMENT_PANEL_ID]);

  if (hadLegacyPanel) {
    const nextPanels = { ...(stripped.panels ?? {}) };
    const legacyEntry = nextPanels[LEGACY_DOCUMENT_PANEL_ID] as unknown as Record<string, unknown>;
    delete nextPanels[LEGACY_DOCUMENT_PANEL_ID];
    if (!nextPanels[DOCUMENT_PANEL_ID]) {
      nextPanels[DOCUMENT_PANEL_ID] = upgradeLegacyPanelEntry(
        legacyEntry,
      ) as unknown as SerializedDockview["panels"][string];
    }
    stripped = { ...stripped, panels: nextPanels };
    changed = true;
  }

  const joining: string[] = [];

  if (edges.left?.group && edges.left.group.id !== DOCUMENT_EDGE_ID) {
    joining.push(...edges.left.group.views);
    delete edges.left;
    changed = true;
  }
  if (edges.right?.group) {
    joining.push(...edges.right.group.views);
    delete edges.right;
    changed = true;
  }

  for (const id of [DOCUMENT_PANEL_ID, LEGACY_DOCUMENT_PANEL_ID, ...EDGE_TAB_IDS]) {
    const r = removeFromNonEdge(stripped, id);
    if (r.found) {
      stripped = r.layout;
      if (id === LEGACY_DOCUMENT_PANEL_ID) {
        if (stripped.panels?.[DOCUMENT_PANEL_ID]) joining.push(DOCUMENT_PANEL_ID);
      } else {
        joining.push(id);
      }
      changed = true;
    }
  }

  // Upgrade or strip legacy "json-edit" inside an existing document-edge left group.
  if (
    edges.left?.group?.id === DOCUMENT_EDGE_ID &&
    edges.left.group.views.includes(LEGACY_DOCUMENT_PANEL_ID)
  ) {
    const canReplace = Boolean(stripped.panels?.[DOCUMENT_PANEL_ID]);
    const nextViews: string[] = [];
    for (const v of edges.left.group.views) {
      const mapped = v === LEGACY_DOCUMENT_PANEL_ID ? (canReplace ? DOCUMENT_PANEL_ID : null) : v;
      if (mapped && !nextViews.includes(mapped)) nextViews.push(mapped);
    }
    if (nextViews.length === 0) {
      delete edges.left;
    } else {
      const prevActive = edges.left.group.activeView;
      const mappedActive =
        prevActive === LEGACY_DOCUMENT_PANEL_ID
          ? canReplace
            ? DOCUMENT_PANEL_ID
            : undefined
          : prevActive;
      const activeView =
        mappedActive && nextViews.includes(mappedActive) ? mappedActive : nextViews[0];
      edges.left = {
        ...edges.left,
        group: { ...edges.left.group, views: nextViews, activeView },
      };
    }
    changed = true;
  }

  // Normalize any legacy "json-edit" entries that folded in from side-grid / right edge.
  const normalizedJoining = joining
    .map((id) =>
      id === LEGACY_DOCUMENT_PANEL_ID
        ? stripped.panels?.[DOCUMENT_PANEL_ID]
          ? DOCUMENT_PANEL_ID
          : ""
        : id,
    )
    .filter(Boolean);

  if (normalizedJoining.length > 0) {
    const doc = edges.left?.group?.id === DOCUMENT_EDGE_ID ? edges.left : undefined;
    const have = new Set(doc?.group?.views ?? []);
    const views = [...(doc?.group?.views ?? [])];
    for (const id of normalizedJoining) {
      if (!have.has(id) && (id === DOCUMENT_PANEL_ID || stripped.panels?.[id])) {
        views.push(id);
        have.add(id);
      }
    }
    if (views.length > 0) {
      // Keep bundle-drawer first so the strip reads bundles, settings, menu.
      views.sort((x, y) => (x === DOCUMENT_PANEL_ID ? -1 : y === DOCUMENT_PANEL_ID ? 1 : 0));
      const activeView =
        doc?.group?.activeView && have.has(doc.group.activeView) ? doc.group.activeView : views[0];
      edges.left = {
        size: doc?.size ?? DOCUMENT_EDGE_SIZE,
        visible: doc?.visible ?? true,
        ...(doc?.collapsed !== undefined ? { collapsed: doc.collapsed } : {}),
        group: { ...(doc?.group ?? {}), id: DOCUMENT_EDGE_ID, views, activeView },
      };
    }
  }

  const doc = edges.left;
  if (doc?.group?.id === DOCUMENT_EDGE_ID) {
    if (!Number.isFinite(doc.size) || doc.size < 100) {
      edges.left = { ...doc, size: DOCUMENT_EDGE_SIZE };
      changed = true;
    }
    if (opts.phone && !edges.left!.collapsed) {
      edges.left = { ...edges.left!, collapsed: true };
      changed = true;
    }
    if (opts.phone && edges.left!.collapsed && stripped.activeGroup === DOCUMENT_EDGE_ID) {
      const firstGridGroup = leaves(stripped.grid?.root as unknown as GridNode | undefined)[0]?.id;
      if (firstGridGroup) {
        stripped = { ...stripped, activeGroup: firstGridGroup };
      } else {
        const rest = { ...stripped };
        delete rest.activeGroup;
        stripped = rest;
      }
      changed = true;
    }
  }

  if (!changed) return layout;
  const out: SerializedDockview = { ...stripped };
  if (Object.keys(edges).length > 0) out.edgeGroups = edges as SerializedDockview["edgeGroups"];
  else delete out.edgeGroups;
  return out;
}

// ---------------------------------------------------------------- live api

/** Edge options. Fixed at creation (Dockview reads them once), so the phone
 *  flavour is chosen from the viewport at that moment. */
export function documentEdgeOptions(opts: { phone: boolean; collapsed: boolean }) {
  const vw = typeof window !== "undefined" ? window.innerWidth : DOCUMENT_EDGE_SIZE;
  if (opts.phone) {
    return {
      id: DOCUMENT_EDGE_ID,
      initialSize: vw,
      minimumSize: 200,
      maximumSize: vw,
      collapsedSize: DOCUMENT_COLLAPSED_SIZE_PHONE,
      collapsed: opts.collapsed,
    };
  }
  return {
    id: DOCUMENT_EDGE_ID,
    initialSize: DOCUMENT_EDGE_SIZE,
    minimumSize: DOCUMENT_EDGE_MIN,
    collapsedSize: DOCUMENT_COLLAPSED_SIZE,
    collapsed: opts.collapsed,
  };
}

function addDocumentEdge(api: DockviewApi, opts: { phone: boolean; collapsed: boolean }) {
  const edge = api.addEdgeGroup(DOCUMENT_EDGE, documentEdgeOptions(opts));
  syncDocumentEdgeHeader(api);
  return edge;
}

/**
 * Create the groups a layout is about to be restored into, with the options
 * Dockview cannot read back from a serialized layout (it auto-creates edge
 * groups from JSON with only an id: no minimum size, no collapsed size).
 * Call before `api.fromJSON(layout)`. The document edge is created collapsed;
 * the layout's own edge state then overrides that.
 */
export function precreateEdgeGroups(
  api: DockviewApi,
  _layout: SerializedDockview,
  phone: boolean,
): void {
  if (!api.getEdgeGroup(DOCUMENT_EDGE)) addDocumentEdge(api, { phone, collapsed: true });
}

/**
 * The document edge's header is always on the left: a vertical tab strip,
 * expanded or collapsed. It must stay vertical because Dockview 8 sizes a
 * collapsed edge group from its measured tab strip (a top header's width
 * follows the group's and feeds back into it — the edge shrank to nothing).
 * The active panel's title is shown at the top of its content by the
 * title pane PanelPanes adds for edge panels (PanelRoot.tsx).
 */
export function syncDocumentEdgeHeader(api: DockviewApi): void {
  const edge = api.getEdgeGroup(DOCUMENT_EDGE);
  if (!edge) return;
  if (edge.getHeaderPosition() !== "left") edge.setHeaderPosition("left");
}

/**
 * The document edge also holds the settings and menu tabs. Idempotent; never
 * steals focus and never expands the edge.
 */
export function ensureEdgeTabs(api: DockviewApi, opts?: { menuTitle?: string }): void {
  const edge = api.getEdgeGroup(DOCUMENT_EDGE);
  if (!edge) return;
  const menuTitle =
    opts?.menuTitle ?? getDefaultShellConfig().appInfo.menuTabTitle ?? EDGE_TAB_TITLES.menu;
  const titles: Record<EdgeTabId, string> = {
    settings: EDGE_TAB_TITLES.settings,
    menu: menuTitle,
  };
  const wasCollapsed = edge.isCollapsed();
  const prev = api.activePanel;
  for (const id of EDGE_TAB_IDS) {
    const existing = api.getPanel(id);
    if (existing) {
      // Saved layouts carry the title they were saved with; keep it current.
      if (existing.title !== titles[id]) existing.api.setTitle(titles[id]);
      continue;
    }
    try {
      api.addPanel({
        id,
        component: id,
        title: titles[id],
        position: { referenceGroup: edge.id },
      });
    } catch (e) {
      console.warn(`[exoskeleton] ensureEdgeTabs ${id} failed:`, e);
    }
  }
  if (prev && prev.id !== api.activePanel?.id) prev.api.setActive();
  if (wasCollapsed && !edge.isCollapsed()) edge.collapse();
}

/** Expand the document edge and focus one of its tabs (settings / menu). */
export function openEdgeTab(
  api: DockviewApi,
  id: EdgeTabId,
  phone: boolean,
  opts?: { documentTab?: ShellDocumentTabConfig | null; menuTitle?: string },
): void {
  ensureDocumentEdge(api, { phone, documentTab: opts?.documentTab, menuTitle: opts?.menuTitle });
  ensureEdgeTabs(api, { menuTitle: opts?.menuTitle });
  const panel = api.getPanel(id);
  if (!panel) return;
  if (panel.api.location.type === "edge") api.getEdgeGroup(DOCUMENT_EDGE)?.expand();
  panel.api.setActive();
}

/** Cmd+B / ⊞: open the tab, or collapse the edge when it is already showing. */
export function toggleEdgeTab(
  api: DockviewApi,
  id: EdgeTabId,
  phone: boolean,
  opts?: { documentTab?: ShellDocumentTabConfig | null; menuTitle?: string },
): void {
  const panel = api.getPanel(id);
  const edge = api.getEdgeGroup(DOCUMENT_EDGE);
  const showing =
    !!panel &&
    !!edge &&
    !edge.isCollapsed() &&
    panel.api.location.type === "edge" &&
    api.activePanel?.id === id;
  if (showing) edge!.collapse();
  else openEdgeTab(api, id, phone, opts);
}

/**
 * The left edge always exists and always holds the configured document tab
 * (default: canonical `bundle-drawer`) alongside `settings` and `menu`.
 * When `documentTab` is `null`, the left edge holds only `settings` and `menu`.
 * Idempotent: if the panel is already anywhere, nothing moves. When it has to
 * be (re)created, `open` picks expanded or collapsed (default collapsed);
 * the previously active panel keeps focus.
 */
export function ensureDocumentEdge(
  api: DockviewApi,
  opts: {
    phone: boolean;
    open?: boolean;
    params?: Record<string, unknown>;
    documentTab?: ShellDocumentTabConfig | null;
    menuTitle?: string;
  },
): IDockviewPanel | undefined {
  const open = opts.open === true;
  const docTab =
    opts.documentTab !== undefined ? opts.documentTab : getDefaultShellConfig().documentTab;
  const edge =
    api.getEdgeGroup(DOCUMENT_EDGE) ??
    addDocumentEdge(api, { phone: opts.phone, collapsed: !open });

  if (docTab === null) {
    ensureEdgeTabs(api, { menuTitle: opts.menuTitle });
    if (opts.open === true) edge.expand();
    else if (opts.open === false) edge.collapse();
    return api.getPanel("menu");
  }

  const existing = api.getPanel(docTab.id);
  if (existing) {
    ensureEdgeTabs(api, { menuTitle: opts.menuTitle });
    if (opts.open === true) edge.expand();
    else if (opts.open === false) edge.collapse();
    return existing;
  }
  const prev = api.activePanel;
  try {
    const panel = api.addPanel({
      id: docTab.id,
      component: docTab.component,
      title: docTab.title,
      ...(opts.params ? { params: opts.params } : {}),
      position: { referenceGroup: edge.id },
    });
    ensureEdgeTabs(api, { menuTitle: opts.menuTitle });
    if (open) edge.expand();
    else edge.collapse();
    if (prev && prev.id !== docTab.id) prev.api.setActive();
    return panel;
  } catch (e) {
    console.warn("[exoskeleton] ensureDocumentEdge failed:", e);
    return undefined;
  }
}

/** True when the document edge exists and is expanded. */
export function isDocumentOpen(api: DockviewApi): boolean {
  const edge = api.getEdgeGroup(DOCUMENT_EDGE);
  return !!edge && !edge.isCollapsed();
}

export function setDocumentOpen(
  api: DockviewApi,
  open: boolean,
  phone: boolean,
  opts?: { documentTab?: ShellDocumentTabConfig | null; menuTitle?: string },
): void {
  const docTab =
    opts?.documentTab !== undefined ? opts.documentTab : getDefaultShellConfig().documentTab;
  const targetId = docTab ? docTab.id : "menu";
  if (!api.getPanel(targetId) || !api.getEdgeGroup(DOCUMENT_EDGE)) {
    ensureDocumentEdge(api, {
      phone,
      open,
      documentTab: opts?.documentTab,
      menuTitle: opts?.menuTitle,
    });
    return;
  }
  const edge = api.getEdgeGroup(DOCUMENT_EDGE)!;
  if (open) edge.expand();
  else edge.collapse();
}

/** Expand the document edge and focus the configured document tab (or `menu`
 *  when `documentTab` is null). When the panel is not on the edge (dragged into
 *  the grid), just focus it there. */
export function openDocument(
  api: DockviewApi,
  phone: boolean,
  opts?: { documentTab?: ShellDocumentTabConfig | null; menuTitle?: string },
): void {
  const docTab =
    opts?.documentTab !== undefined ? opts.documentTab : getDefaultShellConfig().documentTab;
  if (docTab === null) {
    openEdgeTab(api, "menu", phone, opts);
    return;
  }
  const panel =
    api.getPanel(docTab.id) ??
    ensureDocumentEdge(api, {
      phone,
      open: true,
      documentTab: opts?.documentTab,
      menuTitle: opts?.menuTitle,
    });
  if (!panel) return;
  if (panel.api.location.type === "edge") api.getEdgeGroup(DOCUMENT_EDGE)?.expand();
  panel.api.setActive();
}

export function toggleDocument(
  api: DockviewApi,
  phone: boolean,
  opts?: { documentTab?: ShellDocumentTabConfig | null; menuTitle?: string },
): void {
  const docTab =
    opts?.documentTab !== undefined ? opts.documentTab : getDefaultShellConfig().documentTab;
  if (docTab === null) {
    toggleEdgeTab(api, "menu", phone, opts);
    return;
  }
  const panel = api.getPanel(docTab.id);
  const edge = api.getEdgeGroup(DOCUMENT_EDGE);
  const showing =
    !!panel &&
    !!edge &&
    !edge.isCollapsed() &&
    panel.api.location.type === "edge" &&
    // The edge group's own active tab, not the app's focused panel.
    panel.group.activePanel?.id === docTab.id;
  if (showing) setDocumentOpen(api, false, phone, opts);
  else openDocument(api, phone, opts);
}
