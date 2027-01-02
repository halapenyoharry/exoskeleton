import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import type { DockviewApi, IDockviewPanel } from "dockview-react";
import { resolveComponentKey } from "./ColoredTab";
import EditorPanel from "./panels/EditorPanel";
import LanWebview from "./panels/LanWebview";
import SettingsPanel from "./panels/settings/SettingsPanel";
import BundleDrawerPanel from "./panels/bundle-drawer/BundleDrawerPanel";
import { createBundleDrawerDriver } from "./bundle/drawer-driver";
import { openBundleFromSearch } from "./bundle/served-bundles";
import { ensureInitialBundle } from "./bundle/sample-bundles";
import JsonTreePanel from "./panels/json-tree/JsonTreePanel";
import JsonCirclesPanel from "./panels/json-circles/JsonCirclesPanel";
import JsonGraphPanel from "./panels/json-graph/JsonGraphPanel";
import StatusBarPanel from "./panels/StatusBarPanel";
import BlankPanel from "./panels/BlankPanel";
import MenuPanel from "./panels/MenuPanel";
import { exoPanel } from "./PanelRoot";
import { registerPanelMenu } from "./panel-menu";
import { panelRegistry, spawnPanelInstance } from "./persistence/default-layout";
import {
  DEFAULT_PRESET_ID,
  WEB_DEFAULT_PRESET_ID,
  presets,
  shouldSeedPresetDocument,
} from "./persistence/presets";
import {
  defaultSoundNodeTitle,
  isSoundNodeKind,
  registerDockviewSoundNode,
  removeDockviewSoundNode,
  syncDockviewSoundNodes,
  type SoundNodeDescriptor,
} from "./audio/signal-registry";
import { ExoskeletonShell, type ShellLifecycleHelpers } from "./shell";
import editorManifest from "./panels/editor.manifest";
import webviewManifest from "./panels/webview.manifest";
import dyadicManifest from "./panels/json-dyadic/manifest";
import "./chrome/panes";
import "./App.css";

// Register manifests whose declared `menu` shows in the ≡ menu.
for (const m of [editorManifest, webviewManifest, dyadicManifest]) {
  registerPanelMenu(m.id, m.menu);
}

// Lazy-loaded heavy visualization panels for optimal initial startup performance
const JsonCytoscapePanel = lazy(() => import("./panels/json-cytoscape/JsonCytoscapePanel"));
const JsonGraph3DPanel = lazy(() => import("./panels/json-graph3d/JsonGraph3DPanel"));
const JsonGraph3DInspectPanel = lazy(
  () => import("./panels/json-graph3d-inspect/JsonGraph3DInspectPanel"),
);
const JsonDyadicPanel = lazy(() => import("./panels/json-dyadic/JsonDyadicPanel"));
const JsonMassPanel = lazy(() => import("./panels/json-mass/JsonMassPanel"));
const JsonAttentionPanel = lazy(() => import("./panels/json-attention/JsonAttentionPanel"));
const ScopePanel = lazy(() => import("./panels/scope/ScopePanel"));
const TopologyExtractPanel = lazy(() => import("./panels/topology-extract/TopologyExtractPanel"));
const ProceduralControlPanel = lazy(() => import("./panels/procedural-visuals-suite/ControlPanel"));
const BouncingBallsPanel = lazy(
  () => import("./panels/procedural-visuals-suite/BouncingBallsPanel"),
);
const FountainPanel = lazy(() => import("./panels/procedural-visuals-suite/FountainPanel"));
const RecursiveSubdivisionPanel = lazy(
  () => import("./panels/procedural-visuals-suite/RecursiveSubdivisionPanel"),
);
const ManifoldPanel = lazy(() => import("./panels/procedural-visuals-suite/ManifoldPanel"));
const ProceduralImagePanel = lazy(() => import("./panels/procedural-image/ProceduralImagePanel"));
const JsonContainmentPanel = lazy(() => import("./panels/json-containment/JsonContainmentPanel"));
const JsonCosmosPanel = lazy(() => import("./panels/json-cosmos/JsonCosmosPanel"));
const TextualGraphPanel = lazy(() => import("./panels/textual-graph/TextualGraphPanel"));
const PipelineGraphPanel = lazy(() => import("./panels/pipeline-graph/PipelineGraphPanel"));
const TerminalPanel = lazy(() => import("./panels/TerminalPanel"));
const TempoClockPanel = lazy(() => import("./panels/tempo-clock/TempoClockPanel"));
const PianoPanel = lazy(() => import("./panels/piano/PianoPanel"));
const TextViewerPanel = lazy(() => import("./panels/text-viewer/TextViewerPanel"));
const RmixBaePanel = lazy(() => import("./panels/rmix-bae/RmixBaePanel"));
const WheelzPanel = lazy(() => import("./panels/wheelz/WheelzPanel"));
const SynthPanel = lazy(() => import("./panels/synth/SynthPanel"));
const InstrumentPanel = lazy(() => import("./panels/instrument/InstrumentPanel"));
const ExpressivePlayerPanel = lazy(
  () => import("./panels/expressive-player/ExpressivePlayerPanel"),
);
const ClipSequencerPanel = lazy(() => import("./panels/clip-sequencer/ClipSequencerPanel"));
const SignalPatchbayPanel = lazy(() => import("./panels/signal-patchbay/SignalPatchbayPanel"));
const MinimalShellDemo = lazy(() => import("./shell/MinimalShellDemo"));

function lazyPanel(Component: React.ComponentType<any>, accent: string) {
  const Wrapped = exoPanel(Component, accent);
  return function LazyWrapper(props: any) {
    return (
      <Suspense fallback={<div className="panel-loading-fallback" />}>
        <Wrapped {...props} />
      </Suspense>
    );
  };
}

// SCHEMA — what panels exist and which React components fill them.
// Each entry is wrapped with `exoPanel(Component, accent)` or `lazyPanel` so the host
// (not the panel) owns positioning and the accent stripe.
const components = {
  blank: exoPanel(BlankPanel, "var(--accent-settings)"),
  menu: exoPanel(MenuPanel, "var(--accent-settings)"),
  editor: exoPanel(EditorPanel, "var(--accent-editor)"),
  terminal: lazyPanel(TerminalPanel, "var(--accent-terminal)"),
  webview: exoPanel(LanWebview, "var(--accent-webview)"),
  "tempo-clock": lazyPanel(TempoClockPanel, "var(--accent-tempo-clock)"),
  settings: exoPanel(SettingsPanel, "var(--accent-settings)"),
  piano: lazyPanel(PianoPanel, "var(--accent-piano)"),
  scope: lazyPanel(ScopePanel, "var(--accent-scope)"),
  "bundle-drawer": exoPanel(BundleDrawerPanel, "var(--accent-bundle-drawer)"),
  "json-tree": exoPanel(JsonTreePanel, "var(--accent-json-tree)"),
  "json-circles": exoPanel(JsonCirclesPanel, "var(--accent-json-circles)"),
  "json-mass": lazyPanel(JsonMassPanel, "var(--accent-json-mass)"),
  "json-cytoscape": lazyPanel(JsonCytoscapePanel, "var(--accent-json-cytoscape)"),
  "json-graph": exoPanel(JsonGraphPanel, "var(--accent-json-graph)"),
  "json-graph3d": lazyPanel(JsonGraph3DPanel, "var(--accent-json-graph3d)"),
  "json-graph3d-inspect": lazyPanel(JsonGraph3DInspectPanel, "var(--accent-json-graph3d-inspect)"),
  "json-dyadic": lazyPanel(JsonDyadicPanel, "var(--accent-json-dyadic)"),
  "text-viewer": lazyPanel(TextViewerPanel, "var(--accent-editor)"),
  "topology-extract": lazyPanel(TopologyExtractPanel, "var(--accent-topology-extract)"),
  "procedural-visuals-control": lazyPanel(
    ProceduralControlPanel,
    "var(--accent-procedural-control)",
  ),
  "procedural-visuals-balls": lazyPanel(BouncingBallsPanel, "var(--accent-procedural-balls)"),
  "procedural-visuals-fountain": lazyPanel(FountainPanel, "var(--accent-procedural-fountain)"),
  "procedural-visuals-recursive": lazyPanel(
    RecursiveSubdivisionPanel,
    "var(--accent-procedural-recursive)",
  ),
  "procedural-visuals-manifold": lazyPanel(ManifoldPanel, "var(--accent-procedural-manifold)"),
  "json-attention": lazyPanel(JsonAttentionPanel, "var(--accent-json-attention)"),
  "json-cosmos": lazyPanel(JsonCosmosPanel, "var(--accent-json-cosmos)"),
  "procedural-image": lazyPanel(ProceduralImagePanel, "var(--accent-procedural-image)"),
  "json-containment": lazyPanel(JsonContainmentPanel, "var(--accent-json-containment)"),
  // Registered raw (no exoPanel wrapper) on purpose: the status bar owns
  // its full-width chrome and doesn't take the accent-stripe convention.
  "status-bar-panel": StatusBarPanel,
  "textual-graph": lazyPanel(TextualGraphPanel, "var(--accent-textual-graph)"),
  "pipeline-graph": lazyPanel(PipelineGraphPanel, "var(--accent-pipeline-graph)"),
  "rmix-bae": lazyPanel(RmixBaePanel, "var(--accent-rmix-bae)"),
  wheelz: lazyPanel(WheelzPanel, "var(--accent-wheelz)"),
  synth: lazyPanel(SynthPanel, "var(--accent-synth)"),
  instrument: lazyPanel(InstrumentPanel, "var(--accent-instrument)"),
  "expressive-player": lazyPanel(ExpressivePlayerPanel, "var(--accent-expressive-player)"),
  "clip-sequencer": lazyPanel(ClipSequencerPanel, "var(--accent-clip-sequencer)"),
  "signal-patchbay": lazyPanel(SignalPatchbayPanel, "var(--accent-signal-patchbay)"),
};

function isMinimalShellDemo(): boolean {
  return (
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("exoShellDemo") === "minimal"
  );
}

const APP_INFO = {
  name: "exoskeleton",
  version: "2.0.0-beta",
  repoUrl: "https://github.com/halapenyoharry/exoskeleton",
  license: "AGPL-3.0-or-later",
  menuTabTitle: "Exo-skeleton",
};

export default function App() {
  const mainApiRef = useRef<DockviewApi | null>(null);
  const bundleDrawerDriver = useRef(createBundleDrawerDriver(() => mainApiRef.current)).current;
  const soundPanelDisposablesRef = useRef<Map<string, () => void>>(new Map());

  const toDockviewSoundNode = useCallback(
    (
      panel: IDockviewPanel,
      save: () => void,
      paramOverride?: Record<string, unknown>,
    ): SoundNodeDescriptor | null => {
      const rawComp =
        (panel.view as { contentComponent?: string } | undefined)?.contentComponent ?? panel.id;
      const key = resolveComponentKey(rawComp) ?? resolveComponentKey(panel.id);
      if (!isSoundNodeKind(key)) return null;
      const mergedParams: Record<string, unknown> = {
        ...(panel.params && typeof panel.params === "object" ? panel.params : {}),
        ...(paramOverride && typeof paramOverride === "object" ? paramOverride : {}),
      };
      return {
        panelId: panel.id,
        kind: key,
        title: panel.title || defaultSoundNodeTitle(key),
        params: mergedParams,
        updateParams: (patch) => {
          panel.api.updateParameters(patch);
          save();
        },
      };
    },
    [],
  );

  const attachDockviewSoundListener = useCallback(
    (panel: IDockviewPanel, save: () => void) => {
      soundPanelDisposablesRef.current.get(panel.id)?.();
      soundPanelDisposablesRef.current.delete(panel.id);

      const initial = toDockviewSoundNode(panel, save);
      if (!initial) return;

      const apiAny = panel.api as unknown as {
        onDidParametersChange?: (fn: (p: Record<string, unknown>) => void) => {
          dispose: () => void;
        };
      };
      const dParams = apiAny.onDidParametersChange?.((patch) => {
        const updated = toDockviewSoundNode(panel, save, patch);
        if (updated) registerDockviewSoundNode(updated);
        save();
      });
      const dTitle = panel.api.onDidTitleChange?.(() => {
        const updated = toDockviewSoundNode(panel, save);
        if (updated) registerDockviewSoundNode(updated);
      });
      soundPanelDisposablesRef.current.set(panel.id, () => {
        dParams?.dispose();
        dTitle?.dispose();
      });
    },
    [toDockviewSoundNode],
  );

  const syncDockviewSoundNodesFromApi = useCallback(
    (api: DockviewApi, save: () => void) => {
      const liveIds = new Set(api.panels.map((p) => p.id));
      for (const [id, dispose] of [...soundPanelDisposablesRef.current.entries()]) {
        if (!liveIds.has(id)) {
          dispose();
          soundPanelDisposablesRef.current.delete(id);
        }
      }
      const nodes: SoundNodeDescriptor[] = [];
      for (const panel of api.panels) {
        attachDockviewSoundListener(panel, save);
        const node = toDockviewSoundNode(panel, save);
        if (node) nodes.push(node);
      }
      syncDockviewSoundNodes(nodes);
    },
    [attachDockviewSoundListener, toDockviewSoundNode],
  );

  useEffect(() => {
    return () => {
      for (const dispose of soundPanelDisposablesRef.current.values()) {
        dispose();
      }
      soundPanelDisposablesRef.current.clear();
    };
  }, []);

  const handleSeedPreset = useCallback((presetId: string) => {
    if (typeof window === "undefined") return;
    if (!shouldSeedPresetDocument(presetId)) return;
    void ensureInitialBundle().catch((e) => {
      console.warn("[exoskeleton] could not seed the preset bundle:", e);
    });
  }, []);

  const handleApiReady = useCallback(
    (api: DockviewApi, { save }: ShellLifecycleHelpers) => {
      mainApiRef.current = api;
      syncDockviewSoundNodesFromApi(api, save);

      const dAdd = api.onDidAddPanel((panel) => {
        attachDockviewSoundListener(panel, save);
        const node = toDockviewSoundNode(panel, save);
        if (node) registerDockviewSoundNode(node);
      });
      const dRemove = api.onDidRemovePanel((panel) => {
        soundPanelDisposablesRef.current.get(panel.id)?.();
        soundPanelDisposablesRef.current.delete(panel.id);
        removeDockviewSoundNode(panel.id);
      });

      // Optional URL deep-link: ?bundle=<slug-or-path>&view=<panel-id>
      if (typeof window !== "undefined" && window.location.search) {
        const searchParams = new URLSearchParams(window.location.search);
        const bundleQuery = searchParams.get("bundle");
        const viewQuery = searchParams.get("view")?.trim();
        if (bundleQuery || viewQuery) {
          void (async () => {
            const loaded = bundleQuery
              ? await openBundleFromSearch(window.location.search).catch((err) => {
                  console.warn("[exoskeleton] ?bundle= could not be loaded:", err);
                  return null;
                })
              : null;
            if (viewQuery && viewQuery in components) {
              const existing = api.getPanel(viewQuery);
              if (existing) {
                if (loaded) existing.api.updateParameters({ bundleId: loaded.id });
                existing.api.setActive();
              } else {
                spawnPanelInstance(api, viewQuery, loaded ? { bundleId: loaded.id } : undefined);
              }
            }
          })();
        }
      }

      return () => {
        dAdd.dispose();
        dRemove.dispose();
      };
    },
    [attachDockviewSoundListener, syncDockviewSoundNodesFromApi, toDockviewSoundNode],
  );

  const handleWorkspaceApplied = useCallback(
    (api: DockviewApi, { save }: ShellLifecycleHelpers) => {
      syncDockviewSoundNodesFromApi(api, save);
    },
    [syncDockviewSoundNodesFromApi],
  );

  if (isMinimalShellDemo()) {
    return (
      <Suspense fallback={<div className="app-frame app-frame--loading" />}>
        <MinimalShellDemo />
      </Suspense>
    );
  }

  return (
    <ExoskeletonShell
      components={components}
      registry={panelRegistry}
      presets={presets}
      defaultPresetId={DEFAULT_PRESET_ID}
      webDefaultPresetId={WEB_DEFAULT_PRESET_ID}
      appInfo={APP_INFO}
      bundleDrawerDriver={bundleDrawerDriver}
      onSeedPreset={handleSeedPreset}
      onApiReady={handleApiReady}
      onWorkspaceApplied={handleWorkspaceApplied}
    />
  );
}
