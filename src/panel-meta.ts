export interface PanelMeta {
  title: string;
  description: string;
}

/**
 * Dependency-free metadata for every panel component key and registry id.
 * Kept separate from `manifest.ts` files so `ColoredTab.tsx` and layout code
 * preserve `App.tsx`'s lazy loading of heavy visualization/audio panels.
 *
 * `title` uses `panelRegistry` title as authoritative when present, falling
 * back to the manifest's `title ?? id`. `src/panel-meta.test.ts` enforces
 * sync against every manifest, `panelRegistry`, and `App.tsx` components map.
 */
export const PANEL_META: Record<string, PanelMeta> = {
  blank: {
    title: "new",
    description: "Blank pane with a component picker; becomes the chosen panel in place.",
  },
  menu: {
    title: "Exo-skeleton",
    description: "Workspace switcher, panel picker, layout reset, and app info.",
  },
  editor: {
    title: "editor",
    description:
      "Markdown/text editor with native open/save. Anchors the default layout — the first panel into an empty grid.",
  },
  terminal: {
    title: "terminal",
    description: "Real shell (xterm.js + tauri-plugin-pty). The workspace's hands.",
  },
  webview: {
    title: "webview",
    description:
      "Iframe with a URL bar for LAN HTTP services and iframe-friendly sites, plus an Open beside button for sites that refuse to be framed.",
  },
  "tempo-clock": {
    title: "tempo",
    description:
      "OSC master clock. Emits /clock/tick at PPQ=24 and /clock/beat at quarter notes; configurable BPM, play/stop, visible beat counter.",
  },
  settings: {
    title: "settings",
    description:
      "Workspace settings. Summoned with Cmd+B into the left side-grid edge group; not part of the default layout.",
  },
  piano: {
    title: "piano",
    description:
      "Clickable one-octave keyboard. Emits OSC note-on messages — the simplest possible OSC sender for testing/demoing the bus.",
  },
  scope: {
    title: "scope",
    description:
      "Receives piano note-on messages over OSC, synthesizes them via Web Audio, and shows a live oscilloscope of the current sound plus a scrolling note log. The receiver half of the piano+scope OSC demo.",
  },
  "bundle-drawer": {
    title: "bundles",
    description:
      "Every loaded bundle and the panes wired to each; click a bundle for its manifest, locks, projections and containment groups. Lives in the left edge group.",
  },
  "json-tree": {
    title: "tree",
    description:
      "The dyadic graph of one bundle as a tree: the bundle's title on top, the nodes no link points to beneath it, each node's links leading to their targets in order with the link's text on the way; a node met again is a ring and goes no further. Indented, cluster or tidy layout; drag to pan, scroll to zoom.",
  },
  "json-circles": {
    title: "circles",
    description:
      "The dyadic graph of one bundle as zoomable nested circles: the same tree the tree pane draws (roots, then each link's target inside its source, link text in the label), every leaf weighing the same. Click circles to zoom in; click background to zoom out.",
  },
  "json-mass": {
    title: "mass",
    description:
      "The dyadic graph of one bundle as nested circles, like circles, with each leaf weighed by its node's mass attribute when the node has one (evenly otherwise) and coloured by its substrate attribute.",
  },
  "json-cytoscape": {
    title: "cyto",
    description:
      "Cytoscape.js graph (multi-layout: fcose, cose, breadthfirst, concentric, circle, grid, random). Reads one bundle from the bundle bus as a dyadic graph; supports multi-edge, layer toggles, attribute tooltips.",
  },
  "json-graph": {
    title: "graph",
    description:
      "D3 force-directed graph of one bundle, read from the bundle bus and projected to a dyadic graph. Drag nodes; scroll to zoom; freeze the layout to explore stably.",
  },
  "json-graph3d": {
    title: "3d",
    description:
      "WebGL force-directed 3D graph (react-force-graph-3d). Fan-out multi-edges with sprite labels, layer toggles, freeze, 2D/3D mode switch. Reads one bundle from the bundle bus as a dyadic graph.",
  },
  "json-graph3d-inspect": {
    title: "3D-Inspect",
    description:
      "Reading-oriented sibling of json-graph3d. Nodes are their labels (text sprites, readable from the chair), edges carry inline role/predicate text, edge color follows i2t category (or layer/predicate, with overrides), node size follows degree, and containment relations are drawn as transparent hulls instead of lines.",
  },
  "json-dyadic": {
    title: "dyadic",
    description:
      "Categorical viewer for TopoThink dyadic JSON. Renders each edge per its i2t:edge_category — containment as enclosures, state_change as gradient flows, interactivity as shared color fields, reference as low-weight tags. Never draws connector lines. Layer is the loadable unit.",
  },
  "text-viewer": {
    title: "text-viewer",
    description: "Web-native text viewing panel with two-way cross-panel selection and focus.",
  },
  "topology-extract": {
    title: "topology-extract",
    description:
      "Ingestion furnace for the info2topo pipeline. Takes source text, runs it through an AI provider (OpenRouter default), and pushes normalized-dyadic topology JSON, which it puts on the bundle bus as a new bundle.",
  },
  "procedural-visuals-control": {
    title: "proc-control",
    description:
      "Deprecated 2026-12-16 in favour of the procedural image panel. Centralized control hub for the procedural visuals suite, emitting real-time OSC parameters.",
  },
  "procedural-visuals-balls": {
    title: "balls",
    description:
      "Deprecated 2026-12-16 in favour of the procedural image panel. 2D canvas physics simulation with gravity, elastic restitution, and real-time ball count modulation.",
  },
  "procedural-visuals-fountain": {
    title: "fountain",
    description:
      "Deprecated 2026-12-16 in favour of the procedural image panel. High-performance procedural particle fountain with trail fade, multi-source emission, and color maps.",
  },
  "procedural-visuals-recursive": {
    title: "recursive",
    description:
      "Deprecated 2026-12-16 in favour of the procedural image panel. SVG recursive quadrant subdivision generator with probabilistic split thresholds and palette shifts.",
  },
  "procedural-visuals-manifold": {
    title: "manifold",
    description:
      "Deprecated 2026-12-16 in favour of the procedural image panel. Interactive 3D manifold visualizer (Klein bottle, Torus, Möbius, Trefoil) with procedural GLSL shaders.",
  },
  "json-attention": {
    title: "attention",
    description:
      "Rigid-body field (Rapier 2D) where node mass is earned from connection and a token of attention walks the edges, bent toward heavy nodes. Every path it takes gets heavier; parking it on a node grows the node without creating anything. Synced by identity with the other graph viewers.",
  },
  "json-cosmos": {
    title: "cosmos",
    description:
      "cosmos.gl (the engine under Cosmograph): force layout and drawing on the GPU, for graphs with tens of thousands of nodes. Reads one bundle from the bundle bus as a dyadic graph.",
  },
  "json-containment": {
    title: "containment",
    description:
      "One file, folder or bundle as what it contains. The file is the outside of everything; in it are its containers, each a shape round what it holds, and the things that are loose, all the same size and packed to fill the pane. Drag a container anywhere and all it holds comes along while the rest makes room; click a thing to look at it. Pictures show as pictures. Relations that are not containment are off until turned on in Controls.",
  },
  "procedural-image": {
    title: "procedural image",
    description:
      "A surface (flat, cylinder, torus, sphere, Möbius strip, Klein bottle) with patterns applied to it in layers, as colour, as height or as parts: the greebles, life that follows how the surface's edges are joined, Langton's ant, fractals, the manifold shaders, and the sketches from procedural_visuals. Five movable panes inside the panel: view, surface, pattern, camera and save. The recipe saves as a TopoThink hypergraph.",
  },
  "status-bar": {
    title: "status",
    description:
      "Astromech status bar: bundle count, active bundle, its node and edge counts, and a button that toggles the bundles drawer; full-width chrome in the bottom edge group. Registered without the exoPanel accent wrapper on purpose.",
  },
  "status-bar-panel": {
    title: "status",
    description:
      "Astromech status bar: bundle count, active bundle, its node and edge counts, and a button that toggles the bundles drawer; full-width chrome in the bottom edge group. Registered without the exoPanel accent wrapper on purpose.",
  },
  "textual-graph": {
    title: "textual-graph",
    description:
      "2D pan/zoom graph where every node is rendered directly as its source passage box: drag any border or corner to reveal more words in document order, or double-tap to step slug → sentence → paragraph → section → document.",
  },
  "pipeline-graph": {
    title: "pipeline graph",
    description:
      "Draws a src-bundle's ordered steps, containment phases (such as front doors, shared middle, and bundle writer), and who carries out or governs each step directly from the bundle's precedes, feeds_into, containment, and actor edges.",
  },
  "rmix-bae": {
    title: "rmix-BAE",
    description:
      "2D wave-equation membrane audio and visual environment hosted directly as a component: actuator spheres coupled to a Three.js membrane mesh, shared Web Audio input bus, OSCQuery-described controls, hidden-tab frame pause, and clean WebGL teardown.",
  },
  wheelz: {
    title: "audio player",
    description:
      "Simple audio player for built-in harmonic test tones, local audio files, and streams from the local audio server :2002, with a live hostAudio visualizer and nested Dockview routing controls feeding rmix-BAE.",
  },
  synth: {
    title: "synth",
    description:
      "Pure Web Audio polyphonic synthesizer with dual morphing oscillators, FM/ring mod, resonant multimode filter with dedicated envelope, LFO, drive, stereo delay and reverb, plain-word macros up front, deeper R3 sound-design panels, and OSC/expression input outputting to hostAudio.",
  },
  instrument: {
    title: "instrument",
    description:
      "Free SoundFont instrument and audio sample loader with lazy WebAudioFont decoding, chromatic root-note sample pitching, plain-word descriptor-driven controls, nested Dockview tone and routing panes, and OSC/expression input outputting to hostAudio.",
  },
  "expressive-player": {
    title: "player",
    description:
      "Continuous slide and theremin X/Y performance surface with scale snapping, cross-destination glide, multi-touch, QWERTY keyboard play, destination routing (synth, rmix-BAE, or OSC), and a live hostAudio oscilloscope.",
  },
  "clip-sequencer": {
    title: "clips",
    description:
      "Quantized Live-Loops clip grid with track rows routed to synth, rmix-BAE, or OSC, 4 scene launch columns, inline 8/16-step pattern editor, and 24 PPQ tempo-clock sync with stop watchdog.",
  },
  "signal-patchbay": {
    title: "signals",
    description:
      "Live modular audio and signal routing patch bay showing players, clocks, sound makers, audio buses, and brane modulation routes with instant rewiring.",
  },
};

export function getPanelMeta(componentKey: string): PanelMeta | undefined {
  return PANEL_META[componentKey];
}

export function registerPanelMeta(id: string, meta: PanelMeta): void {
  PANEL_META[id] = meta;
}

/**
 * Resolve a panel id (exact or cloned `${key}-${suffix}`) to its canonical
 * component key across `PANEL_META` (plus any optional extra keys such as
 * chrome accent/glyph maps), preferring exact match then longest prefix.
 */
export function resolvePanelMetaKey(id: string, extraKeys?: Iterable<string>): string | undefined {
  if (Object.keys(PANEL_META).includes(id)) return id;
  const extras = extraKeys ? [...extraKeys] : [];
  if (extras.includes(id)) return id;
  let best: string | undefined;
  for (const key of Object.keys(PANEL_META)) {
    if (id.startsWith(`${key}-`) && (!best || key.length > best.length)) {
      best = key;
    }
  }
  for (const key of extras) {
    if (id.startsWith(`${key}-`) && (!best || key.length > best.length)) {
      best = key;
    }
  }
  return best;
}

export function formatTabHoverText(opts: {
  componentTitle: string;
  bundleTitle?: string;
  description?: string;
}): string {
  const componentTitle = opts.componentTitle.trim();
  const bundleTitle = opts.bundleTitle?.trim();
  const description = opts.description?.trim();
  const head = bundleTitle ? `${componentTitle} showing ${bundleTitle}` : componentTitle;
  return description ? `${head} — ${description}` : head;
}
