import type {
  AddPanelPositionOptions,
  DockviewApi,
  IDockviewPanel,
  SerializedDockview,
} from "dockview-react";
import { hostHasCapabilities } from "../panel-manifest.ts";
import {
  getDefaultShellConfig,
  type RegistryEntry,
  type ShellRuntimeConfig,
} from "../shell/shell-config.ts";
import { leaves, pruneRoot, type GridNode, type LeafData } from "./deck.ts";
import {
  DOCUMENT_EDGE_ID,
  DOCUMENT_PANEL_ID,
  ensureDocumentEdge,
  ensureEdgeTabs,
  isPhoneWidth,
  migrateEdgeLayout,
  openDocument,
  openEdgeTab,
  precreateEdgeGroups,
  syncDocumentEdgeHeader,
} from "./document-edge.ts";
import { isWebRuntime, type LayoutPreset, type Placement, type PresetPlatform } from "./presets.ts";
import { CURRENT_VERSION } from "./storage.ts";

export type { RegistryEntry };

/** Components mounted by the shell that are not in `registry`. */
const BASE_SHELL_COMPONENTS = new Set([
  "blank",
  "menu",
  "settings",
  "status-bar-panel",
  "status-bar",
]);

const notDocument = (id: string, docTabId?: string) =>
  id !== "bundle-drawer" && id !== "json-edit" && (!docTabId || id !== docTabId);

function configPresetIds(
  presetId: string,
  availablePanelIds: string[],
  config: ShellRuntimeConfig,
): string[] {
  const target =
    config.presets.find((p) => p.id === presetId) ??
    config.presets.find((p) => p.id === config.defaultPresetId);
  if (!target || target.id === "blank") return [];
  const docId = config.documentTab?.id;
  if (target.panelIds.length === 0) return availablePanelIds.filter((id) => notDocument(id, docId));
  return target.panelIds.filter((id) => notDocument(id, docId));
}

function configPresetPlacements(
  presetId: string,
  platform: PresetPlatform,
  availablePanelIds: string[],
  config: ShellRuntimeConfig,
): Placement[] | undefined {
  const target =
    config.presets.find((p) => p.id === presetId) ??
    config.presets.find((p) => p.id === config.defaultPresetId);
  const layout = target?.layouts?.[platform];
  if (!layout) return undefined;
  const docId = config.documentTab?.id;
  if (layout === "tabs") {
    const ids = configPresetIds(target!.id, availablePanelIds, config);
    return ids.map((id, i) =>
      i === 0 ? { id, direction: "right" } : { id, reference: ids[0], direction: "within" },
    );
  }
  return layout.filter((p) => notDocument(p.id, docId));
}

export function resolveConfigDefaultPresetId(
  config: ShellRuntimeConfig,
  web: boolean = isWebRuntime(),
  overrideId?: string,
): string {
  if (!web) return config.defaultPresetId;
  const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const nodeEnv =
    typeof process !== "undefined"
      ? (process as unknown as { env?: Record<string, string | undefined> }).env
      : undefined;
  const raw =
    overrideId !== undefined
      ? overrideId
      : (viteEnv?.VITE_WEB_DEFAULT_PRESET ?? nodeEnv?.VITE_WEB_DEFAULT_PRESET);
  const id = raw?.trim();
  return id && config.presets.some((p: LayoutPreset) => p.id === id)
    ? id
    : config.webDefaultPresetId;
}

/**
 * Drop any panel from a serialized layout whose `contentComponent` (or legacy
 * `view.content.id`) is no longer registered, pruning empty groups and keeping
 * `activeView` and `activeGroup` valid so `fromJSON` never sees a removed
 * component (which would throw and reset the whole workspace).
 */
export function dropUnknownPanels(
  layout: SerializedDockview,
  registry: RegistryEntry[] = getDefaultShellConfig().registry,
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): SerializedDockview {
  const known = new Set<string>(BASE_SHELL_COMPONENTS);
  if (config.documentTab) known.add(config.documentTab.component);
  if (config.statusBarComponent) known.add(config.statusBarComponent);
  for (const entry of registry) known.add(entry.component);

  const removed = new Set<string>();
  for (const [id, raw] of Object.entries(layout.panels ?? {})) {
    const p = raw as
      | { contentComponent?: string; view?: { content?: { id?: string } } }
      | undefined;
    const comp = p?.view?.content?.id ?? p?.contentComponent;
    if (!comp || !known.has(comp)) removed.add(id);
  }
  if (removed.size === 0) return layout;

  const panels = Object.fromEntries(
    Object.entries(layout.panels ?? {}).filter(([id]) => !removed.has(id)),
  );
  let out: SerializedDockview = { ...layout, panels };

  const rootNode = out.grid?.root as unknown as GridNode | undefined;
  if (rootNode && leaves(rootNode).some((l: LeafData) => l.views.some((v) => removed.has(v)))) {
    const nextGrid = pruneRoot(out, removed);
    const { maximizedNode: _m, ...restGrid } = nextGrid as unknown as Record<string, unknown>;
    out = { ...out, grid: restGrid as unknown as SerializedDockview["grid"] };
  }

  const stripGroups = <T extends { data?: { views: string[]; activeView?: string } }>(
    groups: T[] | undefined,
  ) =>
    groups
      ?.map((g) => {
        if (!g.data?.views.some((v) => removed.has(v))) return g;
        const views = g.data.views.filter((v) => !removed.has(v));
        const activeView =
          g.data.activeView && views.includes(g.data.activeView) ? g.data.activeView : views[0];
        return { ...g, data: { ...g.data, views, activeView } };
      })
      .filter((g) => !g.data || g.data.views.length > 0);

  if (out.floatingGroups) out = { ...out, floatingGroups: stripGroups(out.floatingGroups) };
  if (out.popoutGroups) out = { ...out, popoutGroups: stripGroups(out.popoutGroups) };

  if (out.edgeGroups) {
    type EdgeGroupEntry = {
      group?: { id: string; views: string[]; activeView?: string };
      [k: string]: unknown;
    };
    const nextEdges: Record<string, EdgeGroupEntry> = {};
    let edgeChanged = false;
    for (const [pos, entry] of Object.entries(
      out.edgeGroups as Record<string, EdgeGroupEntry | undefined>,
    )) {
      if (!entry) continue;
      if (!entry.group?.views.some((v) => removed.has(v))) {
        nextEdges[pos] = entry;
        continue;
      }
      edgeChanged = true;
      const views = entry.group.views.filter((v) => !removed.has(v));
      if (views.length === 0) continue;
      const activeView =
        entry.group.activeView && views.includes(entry.group.activeView)
          ? entry.group.activeView
          : views[0];
      nextEdges[pos] = { ...entry, group: { ...entry.group, views, activeView } };
    }
    if (edgeChanged) {
      out = { ...out };
      if (Object.keys(nextEdges).length > 0) {
        out.edgeGroups = nextEdges as unknown as SerializedDockview["edgeGroups"];
      } else {
        delete out.edgeGroups;
      }
    }
  }

  if (out.activeGroup) {
    const gridIds = new Set(
      leaves(out.grid?.root as unknown as GridNode | undefined).map((l: LeafData) => l.id),
    );
    const otherIds = new Set<string>([
      ...(out.floatingGroups ?? []).map((g) => g.data?.id ?? ""),
      ...(out.popoutGroups ?? []).map((g) => g.data?.id ?? ""),
      ...Object.values(
        (out.edgeGroups ?? {}) as Record<string, { group?: { id?: string } } | undefined>,
      ).map((e) => e?.group?.id ?? ""),
    ]);
    if (!gridIds.has(out.activeGroup) && !otherIds.has(out.activeGroup)) {
      const first = [...gridIds][0];
      out = { ...out };
      if (first) out.activeGroup = first;
      else delete out.activeGroup;
    }
  }

  return out;
}

/**
 * Rewrite a saved layout JSON for schema-version bumps that need to mutate
 * the persisted Dockview blob (panel id / component renames, etc.) BEFORE
 * fromJSON runs.
 */
export function migrateSavedLayout(
  layout: SerializedDockview,
  savedVersion: number,
  opts: { phone?: boolean } = {},
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): SerializedDockview {
  let json = JSON.stringify(layout);
  if (savedVersion < 7) {
    // v6 → v7: rename "dyadicProjection" panel id + component name to "json-dyadic".
    json = json.replace(/"dyadicProjection"/g, '"json-dyadic"');
  }
  // Migrate legacy Monaco params to CodeMirror 6
  json = json
    .replace(/"wordWrap"\s*:\s*"on"/g, '"lineWrapping":true')
    .replace(/"wordWrap"\s*:\s*"off"/g, '"lineWrapping":false')
    .replace(/"minimap"\s*:\s*(true|false),?/g, "");
  // Upgrade legacy json-edit -> bundle-drawer on the document edge first, then
  // drop panels whose component was removed so fromJSON never throws.
  const edgeMigrated = migrateEdgeLayout(JSON.parse(json) as SerializedDockview, opts);
  const cleaned = dropUnknownPanels(edgeMigrated, config.registry, config);
  return migrateEdgeLayout(cleaned, opts);
}

/** Look up a registry entry by panel id (id === component for all entries). */
export function getRegistryEntry(
  id: string,
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): RegistryEntry | undefined {
  return config.registry.find((e) => e.id === id);
}

/** True when a picker, menu or preset may offer this entry: not deprecated. */
export function isPanelOffered(entry: RegistryEntry): boolean {
  return entry.deprecated !== true;
}

/** Ids a user can choose from (and the Everything preset opens): supported
 *  by this host and not deprecated, in registry order. */
export function offeredPanelIds(
  web: boolean = isWebRuntime(),
  registry: RegistryEntry[] = getDefaultShellConfig().registry,
): string[] {
  return registry.filter((e) => isPanelOffered(e) && isPanelSupported(e, web)).map((e) => e.id);
}

/** True when the current host runtime provides the panel's required capabilities. */
export function isPanelSupported(
  idOrEntry: string | RegistryEntry,
  web: boolean = isWebRuntime(),
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): boolean {
  const entry = typeof idOrEntry === "string" ? getRegistryEntry(idOrEntry, config) : idOrEntry;
  return hostHasCapabilities(entry?.capabilities, web);
}

function edgeResidents(config: ShellRuntimeConfig): Set<string> {
  const s = new Set(["status-bar", "settings", "menu", DOCUMENT_PANEL_ID]);
  if (config.documentTab) s.add(config.documentTab.id);
  return s;
}

function isNonGridAnchorId(id: string, config: ShellRuntimeConfig): boolean {
  return (
    id === DOCUMENT_PANEL_ID ||
    id === config.documentTab?.id ||
    id === "bundle-drawer" ||
    id === "settings" ||
    id === "menu" ||
    id === "status-bar-panel" ||
    id === config.statusBarComponent ||
    id === "status-bar"
  );
}

function isMainGridAnchor(
  p: IDockviewPanel | undefined,
  config: ShellRuntimeConfig,
): p is IDockviewPanel {
  if (!p) return false;
  if (p.api.location.type !== "grid") return false;
  if (p.api.group?.id === DOCUMENT_EDGE_ID) return false;
  if (isNonGridAnchorId(p.id, config)) return false;
  return true;
}

function mainGridAnchor(api: DockviewApi, config: ShellRuntimeConfig): IDockviewPanel | undefined {
  return api.panels.find((p) => isMainGridAnchor(p, config));
}

/**
 * Add one registry panel, safely and idempotently.
 */
export function addRegistryPanel(
  api: DockviewApi,
  entry: RegistryEntry,
  extraParams?: Record<string, unknown>,
  customPosition?: AddPanelPositionOptions,
  initialSize?: { width?: number; height?: number },
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): IDockviewPanel | undefined {
  const existing = api.getPanel(entry.id);
  if (existing) return existing;

  // The document tab is not a grid pane: it goes to the left edge.
  if (config.documentTab && entry.id === config.documentTab.id) {
    return ensureDocumentEdge(api, {
      phone: isPhoneWidth(),
      params: extraParams,
      documentTab: config.documentTab,
      menuTitle: config.appInfo.menuTabTitle,
    });
  }

  const {
    introducedAt: _i,
    companions: _c,
    capabilities: _cap,
    autoAdd: _auto,
    deprecated: _dep,
    bundleView: _bv,
    position: registryPosition,
    floating: _f,
    ...base
  } = entry as RegistryEntry & {
    position?: AddPanelPositionOptions;
    floating?: unknown;
  };

  let position = customPosition ?? registryPosition;
  let referenceMissing =
    !!position &&
    "referencePanel" in position &&
    typeof position.referencePanel === "string" &&
    api.getPanel(position.referencePanel)?.api.location.type !== "grid" &&
    api.getPanel(position.referencePanel)?.api.location.type !== "floating";
  if (
    referenceMissing &&
    position &&
    "referencePanel" in position &&
    typeof position.referencePanel === "string" &&
    position.direction === "within"
  ) {
    const refPos = getRegistryEntry(position.referencePanel, config)?.position;
    if (
      refPos &&
      "referencePanel" in refPos &&
      typeof refPos.referencePanel === "string" &&
      (api.getPanel(refPos.referencePanel)?.api.location.type === "grid" ||
        api.getPanel(refPos.referencePanel)?.api.location.type === "floating")
    ) {
      position = refPos;
      referenceMissing = false;
    }
  }
  if (!position || referenceMissing) {
    const anchor = mainGridAnchor(api, config);
    position = anchor ? { referencePanel: anchor.id, direction: "within" } : { direction: "right" };
  }

  try {
    return api.addPanel({
      ...base,
      position,
      ...(initialSize?.width !== undefined ? { initialWidth: initialSize.width } : {}),
      ...(initialSize?.height !== undefined ? { initialHeight: initialSize.height } : {}),
      params: extraParams ? { ...base.params, ...extraParams } : base.params,
    });
  } catch (e) {
    console.warn(`[exoskeleton] addRegistryPanel ${entry.id} failed:`, e);
    return undefined;
  }
}

/** Add any missing companion panels declared by the registry entry for `id`. */
export function ensureCompanions(
  api: DockviewApi,
  id: string,
  sourcePanelId?: string,
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  const sourcePanel =
    (sourcePanelId ? api.getPanel(sourcePanelId) : undefined) ??
    api.getPanel(id) ??
    api.panels.find((p) => p.view.contentComponent === id);

  for (const cid of getRegistryEntry(id, config)?.companions ?? []) {
    const centry = getRegistryEntry(cid, config);
    if (!centry || !isPanelSupported(centry, isWebRuntime(), config)) continue;

    // For wheelz -> rmix-bae, keep rmix-bae visible side-by-side (right on desktop,
    // below on phone) rather than hidden in a tab behind wheelz, and seed a center
    // actuator when opening fresh so incoming audio immediately excites the membrane.
    if (id === "wheelz" && cid === "rmix-bae") {
      const existingCompanion =
        api.getPanel(cid) ?? api.panels.find((p) => p.view.contentComponent === cid);
      if (existingCompanion) {
        if (existingCompanion.group?.id !== sourcePanel?.group?.id) {
          existingCompanion.api.setActive();
        }
        continue;
      }
      const inDeck = typeof document !== "undefined" && !!document.querySelector(".exo-deck");
      const companionPosition: AddPanelPositionOptions | undefined =
        sourcePanel && !inDeck
          ? {
              referencePanel: sourcePanel.id,
              direction: isPhoneWidth() ? "below" : "right",
            }
          : undefined;
      const companionPanel = addRegistryPanel(
        api,
        centry,
        { actuators: [{ x: 0, y: 0, channel: "mono" }] },
        companionPosition,
        undefined,
        config,
      );
      companionPanel?.api.setActive();
      continue;
    }

    addRegistryPanel(api, centry, undefined, undefined, undefined, config);
  }
}

/**
 * Spawn a panel instance for `componentId`.
 */
export function spawnPanelInstance(
  api: DockviewApi,
  componentId: string,
  opts?: {
    bundleId?: string;
    params?: Record<string, unknown>;
    referenceGroup?: string;
    newGroup?: boolean;
  },
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): IDockviewPanel | undefined {
  if (config.documentTab && componentId === config.documentTab.id) {
    openDocument(api, isPhoneWidth(), {
      documentTab: config.documentTab,
      menuTitle: config.appInfo.menuTabTitle,
    });
    return api.getPanel(config.documentTab.id);
  }
  if (componentId === "settings" || componentId === "menu") {
    openEdgeTab(api, componentId, isPhoneWidth(), {
      documentTab: config.documentTab,
      menuTitle: config.appInfo.menuTabTitle,
    });
    return api.getPanel(componentId);
  }
  if (
    componentId === "status-bar-panel" ||
    componentId === config.statusBarComponent ||
    componentId === "status-bar"
  ) {
    return ensureStatusBar(api, config);
  }

  const entry = getRegistryEntry(componentId, config);
  if (entry && !isPanelSupported(entry, isWebRuntime(), config)) return undefined;

  const extraParams: Record<string, unknown> = {
    ...(opts?.params ?? {}),
    ...(opts?.bundleId !== undefined ? { bundleId: opts.bundleId } : {}),
  };
  const hasExtra = Object.keys(extraParams).length > 0;
  const inDeck = typeof document !== "undefined" && !!document.querySelector(".exo-deck");
  const wantNewGroup =
    Boolean(opts?.newGroup) && !opts?.referenceGroup && !isPhoneWidth() && !inDeck;

  let customPosition: AddPanelPositionOptions | undefined = opts?.referenceGroup
    ? { referenceGroup: opts.referenceGroup }
    : undefined;
  if (wantNewGroup) {
    const active = api.activePanel;
    const ref = isMainGridAnchor(active, config) ? active : mainGridAnchor(api, config);
    customPosition = ref ? { referencePanel: ref.id, direction: "right" } : { direction: "right" };
  }

  const existing = api.getPanel(componentId);
  if (!existing) {
    if (!entry) return undefined;
    const panel = addRegistryPanel(
      api,
      entry,
      hasExtra ? extraParams : undefined,
      customPosition,
      undefined,
      config,
    );
    ensureCompanions(api, componentId, panel?.id, config);
    panel?.api.setActive();
    return panel;
  }

  let newId = "";
  do {
    newId = `${componentId}-${Math.random().toString(36).slice(2, 6)}`;
  } while (api.getPanel(newId));

  let position: AddPanelPositionOptions;
  if (customPosition) {
    position = customPosition;
  } else if (existing.api.location.type === "grid" || existing.api.location.type === "floating") {
    position = { referencePanel: existing.id, direction: "right" };
  } else {
    const anchor = mainGridAnchor(api, config);
    position = anchor ? { referencePanel: anchor.id, direction: "right" } : { direction: "right" };
  }

  const mergedParams =
    entry?.params || hasExtra ? { ...(entry?.params ?? {}), ...extraParams } : undefined;

  try {
    const panel = api.addPanel({
      id: newId,
      component: entry?.component ?? componentId,
      title: entry?.title ?? componentId,
      position,
      ...(entry?.renderer ? { renderer: entry.renderer } : {}),
      ...(mergedParams ? { params: mergedParams } : {}),
    });
    ensureCompanions(api, componentId, panel?.id, config);
    panel?.api.setActive();
    return panel;
  } catch (e) {
    console.warn(`[exoskeleton] spawnPanelInstance ${componentId} failed:`, e);
    return undefined;
  }
}

/** Summon a panel by id: focuses it if it's already open, adds it if not. */
export function addOrFocusPanel(
  api: DockviewApi,
  id: string,
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  if (config.documentTab && id === config.documentTab.id) {
    openDocument(api, isPhoneWidth(), {
      documentTab: config.documentTab,
      menuTitle: config.appInfo.menuTabTitle,
    });
    return;
  }
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    ensureCompanions(api, id, undefined, config);
    return;
  }
  spawnPanelInstance(api, id, undefined, config);
}

/** Build a specific layout preset on the given Dockview grid. */
export function buildPreset(
  api: DockviewApi,
  presetId: string,
  opts: { phone?: boolean; web?: boolean } = {},
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  const phone = opts.phone ?? isPhoneWidth();
  const web = opts.web ?? isWebRuntime();
  const platform = phone ? "phone" : "desktop";
  const supportedIds = offeredPanelIds(web, config.registry);
  const placements = configPresetPlacements(presetId, platform, supportedIds, config);
  const docId = config.documentTab?.id;
  if (placements) {
    const sized: { panel: IDockviewPanel; size: number; horizontal: boolean }[] = [];
    for (const p of placements) {
      if ((docId && p.id === docId) || !isPanelSupported(p.id, web, config)) continue;
      const entry = getRegistryEntry(p.id, config);
      if (!entry) continue;
      const direction = p.direction ?? "right";
      const position: AddPanelPositionOptions = p.reference
        ? { referencePanel: p.reference, direction }
        : { direction: direction === "within" ? "right" : direction };
      const horizontal = direction === "left" || (direction === "right" && Boolean(p.reference));
      const initialSize =
        p.size !== undefined ? (horizontal ? { width: p.size } : { height: p.size }) : undefined;
      const panel = addRegistryPanel(api, entry, p.params, position, initialSize, config);
      if (panel && p.size !== undefined) {
        sized.push({ panel, size: p.size, horizontal });
      }
    }
    for (const { panel, size, horizontal } of sized) {
      try {
        panel.group.api.setSize(horizontal ? { width: size } : { height: size });
      } catch {
        /* ignore if group cannot be resized */
      }
    }
    finishPreset(api, presetId, phone, config);
    return;
  }

  const targetIds = new Set(configPresetIds(presetId, supportedIds, config));
  for (const entry of config.registry) {
    if (
      targetIds.has(entry.id) &&
      (!docId || entry.id !== docId) &&
      isPanelSupported(entry, web, config)
    ) {
      addRegistryPanel(api, entry, undefined, undefined, undefined, config);
    }
  }
  finishPreset(api, presetId, phone, config);
}

/** Ensure the bottom edge group and status-bar panel exist with its group header hidden. */
export function ensureStatusBar(
  api: DockviewApi,
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): IDockviewPanel | undefined {
  if (!config.statusBarComponent) return undefined;
  let bottom = api.getEdgeGroup("bottom");
  if (!bottom) {
    bottom = api.addEdgeGroup("bottom", {
      id: "status-bar-group",
      initialSize: 40,
      minimumSize: 40,
    });
  }
  let panel = api.getPanel("status-bar");
  if (!panel) {
    panel = api.addPanel({
      id: "status-bar",
      component: config.statusBarComponent,
      position: { referenceGroup: bottom.id },
    });
  }
  if (panel) {
    panel.group.header.hidden = true;
  }
  bottom.expand();
  return panel;
}

function finishPreset(
  api: DockviewApi,
  presetId: string,
  phone: boolean = isPhoneWidth(),
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  const prev = api.activePanel;
  const open = !phone && config.presets.find((p) => p.id === presetId)?.documentOpen === true;
  const doc = ensureDocumentEdge(api, {
    phone,
    open,
    documentTab: config.documentTab,
    menuTitle: config.appInfo.menuTabTitle,
  });
  ensureEdgeTabs(api, { menuTitle: config.appInfo.menuTabTitle });
  syncDocumentEdgeHeader(api);
  doc?.api.setActive();
  ensureStatusBar(api, config);
  if (prev && api.getPanel(prev.id)) {
    prev.api.setActive();
  }
  config.onSeedPreset?.(presetId);
}

/** Build the default layout (called when no saved state exists). */
export function buildDefaultLayout(
  api: DockviewApi,
  opts: { phone?: boolean; web?: boolean; overridePresetId?: string } = {},
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  const web = opts.web ?? isWebRuntime();
  buildPreset(
    api,
    resolveConfigDefaultPresetId(config, web, opts.overridePresetId),
    {
      phone: opts.phone,
      web,
    },
    config,
  );
}

/** Reset the layout to the default empty preset. */
export function resetLayout(
  api: DockviewApi,
  opts: { phone?: boolean; web?: boolean } = {},
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  api.clear();
  buildPreset(api, config.defaultPresetId, opts, config);
}

/**
 * Safely applies a workspace layout to the live Dockview grid.
 */
export function applyWorkspaceState(
  api: DockviewApi,
  layout: SerializedDockview,
  version: number = CURRENT_VERSION,
  phone: boolean = isPhoneWidth(),
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  api.clear();
  try {
    const migrated = migrateSavedLayout(layout, version, { phone }, config);
    precreateEdgeGroups(api, migrated, phone);
    api.fromJSON(migrated);
    migrateLayout(api, version, config);
    ensureEdgeTabs(api, { menuTitle: config.appInfo.menuTabTitle });
  } catch (e) {
    console.warn("[exoskeleton] applyWorkspaceState fromJSON failed, falling back to defaults:", e);
    api.clear();
    buildDefaultLayout(api, { phone }, config);
  }
  ensureDocumentEdge(
    api,
    phone
      ? {
          phone,
          open: false,
          documentTab: config.documentTab,
          menuTitle: config.appInfo.menuTabTitle,
        }
      : {
          phone,
          documentTab: config.documentTab,
          menuTitle: config.appInfo.menuTabTitle,
        },
  );
  repairLayout(api, config);
  syncDocumentEdgeHeader(api);
  if (phone) {
    ensureDocumentEdge(api, {
      phone: true,
      open: false,
      documentTab: config.documentTab,
      menuTitle: config.appInfo.menuTabTitle,
    });
  }
}

/**
 * Pure decision helper: returns registry entries that should be automatically added
 * to a saved layout of `savedVersion`.
 */
export function panelsToAutoAdd(
  savedVersion: number,
  registry: RegistryEntry[] = getDefaultShellConfig().registry,
): RegistryEntry[] {
  return registry.filter((entry) => entry.introducedAt > savedVersion && entry.autoAdd === true);
}

/**
 * After `fromJSON(saved.layout)` has restored a user's customized layout,
 * add any panels that explicitly opt into auto-addition (`autoAdd: true`).
 */
export function migrateLayout(
  api: DockviewApi,
  savedVersion: number,
  config: ShellRuntimeConfig = getDefaultShellConfig(),
) {
  for (const entry of panelsToAutoAdd(savedVersion, config.registry)) {
    addRegistryPanel(api, entry, undefined, undefined, undefined, config);
  }
}

/**
 * Rescue pathological saved layouts (panels absorbed into edge groups).
 */
export function repairLayout(
  api: DockviewApi,
  config: ShellRuntimeConfig = getDefaultShellConfig(),
): boolean {
  const residents = edgeResidents(config);
  const misplaced = api.panels.filter(
    (p) => p.api.location.type === "edge" && !residents.has(p.id),
  );
  if (misplaced.length === 0) return false;

  console.warn(
    "[exoskeleton] repairLayout: rescuing panels from edge groups:",
    misplaced.map((p) => p.id),
  );

  const captured = misplaced.map((p) => ({
    id: p.id,
    component: p.view.contentComponent,
    title: p.title,
    params: p.params ? { ...p.params } : undefined,
  }));
  for (const p of misplaced) api.removePanel(p);

  const byId = new Map(captured.map((c) => [c.id, c]));
  for (const entry of config.registry) {
    const c = byId.get(entry.id);
    if (!c) continue;
    addRegistryPanel(api, entry, c.params, undefined, undefined, config);
    byId.delete(entry.id);
  }
  for (const c of byId.values()) {
    const anchor = mainGridAnchor(api, config);
    const compEntry = getRegistryEntry(c.component, config);
    try {
      api.addPanel({
        id: c.id,
        component: c.component,
        title: c.title,
        params: c.params,
        ...(compEntry?.renderer ? { renderer: compEntry.renderer } : {}),
        position: anchor
          ? { referencePanel: anchor.id, direction: "within" }
          : { direction: "right" },
      });
    } catch (e) {
      console.warn(`[exoskeleton] repairLayout: re-add ${c.id} failed:`, e);
    }
  }
  return true;
}
