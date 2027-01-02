import { setDefaultShellConfig, type RegistryEntry } from "../shell/shell-config.ts";
import {
  DEFAULT_PRESET_ID,
  WEB_DEFAULT_PRESET_ID,
  presets,
  shouldSeedPresetDocument,
} from "./presets.ts";
import { CURRENT_VERSION } from "./storage.ts";
import { ensureInitialBundle } from "../bundle/sample-bundles.ts";
import { DEFAULT_SYNTH_PATCH } from "../panels/synth/synth-presets.ts";
import { DEFAULT_INSTRUMENT_PARAMS } from "../panels/instrument/soundfonts.ts";
import { DEFAULT_EXPRESSIVE_PLAYER_PARAMS } from "../panels/expressive-player/player-surface.ts";
import { DEFAULT_CLIP_SEQUENCER_PARAMS } from "../panels/clip-sequencer/sequencer-model.ts";
import { DEFAULT_WHEELZ_PARAMS } from "../panels/wheelz/wheelz-client.ts";
import { DOCUMENT_PANEL_ID } from "./document-edge.ts";

export type { RegistryEntry };
export {
  addOrFocusPanel,
  addRegistryPanel,
  applyWorkspaceState,
  buildDefaultLayout,
  buildPreset,
  dropUnknownPanels,
  ensureCompanions,
  ensureStatusBar,
  getRegistryEntry,
  isPanelOffered,
  isPanelSupported,
  migrateLayout,
  migrateSavedLayout,
  offeredPanelIds,
  panelsToAutoAdd,
  repairLayout,
  resetLayout,
  spawnPanelInstance,
} from "./layout-engine.ts";

export const DEFAULT_WEBVIEW_URL = "https://dockview.dev";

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

/** Ensure the initial bundle (build seed or Berry Thief) is on the bundle bus
 *  when opening JSON Lab or Everything in the browser. */
function seedPresetDocument(presetId: string) {
  if (typeof window === "undefined") return;
  if (!shouldSeedPresetDocument(presetId)) return;
  void ensureInitialBundle().catch((e) => {
    console.warn("[exoskeleton] could not seed the preset bundle:", e);
  });
}

setDefaultShellConfig({
  registry: panelRegistry,
  presets,
  defaultPresetId: DEFAULT_PRESET_ID,
  webDefaultPresetId: WEB_DEFAULT_PRESET_ID,
  documentTab: {
    id: DOCUMENT_PANEL_ID,
    component: "bundle-drawer",
    title: "bundles",
    menuLabel: "Document",
  },
  statusBarComponent: "status-bar-panel",
  onSeedPreset: seedPresetDocument,
});
