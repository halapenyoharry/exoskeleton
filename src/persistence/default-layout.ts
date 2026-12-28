import type {
  AddPanelOptions,
  AddPanelPositionOptions,
  DockviewApi,
  IDockviewPanel,
  SerializedDockview,
} from "dockview-react";

// The default panel arrangement — what Exoskeleton looks like on first launch,
// or after the user resets/clears their saved state.
//
// This is the SCHEMA's idea of "what panels exist and how they're arranged."
// State (the JSON saved between sessions) is a delta on top of this.

import { hostHasCapabilities, type CapabilityId } from "../panel-manifest.ts";
import {
  DEFAULT_PRESET_ID,
  defaultPresetId,
  isWebRuntime,
  presets,
  resolvePresetPanelIds,
  resolvePresetPlacements,
  shouldSeedPresetDocument,
} from "./presets.ts";
import { CURRENT_VERSION } from "./storage.ts";
import { ensureInitialBundle } from "../bundle/sample-bundles.ts";
import { DEFAULT_SYNTH_PATCH } from "../panels/synth/synth-presets.ts";
import { DEFAULT_INSTRUMENT_PARAMS } from "../panels/instrument/soundfonts.ts";
import { DEFAULT_EXPRESSIVE_PLAYER_PARAMS } from "../panels/expressive-player/player-surface.ts";
import { DEFAULT_CLIP_SEQUENCER_PARAMS } from "../panels/clip-sequencer/sequencer-model.ts";
import { DEFAULT_WHEELZ_PARAMS } from "../panels/wheelz/wheelz-client.ts";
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

export const DEFAULT_WEBVIEW_URL = "https://dockview.dev";

/** A panel registry entry: addPanel options + the schema version that
 *  introduced this panel. `introducedAt` lets `migrateLayout` add new
 *  panels to old saved state without disrupting the user's customizations.
 *  `companions` names panel ids that should exist for this panel to be
 *  useful (e.g. topology-extract names json-dyadic, a viewer for the bundle it
 *  puts on the bundle bus);
 *  every add path creates missing companions alongside. Mirrors
 *  PanelManifest.companions and PanelManifest.capabilities. */
export type RegistryEntry = AddPanelOptions & {
  introducedAt: number;
  companions?: string[];
  capabilities?: CapabilityId[];
  autoAdd?: boolean;
  /** Retired in favour of another panel: still registered, so a saved
   *  workspace that holds it restores and works, but no picker, menu or
   *  preset offers it any more. */
  deprecated?: true;
  /** Reads a bundle from the canonical bundle bus via `useBundleView`, so
   *  the bundles drawer offers it in "New view…". Kept in sync with panel
   *  callers by `src/bundle/bundle-view-registry.test.ts`. */
  bundleView?: true;
};

/** The full set of panels Exoskeleton knows how to add. Order matters for
 *  `buildDefaultLayout` (the first entry fills the empty grid, subsequent
 *  entries position relative to existing ones). When adding a new panel,
 *  use the next schema version as its `introducedAt` and bump
 *  `CURRENT_VERSION` in storage.ts. */
export const panelRegistry: RegistryEntry[] = [
  {
    id: "editor",
    component: "editor",
    title: "editor",
    introducedAt: 1,
    capabilities: ["fs"],
  },
  {
    id: "webview",
    component: "webview",
    title: "webview",
    params: { url: DEFAULT_WEBVIEW_URL },
    position: { referencePanel: "editor", direction: "right" },
    introducedAt: 1,
  },
  {
    id: "terminal",
    component: "terminal",
    title: "terminal",
    position: { referencePanel: "editor", direction: "below" },
    introducedAt: 1,
    capabilities: ["pty"],
  },
  {
    id: "text-viewer",
    component: "text-viewer",
    title: "text-viewer",
    position: { referencePanel: "editor", direction: "within" },
    introducedAt: 8,
    bundleView: true,
  },
  {
    id: "tempo-clock",
    component: "tempo-clock",
    title: "tempo",
    renderer: "always",
    params: { bpm: 120, playing: false },
    position: { referencePanel: "terminal", direction: "within" },
    introducedAt: 2,
  },
  {
    id: "piano",
    component: "piano",
    title: "piano",
    position: { referencePanel: "tempo-clock", direction: "within" },
    introducedAt: 4,
  },
  {
    id: "scope",
    component: "scope",
    title: "scope",
    position: { referencePanel: "tempo-clock", direction: "within" },
    introducedAt: 4,
  },
  // v5 — Bundle drawer & visualizer suite. The viewer panels group into one tab
  // strip (direction: "within") so users get a switchable visualization area,
  // not separate splits.
  // bundle-drawer lives in the left edge group ("document-edge", see
  // document-edge.ts), which every layout build/restore ensures.
  {
    id: "bundle-drawer",
    component: "bundle-drawer",
    title: "bundles",
    position: { referencePanel: "editor", direction: "below" },
    introducedAt: 5,
  },
  {
    id: "json-tree",
    component: "json-tree",
    title: "tree",
    position: { referencePanel: "tempo-clock", direction: "right" },
    introducedAt: 5,
    bundleView: true,
  },
  {
    id: "json-graph",
    component: "json-graph",
    title: "graph",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 5,
    bundleView: true,
  },
  {
    id: "json-cytoscape",
    component: "json-cytoscape",
    title: "cyto",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 5,
    bundleView: true,
  },
  {
    id: "json-graph3d",
    component: "json-graph3d",
    title: "3d",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 5,
    bundleView: true,
  },
  {
    id: "json-circles",
    component: "json-circles",
    title: "circles",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 5,
    bundleView: true,
  },
  {
    id: "json-mass",
    component: "json-mass",
    title: "mass",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 5,
    bundleView: true,
  },
  // v6 — json-dyadic: categorical viewer for TopoThink dyadic JSON.
  // First panel in the json-* group that respects the four-category edge
  // contract (containment / state_change / interactivity / reference);
  // the others all render edges as uniform lines.
  // (Originally landed in v6 as id "dyadicProjection"; renamed in v7 to
  // match the json-* family. See migrateSavedLayout below for the rewrite.)
  {
    id: "json-dyadic",
    component: "json-dyadic",
    title: "dyadic",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 6,
    bundleView: true,
  },
  // v11 — json-graph3d-inspect: reading-oriented sibling of json-graph3d.
  // Text-sprite nodes, inline edge roles, category colors, containment hulls.
  {
    id: "json-graph3d-inspect",
    component: "json-graph3d-inspect",
    title: "3D-Inspect",
    position: { referencePanel: "json-graph3d", direction: "within" },
    introducedAt: 11,
    bundleView: true,
  },
  // v9 — topology-extract: ingestion furnace for the info2topo pipeline.
  // Takes source text, runs AI extraction, and puts the normalized-dyadic
  // topology on the bundle bus as a bundle that json-dyadic and other viewers
  // read. Appears in json-lab.
  {
    id: "topology-extract",
    component: "topology-extract",
    title: "topology-extract",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 9,
    companions: ["json-dyadic"],
  },
  // v10 — procedural-visuals (DEPRECATED 2026-12-16 in favour of procedural-image; kept registered
  // so saved workspaces that hold them still restore, left out of every picker): OSC-controlled generative canvases and 3D topological manifolds.
  {
    id: "procedural-visuals-control",
    deprecated: true,
    component: "procedural-visuals-control",
    title: "proc-control",
    position: { referencePanel: "editor", direction: "below" },
    introducedAt: 10,
    capabilities: ["persistence"],
  },
  {
    id: "procedural-visuals-manifold",
    deprecated: true,
    component: "procedural-visuals-manifold",
    title: "manifold",
    position: { referencePanel: "procedural-visuals-control", direction: "right" },
    introducedAt: 10,
    companions: ["procedural-visuals-control"],
    capabilities: ["persistence"],
  },
  {
    id: "procedural-visuals-balls",
    deprecated: true,
    component: "procedural-visuals-balls",
    title: "balls",
    position: { referencePanel: "procedural-visuals-manifold", direction: "within" },
    introducedAt: 10,
    companions: ["procedural-visuals-control"],
    capabilities: ["persistence"],
  },
  {
    id: "procedural-visuals-fountain",
    deprecated: true,
    component: "procedural-visuals-fountain",
    title: "fountain",
    position: { referencePanel: "procedural-visuals-manifold", direction: "within" },
    introducedAt: 10,
    companions: ["procedural-visuals-control"],
    capabilities: ["persistence"],
  },
  {
    id: "procedural-visuals-recursive",
    deprecated: true,
    component: "procedural-visuals-recursive",
    title: "recursive",
    position: { referencePanel: "procedural-visuals-manifold", direction: "within" },
    introducedAt: 10,
    companions: ["procedural-visuals-control"],
    capabilities: ["persistence"],
  },
  // v8 — json-attention: a Rapier 2D rigid-body field where mass is earned
  // from connection and a token of attention walks the edges. The only
  // viewer that shows the document changing under attention rather than
  // the document as given. Not auto-added: reach it via the ⊞ menu or
  // the Everything preset.
  {
    id: "json-attention",
    component: "json-attention",
    title: "attention",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 8,
    bundleView: true,
  },
  // json-cosmos: cosmos.gl GPU force graph for big documents. Not auto-added:
  // reach it via the ⊞ menu, the + picker, or the Everything preset.
  {
    id: "json-cosmos",
    component: "json-cosmos",
    title: "cosmos",
    introducedAt: 11,
    bundleView: true,
  },
  // procedural-image: one panel that loads any generator from
  // src/panels/procedural-image/generators (greeble fill / graph first /
  // scatter, recursive subdivision, manifold, bouncing balls, fountain), with
  // its dials beside the picture. Not auto-added: reach it via the ⊞ menu,
  // the + picker, or the Everything preset.
  // json-containment: one bundle as tiles, each container a blob round what
  // it holds. Not auto-added: reach it via the menu or the + picker.
  {
    id: "json-containment",
    component: "json-containment",
    title: "containment",
    introducedAt: 12,
    bundleView: true,
  },
  {
    id: "procedural-image",
    component: "procedural-image",
    title: "procedural image",
    introducedAt: 8,
    capabilities: ["persistence"],
  },
  // v12 — textual-graph: 2D pan/zoom graph where every node is rendered as
  // its actual source passage box, with manual drag-to-resize and double-tap
  // discrete reveal levels (slug → sentence → paragraph → section → document).
  {
    id: "textual-graph",
    component: "textual-graph",
    title: "textual-graph",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 12,
    bundleView: true,
  },
  // pipeline-graph: draws a src-bundle's ordered steps (precedes / feeds_into),
  // containment phases (front doors, shared middle, bundle writer), and actors
  // directly from the bundle on the canonical bundle bus.
  {
    id: "pipeline-graph",
    component: "pipeline-graph",
    title: "pipeline graph",
    position: { referencePanel: "json-tree", direction: "within" },
    introducedAt: 12,
    bundleView: true,
  },
  // rmix-bae: 2D wave-equation membrane audio and visual environment hosted
  // directly as an ES module (one brane per panel instance, shared Web Audio
  // context + input bus, OSCQuery-described controls, paused while hidden).
  {
    id: "rmix-bae",
    component: "rmix-bae",
    title: "rmix-BAE",
    position: { referencePanel: "scope", direction: "right" },
    introducedAt: 12,
    capabilities: ["persistence"],
  },
  // audio player (id/component "wheelz" preserved for saved layouts & OSC):
  // simple audio player feeding rmix-BAE over hostAudio and OSC.
  {
    id: "wheelz",
    component: "wheelz",
    title: "audio player",
    params: DEFAULT_WHEELZ_PARAMS,
    companions: ["rmix-bae"],
    introducedAt: 12,
    capabilities: ["persistence"],
  },
  // synth: pure Web Audio polyphonic synthesizer with macros up front,
  // deeper R3 panels, and OSC/expression input feeding hostAudio.
  {
    id: "synth",
    component: "synth",
    title: "synth",
    position: { referencePanel: "scope", direction: "within" },
    renderer: "always",
    params: DEFAULT_SYNTH_PATCH,
    introducedAt: CURRENT_VERSION,
    capabilities: ["persistence"],
  },
  // instrument: lazy SoundFont & local audio sample loader with dynamic
  // plain-word descriptor controls and hostAudio output.
  {
    id: "instrument",
    component: "instrument",
    title: "instrument",
    position: { referencePanel: "synth", direction: "within" },
    renderer: "always",
    params: DEFAULT_INSTRUMENT_PARAMS,
    introducedAt: CURRENT_VERSION,
    capabilities: ["persistence"],
  },
  // expressive-player: continuous slide / theremin surface with scale snapping,
  // glide, multi-touch, QWERTY play, destination routing, and live oscilloscope.
  {
    id: "expressive-player",
    component: "expressive-player",
    title: "player",
    position: { referencePanel: "synth", direction: "within" },
    params: DEFAULT_EXPRESSIVE_PLAYER_PARAMS,
    introducedAt: CURRENT_VERSION,
    capabilities: ["persistence"],
  },
  // clip-sequencer: quantized Live-Loops style clip grid synced to tempo-clock.
  {
    id: "clip-sequencer",
    component: "clip-sequencer",
    title: "clips",
    position: { referencePanel: "tempo-clock", direction: "right" },
    renderer: "always",
    params: DEFAULT_CLIP_SEQUENCER_PARAMS,
    companions: ["tempo-clock", "synth"],
    introducedAt: CURRENT_VERSION,
    capabilities: ["persistence"],
  },
  // signal-patchbay: live modular routing & brane modulation patch bay.
  {
    id: "signal-patchbay",
    component: "signal-patchbay",
    title: "signals",
    position: { referencePanel: "tempo-clock", direction: "below" },
    introducedAt: CURRENT_VERSION,
    capabilities: ["persistence"],
  },
];

/** Components mounted by the shell that are not in `panelRegistry`. */
const SHELL_COMPONENTS = new Set(["blank", "menu", "settings", "status-bar-panel", "status-bar"]);

/**
 * Drop any panel from a serialized layout whose `contentComponent` (or legacy
 * `view.content.id`) is no longer registered, pruning empty groups and keeping
 * `activeView` and `activeGroup` valid so `fromJSON` never sees a removed
 * component (which would throw and reset the whole workspace).
 */
export function dropUnknownPanels(
  layout: SerializedDockview,
  registry: RegistryEntry[] = panelRegistry,
): SerializedDockview {
  const known = new Set<string>(SHELL_COMPONENTS);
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
 * fromJSON runs. Called from App.tsx between `load()` and `fromJSON()`.
 *
 * Safe because the rewrites only target literal strings that don't appear
 * elsewhere in the serialized layout. If that changes for a future rename,
 * switch to a proper traversal of `panels[id].component` instead.
 */
export function migrateSavedLayout(
  layout: SerializedDockview,
  savedVersion: number,
  opts: { phone?: boolean } = {},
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
  const cleaned = dropUnknownPanels(edgeMigrated);
  return migrateEdgeLayout(cleaned, opts);
}

/** Look up a registry entry by panel id (id === component for all entries). */
export function getRegistryEntry(id: string): RegistryEntry | undefined {
  return panelRegistry.find((e) => e.id === id);
}

/** True when a picker, menu or preset may offer this entry: not deprecated.
 *  Deprecated entries stay registered (so saved workspaces restore them)
 *  but are never offered for choosing. */
export function isPanelOffered(entry: RegistryEntry): boolean {
  return entry.deprecated !== true;
}

/** Ids a user can choose from (and the Everything preset opens): supported
 *  by this host and not deprecated, in registry order. */
export function offeredPanelIds(
  web: boolean = isWebRuntime(),
  registry: RegistryEntry[] = panelRegistry,
): string[] {
  return registry.filter((e) => isPanelOffered(e) && isPanelSupported(e, web)).map((e) => e.id);
}

/** True when the current host runtime provides the panel's required capabilities. */
export function isPanelSupported(
  idOrEntry: string | RegistryEntry,
  web: boolean = isWebRuntime(),
): boolean {
  const entry = typeof idOrEntry === "string" ? getRegistryEntry(idOrEntry) : idOrEntry;
  return hostHasCapabilities(entry?.capabilities, web);
}

/** Panels that legitimately live in an edge group. Anything else found in
 *  one is treated as misplaced by `repairLayout`. (status-bar → bottom,
 *  settings → the Cmd+B side-grid on the right, bundle-drawer → the document edge
 *  on the left.) */
const EDGE_RESIDENTS = new Set(["status-bar", "settings", "menu", DOCUMENT_PANEL_ID]);

/** First panel living in the main grid — the anchor for position
 *  fallbacks when a registry reference panel doesn't exist. */
const NON_GRID_ANCHOR_IDS = new Set([
  DOCUMENT_PANEL_ID,
  "bundle-drawer",
  "settings",
  "menu",
  "status-bar-panel",
  "status-bar",
]);

function isMainGridAnchor(p: IDockviewPanel | undefined): p is IDockviewPanel {
  if (!p) return false;
  if (p.api.location.type !== "grid") return false;
  if (p.api.group?.id === DOCUMENT_EDGE_ID) return false;
  if (NON_GRID_ANCHOR_IDS.has(p.id)) return false;
  return true;
}

function mainGridAnchor(api: DockviewApi): IDockviewPanel | undefined {
  return api.panels.find((p) => isMainGridAnchor(p));
}

/**
 * Add one registry panel, safely and idempotently:
 * - no-op (returns the existing panel) if the id is already present;
 * - if the registry position's reference panel is missing — or the entry
 *   has no position — anchor to the main grid instead. NEVER fall back to
 *   "no position": Dockview then targets the ACTIVE group, which can be
 *   an edge group. That's exactly how every panel got absorbed into the
 *   118px status-bar strip in pre-repair saved states.
 * - per-panel try/catch so one failure can't abort a whole build/migrate.
 * `extraParams` (e.g. params rescued by repairLayout) override the
 * registry defaults.
 */
export function addRegistryPanel(
  api: DockviewApi,
  entry: RegistryEntry,
  extraParams?: Record<string, unknown>,
  customPosition?: AddPanelPositionOptions,
  initialSize?: { width?: number; height?: number },
): IDockviewPanel | undefined {
  const existing = api.getPanel(entry.id);
  if (existing) return existing;

  // The document is not a grid pane: it goes to the left edge.
  if (entry.id === DOCUMENT_PANEL_ID) {
    return ensureDocumentEdge(api, { phone: isPhoneWidth(), params: extraParams });
  }

  // Registry entries never use `floating`; strip it (and the registry-only
  // fields) so the rebuilt options satisfy Dockview's position/floating
  // union cleanly.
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
  // A reference panel that lives in an edge group (the document, settings)
  // counts as missing: Dockview would otherwise add the new panel INTO the edge.
  let referenceMissing =
    !!position &&
    "referencePanel" in position &&
    typeof position.referencePanel === "string" &&
    api.getPanel(position.referencePanel)?.api.location.type !== "grid" &&
    api.getPanel(position.referencePanel)?.api.location.type !== "floating";
  // When a panel wants to share a group (`within`) with a reference panel that
  // was skipped (e.g. `tempo-clock` referencing `terminal` on the web), inherit
  // that reference panel's own grid position so the group still forms in place.
  if (
    referenceMissing &&
    position &&
    "referencePanel" in position &&
    typeof position.referencePanel === "string" &&
    position.direction === "within"
  ) {
    const refPos = getRegistryEntry(position.referencePanel)?.position;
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
    const anchor = mainGridAnchor(api);
    position = anchor ? { referencePanel: anchor.id, direction: "within" } : { direction: "right" }; // absolute → targets the grid, not the active group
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

/** Add any missing companion panels declared by the registry entry for
 *  `id` (e.g. topology-extract pulls in json-dyadic, a viewer for the bundle it puts on the bundle bus). */
export function ensureCompanions(api: DockviewApi, id: string, sourcePanelId?: string) {
  const sourcePanel =
    (sourcePanelId ? api.getPanel(sourcePanelId) : undefined) ??
    api.getPanel(id) ??
    api.panels.find((p) => p.view.contentComponent === id);

  for (const cid of getRegistryEntry(id)?.companions ?? []) {
    const centry = getRegistryEntry(cid);
    if (!centry || !isPanelSupported(centry)) continue;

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
      );
      companionPanel?.api.setActive();
      continue;
    }

    addRegistryPanel(api, centry);
  }
}

/**
 * Spawn a panel instance for `componentId`.
 * - Edge singletons (`bundle-drawer`, `settings`, `menu`, `status-bar-panel`)
 *   focus/open their edge panel instead of duplicating.
 * - For any grid panel: if no canonical instance (`id === componentId`) is open
 *   yet, creates it with `id: componentId`; if an instance already exists on
 *   screen, mints a fresh independent instance `${componentId}-${shortId}` with
 *   its own `params` (merging registry defaults + `opts.params` + `bundleId`),
 *   positioned in `opts.referenceGroup` or beside an existing group.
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
): IDockviewPanel | undefined {
  if (componentId === DOCUMENT_PANEL_ID) {
    openDocument(api, isPhoneWidth());
    return api.getPanel(DOCUMENT_PANEL_ID);
  }
  if (componentId === "settings" || componentId === "menu") {
    openEdgeTab(api, componentId, isPhoneWidth());
    return api.getPanel(componentId);
  }
  if (componentId === "status-bar-panel" || componentId === "status-bar") {
    return ensureStatusBar(api);
  }

  const entry = getRegistryEntry(componentId);
  if (entry && !isPanelSupported(entry)) return undefined;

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
    const ref = isMainGridAnchor(active) ? active : mainGridAnchor(api);
    customPosition = ref ? { referencePanel: ref.id, direction: "right" } : { direction: "right" };
  }

  const existing = api.getPanel(componentId);
  if (!existing) {
    if (!entry) return undefined;
    const panel = addRegistryPanel(api, entry, hasExtra ? extraParams : undefined, customPosition);
    ensureCompanions(api, componentId, panel?.id);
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
    const anchor = mainGridAnchor(api);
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
    ensureCompanions(api, componentId, panel?.id);
    panel?.api.setActive();
    return panel;
  } catch (e) {
    console.warn(`[exoskeleton] spawnPanelInstance ${componentId} failed:`, e);
    return undefined;
  }
}

/** Summon a panel by id: focuses it if it's already open, adds it (at its
 *  registry position) if not, and ensures its companions exist either way. */
export function addOrFocusPanel(api: DockviewApi, id: string) {
  if (id === DOCUMENT_PANEL_ID) {
    openDocument(api, isPhoneWidth());
    return;
  }
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    ensureCompanions(api, id);
    return;
  }
  spawnPanelInstance(api, id);
}

/** Build a specific layout preset on the given Dockview grid.
 *  Picks the platform layout ("phone" vs "desktop") from presets.ts when
 *  present, or falls back to adding the preset's panelIds in registry order.
 *  Panels whose required capabilities the host lacks are skipped. */
export function buildPreset(
  api: DockviewApi,
  presetId: string,
  opts: { phone?: boolean; web?: boolean } = {},
) {
  const phone = opts.phone ?? isPhoneWidth();
  const web = opts.web ?? isWebRuntime();
  const platform = phone ? "phone" : "desktop";
  const supportedIds = offeredPanelIds(web);
  const placements = resolvePresetPlacements(presetId, platform, supportedIds);
  if (placements) {
    const sized: { panel: IDockviewPanel; size: number; horizontal: boolean }[] = [];
    for (const p of placements) {
      if (p.id === DOCUMENT_PANEL_ID || !isPanelSupported(p.id, web)) continue;
      const entry = getRegistryEntry(p.id);
      if (!entry) continue;
      const direction = p.direction ?? "right";
      const position: AddPanelPositionOptions = p.reference
        ? { referencePanel: p.reference, direction }
        : { direction: direction === "within" ? "right" : direction };
      const horizontal = direction === "left" || (direction === "right" && Boolean(p.reference));
      const initialSize =
        p.size !== undefined ? (horizontal ? { width: p.size } : { height: p.size }) : undefined;
      const panel = addRegistryPanel(api, entry, p.params, position, initialSize);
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
    finishPreset(api, presetId, phone);
    return;
  }

  const targetIds = new Set(resolvePresetPanelIds(presetId, supportedIds));
  for (const entry of panelRegistry) {
    // The document is not a grid pane (see finishPreset).
    if (targetIds.has(entry.id) && entry.id !== DOCUMENT_PANEL_ID && isPanelSupported(entry, web)) {
      addRegistryPanel(api, entry);
    }
  }
  finishPreset(api, presetId, phone);
}

/** Ensure the bottom edge group and status-bar panel exist with its group header hidden. */
export function ensureStatusBar(api: DockviewApi): IDockviewPanel | undefined {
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
      component: "status-bar-panel",
      position: { referenceGroup: bottom.id },
    });
  }
  if (panel) {
    panel.group.header.hidden = true;
  }
  bottom.expand();
  return panel;
}

/** Every preset ends the same way: the left edge holds the document +
 *  Settings + Exo-skeleton tabs (open when the preset is about JSON and we
 *  are not on a phone), the status bar is restored at the bottom, and
 *  JSON Lab / Everything seed chapter one of Elinor Jones. */
function finishPreset(api: DockviewApi, presetId: string, phone: boolean = isPhoneWidth()) {
  const prev = api.activePanel;
  const open = !phone && presets.find((p) => p.id === presetId)?.documentOpen === true;
  const doc = ensureDocumentEdge(api, { phone, open });
  ensureEdgeTabs(api);
  syncDocumentEdgeHeader(api);
  doc?.api.setActive();
  ensureStatusBar(api);
  if (prev && api.getPanel(prev.id)) {
    prev.api.setActive();
  }
  seedPresetDocument(presetId);
}

/** Ensure the initial bundle (build seed or Berry Thief) is on the bundle bus
 *  when opening JSON Lab or Everything in the browser. */
function seedPresetDocument(presetId: string) {
  if (typeof window === "undefined") return;
  if (!shouldSeedPresetDocument(presetId)) return;
  void ensureInitialBundle().catch((e) => {
    console.warn("[exoskeleton] could not seed the preset bundle:", e);
  });
}

/** Build the default layout (called when no saved state exists). Web opens on
 *  JSON Lab (or VITE_WEB_DEFAULT_PRESET); desktop opens on "blank". */
export function buildDefaultLayout(
  api: DockviewApi,
  opts: { phone?: boolean; web?: boolean; overridePresetId?: string } = {},
) {
  const web = opts.web ?? isWebRuntime();
  buildPreset(api, defaultPresetId(web, opts.overridePresetId), {
    phone: opts.phone,
    web,
  });
}

/** Reset the layout to the empty grid with the Watermark preset picker, on
 *  both the web and the desktop. */
export function resetLayout(api: DockviewApi, opts: { phone?: boolean; web?: boolean } = {}) {
  api.clear();
  buildPreset(api, DEFAULT_PRESET_ID, opts);
}

/**
 * Safely applies a workspace layout to the live Dockview grid.
 * Clears existing panels and groups first to prevent orphan tabs,
 * migrates the layout JSON if needed, executes fromJSON(), and repairs layout.
 */
export function applyWorkspaceState(
  api: DockviewApi,
  layout: SerializedDockview,
  version: number = CURRENT_VERSION,
  phone: boolean = isPhoneWidth(),
) {
  api.clear();
  try {
    const migrated = migrateSavedLayout(layout, version, { phone });
    // Edge groups restored from JSON are created with only an id; make the
    // document/settings edges first so they keep their sizes and options.
    precreateEdgeGroups(api, migrated, phone);
    api.fromJSON(migrated);
    migrateLayout(api, version);
    ensureEdgeTabs(api);
  } catch (e) {
    console.warn("[exoskeleton] applyWorkspaceState fromJSON failed, falling back to defaults:", e);
    api.clear();
    buildDefaultLayout(api, { phone });
  }
  // A layout with no document (e.g. saved before it existed) still gets the
  // edge, collapsed: the document is always plugged in. On a phone the sheet
  // always collapses after applying a workspace.
  ensureDocumentEdge(api, phone ? { phone, open: false } : { phone });
  repairLayout(api);
  syncDocumentEdgeHeader(api);
  if (phone) ensureDocumentEdge(api, { phone: true, open: false });
}

/**
 * Pure decision helper: returns registry entries that should be automatically added
 * to a saved layout of `savedVersion`. Only returns entries introduced after `savedVersion`
 * that explicitly set `autoAdd === true`.
 */
export function panelsToAutoAdd(
  savedVersion: number,
  registry: RegistryEntry[] = panelRegistry,
): RegistryEntry[] {
  return registry.filter((entry) => entry.introducedAt > savedVersion && entry.autoAdd === true);
}

/**
 * After `fromJSON(saved.layout)` has restored a user's customized layout,
 * add any panels that explicitly opt into auto-addition (`autoAdd: true`).
 * The user's existing arrangement is preserved; new opt-in panels are slotted in
 * via their registry position, or anchored to the main grid if the
 * reference panel isn't around anymore.
 */
export function migrateLayout(api: DockviewApi, savedVersion: number) {
  for (const entry of panelsToAutoAdd(savedVersion)) {
    addRegistryPanel(api, entry);
  }
}

/**
 * Rescue pathological saved layouts. Observed failure mode (the pre-v7
 * saves): panels added without a position land in the ACTIVE group; when
 * that was the status-bar edge group, every panel got absorbed into the
 * bottom strip, the main grid serialized empty, and the watermark's
 * add-panel buttons all threw duplicate-id errors against panels the user
 * couldn't see.
 *
 * Detection: any panel living in an edge group that isn't a legitimate
 * edge resident (status-bar, settings). Repair: remove and re-add each
 * one into the main grid in registry order, preserving its params — no
 * state is wiped. Panels with no registry entry (spawned clones like
 * `json-tree-x3f9`) are re-added with their serialized component.
 *
 * Returns true if anything was repaired.
 */
export function repairLayout(api: DockviewApi): boolean {
  const misplaced = api.panels.filter(
    (p) => p.api.location.type === "edge" && !EDGE_RESIDENTS.has(p.id),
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
  for (const entry of panelRegistry) {
    const c = byId.get(entry.id);
    if (!c) continue;
    addRegistryPanel(api, entry, c.params);
    byId.delete(entry.id);
  }
  // Leftovers (ids the registry doesn't know): back into the main grid.
  for (const c of byId.values()) {
    const anchor = mainGridAnchor(api);
    const compEntry = getRegistryEntry(c.component);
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
