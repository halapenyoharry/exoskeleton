// The controls of a panel, as Dockview panels. A panel *declares* its
// panes (manifest.panes: PanelPane[], registered in src/chrome/panes); the
// host renders them here inside a per-panel nested Dockview:
//
//   DockviewReact (boundedWithinViewport, draggable, floatable, hideBorders)
//   ├ "__view" panel ("view", hideClose) -> the panel's content
//   ├ one panel per declared pane ("look", "structure", "motion", …)
//   └ "__panel" ("Panel") -> window / move / follow / accent / about
//
// Controls are shown by default; clicking or tapping the already-active
// outer tab toggles all control panels off/on while preserving their last
// saved arrangement (`controlsVisible` + `controlsLayout` in panel params).
//
// dockview-react renders nested components through React portals, so the
// context below crosses every boundary intact; all state stays in the
// panel's params.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DockviewDefaultTab,
  DockviewReact,
  themeGithubDark,
  type DockviewApi,
  type DockviewPanelApi,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
  type SerializedDockview,
} from "dockview-react";
import {
  arrangeDefaultControlsLayout,
  buildControlSectionsState,
  hasAnyVisibleControlPanel,
  hideSingleControlPanel,
  restoreControlsLayout,
  SETTINGS_PANEL_ID,
  shouldPersistControlsLayout,
  showSingleControlPanel,
  stripNonViewPanels,
  VIEW_PANEL_ID,
  type ArrangeControlsOptions,
  type ControlSectionDecl,
  type DockviewLike,
} from "./chrome/controls-layout";
import { registerPanelControls, updatePanelControls } from "./panes-visibility";
import { PanelMenuButton } from "./PanelMenuButton";
import { Segmented, SwatchPicker, Toggle } from "./components/toolbar/Toolbar";
import {
  getOptions,
  onOptions,
  getText,
  onText,
  type RuntimeOption,
} from "./chrome/runtime-options";
import { emitPanelMenu } from "./panel-menu";
import {
  argsToValue,
  describePaneCells,
  encodeSegment,
  findNode,
  panelBase,
  type OscNode,
} from "./osc/describe";
import { publishDescription, withdrawDescription } from "./osc/described";
import { subscribeOsc, type OscArg } from "./osc/index";
import type { PaneCell, PanelPane } from "./panel-manifest";
import pkg from "../package.json";
import "./PanelPanes.css";

const ACCENTS = ["#7ddff5", "#ffb454", "#7dffb0", "#ff7da8", "#b69cff"];

type Params = Record<string, unknown>;

/**
 * The panel's params, as Dockview renders the panel with them (PanelRoot
 * passes the panel's props.params), and a writer. Not api.getParameters():
 * in this Dockview it starts empty and then holds only the last
 * updateParameters patch, so a cell would lose its value whenever anything
 * else wrote a param (switching tabs writes controlsTab).
 */
function useParams(api: DockviewPanelApi, panelParams: Params): [Params, (patch: Params) => void] {
  const write = useCallback((patch: Params) => api.updateParameters(patch), [api]);
  return [panelParams, write];
}

// ---------------------------------------------------------------- cells

function useCellOptions(panelId: string, cell: PaneCell): RuntimeOption[] {
  const key = cell.optionsFrom;
  const [rt, setRt] = useState<RuntimeOption[]>(() => (key ? getOptions(panelId, key) : []));
  useEffect(() => {
    if (!key) return;
    setRt(getOptions(panelId, key));
    return onOptions(panelId, key, setRt);
  }, [panelId, key]);
  if (key) return rt;
  return (cell.options ?? []).map((o) => ({ value: o.value, label: o.label ?? o.value }));
}

function SelectCell({
  panelId,
  cell,
  value,
  onChange,
}: {
  panelId: string;
  cell: PaneCell;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const opts = useCellOptions(panelId, cell);
  const tip = cell.tooltip ?? cell.label;
  if (opts.length === 0)
    return (
      <span className="pp-dim" title={tip}>
        no {cell.label}s
      </span>
    );
  const cur = value == null ? "" : String(value);
  if (opts.length <= 4) {
    return (
      <Segmented<string>
        label={cell.label}
        title={tip}
        value={cur}
        onChange={(v) => onChange(v)}
        options={opts.map((o) => ({ value: o.value, label: o.label, title: o.title ?? o.label }))}
      />
    );
  }
  return (
    <select
      className="pp-select"
      aria-label={cell.label}
      title={tip}
      value={cur}
      onChange={(e) => onChange(e.target.value || null)}
    >
      {!opts.some((o) => o.value === cur) && <option value="">{"— pick —"}</option>}
      {opts.map((o) => (
        <option key={o.value} value={o.value} title={o.title}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function TextCell({ panelId, cell }: { panelId: string; cell: PaneCell }) {
  const key = cell.textFrom ?? cell.action ?? cell.label;
  const [text, setText] = useState(() => getText(panelId, key));
  useEffect(() => {
    setText(getText(panelId, key));
    return onText(panelId, key, setText);
  }, [panelId, key]);
  return (
    <button
      type="button"
      className="pp-text"
      data-action-item={cell.action ?? key}
      title={cell.tooltip ?? cell.label}
      onClick={() => emitPanelMenu(panelId, cell.action ?? key)}
    >
      {text || cell.label}
    </button>
  );
}

function MenuCell({ cell }: { cell: PaneCell }) {
  const ctx = useContext(PanelPanesCtx);
  if (!ctx) return null;
  return (
    <PanelMenuButton
      panelId={ctx.panelId}
      api={ctx.api}
      containerApi={ctx.containerApi}
      structural={!!ctx.titlePane}
      className={`pp-action${cell.tooltip ? "" : ""}`}
    />
  );
}

function CellView({
  panelId,
  cell,
  value,
  onChange,
}: {
  panelId: string;
  cell: PaneCell;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const tip = cell.tooltip ?? cell.label;
  const numeric = typeof value === "number";
  const coerce = (s: string) => (numeric ? Number(s) : s);
  switch (cell.type) {
    case "menu":
      return <MenuCell cell={cell} />;
    case "action":
      return (
        <button
          type="button"
          className="pp-action"
          data-action-item={cell.action ?? cell.label}
          aria-label={cell.label}
          title={cell.tooltip ?? cell.label}
          onClick={() => emitPanelMenu(panelId, cell.action ?? cell.label)}
        >
          {cell.icon ?? cell.label}
        </button>
      );
    case "text":
      return <TextCell panelId={panelId} cell={cell} />;
    case "segmented":
      return (
        <Segmented<string>
          label={cell.label}
          title={tip}
          value={String(value)}
          onChange={(v) => onChange(coerce(v))}
          options={(cell.options ?? []).map((o) => ({
            value: o.value,
            label: o.label ?? o.value,
            icon: o.icon,
            title: o.label ?? o.value,
          }))}
        />
      );
    case "select":
      return <SelectCell panelId={panelId} cell={cell} value={value} onChange={onChange} />;
    case "toggle":
      return <Toggle label={cell.label} title={tip} checked={!!value} onChange={onChange} />;
    case "swatch":
      return (
        <SwatchPicker<string>
          label={cell.label}
          title={tip}
          value={String(value)}
          onChange={(v) => onChange(coerce(v))}
          options={(cell.options ?? []).map((o) => ({
            value: o.value,
            color: o.color ?? o.value,
            title: o.label ?? o.value,
          }))}
        />
      );
    case "stepper": {
      const step = cell.step ?? 1;
      const n = typeof value === "number" ? value : 0;
      const clamp = (x: number) =>
        Math.min(cell.max ?? Infinity, Math.max(cell.min ?? -Infinity, x));
      return (
        // biome-ignore lint/a11y/useSemanticElements: div with role="group" avoids browser fieldset border and flex layout quirks
        <div className="pp-stepper" title={tip} role="group" aria-label={cell.label}>
          <button
            type="button"
            aria-label={`decrease ${cell.label}`}
            onClick={() => onChange(clamp(n - step))}
          >
            −
          </button>
          <output>{n}</output>
          <button
            type="button"
            aria-label={`increase ${cell.label}`}
            onClick={() => onChange(clamp(n + step))}
          >
            +
          </button>
        </div>
      );
    }
    case "dial":
      return (
        <input
          className="pp-dial"
          type="range"
          aria-label={cell.label}
          title={tip}
          min={cell.min ?? 0}
          max={cell.max ?? 1}
          step={cell.step ?? 0.01}
          value={typeof value === "number" ? value : 0}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      );
  }
}

function Cell({
  panelId,
  cell,
  params,
  write,
}: {
  panelId: string;
  cell: PaneCell;
  params: Params;
  write: (p: Params) => void;
}) {
  const bare = cell.type === "action" || cell.type === "text" || cell.type === "menu";
  const param = cell.param ?? "";
  return (
    <div className={bare ? "pp-cell pp-cell--bare" : "pp-cell"}>
      {!bare && (
        <span className="pp-cell-caption" title={cell.tooltip}>
          {cell.label}
        </span>
      )}
      <CellView
        panelId={panelId}
        cell={cell}
        value={param ? params[param] : undefined}
        onChange={(v) => param && write({ [param]: v })}
      />
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pp-row">
      <span className="pp-row-label">{label}</span>
      {children}
    </div>
  );
}

/** The "Panel" settings section every grid panel gets: window, move, follow, accent, about. */
function PanelSettings({
  api,
  containerApi,
  params,
  write,
  about,
}: {
  api: DockviewPanelApi;
  containerApi: DockviewApi;
  params: Params;
  write: (x: Params) => void;
  about?: { description?: string; docs?: string };
}) {
  const [maxed, setMaxed] = useState(() => api.group.api.isMaximized());
  const others = containerApi.groups.filter(
    (g) => g.id !== api.group.id && g.api.location.type === "grid",
  );
  const accent = typeof params.accent === "string" ? params.accent : ACCENTS[0];
  return (
    <div className="pp-stack">
      <Row label="Window">
        <button
          type="button"
          className="pp-btn"
          onClick={() => {
            if (maxed) api.group.api.exitMaximized();
            else api.group.api.maximize();
            setMaxed(!maxed);
          }}
        >
          {maxed ? "Restore" : "Maximize"}
        </button>
        <button
          type="button"
          className="pp-btn pp-btn--popout"
          onClick={() => containerApi.addPopoutGroup(api.group)}
        >
          Pop out
        </button>
      </Row>
      <Row label="Move to…">
        {others.length === 0 && <span className="pp-dim">no other groups</span>}
        {others.map((g, i) => (
          <button
            key={g.id}
            type="button"
            className="pp-btn"
            title={`Move into group ${g.id}`}
            onClick={() => api.moveTo({ group: g, position: "center" })}
          >
            {g.activePanel?.title ?? g.panels[0]?.title ?? `group ${i + 1}`}
          </button>
        ))}
      </Row>
      <Row label="Follow active document">
        <Toggle
          label="follow"
          title="Follow the active document in the editor"
          checked={params.followActive !== false}
          onChange={(v) => write({ followActive: v })}
        />
      </Row>
      <Row label="Accent">
        <SwatchPicker<string>
          label="Accent"
          value={accent}
          onChange={(v) => write({ accent: v })}
          options={ACCENTS.map((c) => ({ value: c, color: c, title: c }))}
        />
      </Row>
      <div className="pp-about">
        <div className="pp-about-title">About</div>
        {about?.description && <p>{about.description}</p>}
        {about?.docs && (
          <p>
            <a href={about.docs} target="_blank" rel="noreferrer">
              Docs
            </a>
          </p>
        )}
        <p className="pp-dim">Exoskeleton v{pkg.version}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- layout

interface Ctx {
  panelId: string;
  api: DockviewPanelApi;
  containerApi: DockviewApi;
  panes: PanelPane[];
  titlePane?: string;
  params: Params;
  write: (p: Params) => void;
  about?: { description?: string; docs?: string };
  content: ReactNode;
}

const PanelPanesCtx = createContext<Ctx | null>(null);

function ViewPanel(_props: IDockviewPanelProps) {
  const ctx = useContext(PanelPanesCtx);
  return <div className="pp-view-cell">{ctx?.content}</div>;
}

/** One control panel inside the panel's nested Dockview. */
function ControlsTab(props: IDockviewPanelProps<{ paneId: string }>) {
  const ctx = useContext(PanelPanesCtx);
  if (!ctx) return null;
  const { panelId, api, containerApi, panes, params, write, about } = ctx;
  const id = props.params?.paneId ?? props.api.id;
  let inner: ReactNode = null;
  if (id === SETTINGS_PANEL_ID) {
    inner = (
      <PanelSettings
        api={api}
        containerApi={containerApi}
        params={params}
        write={write}
        about={about}
      />
    );
  } else {
    const pane = panes.find((p) => p.id === id);
    if (pane?.body) {
      inner = (
        <div className={pane.body.layout === "grid" ? "pp-grid" : "pp-stack"}>
          {pane.body.cells.map((c, i) => (
            <Cell
              key={c.param ?? c.action ?? c.textFrom ?? i}
              panelId={panelId}
              cell={c}
              params={params}
              write={write}
            />
          ))}
        </div>
      );
    }
  }
  return (
    <div className="pp-controls">
      <div className="pp-pane-scroll">
        <div className="pp-pane" data-controls-tab={id}>
          {inner}
        </div>
      </div>
    </div>
  );
}

const nestedComponents = { view: ViewPanel, controls: ControlsTab };

/** The view panel is permanent; individual control panels can be closed. */
function InnerPanelTab(props: IDockviewPanelHeaderProps) {
  return <DockviewDefaultTab {...props} hideClose={props.api.id === VIEW_PANEL_ID} />;
}

export interface PanelPanesProps {
  panelId: string;
  api: DockviewPanelApi;
  containerApi: DockviewApi;
  panes: PanelPane[];
  titlePane?: string;
  /** Default true. */
  settingsPane?: boolean;
  /** The panel's own params (props.params of the panel). */
  panelParams?: Params;
  about?: { description?: string; docs?: string };
  children: ReactNode;
}

const NO_PARAMS: Params = {};

export function PanelPanes({
  panelId,
  api,
  containerApi,
  panes,
  titlePane,
  settingsPane = true,
  panelParams = NO_PARAMS,
  about,
  children,
}: PanelPanesProps) {
  const [params, write] = useParams(api, panelParams);

  // Publish declared pane cells over OSCQuery-shaped descriptions and apply incoming OSC writes.
  // Stays active regardless of whether control panels are currently hidden or shown.
  const { hasDeclaredPanes, optionsFromKeys, paramMap, actionMap } = useMemo(() => {
    const keys = new Set<string>();
    const pMap = new Map<string, string>();
    const aMap = new Map<string, string>();
    let hasPanes = false;
    for (const pane of panes) {
      if (pane.kind !== "pane" || !pane.body?.cells) continue;
      if (pane.body.cells.length > 0) hasPanes = true;
      for (const cell of pane.body.cells) {
        if (cell.type === "text" || cell.type === "menu") continue;
        if (cell.type === "action") {
          if (cell.action) aMap.set(encodeSegment(cell.action), cell.action);
          continue;
        }
        if (cell.param) pMap.set(encodeSegment(cell.param), cell.param);
        if (cell.optionsFrom) keys.add(cell.optionsFrom);
      }
    }
    return {
      hasDeclaredPanes: hasPanes,
      optionsFromKeys: [...keys],
      paramMap: pMap,
      actionMap: aMap,
    };
  }, [panes]);

  const [runtimeOpts, setRuntimeOpts] = useState<
    Record<string, { value: string; label?: string }[]>
  >(() => {
    const init: Record<string, { value: string; label?: string }[]> = {};
    for (const key of optionsFromKeys) {
      const opts = getOptions(panelId, key);
      if (opts.length > 0) init[key] = opts.map((o) => ({ value: o.value, label: o.label }));
    }
    return init;
  });
  useEffect(() => {
    if (optionsFromKeys.length === 0) return;
    const sync = () => {
      const next: Record<string, { value: string; label?: string }[]> = {};
      for (const key of optionsFromKeys) {
        const opts = getOptions(panelId, key);
        if (opts.length > 0) next[key] = opts.map((o) => ({ value: o.value, label: o.label }));
      }
      setRuntimeOpts(next);
    };
    sync();
    const unsubs = optionsFromKeys.map((key) => onOptions(panelId, key, sync));
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [panelId, optionsFromKeys]);

  const hostNodeRef = useRef<OscNode | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const paramMapRef = useRef(paramMap);
  paramMapRef.current = paramMap;
  const actionMapRef = useRef(actionMap);
  actionMapRef.current = actionMap;

  useEffect(() => {
    if (!hasDeclaredPanes) {
      hostNodeRef.current = null;
      return;
    }
    const node = describePaneCells(panelBase(panelId), panes, params, runtimeOpts);
    hostNodeRef.current = node;
    publishDescription(panelId, "host", node);
  }, [panelId, hasDeclaredPanes, panes, params, runtimeOpts]);

  useEffect(() => {
    if (!hasDeclaredPanes) return;
    const base = panelBase(panelId);
    const handle = (address: string, args: OscArg[]) => {
      const root = hostNodeRef.current;
      if (!root) return;
      const target = findNode(root, address);
      if (!target) return;
      if (target.TYPE === "N") {
        const actionPrefix = `${base}/action/`;
        if (address.startsWith(actionPrefix)) {
          const actionName = actionMapRef.current.get(address.slice(actionPrefix.length));
          if (actionName) emitPanelMenu(panelId, actionName);
        }
        return;
      }
      const paramPrefix = `${base}/`;
      if (!address.startsWith(paramPrefix)) return;
      const paramName = paramMapRef.current.get(address.slice(paramPrefix.length));
      if (!paramName) return;
      const decoded = argsToValue(target, args);
      if (decoded === undefined) return;
      let next: unknown = decoded;
      const cur = paramsRef.current[paramName];
      if (typeof decoded === "string" && typeof cur === "number") {
        const asNum = Number(decoded);
        if (decoded.trim() !== "" && Number.isFinite(asNum)) next = asNum;
      }
      write({ [paramName]: next });
    };
    const u1 = subscribeOsc(`${base}/*`, handle);
    const u2 = subscribeOsc(`${base}/action/*`, handle);
    return () => {
      u1();
      u2();
      withdrawDescription(panelId, "host");
    };
  }, [panelId, hasDeclaredPanes, write]);

  // Panels in an edge group never get the "Panel" tab, and only get control
  // panels when they declare panes of their own.
  const inEdge = !!titlePane || api.location?.type === "edge";
  const effectiveSettingsPane = settingsPane && !inEdge;
  const paneSections: ControlSectionDecl[] = useMemo(
    () =>
      panes
        .filter((p) => p.kind === "pane")
        .map((p) => ({ id: p.id, label: p.label, tabGroup: p.tabGroup })),
    [panes],
  );
  const hasControls = paneSections.length > 0 || effectiveSettingsPane;

  const rootElRef = useRef<HTMLDivElement | null>(null);
  const [innerApi, setInnerApi] = useState<DockviewApi | null>(null);
  const innerApiRef = useRef<DockviewApi | null>(null);
  const togglingRef = useRef(false);
  const disposedRef = useRef(false);
  const layoutTimerRef = useRef<number>(0);

  const controlsVisibleRef = useRef<boolean>(panelParams.controlsVisible !== false);
  const controlsLayoutRef = useRef<SerializedDockview | undefined>(
    panelParams.controlsLayout && typeof panelParams.controlsLayout === "object"
      ? (panelParams.controlsLayout as SerializedDockview)
      : undefined,
  );

  const getArrangeOpts = useCallback((): ArrangeControlsOptions => {
    const el = rootElRef.current;
    const width = api.width > 0 ? api.width : (el?.clientWidth ?? 0);
    const height = api.height > 0 ? api.height : (el?.clientHeight ?? 0);
    return {
      width,
      height,
      sections: paneSections,
      hasSettings: effectiveSettingsPane,
      plain: inEdge,
      activeTab:
        typeof paramsRef.current.controlsTab === "string"
          ? paramsRef.current.controlsTab
          : undefined,
    };
  }, [api, paneSections, effectiveSettingsPane, inEdge]);

  const arrangeOptsRef = useRef(getArrangeOpts);
  arrangeOptsRef.current = getArrangeOpts;

  const syncControlsRegistry = useCallback(() => {
    const dock = innerApiRef.current as unknown as DockviewLike | null;
    updatePanelControls(panelId, {
      visible: controlsVisibleRef.current,
      sections: buildControlSectionsState(dock, paneSections, effectiveSettingsPane),
    });
  }, [panelId, paneSections, effectiveSettingsPane]);

  const toggleAll = useCallback(() => {
    const dockApi = innerApiRef.current;
    if (!dockApi) return;
    const dock = dockApi as unknown as DockviewLike;
    window.clearTimeout(layoutTimerRef.current);

    if (controlsVisibleRef.current) {
      if (hasAnyVisibleControlPanel(dock)) {
        controlsLayoutRef.current = dock.toJSON();
      }
      togglingRef.current = true;
      controlsVisibleRef.current = false;
      try {
        stripNonViewPanels(dock);
        api.updateParameters({
          controlsVisible: false,
          ...(controlsLayoutRef.current ? { controlsLayout: controlsLayoutRef.current } : {}),
        });
      } finally {
        queueMicrotask(() => {
          togglingRef.current = false;
        });
      }
    } else {
      togglingRef.current = true;
      controlsVisibleRef.current = true;
      try {
        const opts = arrangeOptsRef.current();
        const restored = restoreControlsLayout(dock, controlsLayoutRef.current, opts);
        if (!restored || !controlsLayoutRef.current) {
          controlsLayoutRef.current = dock.toJSON();
        }
        api.updateParameters({
          controlsVisible: true,
          controlsLayout: controlsLayoutRef.current,
        });
      } finally {
        queueMicrotask(() => {
          togglingRef.current = false;
        });
      }
    }
    syncControlsRegistry();
  }, [api, syncControlsRegistry]);

  const toggleSection = useCallback(
    (sectionId: string) => {
      const dockApi = innerApiRef.current;
      if (!dockApi) return;
      const dock = dockApi as unknown as DockviewLike;
      window.clearTimeout(layoutTimerRef.current);
      const isShowing = Boolean(dock.getPanel(sectionId));

      togglingRef.current = true;
      try {
        if (isShowing) {
          const { snapshotBeforeRemove, becameEmpty } = hideSingleControlPanel(dock, sectionId);
          if (becameEmpty) {
            controlsVisibleRef.current = false;
            if (snapshotBeforeRemove) {
              controlsLayoutRef.current = snapshotBeforeRemove;
            }
            api.updateParameters({
              controlsVisible: false,
              ...(controlsLayoutRef.current ? { controlsLayout: controlsLayoutRef.current } : {}),
            });
          } else {
            controlsLayoutRef.current = dock.toJSON();
            api.updateParameters({ controlsLayout: controlsLayoutRef.current });
          }
        } else {
          controlsVisibleRef.current = true;
          showSingleControlPanel(dock, sectionId, {
            ...arrangeOptsRef.current(),
            savedLayout: controlsLayoutRef.current,
          });
          controlsLayoutRef.current = dock.toJSON();
          api.updateParameters({
            controlsVisible: true,
            controlsLayout: controlsLayoutRef.current,
          });
        }
      } finally {
        queueMicrotask(() => {
          togglingRef.current = false;
        });
      }
      syncControlsRegistry();
    },
    [api, syncControlsRegistry],
  );

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      window.clearTimeout(layoutTimerRef.current);
    };
  }, []);

  // StrictMode-safe host controls registration: registers on mount / remount
  // whenever `hasControls` is true and refreshes whenever `innerApi` settles.
  useEffect(() => {
    if (!hasControls) return;
    const dock = innerApi as unknown as DockviewLike | null;
    const unregister = registerPanelControls(panelId, {
      visible: controlsVisibleRef.current,
      toggleAll,
      sections: buildControlSectionsState(dock, paneSections, effectiveSettingsPane),
      toggleSection,
    });
    return () => {
      unregister();
    };
  }, [
    panelId,
    hasControls,
    innerApi,
    paneSections,
    effectiveSettingsPane,
    toggleAll,
    toggleSection,
  ]);

  // Attach nested Dockview event listeners cleanly inside useEffect for StrictMode.
  useEffect(() => {
    if (!innerApi || !hasControls) return;
    const dock = innerApi as unknown as DockviewLike;

    const d1 = innerApi.onDidActivePanelChange((ev) => {
      if (ev.panel && ev.panel.id !== VIEW_PANEL_ID && !togglingRef.current) {
        api.updateParameters({ controlsTab: ev.panel.id });
      }
    });

    const d2 = innerApi.onDidLayoutChange(() => {
      if (disposedRef.current) return;
      if (
        !shouldPersistControlsLayout({
          isToggling: togglingRef.current,
          controlsVisible: controlsVisibleRef.current,
          innerApi: dock,
        })
      ) {
        return;
      }
      controlsLayoutRef.current = dock.toJSON();
      window.clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = window.setTimeout(() => {
        if (
          disposedRef.current ||
          togglingRef.current ||
          !controlsVisibleRef.current ||
          !controlsLayoutRef.current
        ) {
          return;
        }
        api.updateParameters({ controlsLayout: controlsLayoutRef.current });
      }, 150);
    });

    const d3 = innerApi.onDidAddPanel(() => {
      if (!disposedRef.current) syncControlsRegistry();
    });

    const d4 = innerApi.onDidRemovePanel(() => {
      if (disposedRef.current) return;
      if (!togglingRef.current && controlsVisibleRef.current && !hasAnyVisibleControlPanel(dock)) {
        window.clearTimeout(layoutTimerRef.current);
        controlsVisibleRef.current = false;
        api.updateParameters({
          controlsVisible: false,
          ...(controlsLayoutRef.current ? { controlsLayout: controlsLayoutRef.current } : {}),
        });
      }
      syncControlsRegistry();
    });

    return () => {
      d1.dispose();
      d2.dispose();
      d3.dispose();
      d4.dispose();
    };
  }, [innerApi, hasControls, api, syncControlsRegistry]);

  const onReady = useCallback((e: DockviewReadyEvent) => {
    innerApiRef.current = e.api;
    const dock = e.api as unknown as DockviewLike;
    const opts = arrangeOptsRef.current();

    togglingRef.current = true;
    try {
      if (controlsVisibleRef.current) {
        if (controlsLayoutRef.current) {
          const restored = restoreControlsLayout(dock, controlsLayoutRef.current, opts);
          if (!restored) {
            controlsLayoutRef.current = dock.toJSON();
          }
        } else {
          arrangeDefaultControlsLayout(dock, opts);
          controlsLayoutRef.current = dock.toJSON();
        }
      } else {
        if (controlsLayoutRef.current) {
          const restored = restoreControlsLayout(dock, controlsLayoutRef.current, opts);
          if (!restored) {
            controlsLayoutRef.current = dock.toJSON();
          }
        } else {
          arrangeDefaultControlsLayout(dock, opts);
          controlsLayoutRef.current = dock.toJSON();
        }
        stripNonViewPanels(dock);
      }
    } finally {
      queueMicrotask(() => {
        togglingRef.current = false;
      });
    }
    setInnerApi(e.api);
  }, []);

  return (
    <PanelPanesCtx.Provider
      value={{
        panelId,
        api,
        containerApi,
        panes,
        titlePane,
        params,
        write,
        about,
        content: children,
      }}
    >
      {hasControls ? (
        <div className="pp-root" ref={rootElRef}>
          {titlePane && <div className="pp-title">{titlePane}</div>}
          <div className="pp-dock-host">
            <DockviewReact
              theme={themeGithubDark}
              components={nestedComponents}
              defaultTabComponent={InnerPanelTab}
              getTabContextMenuItems={({ panel }) =>
                panel.id === VIEW_PANEL_ID ? [] : ["close", "float"]
              }
              onReady={onReady}
              floatingGroupBounds="boundedWithinViewport"
              hideBorders
            />
          </div>
        </div>
      ) : (
        <div className="pp-root pp-root--plain" ref={rootElRef}>
          {titlePane && <div className="pp-title">{titlePane}</div>}
          <div className="pp-view-cell">{children}</div>
        </div>
      )}
    </PanelPanesCtx.Provider>
  );
}
