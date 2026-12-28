import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  DockviewReact,
  themeGithubDark,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanel,
} from "dockview-react";
import { listen } from "@tauri-apps/api/event";
import ColoredTab, { resolveComponentKey } from "./ColoredTab";
import Watermark from "./Watermark";
import { LeftHeaderActions, RightHeaderActions, closeBackClosers } from "./HeaderActions";
import { buildTabContextMenuItems, extractDuplicateOptions } from "./chrome/tab-context-menu";
import { getDefaultBundleId } from "./bundle/bundle-bus";
import EditorPanel from "./panels/EditorPanel";
import LanWebview from "./panels/LanWebview";
import SettingsPanel from "./panels/settings/SettingsPanel";
import BundleDrawerPanel, { BundleDrawerContext } from "./panels/bundle-drawer/BundleDrawerPanel";
import { createBundleDrawerDriver } from "./bundle/drawer-driver";
import { openBundleFromSearch } from "./bundle/served-bundles";
import JsonTreePanel from "./panels/json-tree/JsonTreePanel";
import JsonCirclesPanel from "./panels/json-circles/JsonCirclesPanel";
import JsonGraphPanel from "./panels/json-graph/JsonGraphPanel";
import StatusBarPanel from "./panels/StatusBarPanel";
import BlankPanel from "./panels/BlankPanel";
import MenuPanel from "./panels/MenuPanel";
import { MenuContext, type MenuActions } from "./panels/menu-context";
import { stripTransientPanels } from "./persistence/strip-transient";
import { clearChromeSettings, loadDeckOptIn, saveDeckOptIn } from "./chrome-settings";
import { performResetAllSettings } from "./persistence/reset-settings";
import { DECK_QUERY, buildDeckLayout, reconcileLayouts } from "./persistence/deck";
import { exoPanel } from "./PanelRoot";
import {
  applyWorkspaceState,
  buildDefaultLayout,
  ensureStatusBar,
  migrateLayout,
  migrateSavedLayout,
  repairLayout,
  resetLayout,
  spawnPanelInstance,
} from "./persistence/default-layout";
import {
  createWorkspace,
  deleteWorkspace,
  getActiveWorkspace,
  isCompatible,
  isStatusBarEnabled,
  listWorkspaces,
  migrateToV8,
  normalizeTextSizePx,
  renameWorkspace,
  switchWorkspace,
  updateActiveWorkspaceLayout,
  type AppStateV8,
  type Preferences,
  type Workspace,
} from "./persistence/storage";
import {
  DOCUMENT_EDGE,
  DOCUMENT_EDGE_ID,
  DOCUMENT_PANEL_ID,
  ensureEdgeTabs,
  syncDocumentEdgeHeader,
  toggleEdgeTab,
  ensureDocumentEdge,
  isDocumentOpen,
  isPhoneWidth,
  openDocument,
  precreateEdgeGroups,
  setDocumentOpen,
  toggleDocument,
} from "./persistence/document-edge";
import { appStorage } from "./persistence/app-storage";
import { captureLiveLayout } from "./persistence/live-state";
import { createDebounce } from "./utils/debounce";
import { errorText, inTauri, saveTextFile } from "./utils/file-io";
import { DEFAULT_PRESET_ID, isWebRuntime, presets } from "./persistence/presets";
import { parseWorkspaceDocument, serializeWorkspaceDocument } from "./persistence/workspace-file";
import {
  defaultSoundNodeTitle,
  isSoundNodeKind,
  registerDockviewSoundNode,
  removeDockviewSoundNode,
  syncDockviewSoundNodes,
  type SoundNodeDescriptor,
} from "./audio/signal-registry";
import "./App.css";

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

// Persistence backend for this runtime: the Tauri store in the desktop app,
// localStorage in a browser tab (where the Tauri store doesn't exist and
// every reload used to fall back to the default layout).
const storage = appStorage;

/** Deck is opt-in: a phone shows the grid unless "One pane at a time" is on. */
function wantsDeck(): boolean {
  return isPhoneWidth() && loadDeckOptIn();
}

/** The layout to show for a workspace in deck mode: its saved deck
 *  reconciled with the grid (panels added/removed on desktop follow), or a
 *  fresh deck built from the grid. */
function deckLayoutFor(ws: Workspace) {
  return ws.mobileLayout
    ? reconcileLayouts(ws.mobileLayout, ws.layout)
    : buildDeckLayout(ws.layout);
}

export default function App() {
  // Initial-load gate. `undefined` = loading; null = no saved state; an
  // AppStateV8 = restored from disk or initialized with default workspace.
  const [appState, setAppState] = useState<AppStateV8 | null | undefined>(undefined);
  const appStateRef = useRef<AppStateV8 | null>(null);

  useEffect(() => {
    if (appState !== undefined) {
      appStateRef.current = appState;
    }
  }, [appState]);

  const mainApiRef = useRef<DockviewApi | null>(null);
  const bundleDrawerDriver = useRef(createBundleDrawerDriver(() => mainApiRef.current)).current;
  const [isStatusBarVisible, setIsStatusBarVisible] = useState(false);
  // Deck (phone) mode: single group of pills. Ref for handlers, state for render.
  const deckModeRef = useRef(false);
  const [deckMode, setDeckModeState] = useState(false);
  // Phone width (grid or deck) and the persisted deck opt-in.
  const [phone, setPhone] = useState(isPhoneWidth);
  const [deckOptIn, setDeckOptInState] = useState(loadDeckOptIn);
  const deckOptInRef = useRef(deckOptIn);
  // In deck mode the status bar is hidden until opened from the ⊞ menu.
  const deckStatusWantedRef = useRef(false);
  const collapsingRef = useRef(false);
  const mruRef = useRef<string[]>([]);
  // The ⊞ menu (add panel / workspaces) and settings are tabs in the
  // document edge (left), beside the bundles drawer; see ensureEdgeTabs.

  // Preferences state. Persisted in AppStateV8.preferences and synced to DOM /
  // chrome settings immediately on load and change.
  const prefsRef = useRef<Preferences>({});
  const resettingRef = useRef(false);

  function applyTextSizePreference(prefs: Preferences | undefined) {
    if (typeof document === "undefined") return;
    const px = normalizeTextSizePx(prefs?.textSizePx);
    document.documentElement.style.setProperty("--exo-font-size", `${px}px`);
  }

  function syncPreferencesOnLoad(prefs: Preferences | undefined) {
    const resolved = prefs ?? {};
    prefsRef.current = resolved;
    applyTextSizePreference(resolved);
    if (typeof resolved.onePaneAtATime === "boolean") {
      deckOptInRef.current = resolved.onePaneAtATime;
      setDeckOptInState(resolved.onePaneAtATime);
      saveDeckOptIn(resolved.onePaneAtATime);
    }
  }

  // Writes the screen's layout into the open workspace and saves it. Reads
  // the live api ref + current AppStateV8 each time; refs only, so the first
  // render's copy is always right.
  function commitLive(): AppStateV8 | null {
    if (resettingRef.current) return null;
    const next = captureLiveLayout(
      appStateRef.current,
      mainApiRef.current?.toJSON(),
      deckModeRef.current,
    );
    if (!next) return null;
    const withPrefs: AppStateV8 = { ...next, preferences: prefsRef.current };
    appStateRef.current = withPrefs;
    storage.save(withPrefs);
    return withPrefs;
  }

  // Single debounced save.
  const save = useRef(createDebounce(commitLive, 400)).current;

  const soundPanelDisposablesRef = useRef<Map<string, () => void>>(new Map());

  function toDockviewSoundNode(
    panel: IDockviewPanel,
    paramOverride?: Record<string, unknown>,
  ): SoundNodeDescriptor | null {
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
  }

  function attachDockviewSoundListener(panel: IDockviewPanel) {
    soundPanelDisposablesRef.current.get(panel.id)?.();
    soundPanelDisposablesRef.current.delete(panel.id);

    const initial = toDockviewSoundNode(panel);
    if (!initial) return;

    const apiAny = panel.api as unknown as {
      onDidParametersChange?: (fn: (p: Record<string, unknown>) => void) => {
        dispose: () => void;
      };
    };
    const dParams = apiAny.onDidParametersChange?.((patch) => {
      const updated = toDockviewSoundNode(panel, patch);
      if (updated) registerDockviewSoundNode(updated);
      save();
    });
    const dTitle = panel.api.onDidTitleChange?.(() => {
      const updated = toDockviewSoundNode(panel);
      if (updated) registerDockviewSoundNode(updated);
    });
    soundPanelDisposablesRef.current.set(panel.id, () => {
      dParams?.dispose();
      dTitle?.dispose();
    });
  }

  function syncDockviewSoundNodesFromApi(api: DockviewApi) {
    const liveIds = new Set(api.panels.map((p) => p.id));
    for (const [id, dispose] of [...soundPanelDisposablesRef.current.entries()]) {
      if (!liveIds.has(id)) {
        dispose();
        soundPanelDisposablesRef.current.delete(id);
      }
    }
    const nodes: SoundNodeDescriptor[] = [];
    for (const panel of api.panels) {
      attachDockviewSoundListener(panel);
      const node = toDockviewSoundNode(panel);
      if (node) nodes.push(node);
    }
    syncDockviewSoundNodes(nodes);
  }

  useEffect(() => {
    return () => {
      for (const dispose of soundPanelDisposablesRef.current.values()) {
        dispose();
      }
      soundPanelDisposablesRef.current.clear();
    };
  }, []);

  /** The saved state with the open workspace as it is on screen right now.
   *  Handlers that leave, copy or export the workspace build from this, not
   *  from `appState`, which is only the state as it was when last opened. */
  function liveState(): AppStateV8 | null {
    save.cancel();
    return commitLive() ?? appStateRef.current ?? appState ?? null;
  }

  // Flush pending save immediately on window unload or Tauri window close.
  useEffect(() => {
    const handleUnload = () => {
      save.flush();
    };
    window.addEventListener("beforeunload", handleUnload);

    let unlistenClose: (() => void) | undefined;
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => {
        getCurrentWindow()
          .onCloseRequested(() => {
            save.flush();
          })
          .then((unlisten) => {
            unlistenClose = unlisten;
          })
          .catch(() => {
            /* ignore window error */
          });
      })
      .catch(() => {
        /* off-Tauri context */
      });

    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      if (unlistenClose) unlistenClose();
    };
  }, [save]);

  // Initial load: inspect URL search params for ?workspace=<id> override
  useEffect(() => {
    storage.load().then((loaded) => {
      if (loaded) {
        syncPreferencesOnLoad(loaded.preferences);
        const searchParams = new URLSearchParams(window.location.search);
        const wsParam = searchParams.get("workspace");
        if (wsParam && loaded.workspaces?.[wsParam]) {
          setAppState({
            ...loaded,
            activeWorkspaceId: wsParam,
          });
          return;
        }
      } else {
        applyTextSizePreference({});
      }
      setAppState(loaded);
    });
  }, []);

  // Listen for raw JSON state applications from SettingsPanel or file imports
  useEffect(() => {
    const handleStateApplied = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && isCompatible(detail)) {
        const v8 = migrateToV8(detail);
        save.cancel(); // a pending save is of the state being replaced
        syncPreferencesOnLoad(v8.preferences);
        appStateRef.current = v8;
        setAppState(v8);
        const activeWs = getActiveWorkspace(v8);
        if (mainApiRef.current && activeWs) {
          applyWs(mainApiRef.current, activeWs, v8.version, v8.preferences);
        }
      }
    };
    window.addEventListener("exoskeleton:state-applied", handleStateApplied);
    return () => {
      window.removeEventListener("exoskeleton:state-applied", handleStateApplied);
    };
  }, []);

  function setDeckMode(on: boolean) {
    deckModeRef.current = on;
    setDeckModeState(on);
  }

  function removeStatusBar(api: DockviewApi) {
    const sb = api.getPanel("status-bar");
    if (sb) api.removePanel(sb);
    if (api.getEdgeGroup("bottom") && !api.getPanel("status-bar")) api.removeEdgeGroup("bottom");
    setIsStatusBarVisible(!!api.getPanel("status-bar"));
  }

  function hideStatusBarInDeck(api: DockviewApi) {
    if (deckStatusWantedRef.current) return;
    removeStatusBar(api);
  }

  /** Apply a workspace to the dock in whichever mode we are in. */
  function applyWs(
    api: DockviewApi,
    ws: Workspace,
    version: number,
    prefs: Preferences = prefsRef.current,
  ) {
    if (deckModeRef.current) {
      applyWorkspaceState(api, deckLayoutFor(ws), version);
      hideStatusBarInDeck(api);
    } else {
      applyWorkspaceState(api, ws.layout, version);
      if (isStatusBarEnabled(prefs)) {
        ensureStatusBarChrome(api);
      } else {
        removeStatusBar(api);
      }
    }
    syncDockviewSoundNodesFromApi(api);
  }

  /** The status bar is restored by fromJSON with a visible header; (re)hide it,
   *  or mount it if the saved grid lacked one. */
  function ensureStatusBarChrome(api: DockviewApi) {
    ensureStatusBar(api);
    setIsStatusBarVisible(!!api.getPanel("status-bar"));
  }

  /** Width crossed the threshold: swap grid <-> deck, never flattening the grid. */
  function swapMode(toDeck: boolean) {
    const api = mainApiRef.current;
    if (!api || deckModeRef.current === toDeck) return;
    save.flush(); // writes the outgoing mode's slot
    const cur = appStateRef.current;
    if (!cur) return;
    const ws = getActiveWorkspace(cur);
    if (toDeck) {
      setDeckMode(true);
      const deck = deckLayoutFor(ws);
      applyWorkspaceState(api, deck, cur.version);
      hideStatusBarInDeck(api);
    } else {
      const deck = stripTransientPanels(api.toJSON());
      const withDeck = updateActiveWorkspaceLayout(cur, deck, "mobileLayout");
      const grid = reconcileLayouts(ws.layout, deck);
      const next = updateActiveWorkspaceLayout(withDeck, grid, "layout");
      appStateRef.current = next;
      setAppState(next);
      setDeckMode(false);
      applyWorkspaceState(api, grid, next.version);
      if (isStatusBarEnabled(prefsRef.current)) {
        ensureStatusBarChrome(api);
      } else {
        removeStatusBar(api);
      }
    }
    syncDockviewSoundNodesFromApi(api);
  }

  /** Deck keeps exactly one main group: anything that opened a second group
   *  (registry positions, drops) is folded back into it. */
  function collapseDeck(api: DockviewApi) {
    if (collapsingRef.current) return;
    const mains = api.groups.filter((g) => g.api.location.type === "grid");
    if (mains.length <= 1) return;
    collapsingRef.current = true;
    queueMicrotask(() => {
      try {
        const active = api.activePanel;
        const live = api.groups.filter((g) => g.api.location.type === "grid");
        const target = live.find((g) => g.panels.length > 0 && g === active?.group) ?? live[0];
        for (const g of live) {
          if (g === target) continue;
          for (const p of [...g.panels]) p.api.moveTo({ group: target, position: "center" });
        }
        active?.api.setActive();
      } catch (e) {
        console.warn("[exoskeleton] collapseDeck failed:", e);
      } finally {
        collapsingRef.current = false;
      }
    });
  }

  // Width threshold: swap between grid and deck as the viewport crosses it.
  useEffect(() => {
    if (!isWebRuntime() || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(DECK_QUERY);
    const onChange = () => {
      setPhone(mq.matches);
      swapMode(mq.matches && deckOptInRef.current);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Back absorption (deck, web only): the phone's back gesture dismisses
  // transient UI, then steps back through recently used panes. It never
  // leaves the page: the sentinel entry is re-pushed after every pop.
  useEffect(() => {
    if (!phone || !isWebRuntime()) return;
    const sentinel = { exo: "deck" };
    if ((history.state as { exo?: string } | null)?.exo !== "deck") {
      history.pushState(sentinel, "");
    }
    const onPop = () => {
      const api = mainApiRef.current;
      if (api) {
        if (closeBackClosers()) {
          /* ≡ menu dismissed */
        } else if (isDocumentOpen(api)) {
          setDocumentOpen(api, false, true); // the document sheet closes before anything else
        } else if (api.hasMaximizedGroup()) {
          api.exitMaximizedGroup();
        } else {
          const mru = mruRef.current;
          mru.pop(); // current pane
          while (mru.length) {
            const prev = api.getPanel(mru[mru.length - 1]);
            if (prev) {
              prev.api.setActive();
              break;
            }
            mru.pop();
          }
        }
      }
      history.pushState(sentinel, "");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [phone]);

  function updatePreferences(patch: Partial<Preferences>) {
    const prev = prefsRef.current ?? {};
    const nextPrefs: Preferences = { ...prev, ...patch };
    if ("textSizePx" in patch && patch.textSizePx !== undefined) {
      nextPrefs.textSizePx = normalizeTextSizePx(patch.textSizePx);
    }
    prefsRef.current = nextPrefs;

    if ("textSizePx" in patch) {
      applyTextSizePreference(nextPrefs);
    }
    if ("onePaneAtATime" in patch && typeof patch.onePaneAtATime === "boolean") {
      const on = patch.onePaneAtATime;
      deckOptInRef.current = on;
      setDeckOptInState(on);
      saveDeckOptIn(on);
      swapMode(on && isPhoneWidth());
    }
    if ("statusBarVisible" in patch && typeof patch.statusBarVisible === "boolean") {
      const visible = patch.statusBarVisible;
      const api = mainApiRef.current;
      if (api) {
        if (visible) {
          deckStatusWantedRef.current = true;
          mountStatusBar(api);
        } else {
          deckStatusWantedRef.current = false;
          removeStatusBar(api);
        }
      }
    }

    const base = liveState() ?? appStateRef.current;
    if (base) {
      const nextState: AppStateV8 = { ...base, preferences: nextPrefs };
      appStateRef.current = nextState;
      setAppState(nextState);
      void storage.save(nextState);
    }
  }

  function toggleDeckOptIn() {
    updatePreferences({ onePaneAtATime: !deckOptInRef.current });
  }

  async function resetAllSettings() {
    await performResetAllSettings({
      cancelSave: () => {
        resettingRef.current = true;
        save.cancel();
      },
      clearLiveState: () => {
        appStateRef.current = null;
        prefsRef.current = {};
      },
      clearChromeSettings,
      storage,
      reload: () => window.location.reload(),
    });
  }

  function mountStatusBar(api: DockviewApi) {
    ensureStatusBar(api);
    setIsStatusBarVisible(!!api.getPanel("status-bar"));
  }

  // Cmd+B: the settings tab in the document edge (left). Open it, or
  // collapse the edge when settings is already showing.
  function toggleSettings() {
    const api = mainApiRef.current;
    if (!api) return;
    toggleEdgeTab(api, "settings", isPhoneWidth());
  }

  // Cmd+B / Ctrl+B is wired via a Tauri Menu accelerator on the Rust side
  // (see src-tauri/src/lib.rs setup()). Menu accelerators fire at the OS
  // level *before* keys reach any subview, so the shortcut works even when
  // focus is inside the webview iframe — a window.keydown listener never
  // sees those (events don't cross the iframe boundary, and cross-origin
  // pages block injection of our own listener).
  useEffect(() => {
    if (!inTauri()) return; // no native menu in a browser tab
    const unlistenP = listen("shortcut:toggle-settings", () => toggleSettings());
    return () => {
      void unlistenP.then((fn) => fn()).catch(() => {});
    };
  }, []);

  /** Cmd+J: expand/collapse the document (left edge). On a phone it is a sheet. */
  function toggleDocumentNow() {
    const api = mainApiRef.current;
    if (!api) return;
    toggleDocument(api, isPhoneWidth());
    save();
  }

  // Cmd+J / Ctrl+J. Tauri: native menu accelerator (same reason as Cmd+B
  // above). Browser: a window keydown listener.
  useEffect(() => {
    if (inTauri()) {
      const unlistenP = listen("shortcut:toggle-document", () => toggleDocumentNow());
      return () => {
        void unlistenP.then((fn) => fn()).catch(() => {});
      };
    }
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "j")
        return;
      e.preventDefault();
      toggleDocumentNow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function onMainReady(event: DockviewReadyEvent) {
    mainApiRef.current = event.api;
    const startInDeck = wantsDeck();
    const phoneNow = isPhoneWidth();
    setDeckMode(startInDeck);
    let loadedDeck = false;
    if (appState) {
      const activeWs = getActiveWorkspace(appState);
      // Restore preferences so the first auto-save round-trips them.
      syncPreferencesOnLoad(appState.preferences);
      try {
        const layout = migrateSavedLayout(
          startInDeck ? deckLayoutFor(activeWs) : activeWs.layout,
          appState.version,
          { phone: phoneNow },
        );
        // Make the edge groups first so they keep their options (Dockview
        // would otherwise create them from JSON with defaults).
        precreateEdgeGroups(event.api, layout, phoneNow);
        event.api.fromJSON(layout);
        loadedDeck = startInDeck;
        // Add any panels the user's saved state predates. No-op when the
        // saved version is already current. Without this, panels installed
        // after the user's last save would never appear unless they
        // cleared state — a real UX trap for library-panel installs.
        migrateLayout(event.api, appState.version);
      } catch (e) {
        console.warn("[exoskeleton] main fromJSON failed, falling back to defaults:", e);
        // fromJSON can partially apply before throwing; clear the wreckage
        // so buildDefaultLayout starts from a clean grid.
        event.api.clear();
        buildDefaultLayout(event.api);
      }
    } else {
      buildDefaultLayout(event.api);
      // First run (nothing saved yet): start a state so the debounced save
      // has something to write. Without this a first run never persisted,
      // which is every run in a fresh browser tab.
      // NOTE: `version` here is the AppStateV8 *shape* version (literal 8),
      // but migrateLayout reads the same field as the panel-registry schema
      // version (CURRENT_VERSION, now 11). The two were conflated before
      // this session; consequence: autoAdd panels re-add on every launch
      // even if closed. Tracked in SESSIONS.md, not fixed here.
      const freshPrefs: Preferences = loadDeckOptIn() ? { onePaneAtATime: true } : {};
      syncPreferencesOnLoad(freshPrefs);
      const fresh: AppStateV8 = {
        version: 8,
        activeWorkspaceId: "default",
        workspaces: {
          default: {
            id: "default",
            name: "Default Workspace",
            layout: stripTransientPanels(event.api.toJSON()),
            updatedAt: Date.now(),
          },
        },
        preferences: freshPrefs,
      };
      appStateRef.current = fresh;
      setAppState(fresh);
    }

    // Phone with only a grid on hand (first run, or the fallback above):
    // fold it into the deck; the grid stays in `layout` as the workspace's
    // desktop arrangement.
    if (startInDeck && !loadedDeck) {
      const grid = stripTransientPanels(event.api.toJSON());
      const cur = appStateRef.current;
      if (cur && !appState) {
        appStateRef.current = updateActiveWorkspaceLayout(cur, grid, "layout");
      }
      event.api.clear();
      event.api.fromJSON(buildDeckLayout(grid));
    }

    // The left edge always exists and always holds the document (collapsed
    // when the saved layout predates it). Open/closed + size are persisted
    // with the layout; a phone always starts collapsed.
    ensureDocumentEdge(event.api, { phone: phoneNow });
    ensureEdgeTabs(event.api);
    // Tabs on top while expanded, vertical strip while collapsed.
    syncDocumentEdgeHeader(event.api);
    event.api.getEdgeGroup(DOCUMENT_EDGE)?.onDidCollapsedChange(() => {
      syncDocumentEdgeHeader(event.api);
      save();
    });
    // Dragging the edge's sash resizes it without any Dockview layout event;
    // observe the group element so its size is saved with the workspace.
    const docEdgeEl = event.api.groups.find((g) => g.id === DOCUMENT_EDGE_ID)?.element;
    if (docEdgeEl && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => save()).observe(docEdgeEl);
    }

    // Rescue pathological saved layouts (panels absorbed into an edge
    // group, empty main grid). No-op when the layout is healthy; the
    // repaired arrangement is persisted by the next debounced save.
    repairLayout(event.api);
    syncDockviewSoundNodesFromApi(event.api);

    event.api.onDidAddPanel((panel) => {
      attachDockviewSoundListener(panel);
      const node = toDockviewSoundNode(panel);
      if (node) registerDockviewSoundNode(node);
    });
    event.api.onDidRemovePanel((panel) => {
      soundPanelDisposablesRef.current.get(panel.id)?.();
      soundPanelDisposablesRef.current.delete(panel.id);
      removeDockviewSoundNode(panel.id);
    });

    // Check if status bar is in the restored panel list and honored by preferences.
    const statusBarPanel = event.api.getPanel("status-bar");
    if (startInDeck) {
      hideStatusBarInDeck(event.api);
    } else if (!isStatusBarEnabled(prefsRef.current)) {
      removeStatusBar(event.api);
    } else if (!statusBarPanel) {
      mountStatusBar(event.api);
    } else {
      statusBarPanel.group.header.hidden = true;
      setIsStatusBarVisible(true);
    }

    // Optional URL deep-link: ?bundle=<slug-or-path>&view=<panel-id> opens the
    // requested bundle on the canonical bundle bus and focuses/spawns the view.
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
            const existing = event.api.getPanel(viewQuery);
            if (existing) {
              if (loaded) existing.api.updateParameters({ bundleId: loaded.id });
              existing.api.setActive();
            } else {
              spawnPanelInstance(
                event.api,
                viewQuery,
                loaded ? { bundleId: loaded.id } : undefined,
              );
            }
          }
        })();
      }
    }

    event.api.onDidLayoutChange(() => {
      const bottom = event.api.getEdgeGroup("bottom");
      if (bottom) {
        const group = event.api.groups.find((g) => g.id === bottom.id);
        if (group && group.panels.length === 0) {
          event.api.removeEdgeGroup("bottom");
        }
      }
      if (deckModeRef.current) {
        hideStatusBarInDeck(event.api);
        collapseDeck(event.api);
      }
      setIsStatusBarVisible(!!event.api.getPanel("status-bar"));
      save();
    });
    event.api.onDidActivePanelChange((e) => {
      const p = e.panel; // Dockview 8: event is { panel, origin }, not the panel
      if (
        isPhoneWidth() &&
        p &&
        p.id !== "menu" &&
        p.id !== "status-bar" &&
        p.id !== "settings" &&
        p.id !== DOCUMENT_PANEL_ID
      ) {
        const mru = mruRef.current;
        if (mru[mru.length - 1] !== p.id) {
          const i = mru.indexOf(p.id);
          if (i >= 0) mru.splice(i, 1);
          mru.push(p.id);
          if (mru.length > 20) mru.shift();
        }
      }
      save();
    });
  }

  // The menu is a tab in the document edge. "Closing" it after an action
  // only matters on a phone, where the edge is a sheet over the grid.
  function closeMenu() {
    const api = mainApiRef.current;
    if (api && isPhoneWidth() && isDocumentOpen(api)) setDocumentOpen(api, false, true);
  }

  function handleSwitchWorkspace(id: string) {
    if (!appState || id === appState.activeWorkspaceId) return;
    const live = liveState();
    if (!live) return;
    const next = switchWorkspace(live, id);
    appStateRef.current = next;
    storage.save(next);
    setAppState(next);
    const targetWs = next.workspaces[id];
    if (targetWs && mainApiRef.current) {
      applyWs(mainApiRef.current, targetWs, next.version);
    }
    closeMenu();
  }

  function handleCreateWorkspace() {
    if (!appState) return;
    const name = window.prompt("New Workspace Name:", "New Workspace");
    if (!name?.trim()) return;
    const live = liveState();
    if (!live) return;
    const { state: next, workspace: newWs } = createWorkspace(live, name);
    appStateRef.current = next;
    storage.save(next);
    setAppState(next);
    if (mainApiRef.current) {
      applyWs(mainApiRef.current, newWs, next.version);
    }
    closeMenu();
  }

  function handleRenameWorkspace() {
    if (!appState) return;
    const live = liveState();
    if (!live) return;
    const activeWs = getActiveWorkspace(live);
    const name = window.prompt("Rename Workspace:", activeWs.name);
    if (!name?.trim() || name.trim() === activeWs.name) return;
    const next = renameWorkspace(live, activeWs.id, name);
    appStateRef.current = next;
    storage.save(next); // a rename changes no layout, so nothing else would save it
    setAppState(next);
  }

  function handleDeleteWorkspace() {
    if (!appState) return;
    const live = liveState();
    if (!live) return;
    const activeWs = getActiveWorkspace(live);
    const all = listWorkspaces(live);
    if (all.length <= 1) {
      alert("Cannot delete the only remaining workspace.");
      return;
    }
    if (window.confirm(`Delete workspace "${activeWs.name}"?`)) {
      const next = deleteWorkspace(liveState() ?? live, activeWs.id);
      appStateRef.current = next;
      storage.save(next);
      setAppState(next);
      const nextActiveWs = getActiveWorkspace(next);
      if (nextActiveWs && mainApiRef.current) {
        applyWs(mainApiRef.current, nextActiveWs, next.version);
      }
    }
  }

  async function handleExportWorkspace() {
    if (!appState) return;
    const live = liveState();
    closeMenu();
    const activeWs = getActiveWorkspace(live ?? appState);
    const jsonStr = serializeWorkspaceDocument(activeWs);
    const safeName = activeWs.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    try {
      await saveTextFile(jsonStr, `${safeName || "workspace"}.exo.json`, [
        { name: "Exoskeleton workspace", extensions: ["json"] },
      ]);
    } catch (err) {
      alert(`Failed to export workspace: ${errorText(err)}`);
    }
  }

  function handleImportWorkspace() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.exo.json";
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const raw = event.target?.result as string;
          const importedWs = parseWorkspaceDocument(raw);
          if (!appState) return;
          const live = liveState();
          if (!live) return;
          const newId = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const workspaceToInsert = { ...importedWs, id: newId, updatedAt: Date.now() };
          const { state: next, workspace: created } = createWorkspace(
            live,
            workspaceToInsert.name,
            workspaceToInsert.layout,
            workspaceToInsert.mobileLayout,
          );
          appStateRef.current = next;
          storage.save(next);
          setAppState(next);
          if (mainApiRef.current) {
            applyWs(mainApiRef.current, created, next.version);
          }
        } catch (err) {
          alert(`Failed to import workspace: ${(err as Error).message}`);
        }
      };
      reader.readAsText(file);
    };
    input.click();
    closeMenu();
  }

  function handleOpenWorkspaceInNewWindow(workspaceId: string, e: React.MouseEvent) {
    e.stopPropagation();
    liveState();
    invoke("open_workspace_window", { workspaceId }).catch((err) => {
      console.error("[exoskeleton] failed to open workspace window:", err);
    });
    closeMenu();
  }

  if (appState === undefined) {
    return <div className="app-frame app-frame--loading" />;
  }

  const menuActions: MenuActions = {
    workspaces: appState ? listWorkspaces(appState) : [],
    activeWorkspaceId: appState?.activeWorkspaceId ?? "",
    isPanelOpen: (id) => !!mainApiRef.current?.getPanel(id),
    addPanel: (id) => {
      if (mainApiRef.current) {
        spawnPanelInstance(mainApiRef.current, id, {
          newGroup: !deckModeRef.current && !isPhoneWidth(),
        });
      }
      closeMenu();
    },
    switchWorkspace: handleSwitchWorkspace,
    createWorkspace: handleCreateWorkspace,
    renameWorkspace: handleRenameWorkspace,
    deleteWorkspace: handleDeleteWorkspace,
    openWorkspaceInNewWindow: (id) =>
      handleOpenWorkspaceInNewWindow(id, { stopPropagation() {} } as React.MouseEvent),
    exportWorkspace: handleExportWorkspace,
    importWorkspace: handleImportWorkspace,
    resetLayout: () => {
      const api = mainApiRef.current;
      if (!api) return;
      if (
        window.confirm(
          `Reset layout to default (${presets.find((p) => p.id === DEFAULT_PRESET_ID)?.name ?? "Blank Canvas"})? Any unsaved panel position changes will be cleared.`,
        )
      ) {
        resetLayout(api);
        syncDockviewSoundNodesFromApi(api);
        if (deckModeRef.current && appStateRef.current) {
          // The preset is a grid: it becomes the desktop layout, and the
          // deck is rebuilt from it.
          const grid = stripTransientPanels(api.toJSON());
          const reset = updateActiveWorkspaceLayout(appStateRef.current, grid, "layout");
          const ws = getActiveWorkspace(reset);
          const clean: AppStateV8 = {
            ...reset,
            workspaces: { ...reset.workspaces, [ws.id]: { ...ws } },
          };
          delete clean.workspaces[ws.id].mobileLayout;
          appStateRef.current = clean;
          setAppState(clean);
          applyWs(api, clean.workspaces[ws.id], clean.version);
        } else if (isStatusBarEnabled(prefsRef.current)) {
          ensureStatusBarChrome(api);
        } else {
          removeStatusBar(api);
        }
        closeMenu();
      }
    },
    closeMenu,
    deckMode,
    phone,
    deckOptIn,
    toggleDeck: () => {
      toggleDeckOptIn();
      closeMenu();
    },
    statusBarVisible: isStatusBarVisible,
    toggleStatusBar: () => {
      const api = mainApiRef.current;
      if (!api) return;
      if (api.getPanel("status-bar")) {
        deckStatusWantedRef.current = false;
        hideStatusBarInDeck(api);
      } else {
        deckStatusWantedRef.current = true;
        mountStatusBar(api);
      }
      closeMenu();
    },
    toggleSettings: () => {
      toggleSettings();
    },
    isDocumentOpen: () => !!mainApiRef.current && isDocumentOpen(mainApiRef.current),
    toggleDocument: () => {
      const api = mainApiRef.current;
      if (!api) return;
      openDocument(api, isPhoneWidth());
      save();
    },
    preferences: appState?.preferences ?? prefsRef.current,
    updatePreferences,
    resetAllSettings,
  };

  function duplicatePanelFromMenu(api: DockviewApi, panel: IDockviewPanel) {
    const dup = extractDuplicateOptions(panel, {
      bundleDrawerDriver,
      resolveComponentKey,
    });
    if (dup.componentId === "blank") {
      const id = `blank-${Math.random().toString(36).slice(2, 6)}`;
      api.addPanel({
        id,
        component: "blank",
        title: "new",
        position: { referencePanel: panel.id, direction: "right" },
      });
      return;
    }
    spawnPanelInstance(api, dup.componentId, {
      ...(dup.bundleId !== undefined ? { bundleId: dup.bundleId } : {}),
      params: dup.params,
      newGroup: true,
    });
  }

  return (
    <MenuContext.Provider value={menuActions}>
      <BundleDrawerContext.Provider value={bundleDrawerDriver}>
        <div className={`app-frame${deckMode ? " exo-deck" : ""}${phone ? " exo-phone" : ""}`}>
          <DockviewReact
            components={components}
            theme={themeGithubDark}
            // — chrome slots: see ColoredTab.tsx, Watermark.tsx, HeaderActions.tsx —
            defaultTabComponent={ColoredTab}
            leftHeaderActionsComponent={LeftHeaderActions}
            watermarkComponent={Watermark}
            rightHeaderActionsComponent={RightHeaderActions}
            floatingGroupBounds="boundedWithinViewport"
            popoutUrl="/popout.html"
            getTabContextMenuItems={(params) =>
              buildTabContextMenuItems(params, {
                bundleDrawerDriver,
                duplicatePanel: (panel) => duplicatePanelFromMenu(params.api, panel),
                resolveComponentKey,
                getDefaultBundleId,
              })
            }
            onReady={onMainReady}
          />
          {!isStatusBarVisible && !deckMode && mainApiRef.current && (
            <button
              type="button"
              className="status-bar-summoner-btn"
              onClick={() => updatePreferences({ statusBarVisible: true })}
              title="Summon Astromech Status Bar"
            >
              ⌬
            </button>
          )}
        </div>
      </BundleDrawerContext.Provider>
    </MenuContext.Provider>
  );
}
