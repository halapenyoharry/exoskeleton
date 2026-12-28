import { useEffect, useRef, useState } from "react";
import { DockviewDefaultTab, type IDockviewPanelHeaderProps } from "dockview-react";
import {
  getBundle,
  getDefaultBundleId,
  listPaneBindings,
  onBundleChange,
  onBundleListChange,
  onPaneBindingsChange,
} from "./bundle/bundle-bus";
import type { LoadedBundle, PaneBinding } from "./bundle/types";
import { resolvePaneBundleId } from "./bundle/useBundleView";
import { formatTabHoverText, getPanelMeta, resolvePanelMetaKey } from "./panel-meta";
import { togglePanelControls } from "./panes-visibility";
import { getRegistryEntry } from "./persistence/layout-engine";
import { DOCUMENT_EDGE_ID } from "./persistence/document-edge";
import "./ColoredTab.css";
import "./DocumentEdge.css";

// Dockview's default tab, customized without being replaced. The default
// tab carries the drag-and-drop plumbing; we only pass a color, a glyph
// CSS variable, and — for the document edge — hideClose so its three tabs
// cannot be closed (Dockview natively toggles the edge on active-tab click).
// Everything the tab used to carry besides its name (menu, controls, pin)
// now lives in Dockview's header-actions slots (HeaderActions.tsx) and the
// panel's Paneview (PanelPanes.tsx).

const accents: Record<string, string> = {
  blank: "var(--accent-settings)",
  editor: "var(--accent-editor)",
  terminal: "var(--accent-terminal)",
  webview: "var(--accent-webview)",
  "tempo-clock": "var(--accent-tempo-clock)",
  settings: "var(--accent-settings)",
  piano: "var(--accent-piano)",
  scope: "var(--accent-scope)",
  "bundle-drawer": "var(--accent-bundle-drawer)",
  menu: "var(--accent-settings)",
  "json-tree": "var(--accent-json-tree)",
  "json-circles": "var(--accent-json-circles)",
  "json-mass": "var(--accent-json-mass)",
  "json-cytoscape": "var(--accent-json-cytoscape)",
  "json-graph": "var(--accent-json-graph)",
  "json-graph3d": "var(--accent-json-graph3d)",
  "json-graph3d-inspect": "var(--accent-json-graph3d-inspect)",
  "json-dyadic": "var(--accent-json-dyadic)",
  "topology-extract": "var(--accent-topology-extract)",
  "procedural-visuals-control": "var(--accent-procedural-control)",
  "procedural-visuals-balls": "var(--accent-procedural-balls)",
  "procedural-visuals-fountain": "var(--accent-procedural-fountain)",
  "procedural-visuals-recursive": "var(--accent-procedural-recursive)",
  "procedural-visuals-manifold": "var(--accent-procedural-manifold)",
  "json-attention": "var(--accent-json-attention)",
  "json-cosmos": "var(--accent-json-cosmos)",
  "procedural-image": "var(--accent-procedural-image)",
  "json-containment": "var(--accent-json-containment)",
  "textual-graph": "var(--accent-textual-graph)",
  "pipeline-graph": "var(--accent-pipeline-graph)",
  "rmix-bae": "var(--accent-rmix-bae)",
  wheelz: "var(--accent-wheelz)",
  synth: "var(--accent-synth)",
  instrument: "var(--accent-instrument)",
  "expressive-player": "var(--accent-expressive-player)",
  "clip-sequencer": "var(--accent-clip-sequencer)",
  "signal-patchbay": "var(--accent-signal-patchbay)",
};

const glyphs: Record<string, string> = {
  blank: '"+"',
  editor: '"◆"',
  terminal: '"▸"',
  webview: '"◯"',
  settings: '"⚙"',
  "tempo-clock": '"♩"',
  piano: '"♬"',
  scope: '"∿"',
  "bundle-drawer": '"▤"',
  menu: '"⊞"',
  "json-tree": '"ϟ"',
  "json-circles": '"◯"',
  "json-mass": '"M"',
  "json-cytoscape": '"⬢"',
  "json-graph": '"✦"',
  "json-graph3d": '"⌬"',
  "json-graph3d-inspect": '"⌖"',
  "json-dyadic": '"◬"',
  "topology-extract": '"⚗"',
  "procedural-visuals-control": '"▦"',
  "procedural-visuals-balls": '"○"',
  "procedural-visuals-fountain": '"≈"',
  "procedural-visuals-recursive": '"▣"',
  "procedural-visuals-manifold": '"◎"',
  "json-attention": '"◉"',
  "json-cosmos": '"⁂"',
  "procedural-image": '"▚"',
  "json-containment": '"◍"',
  "textual-graph": '"¶"',
  "pipeline-graph": '"⇢"',
  "rmix-bae": '"≋"',
  wheelz: '"◎"',
  synth: '"◈"',
  instrument: '"♪"',
  "expressive-player": '"〰"',
  "clip-sequencer": '"▦"',
  "signal-patchbay": '"⇄"',
};

/** Register a panel's tab accent color and glyph at runtime (used by ExoskeletonShell). */
export function registerPanelChrome(id: string, opts: { accent?: string; glyph?: string }): void {
  if (opts.accent) accents[id] = opts.accent;
  if (opts.glyph !== undefined) {
    const trimmed = opts.glyph;
    glyphs[id] =
      trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed : JSON.stringify(trimmed);
  }
}

/** Resolve a panel id to the component key used by metadata, accent, and glyph maps.
 *  Exact match first; then longest-prefix match across `PANEL_META` and chrome
 *  maps so spawned clones (e.g. "json-tree-x3f9" or "text-viewer-0ary") keep
 *  their component identity even when omitted from accent/glyph tables. */
export function resolveComponentKey(id: string): string | undefined {
  return resolvePanelMetaKey(id, [...Object.keys(glyphs), ...Object.keys(accents)]);
}

/** Accent CSS value for a panel id (clone-aware). */
export function panelAccent(id: string): string {
  const key = resolveComponentKey(id);
  return key ? (accents[key] ?? "inherit") : "inherit";
}

/** Bare glyph character for a panel id (clone-aware, no CSS quoting). */
export function panelGlyph(id: string): string {
  const key = resolveComponentKey(id);
  return (key ? (glyphs[key] ?? '"·"') : '"·"').replace(/"/g, "");
}

export default function ColoredTab(props: IDockviewPanelHeaderProps) {
  const id = props.api.id;
  const key = resolveComponentKey(id) ?? id;
  const accent = accents[key] ?? "inherit";
  const isDocEdge = props.api.group.id === DOCUMENT_EDGE_ID;
  // Document-edge tabs are names only: no glyph (they read differently on purpose).
  const glyph = isDocEdge ? '""' : (glyphs[key] ?? '"·"');
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Active-tab toggle: was this tab already active when a primary press began?
  const wasActiveRef = useRef(false);
  const pressStartRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const [apiPinned, setApiPinned] = useState(() => Boolean(props.api.isPinned));
  const [binding, setBinding] = useState<PaneBinding | undefined>(() =>
    listPaneBindings().find((b) => b.panelId === id),
  );
  const [defaultBundleId, setDefaultBundleId] = useState<string | undefined>(() =>
    getDefaultBundleId(),
  );
  const rawParamBundleId =
    typeof props.params?.bundleId === "string" ? props.params.bundleId : undefined;
  const rawParamPinned = props.params?.pinned === true;
  const [paramBundleId, setParamBundleId] = useState<string | undefined>(rawParamBundleId);
  const [paramPinned, setParamPinned] = useState<boolean>(rawParamPinned);
  const [apiTitle, setApiTitle] = useState<string | undefined>(() => props.api.title);

  useEffect(() => {
    setApiPinned(Boolean(props.api.isPinned));
    const d = props.api.onDidChangePinned?.((ev) => setApiPinned(ev.isPinned));
    return () => d?.dispose();
  }, [props.api]);

  useEffect(() => {
    setParamBundleId(rawParamBundleId);
  }, [rawParamBundleId]);

  useEffect(() => {
    setParamPinned(rawParamPinned);
  }, [rawParamPinned]);

  useEffect(() => {
    const onParams = (
      props.api as unknown as {
        onDidParametersChange?: (fn: (p: Record<string, unknown>) => void) => {
          dispose: () => void;
        };
      }
    ).onDidParametersChange;
    const d = onParams?.((next) => {
      if (!next) return;
      if ("bundleId" in next) {
        setParamBundleId(typeof next.bundleId === "string" ? next.bundleId : undefined);
      }
      if ("pinned" in next) {
        setParamPinned(next.pinned === true);
      }
    });
    return () => d?.dispose();
  }, [props.api]);

  useEffect(() => {
    setApiTitle(props.api.title);
    const d = props.api.onDidTitleChange?.((ev) => setApiTitle(ev.title));
    return () => d?.dispose();
  }, [props.api]);

  useEffect(() => {
    const syncBinding = () => setBinding(listPaneBindings().find((b) => b.panelId === id));
    syncBinding();
    const offBindings = onPaneBindingsChange(syncBinding);
    const syncDefault = () => setDefaultBundleId(getDefaultBundleId());
    syncDefault();
    const offList = onBundleListChange(syncDefault);
    return () => {
      offBindings();
      offList();
    };
  }, [id]);

  const isBundleViewer = getRegistryEntry(key)?.bundleView === true || binding !== undefined;
  const boundBundleId = isBundleViewer
    ? resolvePaneBundleId(paramBundleId, binding ? binding.bundleId || undefined : defaultBundleId)
    : undefined;

  const [bundle, setBundle] = useState<LoadedBundle | undefined>(() =>
    boundBundleId ? getBundle(boundBundleId) : undefined,
  );

  useEffect(() => {
    if (!boundBundleId) {
      setBundle(undefined);
      return;
    }
    setBundle(getBundle(boundBundleId));
    const offBundle = onBundleChange(boundBundleId, (next) => setBundle(next));
    const offList = onBundleListChange(() => setBundle(getBundle(boundBundleId)));
    return () => {
      offBundle();
      offList();
    };
  }, [boundBundleId]);

  const meta = getPanelMeta(key);
  const componentTitle = meta?.title ?? (apiTitle || key);
  const bundleTitle = bundle ? bundle.title || bundle.slug : undefined;
  const hoverText = formatTabHoverText({
    componentTitle,
    bundleTitle,
    description: meta?.description,
  });

  const isPinned = !isDocEdge && (apiPinned || paramPinned);

  // Sync hover tooltip (`title`), accessible name (`aria-label`), `.dv-tab--pinned`,
  // and document-edge `--tab-accent` onto Dockview's outer `.dv-tab` element.
  // Dockview replaces `.dv-tab` wrappers when a tab is dragged across groups or
  // reordered via `api.moveTo` (e.g. Pin tab) without unmounting `ColoredTab`, so
  // re-bind to the current `.closest(".dv-tab")` and re-attach the MutationObserver
  // whenever group, location, move, or layout changes occur.
  useEffect(() => {
    let disposed = false;
    let boundTab: HTMLElement | null = null;
    let observer: MutationObserver | null = null;
    let rafId: number | null = null;

    const applyAttributes = (tab: HTMLElement) => {
      if (tab.getAttribute("title") !== hoverText) {
        tab.setAttribute("title", hoverText);
      }
      if (tab.getAttribute("aria-label") !== hoverText) {
        tab.setAttribute("aria-label", hoverText);
      }
      if (isPinned) {
        tab.classList.add("dv-tab--pinned");
      } else if (!props.api.isPinned) {
        tab.classList.remove("dv-tab--pinned");
      }
      if (isDocEdge) {
        tab.style.setProperty("--tab-accent", accent);
      }
    };

    const bindCurrentTab = () => {
      if (disposed) return;
      const tab = rootRef.current?.closest(".dv-tab") as HTMLElement | null;
      if (!tab) return;
      if (boundTab !== tab) {
        observer?.disconnect();
        boundTab = tab;
        observer =
          typeof MutationObserver !== "undefined"
            ? new MutationObserver(() => {
                if (!disposed && boundTab === tab) applyAttributes(tab);
              })
            : null;
        observer?.observe(tab, { attributes: true, attributeFilter: ["aria-label", "title"] });
      }
      applyAttributes(tab);
    };

    const scheduleRebind = () => {
      bindCurrentTab();
      queueMicrotask(bindCurrentTab);
      if (typeof requestAnimationFrame === "function") {
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = null;
          bindCurrentTab();
        });
      }
    };

    bindCurrentTab();

    const disposables = [
      props.api.onDidTitleChange?.(() => scheduleRebind()),
      props.api.onDidGroupChange?.(() => scheduleRebind()),
      props.api.onDidLocationChange?.(() => scheduleRebind()),
      props.api.onDidActiveChange?.(() => scheduleRebind()),
      props.api.onDidChangePinned?.(() => scheduleRebind()),
      props.containerApi?.onDidMovePanel?.((ev) => {
        if (ev.panel.id === props.api.id) scheduleRebind();
      }),
      props.containerApi?.onDidLayoutChange?.(() => scheduleRebind()),
    ];

    return () => {
      disposed = true;
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      for (const d of disposables) d?.dispose();
      observer?.disconnect();
      if (boundTab) {
        if (!props.api.isPinned) {
          boundTab.classList.remove("dv-tab--pinned");
        }
        if (isDocEdge) {
          boundTab.style.removeProperty("--tab-accent");
        }
      }
    };
  }, [hoverText, isPinned, isDocEdge, accent, props.api, props.containerApi]);

  // Document edge: tag the group root so DocumentEdge.css can style the
  // collapsed strip (Dockview toggles .dv-edge-collapsed on it), expand on
  // phone when tapping empty strip space below the tabs, and block Delete /
  // Backspace from closing the edge tabs.
  useEffect(() => {
    if (!isDocEdge) return;
    const root = rootRef.current?.closest(".dv-groupview") as HTMLElement | null;
    if (!root) return;
    root.classList.add("exo-doc-edge");
    const onStripClick = (e: MouseEvent) => {
      if (!root.closest(".exo-phone")) return;
      if (!props.api.group.api.isCollapsed()) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".dv-tabs-and-actions-container") || target.closest(".dv-tab")) return;
      props.api.group.api.expand();
      props.api.group.activePanel?.api.setActive();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(".dv-tabs-container")) {
        e.stopPropagation();
      }
    };
    root.addEventListener("click", onStripClick);
    root.addEventListener("keydown", onKeyDown, true);
    return () => {
      root.removeEventListener("click", onStripClick);
      root.removeEventListener("keydown", onKeyDown, true);
      if (!root.querySelector(".exo-tab--doc")) {
        root.classList.remove("exo-doc-edge");
      }
    };
  }, [isDocEdge, props.api]);

  function onClick(e: React.MouseEvent<HTMLDivElement>) {
    const wasActive = wasActiveRef.current;
    const start = pressStartRef.current;
    wasActiveRef.current = false;
    pressStartRef.current = null;

    if (isDocEdge) return; // Dockview expands/collapses the edge on tab click
    if (!wasActive) return;

    const target = e.target as HTMLElement | null;
    if (target?.closest(".dv-default-tab-action")) return;

    if (start) {
      // Long-press (>= 450ms) opens context menu on touch; drag (> 10px) is not a tap/click.
      if (Date.now() - start.time >= 450) return;
      if (
        (e.clientX !== 0 || e.clientY !== 0) &&
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10
      ) {
        return;
      }
    }

    togglePanelControls(props.api.id);
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: outer wrapper around DockviewDefaultTab (which contains buttons); keyboard tab navigation is handled by Dockview
    <div
      ref={rootRef}
      className={`exo-tab${isDocEdge ? " exo-tab--doc" : ""}${isPinned ? " exo-tab--pinned" : ""}`}
      style={{ color: accent, "--tab-glyph": glyph, "--tab-accent": accent } as React.CSSProperties}
      onPointerDownCapture={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement | null)?.closest(".dv-default-tab-action")) {
          wasActiveRef.current = false;
          pressStartRef.current = null;
          return;
        }
        wasActiveRef.current = props.api.group.activePanel?.id === props.api.id;
        pressStartRef.current = { time: Date.now(), x: e.clientX, y: e.clientY };
      }}
      onClick={onClick}
    >
      <DockviewDefaultTab {...props} title={hoverText} hideClose={isDocEdge || isPinned} />
    </div>
  );
}
