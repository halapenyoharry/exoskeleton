import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FunctionComponent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  DockviewReact,
  themeGithubDark,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanel,
  type IDockviewPanelProps,
} from "dockview-react";
import ColoredTab, { registerPanelChrome, resolveComponentKey } from "../ColoredTab";
import Watermark from "../Watermark";
import { LeftHeaderActions, RightHeaderActions, closeBackClosers } from "../HeaderActions";
import { buildTabContextMenuItems, extractDuplicateOptions } from "../chrome/tab-context-menu";
import { registerPanes } from "../chrome/panes-registry";
import { getDefaultBundleId } from "../bundle/bundle-bus";
import { BundleDrawerContext } from "../panels/bundle-drawer/context";
import type { BundleDrawerDriver } from "../panels/bundle-drawer/types";
import BlankPanel from "../panels/BlankPanel";
import MenuPanel from "../panels/MenuPanel";
import SettingsPanel from "../panels/settings/SettingsPanel";
import { MenuContext, type MenuActions } from "../panels/menu-context";
import { registerPanelMenu } from "../panel-menu";
import { registerPanelMeta } from "../panel-meta";
import { stripTransientPanels } from "../persistence/strip-transient";
import { clearChromeSettings, loadDeckOptIn, saveDeckOptIn } from "../chrome-settings";
import { performResetAllSettings } from "../persistence/reset-settings";
import { DECK_QUERY, buildDeckLayout, reconcileLayouts } from "../persistence/deck";
import { exoPanel } from "../PanelRoot";
import {
  applyWorkspaceState,
  buildDefaultLayout,
  ensureStatusBar,
  migrateLayout,
  migrateSavedLayout,
  repairLayout,
  resetLayout,
  spawnPanelInstance,
} from "../persistence/layout-engine";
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
  type Storage,
  type Workspace,
} from "../persistence/storage";
import {
  DOCUMENT_EDGE,
  DOCUMENT_EDGE_ID,
  ensureDocumentEdge,
  ensureEdgeTabs,
  isDocumentOpen,
  isPhoneWidth,
  openDocument,
  precreateEdgeGroups,
  setDocumentOpen,
  syncDocumentEdgeHeader,
  toggleDocument,
  toggleEdgeTab,
} from "../persistence/document-edge";
import { appStorage } from "../persistence/app-storage";
import { createWebStorage } from "../persistence/web-storage";
import { captureLiveLayout } from "../persistence/live-state";
import { createDebounce } from "../utils/debounce";
import { errorText, inTauri, saveTextFile } from "../utils/file-io";
import { isWebRuntime, type LayoutPreset } from "../persistence/presets";
import { isSameOriginPath, upsertImportedWorkspace } from "../persistence/import-workspace";
import { markSharedWebviewPending } from "../persistence/share-context";
import { compactWithRegisteredCompactor, flushSharePreparers } from "../persistence/share-flush";
import {
  buildSinglePanelWorkspace,
  decodeShareLink,
  encodeShareLink,
  findPrivateDependencies,
  insertNewWorkspace,
  isShareHash,
  SHARE_LINK_WARN_LENGTH,
  type PrivateDependencyWarning,
} from "../persistence/share-link";
import { getPanelControlsState, subscribePanesVisibility } from "../panes-visibility";
import { copyTextToClipboard } from "../chrome/tab-context-menu";
import { parseWorkspaceDocument, serializeWorkspaceDocument } from "../persistence/workspace-file";
import {
  ShellConfigContext,
  type RegistryEntry,
  type ShellAppInfo,
  type ShellDocumentTabConfig,
  type ShellPanelDefinition,
  type ShellRuntimeConfig,
} from "./shell-config";

export interface ShellLifecycleHelpers {
  save: () => void;
}

export interface ExoskeletonShellProps {
  /** Declarative panel definitions (for downstream apps mounting their own panels). */
  panels?: ShellPanelDefinition[];
  /** Explicit Dockview component map (used by full Exoskeleton or advanced hosts). */
  components?: Record<string, ComponentType<any>>;
  /** Explicit registry entries (paired with `components`). */
  registry?: RegistryEntry[];
  /** Workspace layout presets. */
  presets?: LayoutPreset[];
  defaultPresetId?: string;
  webDefaultPresetId?: string;
  /** Left-edge primary tab config, or `null` to show only Settings and Menu. */
  documentTab?: ShellDocumentTabConfig | null;
  /** Component key for the bottom status bar, or `null` to omit the status bar. */
  statusBarComponent?: string | null;
  /** Branding/about strings shown in the Menu panel and left edge tab. */
  appInfo?: Partial<ShellAppInfo>;
  /** Custom storage backend override. */
  storage?: Storage;
  /** Web localStorage key override (ignored when `storage` is passed). */
  storageKey?: string;
  /** Optional bundle drawer driver (for hosts using the canonical bundle bus). */
  bundleDrawerDriver?: BundleDrawerDriver | null;
  /** Optional callback fired after a preset is applied. */
  onSeedPreset?: (presetId: string) => void;
  /** Optional hook called once Dockview is ready; may return a cleanup callback. */
  onApiReady?: (api: DockviewApi, helpers: ShellLifecycleHelpers) => void | (() => void);
  /** Optional hook called whenever a workspace or preset layout is re-applied. */
  onWorkspaceApplied?: (api: DockviewApi, helpers: ShellLifecycleHelpers) => void;
}

function wrapLazy(Component: ComponentType<any>, accent?: string, raw?: boolean) {
  const Wrapped = raw ? Component : exoPanel(Component, accent);
  return function ShellLazyWrapper(props: any) {
    return (
      <Suspense fallback={<div className="panel-loading-fallback" />}>
        <Wrapped {...props} />
      </Suspense>
    );
  };
}

function buildPanelsArtifacts(panels: ShellPanelDefinition[]): {
  components: Record<string, ComponentType<any>>;
  registry: RegistryEntry[];
} {
  const components: Record<string, ComponentType<any>> = {};
  const registry: RegistryEntry[] = [];
  for (const def of panels) {
    const accent = def.accent ?? "var(--accent-settings)";
    const title = def.title ?? def.id;
    registerPanelChrome(def.id, { accent, glyph: def.glyph });
    registerPanelMeta(def.id, {
      title,
      description: def.description ?? title,
    });
    if (def.panes) registerPanes(def.id, def.panes);
    if (def.menu) registerPanelMenu(def.id, def.menu);
    components[def.id] = def.lazy
      ? wrapLazy(def.component, accent, def.raw)
      : def.raw
        ? def.component
        : exoPanel(def.component, accent);
    registry.push({
      id: def.id,
      component: def.id,
      title,
      introducedAt: def.introducedAt ?? 1,
      ...(def.params !== undefined ? { params: def.params } : {}),
      ...(def.position !== undefined ? { position: def.position } : {}),
      ...(def.renderer !== undefined ? { renderer: def.renderer } : {}),
      ...(def.capabilities !== undefined ? { capabilities: def.capabilities } : {}),
      ...(def.companions !== undefined ? { companions: def.companions } : {}),
      ...(def.autoAdd !== undefined ? { autoAdd: def.autoAdd } : {}),
      ...(def.deprecated !== undefined ? { deprecated: def.deprecated } : {}),
      ...(def.bundleView !== undefined ? { bundleView: def.bundleView } : {}),
    });
  }
  return { components, registry };
}

/** Deck is opt-in: a phone shows the grid unless "One pane at a time" is on. */
function wantsDeck(): boolean {
  return isPhoneWidth() && loadDeckOptIn();
}

/** The layout to show for a workspace in deck mode. */
function deckLayoutFor(ws: Workspace) {
  return ws.mobileLayout
    ? reconcileLayouts(ws.mobileLayout, ws.layout)
    : buildDeckLayout(ws.layout);
}

const DEFAULT_BLANK_PRESET: LayoutPreset = {
  id: "blank",
  name: "Blank Canvas",
  description: "A clean, empty grid. Start fresh or summon panels on demand.",
  panelIds: [],
};

const DEFAULT_EVERYTHING_PRESET: LayoutPreset = {
  id: "everything",
  name: "All panels",
  description: "Opens every registered panel.",
  panelIds: [],
  layouts: { phone: "tabs" },
};

export function ExoskeletonShell({
  panels,
  components: externalComponents,
  registry: externalRegistry,
  presets: externalPresets,
  defaultPresetId: externalDefaultPresetId,
  webDefaultPresetId: externalWebDefaultPresetId,
  documentTab: externalDocumentTab,
  statusBarComponent: externalStatusBarComponent,
  appInfo: externalAppInfo,
  storage: externalStorage,
  storageKey,
  bundleDrawerDriver = null,
  onSeedPreset,
  onApiReady,
  onWorkspaceApplied,
}: ExoskeletonShellProps) {
  const { components, shellConfig } = useMemo(() => {
    const built = panels ? buildPanelsArtifacts(panels) : { components: {}, registry: [] };
    const mergedComponents: Record<string, ComponentType<any>> = {
      blank: exoPanel(BlankPanel, "var(--accent-settings)"),
      menu: exoPanel(MenuPanel, "var(--accent-settings)"),
      settings: exoPanel(SettingsPanel, "var(--accent-settings)"),
      ...built.components,
      ...(externalComponents ?? {}),
    };
    const mergedRegistry: RegistryEntry[] = [...built.registry, ...(externalRegistry ?? [])];
    const resolvedPresets =
      externalPresets && externalPresets.length > 0
        ? externalPresets
        : [DEFAULT_BLANK_PRESET, DEFAULT_EVERYTHING_PRESET];
    const resolvedDefaultPreset = externalDefaultPresetId ?? resolvedPresets[0].id;
    const resolvedWebDefaultPreset = externalWebDefaultPresetId ?? resolvedDefaultPreset;
    const resolvedDocumentTab: ShellDocumentTabConfig | null =
      externalDocumentTab !== undefined
        ? externalDocumentTab
        : "bundle-drawer" in mergedComponents
          ? {
              id: "bundle-drawer",
              component: "bundle-drawer",
              title: "bundles",
              menuLabel: "Document",
            }
          : null;
    const resolvedStatusBar: string | null =
      externalStatusBarComponent !== undefined
        ? externalStatusBarComponent
        : "status-bar-panel" in mergedComponents
          ? "status-bar-panel"
          : null;
    const resolvedAppInfo: ShellAppInfo = {
      name: externalAppInfo?.name ?? "exoskeleton",
      version: externalAppInfo?.version,
      repoUrl: externalAppInfo?.repoUrl,
      license: externalAppInfo?.license,
      menuTabTitle: externalAppInfo?.menuTabTitle ?? externalAppInfo?.name ?? "Exo-skeleton",
    };

    const config: ShellRuntimeConfig = {
      registry: mergedRegistry,
      presets: resolvedPresets,
      defaultPresetId: resolvedDefaultPreset,
      webDefaultPresetId: resolvedWebDefaultPreset,
      documentTab: resolvedDocumentTab,
      statusBarComponent: resolvedStatusBar,
      appInfo: resolvedAppInfo,
      onSeedPreset,
    };
    return { components: mergedComponents, shellConfig: config };
  }, [
    panels,
    externalComponents,
    externalRegistry,
    externalPresets,
    externalDefaultPresetId,
    externalWebDefaultPresetId,
    externalDocumentTab,
    externalStatusBarComponent,
    externalAppInfo,
    onSeedPreset,
  ]);

  const storage = useMemo<Storage>(() => {
    if (externalStorage) return externalStorage;
    if (storageKey && isWebRuntime()) return createWebStorage(storageKey);
    return appStorage;
  }, [externalStorage, storageKey]);

  const runtimeConfig = useMemo<ShellRuntimeConfig>(
    () => ({ ...shellConfig, storage }),
    [shellConfig, storage],
  );
  const runtimeConfigRef = useRef(runtimeConfig);
  runtimeConfigRef.current = runtimeConfig;

  const onApiReadyRef = useRef(onApiReady);
  onApiReadyRef.current = onApiReady;
  const onWorkspaceAppliedRef = useRef(onWorkspaceApplied);
  onWorkspaceAppliedRef.current = onWorkspaceApplied;
  const apiReadyCleanupRef = useRef<void | (() => void)>(undefined);

  const [appState, setAppState] = useState<AppStateV8 | null | undefined>(undefined);
  const appStateRef = useRef<AppStateV8 | null>(null);

  type ShareNoticeState =
    | { kind: "info"; message: string }
    | { kind: "error"; message: string }
    | { kind: "over-limit"; message: string; workspace: Workspace }
    | {
        kind: "confirm-private";
        message: string;
        warnings: PrivateDependencyWarning[];
        proceed: () => void;
      };

  interface SharedPanelViewState {
    workspace: Workspace;
    panelId: string;
    componentKey: string;
    title: string;
    params: Record<string, unknown>;
  }

  const [shareNotice, setShareNotice] = useState<ShareNoticeState | null>(null);
  const [sharedPanelView, setSharedPanelView] = useState<SharedPanelViewState | null>(null);
  const [, bumpControls] = useState(0);
  const sharedApiRef = useRef<DockviewApi | null>(null);
  const noticeTimerRef = useRef<number>(0);

  useEffect(() => subscribePanesVisibility(() => bumpControls((n) => n + 1)), []);
  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);

  function showShareInfo(message: string) {
    window.clearTimeout(noticeTimerRef.current);
    setShareNotice({ kind: "info", message });
    noticeTimerRef.current = window.setTimeout(() => {
      setShareNotice((cur) => (cur?.kind === "info" && cur.message === message ? null : cur));
    }, 5000);
  }

  function clearShareHash() {
    if (typeof window === "undefined") return;
    if (!isShareHash(window.location.hash)) return;
    const url = new URL(window.location.href);
    url.hash = "";
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }

  function markWebviewsInWorkspace(ws: Workspace) {
    const check = (layout: Workspace["layout"] | undefined) => {
      for (const [id, panel] of Object.entries(layout?.panels ?? {})) {
        if (panel?.contentComponent === "webview") markSharedWebviewPending(id);
      }
    };
    check(ws.layout);
    check(ws.mobileLayout);
  }

  useEffect(() => {
    if (appState !== undefined) {
      appStateRef.current = appState;
    }
  }, [appState]);

  const mainApiRef = useRef<DockviewApi | null>(null);
  const [isStatusBarVisible, setIsStatusBarVisible] = useState(false);
  const deckModeRef = useRef(false);
  const [deckMode, setDeckModeState] = useState(false);
  const [phone, setPhone] = useState(isPhoneWidth);
  const [deckOptIn, setDeckOptInState] = useState(loadDeckOptIn);
  const deckOptInRef = useRef(deckOptIn);
  const deckStatusWantedRef = useRef(false);
  const collapsingRef = useRef(false);
  const mruRef = useRef<string[]>([]);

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

  const save = useRef(createDebounce(commitLive, 400)).current;

  useEffect(() => {
    return () => {
      if (typeof apiReadyCleanupRef.current === "function") {
        apiReadyCleanupRef.current();
        apiReadyCleanupRef.current = undefined;
      }
    };
  }, []);

  function liveState(): AppStateV8 | null {
    save.cancel();
    return commitLive() ?? appStateRef.current ?? appState ?? null;
  }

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

  const applyShareHash = async (
    hash: string,
    loaded: AppStateV8 | null,
    isCancelled?: () => boolean,
  ): Promise<{ state: AppStateV8 | null; enteredPanelMode: boolean }> => {
    try {
      const decoded = await decodeShareLink(hash, {
        knownPanels: new Set(Object.keys(components)),
      });
      if (isCancelled?.()) return { state: loaded, enteredPanelMode: false };
      if (decoded.kind === "panel") {
        const entries = Object.entries(decoded.workspace.layout?.panels ?? {});
        const [panelId, panelData] = entries[0];
        const compKey = String(panelData.contentComponent ?? panelId);
        if (compKey === "webview") markSharedWebviewPending(panelId);
        const rawParams =
          panelData.params && typeof panelData.params === "object"
            ? { ...(panelData.params as Record<string, unknown>) }
            : {};
        // Controls start closed in single-panel share mode.
        rawParams.controlsVisible = false;
        setSharedPanelView({
          workspace: decoded.workspace,
          panelId,
          componentKey: compKey,
          title: typeof panelData.title === "string" ? panelData.title : compKey,
          params: rawParams,
        });
        return { state: loaded, enteredPanelMode: true };
      }
      // Full workspace share: always arrives as a brand-new workspace id so existing work is never overwritten.
      markWebviewsInWorkspace(decoded.workspace);
      const next = insertNewWorkspace(loaded, decoded.workspace);
      await storage.save(next);
      clearShareHash();
      if (decoded.droppedPanels.length > 0) {
        showShareInfo(
          `Opened shared workspace "${decoded.workspace.name}" as a new workspace (${decoded.droppedPanels.length} unknown panel${decoded.droppedPanels.length === 1 ? "" : "s"} skipped).`,
        );
      } else {
        showShareInfo(`Opened shared workspace "${decoded.workspace.name}" as a new workspace.`);
      }
      return { state: next, enteredPanelMode: false };
    } catch (err) {
      clearShareHash();
      setShareNotice({
        kind: "error",
        message: `${err instanceof Error ? err.message : "That share link could not be opened."} Your saved workspaces were left untouched.`,
      });
      return { state: loaded, enteredPanelMode: false };
    }
  };
  const applyShareHashRef = useRef(applyShareHash);
  applyShareHashRef.current = applyShareHash;

  useEffect(() => {
    const onHashChange = () => {
      if (!isShareHash(window.location.hash)) return;
      void (async () => {
        const current = (await storage.load()) ?? appStateRef.current;
        const res = await applyShareHashRef.current(window.location.hash, current);
        if (res.enteredPanelMode) return;
        if (res.state && res.state !== current) {
          save.cancel();
          appStateRef.current = res.state;
          setSharedPanelView(null);
          setAppState(res.state);
          const activeWs = getActiveWorkspace(res.state);
          if (mainApiRef.current && activeWs) {
            applyWs(mainApiRef.current, activeWs, res.state.version, res.state.preferences);
          }
        }
      })();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [storage, save]);

  useEffect(() => {
    let cancelled = false;

    const stripImportParam = () => {
      if (typeof window === "undefined") return;
      const url = new URL(window.location.href);
      if (!url.searchParams.has("importWorkspace")) return;
      url.searchParams.delete("importWorkspace");
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(null, "", nextUrl);
    };

    void (async () => {
      let loaded = await storage.load();
      if (cancelled) return;

      const searchParams = new URLSearchParams(window.location.search);
      const importPath = searchParams.get("importWorkspace");
      if (importPath !== null) {
        if (!isSameOriginPath(importPath)) {
          console.warn("[exoskeleton] ?importWorkspace= refused non-same-origin path:", importPath);
          stripImportParam();
        } else {
          try {
            const res = await fetch(importPath, { cache: "no-store" });
            if (!res.ok) {
              throw new Error(`HTTP ${res.status} loading ${importPath}`);
            }
            const raw = await res.text();
            const ws = parseWorkspaceDocument(raw);
            const next = upsertImportedWorkspace(loaded, ws);
            await storage.save(next);
            loaded = next;
          } catch (err) {
            console.warn(
              "[exoskeleton] ?importWorkspace= failed:",
              err instanceof Error ? err.message : String(err),
            );
          } finally {
            stripImportParam();
          }
        }
      }

      if (typeof window !== "undefined" && isShareHash(window.location.hash)) {
        const res = await applyShareHashRef.current(window.location.hash, loaded, () => cancelled);
        if (cancelled) return;
        loaded = res.state;
        if (res.enteredPanelMode) {
          setAppState(loaded);
          return;
        }
      }

      if (cancelled) return;

      if (loaded) {
        syncPreferencesOnLoad(loaded.preferences);
        const wsParam = new URLSearchParams(window.location.search).get("workspace");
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
    })();

    return () => {
      cancelled = true;
    };
  }, [storage]);

  useEffect(() => {
    const handleStateApplied = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && isCompatible(detail)) {
        const v8 = migrateToV8(detail);
        save.cancel();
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

  function mountStatusBar(api: DockviewApi) {
    ensureStatusBar(api, runtimeConfigRef.current);
    setIsStatusBarVisible(!!api.getPanel("status-bar"));
  }

  function ensureStatusBarChrome(api: DockviewApi) {
    ensureStatusBar(api, runtimeConfigRef.current);
    setIsStatusBarVisible(!!api.getPanel("status-bar"));
  }

  function applyWs(
    api: DockviewApi,
    ws: Workspace,
    version: number,
    prefs: Preferences = prefsRef.current,
  ) {
    const cfg = runtimeConfigRef.current;
    if (deckModeRef.current) {
      applyWorkspaceState(api, deckLayoutFor(ws), version, isPhoneWidth(), cfg);
      hideStatusBarInDeck(api);
    } else {
      applyWorkspaceState(api, ws.layout, version, isPhoneWidth(), cfg);
      if (cfg.statusBarComponent && isStatusBarEnabled(prefs)) {
        ensureStatusBarChrome(api);
      } else {
        removeStatusBar(api);
      }
    }
    onWorkspaceAppliedRef.current?.(api, { save });
  }

  function swapMode(toDeck: boolean) {
    const api = mainApiRef.current;
    if (!api || deckModeRef.current === toDeck) return;
    save.flush();
    const cur = appStateRef.current;
    if (!cur) return;
    const ws = getActiveWorkspace(cur);
    const cfg = runtimeConfigRef.current;
    if (toDeck) {
      setDeckMode(true);
      const deck = deckLayoutFor(ws);
      applyWorkspaceState(api, deck, cur.version, true, cfg);
      hideStatusBarInDeck(api);
    } else {
      const deck = stripTransientPanels(api.toJSON());
      const withDeck = updateActiveWorkspaceLayout(cur, deck, "mobileLayout");
      const grid = reconcileLayouts(ws.layout, deck);
      const next = updateActiveWorkspaceLayout(withDeck, grid, "layout");
      appStateRef.current = next;
      setAppState(next);
      setDeckMode(false);
      applyWorkspaceState(api, grid, next.version, false, cfg);
      if (cfg.statusBarComponent && isStatusBarEnabled(prefsRef.current)) {
        ensureStatusBarChrome(api);
      } else {
        removeStatusBar(api);
      }
    }
    onWorkspaceAppliedRef.current?.(api, { save });
  }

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

  useEffect(() => {
    if (!phone || !isWebRuntime()) return;
    const sentinel = { exo: "deck" };
    if ((history.state as { exo?: string } | null)?.exo !== "deck") {
      history.pushState(sentinel, "");
    }
    const onPop = () => {
      const api = mainApiRef.current;
      const cfg = runtimeConfigRef.current;
      if (api) {
        if (closeBackClosers()) {
          /* ≡ menu dismissed */
        } else if (isDocumentOpen(api)) {
          setDocumentOpen(api, false, true, {
            documentTab: cfg.documentTab,
            menuTitle: cfg.appInfo.menuTabTitle,
          });
        } else if (api.hasMaximizedGroup()) {
          api.exitMaximizedGroup();
        } else {
          const mru = mruRef.current;
          mru.pop();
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
      if (api && runtimeConfigRef.current.statusBarComponent) {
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

  function toggleSettings() {
    const api = mainApiRef.current;
    if (!api) return;
    const cfg = runtimeConfigRef.current;
    toggleEdgeTab(api, "settings", isPhoneWidth(), {
      documentTab: cfg.documentTab,
      menuTitle: cfg.appInfo.menuTabTitle,
    });
  }

  useEffect(() => {
    if (!inTauri()) return;
    const unlistenP = listen("shortcut:toggle-settings", () => toggleSettings());
    return () => {
      void unlistenP.then((fn) => fn()).catch(() => {});
    };
  }, []);

  function toggleDocumentNow() {
    const api = mainApiRef.current;
    if (!api) return;
    const cfg = runtimeConfigRef.current;
    toggleDocument(api, isPhoneWidth(), {
      documentTab: cfg.documentTab,
      menuTitle: cfg.appInfo.menuTabTitle,
    });
    save();
  }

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
    const cfg = runtimeConfigRef.current;
    const startInDeck = wantsDeck();
    const phoneNow = isPhoneWidth();
    setDeckMode(startInDeck);
    let loadedDeck = false;
    if (appState) {
      const activeWs = getActiveWorkspace(appState);
      syncPreferencesOnLoad(appState.preferences);
      try {
        const layout = migrateSavedLayout(
          startInDeck ? deckLayoutFor(activeWs) : activeWs.layout,
          appState.version,
          { phone: phoneNow },
          cfg,
        );
        precreateEdgeGroups(event.api, layout, phoneNow);
        event.api.fromJSON(layout);
        loadedDeck = startInDeck;
        migrateLayout(event.api, appState.version, cfg);
      } catch (e) {
        console.warn("[exoskeleton] main fromJSON failed, falling back to defaults:", e);
        event.api.clear();
        buildDefaultLayout(event.api, { phone: phoneNow }, cfg);
      }
    } else {
      buildDefaultLayout(event.api, { phone: phoneNow }, cfg);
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

    if (startInDeck && !loadedDeck) {
      const grid = stripTransientPanels(event.api.toJSON());
      const cur = appStateRef.current;
      if (cur && !appState) {
        appStateRef.current = updateActiveWorkspaceLayout(cur, grid, "layout");
      }
      event.api.clear();
      event.api.fromJSON(buildDeckLayout(grid));
    }

    ensureDocumentEdge(event.api, {
      phone: phoneNow,
      documentTab: cfg.documentTab,
      menuTitle: cfg.appInfo.menuTabTitle,
    });
    ensureEdgeTabs(event.api, { menuTitle: cfg.appInfo.menuTabTitle });
    syncDocumentEdgeHeader(event.api);
    event.api.getEdgeGroup(DOCUMENT_EDGE)?.onDidCollapsedChange(() => {
      syncDocumentEdgeHeader(event.api);
      save();
    });
    const docEdgeEl = event.api.groups.find((g) => g.id === DOCUMENT_EDGE_ID)?.element;
    if (docEdgeEl && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => save()).observe(docEdgeEl);
    }

    repairLayout(event.api, cfg);

    if (cfg.statusBarComponent) {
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
    }

    if (typeof apiReadyCleanupRef.current === "function") {
      apiReadyCleanupRef.current();
    }
    apiReadyCleanupRef.current = onApiReadyRef.current?.(event.api, { save });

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
      const p = e.panel;
      const docId = runtimeConfigRef.current.documentTab?.id;
      if (
        isPhoneWidth() &&
        p &&
        p.id !== "menu" &&
        p.id !== "status-bar" &&
        p.id !== "settings" &&
        p.id !== docId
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

  function closeMenu() {
    const api = mainApiRef.current;
    const cfg = runtimeConfigRef.current;
    if (api && isPhoneWidth() && isDocumentOpen(api)) {
      setDocumentOpen(api, false, true, {
        documentTab: cfg.documentTab,
        menuTitle: cfg.appInfo.menuTabTitle,
      });
    }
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
    storage.save(next);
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

  function buildDefaultsByComponent(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const entry of runtimeConfigRef.current.registry) {
      if (entry.params && typeof entry.params === "object") {
        out[entry.id] = entry.params as Record<string, unknown>;
      }
    }
    return out;
  }

  function buildBundleIdsByPanel(): Record<string, string | undefined> {
    const out: Record<string, string | undefined> = {};
    for (const b of bundleDrawerDriver?.listPaneBindings() ?? []) {
      out[b.panelId] = b.bundleId;
    }
    return out;
  }

  async function finalizeShare(kind: "workspace" | "panel", ws: Workspace, title: string) {
    try {
      const encoded = await encodeShareLink(ws, {
        kind,
        origin: window.location.origin,
        pathname: window.location.pathname,
        defaultsByComponent: buildDefaultsByComponent(),
        compactParams: compactWithRegisteredCompactor,
        resolveComponentKey,
      });

      const useShareSheet =
        (isPhoneWidth() || window.matchMedia?.("(pointer: coarse)").matches) &&
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function";

      if (useShareSheet) {
        try {
          await navigator.share({ title, url: encoded.url });
          if (encoded.overLimit) {
            setShareNotice({
              kind: "over-limit",
              message: `Shared link is ${encoded.length.toLocaleString()} characters (over ${SHARE_LINK_WARN_LENGTH.toLocaleString()}). Some apps cut off long links, so you can also export it as .exo.json.`,
              workspace: ws,
            });
          } else {
            showShareInfo(`Shared link (${encoded.length.toLocaleString()} characters).`);
          }
          return;
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") return;
          // Fall through to clipboard copy if share sheet rejects.
        }
      }

      await copyTextToClipboard(encoded.url);
      if (encoded.overLimit) {
        setShareNotice({
          kind: "over-limit",
          message: `Copied share link (${encoded.length.toLocaleString()} characters). That is over ${SHARE_LINK_WARN_LENGTH.toLocaleString()} characters, so some apps may cut it off. Consider exporting .exo.json instead.`,
          workspace: ws,
        });
      } else {
        showShareInfo(`Copied share link (${encoded.length.toLocaleString()} characters).`);
      }
    } catch (err) {
      setShareNotice({
        kind: "error",
        message: `Could not build share link: ${errorText(err)}`,
      });
    }
  }

  function triggerShareWithWarningCheck(kind: "workspace" | "panel", ws: Workspace, title: string) {
    const warnings = findPrivateDependencies(ws, {
      resolveComponentKey,
      bundleIdsByPanel: buildBundleIdsByPanel(),
    });
    if (warnings.length === 0) {
      void finalizeShare(kind, ws, title);
      return;
    }
    setShareNotice({
      kind: "confirm-private",
      message: "The other person will not see everything in this link:",
      warnings,
      proceed: () => {
        setShareNotice(null);
        void finalizeShare(kind, ws, title);
      },
    });
  }

  function handleShareWorkspace() {
    if (!appState) return;
    flushSharePreparers();
    const live = liveState();
    closeMenu();
    const activeWs = getActiveWorkspace(live ?? appState);
    triggerShareWithWarningCheck("workspace", activeWs, activeWs.name);
  }

  function handleSharePanel(panel: IDockviewPanel) {
    flushSharePreparers(panel.id);
    const live = liveState();
    const activeWs = live ? getActiveWorkspace(live) : null;
    const serializedPanel = activeWs?.layout?.panels?.[panel.id];
    const componentKey =
      (serializedPanel?.contentComponent as string | undefined) ||
      panel.view?.contentComponent ||
      resolveComponentKey(panel.id) ||
      panel.id;
    const params =
      (serializedPanel?.params as Record<string, unknown> | undefined) ??
      ((panel.params ?? {}) as Record<string, unknown>);
    const singleWs = buildSinglePanelWorkspace({
      id: panel.id,
      contentComponent: componentKey,
      title: panel.title || componentKey,
      params,
    });
    triggerShareWithWarningCheck("panel", singleWs, panel.title || componentKey);
  }

  async function handleExportSpecificWorkspace(ws: Workspace) {
    const jsonStr = serializeWorkspaceDocument(ws);
    const safeName = ws.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    try {
      await saveTextFile(jsonStr, `${safeName || "workspace"}.exo.json`, [
        { name: "Exoskeleton workspace", extensions: ["json"] },
      ]);
      setShareNotice(null);
    } catch (err) {
      setShareNotice({
        kind: "error",
        message: `Failed to export workspace: ${errorText(err)}`,
      });
    }
  }

  async function openSharedPanelInFullApp() {
    if (!sharedPanelView) return;
    flushSharePreparers(sharedPanelView.panelId);
    const loaded = (await storage.load()) ?? appStateRef.current;
    // Strip the runtime forced controlsVisible: false override so normal controls open in full app.
    const ws = structuredClone(sharedPanelView.workspace);
    const p = ws.layout?.panels?.[sharedPanelView.panelId];
    if (p?.params && "controlsVisible" in p.params) {
      delete (p.params as Record<string, unknown>).controlsVisible;
    }
    const next = insertNewWorkspace(loaded, ws);
    await storage.save(next);
    appStateRef.current = next;
    clearShareHash();
    setSharedPanelView(null);
    setAppState(next);
    showShareInfo(`Opened "${sharedPanelView.title}" as a new workspace.`);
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
        spawnPanelInstance(
          mainApiRef.current,
          id,
          { newGroup: !deckModeRef.current && !isPhoneWidth() },
          runtimeConfigRef.current,
        );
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
    shareWorkspace: handleShareWorkspace,
    resetLayout: () => {
      const api = mainApiRef.current;
      if (!api) return;
      const cfg = runtimeConfigRef.current;
      if (
        window.confirm(
          `Reset layout to default (${cfg.presets.find((p) => p.id === cfg.defaultPresetId)?.name ?? "Blank Canvas"})? Any unsaved panel position changes will be cleared.`,
        )
      ) {
        resetLayout(api, {}, cfg);
        onWorkspaceAppliedRef.current?.(api, { save });
        if (deckModeRef.current && appStateRef.current) {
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
        } else if (cfg.statusBarComponent && isStatusBarEnabled(prefsRef.current)) {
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
      if (!api || !runtimeConfigRef.current.statusBarComponent) return;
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
      const cfg = runtimeConfigRef.current;
      openDocument(api, isPhoneWidth(), {
        documentTab: cfg.documentTab,
        menuTitle: cfg.appInfo.menuTabTitle,
      });
      save();
    },
    preferences: appState?.preferences ?? prefsRef.current,
    updatePreferences,
    resetAllSettings,
  };

  function duplicatePanelFromMenu(api: DockviewApi, panel: IDockviewPanel) {
    const cfg = runtimeConfigRef.current;
    const dup = extractDuplicateOptions(panel, {
      bundleDrawerDriver,
      resolveComponentKey,
      registry: cfg.registry,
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
    spawnPanelInstance(
      api,
      dup.componentId,
      {
        ...(dup.bundleId !== undefined ? { bundleId: dup.bundleId } : {}),
        params: dup.params,
        newGroup: true,
      },
      cfg,
    );
  }

  const renderShareNotice = () => {
    if (!shareNotice) return null;
    const cls = `exo-share-notice${shareNotice.kind === "error" ? " exo-share-notice--error" : shareNotice.kind === "over-limit" || shareNotice.kind === "confirm-private" ? " exo-share-notice--warn" : ""}`;
    return (
      <div className={cls} role={shareNotice.kind === "error" ? "alert" : "status"}>
        <p className="exo-share-notice__msg">{shareNotice.message}</p>
        {shareNotice.kind === "confirm-private" && (
          <ul className="exo-share-notice__list">
            {shareNotice.warnings.map((w) => (
              <li key={`${w.panelId}:${w.reason}`}>
                <strong>{w.label}:</strong> {w.reason}
              </li>
            ))}
          </ul>
        )}
        <div className="exo-share-notice__actions">
          {shareNotice.kind === "confirm-private" && (
            <button
              type="button"
              className="exo-share-notice__btn exo-share-notice__btn--primary"
              onClick={shareNotice.proceed}
            >
              Copy link anyway
            </button>
          )}
          {shareNotice.kind === "over-limit" && (
            <button
              type="button"
              className="exo-share-notice__btn exo-share-notice__btn--primary"
              onClick={() => void handleExportSpecificWorkspace(shareNotice.workspace)}
            >
              Export .exo.json
            </button>
          )}
          <button
            type="button"
            className="exo-share-notice__btn"
            onClick={() => setShareNotice(null)}
          >
            {shareNotice.kind === "confirm-private" ? "Cancel" : "Dismiss"}
          </button>
        </div>
      </div>
    );
  };

  if (sharedPanelView) {
    const controlsState = getPanelControlsState(sharedPanelView.panelId);
    return (
      <ShellConfigContext.Provider value={runtimeConfig}>
        <BundleDrawerContext.Provider value={bundleDrawerDriver}>
          <div className={`app-frame exo-shared-panel${phone ? " exo-phone" : ""}`}>
            <DockviewReact
              key={`${sharedPanelView.workspace.id}:${sharedPanelView.panelId}`}
              components={components as Record<string, FunctionComponent<IDockviewPanelProps>>}
              theme={themeGithubDark}
              hideBorders
              onReady={(e: DockviewReadyEvent) => {
                sharedApiRef.current = e.api;
                const p = e.api.addPanel({
                  id: sharedPanelView.panelId,
                  component: sharedPanelView.componentKey,
                  title: sharedPanelView.title,
                  params: sharedPanelView.params,
                });
                p.group.header.hidden = true;
              }}
            />
            <div className="exo-shared-panel-bar">
              {controlsState && (
                <button
                  type="button"
                  className="exo-shared-panel-btn"
                  onClick={() => controlsState.toggleAll()}
                >
                  {controlsState.visible ? "Hide controls" : "Controls"}
                </button>
              )}
              <button
                type="button"
                className="exo-shared-panel-btn"
                onClick={() => void openSharedPanelInFullApp()}
              >
                Open in Exoskeleton
              </button>
            </div>
            {renderShareNotice()}
          </div>
        </BundleDrawerContext.Provider>
      </ShellConfigContext.Provider>
    );
  }

  return (
    <ShellConfigContext.Provider value={runtimeConfig}>
      <MenuContext.Provider value={menuActions}>
        <BundleDrawerContext.Provider value={bundleDrawerDriver}>
          <div className={`app-frame${deckMode ? " exo-deck" : ""}${phone ? " exo-phone" : ""}`}>
            <DockviewReact
              components={components as Record<string, FunctionComponent<IDockviewPanelProps>>}
              theme={themeGithubDark}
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
                  sharePanel: (panel) => handleSharePanel(panel),
                  resolveComponentKey,
                  getDefaultBundleId,
                  registry: runtimeConfigRef.current.registry,
                })
              }
              onReady={onMainReady}
            />
            {runtimeConfig.statusBarComponent &&
              !isStatusBarVisible &&
              !deckMode &&
              mainApiRef.current && (
                <button
                  type="button"
                  className="status-bar-summoner-btn"
                  onClick={() => updatePreferences({ statusBarVisible: true })}
                  title="Summon Astromech Status Bar"
                >
                  ⌬
                </button>
              )}
            {renderShareNotice()}
          </div>
        </BundleDrawerContext.Provider>
      </MenuContext.Provider>
    </ShellConfigContext.Provider>
  );
}
