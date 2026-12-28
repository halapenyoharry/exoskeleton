import { useEffect, useRef, useState } from "react";
import { DockviewDefaultTab, type IDockviewPanelHeaderProps } from "dockview-react";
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
};

/** Resolve a panel id to the component key the accent/glyph maps use.
 *  Exact match first; then longest-prefix match so spawned clones
 *  ("json-tree-x3f9" from the header + button) inherit their family's
 *  identity instead of falling back to the neutral dot. */
export function resolveComponentKey(id: string): string | undefined {
  if (id in glyphs || id in accents) return id;
  let best: string | undefined;
  for (const key of Object.keys(glyphs)) {
    if (id.startsWith(`${key}-`) && (!best || key.length > best.length)) {
      best = key;
    }
  }
  return best;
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
  // Phone tap-to-focus: was this tab already active when the press began?
  const wasActiveRef = useRef(false);
  const [apiPinned, setApiPinned] = useState(() => Boolean(props.api.isPinned));

  useEffect(() => {
    setApiPinned(Boolean(props.api.isPinned));
    const d = props.api.onDidChangePinned?.((ev) => setApiPinned(ev.isPinned));
    return () => d?.dispose();
  }, [props.api]);

  const isPinned = !isDocEdge && (apiPinned || props.params?.pinned === true);

  // Sync .dv-tab--pinned onto Dockview's outer .dv-tab when using the host
  // params.pinned fallback (on mount, update, or workspace restore).
  useEffect(() => {
    const tab = rootRef.current?.closest(".dv-tab") as HTMLElement | null;
    if (!tab) return;
    if (isPinned) {
      tab.classList.add("dv-tab--pinned");
    } else if (!props.api.isPinned) {
      tab.classList.remove("dv-tab--pinned");
    }
    return () => {
      if (!props.api.isPinned) {
        tab.classList.remove("dv-tab--pinned");
      }
    };
  }, [isPinned, props.api]);

  // Document edge: the active tab's accent bar is drawn on Dockview's tab
  // element, which sits outside this wrapper, so hand it the accent too.
  useEffect(() => {
    if (!isDocEdge) return;
    const tab = rootRef.current?.closest(".dv-tab") as HTMLElement | null;
    tab?.style.setProperty("--tab-accent", accent);
    return () => {
      tab?.style.removeProperty("--tab-accent");
    };
  }, [isDocEdge, accent]);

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

  function onClick() {
    if (isDocEdge) return; // Dockview expands/collapses the edge on tab click
    if (!wasActiveRef.current) return;
    const el = rootRef.current;
    // Phone grid only: tap the active tab to maximize, tap again to restore.
    if (!el?.closest(".exo-phone") || el.closest(".exo-deck")) return;
    const g = props.api.group.api;
    if (g.isMaximized()) g.exitMaximized();
    else g.maximize();
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: outer wrapper around DockviewDefaultTab (which contains buttons); keyboard tab navigation is handled by Dockview
    <div
      ref={rootRef}
      className={`exo-tab${isDocEdge ? " exo-tab--doc" : ""}${isPinned ? " exo-tab--pinned" : ""}`}
      style={{ color: accent, "--tab-glyph": glyph, "--tab-accent": accent } as React.CSSProperties}
      onPointerDownCapture={() => {
        wasActiveRef.current = props.api.group.activePanel?.id === props.api.id;
      }}
      onClick={onClick}
    >
      <DockviewDefaultTab {...props} hideClose={isDocEdge || isPinned} />
    </div>
  );
}
