import {
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  PIPELINE_GRAPH_PROJECTION_KEY,
  PIPELINE_GRAPH_PROJECTION_OPTS,
  getBundle,
  graphStats,
  promoteVersionedProjection,
  readBundleProjection,
  recordDerivedProjection,
  useBundleView,
  type BundleViewParams,
  type PipelineGraphNodeProjection,
  type PipelineGraphProjectionData,
} from "../../bundle";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  getSelectedNodeForBundle,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import { onPanelMenu } from "../../panel-menu";
import { useElementSize } from "../../useElementSize";
import {
  buildPipelineGraphLayout,
  computePipelineFitTransform,
  zoomPipelineAroundPoint,
  type PipelineCardNode,
  type PipelineEnclosure,
  type PipelineFlowMode,
  type PipelineWire,
  type PipelineWireMode,
  type StageTransform,
} from "./layout";
import "./PipelineGraphPanel.css";

export interface PipelineGraphParams extends BundleViewParams {
  flow: PipelineFlowMode;
  showCalls: boolean;
  showArtifacts: boolean;
  wireMode: PipelineWireMode;
  edgeLabels: boolean;
  nodeThreshold: number;
}

export const pipelineGraphDefaults: PipelineGraphParams = {
  flow: "wrapped",
  showCalls: true,
  showArtifacts: true,
  wireMode: "order",
  edgeLabels: false,
  nodeThreshold: 1500,
};

const DRAG_THRESHOLD_PX = 4;

function wireMidpoint(path: string): { x: number; y: number } | null {
  const nums = path.match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 4) return null;
  const x1 = Number(nums[0]);
  const y1 = Number(nums[1]);
  const x2 = Number(nums[nums.length - 2]);
  const y2 = Number(nums[nums.length - 1]);
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return null;
  }
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
}

export default function PipelineGraphPanel(props: IDockviewPanelProps<PipelineGraphParams>) {
  const params: PipelineGraphParams = {
    ...pipelineGraphDefaults,
    ...(props.params ?? {}),
  };

  const updateParam = <K extends keyof PipelineGraphParams>(
    key: K,
    value: PipelineGraphParams[K],
  ) => {
    props.api.updateParameters({ [key]: value });
  };

  // Seed default parameters into Dockview panel params so PanelPanes controls reflect active defaults
  useEffect(() => {
    const p = props.params;
    if (
      p?.flow === undefined ||
      p?.showCalls === undefined ||
      p?.showArtifacts === undefined ||
      p?.wireMode === undefined ||
      p?.edgeLabels === undefined
    ) {
      props.api.updateParameters({
        flow: p?.flow ?? pipelineGraphDefaults.flow,
        showCalls: p?.showCalls ?? pipelineGraphDefaults.showCalls,
        showArtifacts: p?.showArtifacts ?? pipelineGraphDefaults.showArtifacts,
        wireMode: p?.wireMode ?? pipelineGraphDefaults.wireMode,
        edgeLabels: p?.edgeLabels ?? pipelineGraphDefaults.edgeLabels,
      });
    }
  }, [
    props.api,
    props.params?.flow,
    props.params?.showCalls,
    props.params?.showArtifacts,
    props.params?.wireMode,
    props.params?.edgeLabels,
  ]);

  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "pipeline-graph",
    title: props.api.title || "pipeline graph",
  });

  // Gate the transform BEFORE running layout (docs/AGENTS-FAQ.md convention).
  const [bypassPerf, setBypassPerf] = useState(false);
  const stats = dyadic ? graphStats(dyadic) : null;
  const nodeCount = stats?.nodeCount ?? 0;
  const isGraph = nodeCount > 0;
  const perfBlocked = nodeCount > params.nodeThreshold && !bypassPerf;

  // Local manual drag overrides for the current bundle + flow
  const [dragOverrides, setDragOverrides] = useState<{
    key: string;
    nodes: Record<string, PipelineGraphNodeProjection>;
  }>({ key: "", nodes: {} });

  const scopeKey = `${bundleId ?? ""}|${params.flow}`;

  const savedNodes = useMemo(() => {
    const currentBundle = bundleId ? (getBundle(bundleId) ?? bundle) : bundle;
    const savedProj = readBundleProjection<PipelineGraphProjectionData>(
      currentBundle,
      PIPELINE_GRAPH_PROJECTION_KEY,
    );
    const fromBundle =
      savedProj?.versioned &&
      savedProj.data?.kind === "exoskeleton.pipeline-graph.v1" &&
      (savedProj.data.flow ?? "wrapped") === params.flow &&
      savedProj.data.nodes
        ? savedProj.data.nodes
        : {};
    const local = dragOverrides.key === scopeKey ? dragOverrides.nodes : {};
    return { ...fromBundle, ...local };
  }, [bundle, bundleId, params.flow, dragOverrides, scopeKey]);

  const layout = useMemo(() => {
    if (!dyadic || !isGraph || perfBlocked) {
      return buildPipelineGraphLayout(undefined);
    }
    return buildPipelineGraphLayout(dyadic, {
      flow: params.flow,
      showArtifacts: params.showArtifacts,
      saved: savedNodes,
    });
  }, [dyadic, isGraph, perfBlocked, params.flow, params.showArtifacts, savedNodes]);

  // Record derived projection on the bundle when no versioned projection exists
  useEffect(() => {
    if (!bundleId || layout.nodes.length === 0 || perfBlocked) return;
    const payload: PipelineGraphProjectionData = {
      kind: "exoskeleton.pipeline-graph.v1",
      flow: params.flow,
      nodes: Object.fromEntries(
        layout.nodes.map((n) => [n.id, { x: n.x, y: n.y, ...(n.pinned ? { pinned: true } : {}) }]),
      ),
    };
    void recordDerivedProjection(
      bundleId,
      PIPELINE_GRAPH_PROJECTION_KEY,
      payload,
      PIPELINE_GRAPH_PROJECTION_OPTS,
    );
  }, [bundleId, layout.nodes, params.flow, perfBlocked]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const size = useElementSize(viewportRef);

  const [transform, setTransform] = useState<StageTransform>({ tx: 0, ty: 0, scale: 1 });
  const transformRef = useRef(transform);
  transformRef.current = transform;

  const fitView = useCallback(() => {
    if (size.width <= 0 || size.height <= 0 || layout.nodes.length === 0) return;
    setTransform(computePipelineFitTransform(layout.bounds, size.width, size.height));
  }, [layout.bounds, layout.nodes.length, size.width, size.height]);

  // Auto-fit when bundle, flow, showArtifacts, or initial viewport size settles
  const lastFitKeyRef = useRef("");
  useEffect(() => {
    if (size.width <= 0 || size.height <= 0 || layout.nodes.length === 0) return;
    const fitKey = `${bundleId ?? ""}|${params.flow}|${params.showArtifacts}|${layout.nodes.length}|${size.width > 0}`;
    if (lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey;
      setTransform(computePipelineFitTransform(layout.bounds, size.width, size.height));
    }
  }, [
    bundleId,
    params.flow,
    params.showArtifacts,
    layout.bounds,
    layout.nodes.length,
    size.width,
    size.height,
  ]);

  const resetLayout = useCallback(() => {
    setDragOverrides({ key: scopeKey, nodes: {} });
    if (bundleId && dyadic) {
      const fresh = buildPipelineGraphLayout(dyadic, {
        flow: params.flow,
        showArtifacts: params.showArtifacts,
      });
      if (size.width > 0 && size.height > 0) {
        setTransform(computePipelineFitTransform(fresh.bounds, size.width, size.height));
      }
    }
  }, [bundleId, dyadic, params.flow, params.showArtifacts, scopeKey, size.width, size.height]);

  // Wire header actions ("fit", "resetLayout")
  const menuRef = useRef<(id: string) => void>(() => {});
  menuRef.current = (id) => {
    if (id === "fit") fitView();
    else if (id === "resetLayout") resetLayout();
  };
  useEffect(() => onPanelMenu(props.api.id, (id) => menuRef.current(id)), [props.api.id]);

  // Active selection / hover state + OSC synchronization
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    bundleId ? getSelectedNodeForBundle(bundleId).nodeId : null,
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const activeId = hoveredId ?? selectedId;

  useEffect(() => {
    if (!bundleId) {
      setSelectedId(null);
      return;
    }
    setSelectedId(getSelectedNodeForBundle(bundleId).nodeId);
    const offSel = onBundleSelection((ev) => {
      if (ev.sourcePanelId === props.api.id) return;
      setSelectedId(ev.nodeId);
    }, bundleId);
    const offFocus = onBundleFocus((ev) => {
      if (ev.sourcePanelId === props.api.id) return;
      setSelectedId(ev.nodeId);
      const card = layout.nodesById.get(ev.nodeId);
      if (card && size.width > 0 && size.height > 0) {
        const k = Math.max(transformRef.current.scale, 0.85);
        setTransform({
          tx: size.width / 2 - card.x * k,
          ty: size.height / 2 - card.y * k,
          scale: k,
        });
        return;
      }
      const enc = layout.enclosures.find((e) => e.containerId === ev.nodeId);
      if (enc && size.width > 0 && size.height > 0) {
        const cx = enc.x + enc.width / 2;
        const cy = enc.y + enc.height / 2;
        const k = transformRef.current.scale;
        setTransform({
          tx: size.width / 2 - cx * k,
          ty: size.height / 2 - cy * k,
          scale: k,
        });
      }
    }, bundleId);
    return () => {
      offSel();
      offFocus();
    };
  }, [bundleId, props.api.id, layout.nodesById, layout.enclosures, size.width, size.height]);

  // Compute related nodes & wires for the active (hovered or selected) node or phase
  const highlight = useMemo(() => {
    if (!activeId) return null;
    const relatedNodes = new Set<string>([activeId]);
    const relatedWires = new Set<string>();

    // If activeId is a phase enclosure container, include all its member steps
    for (const enc of layout.enclosures) {
      if (enc.containerId === activeId) {
        for (const m of enc.memberIds) relatedNodes.add(m);
      }
    }

    // If activeId is an actor, include all targets it carries out or governs
    const activeCard = layout.nodesById.get(activeId);
    if (activeCard?.role === "actor") {
      for (const t of activeCard.targetIds) relatedNodes.add(t);
    }
    if (activeCard) {
      for (const b of activeCard.carriedOutBy) relatedNodes.add(b.actorId);
      for (const b of activeCard.governedBy) relatedNodes.add(b.actorId);
    }

    for (const w of layout.wires) {
      if (w.source === activeId || w.target === activeId) {
        relatedWires.add(w.id);
        relatedNodes.add(w.source);
        relatedNodes.add(w.target);
      }
    }
    return { relatedNodes, relatedWires };
  }, [activeId, layout.enclosures, layout.nodesById, layout.wires]);

  // Pan, pinch, and wheel zoom handlers on the stage
  const [isPanning, setIsPanning] = useState(false);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const panAnchorRef = useRef<{
    startX: number;
    startY: number;
    tx: number;
    ty: number;
    moved: boolean;
  } | null>(null);
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);

  const onViewportWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const factor = Math.exp(-e.deltaY * 0.0014);
    setTransform((cur) => zoomPipelineAroundPoint(cur, cx, cy, factor));
  };

  const onViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (
      (e.target as HTMLElement).closest(".pipeline-graph-card, .pipeline-graph-enclosure-header")
    ) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const [p1, p2] = [...pointersRef.current.values()];
      const rect = viewportRef.current?.getBoundingClientRect();
      pinchRef.current = {
        dist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        midX: (p1.x + p2.x) / 2 - (rect?.left ?? 0),
        midY: (p1.y + p2.y) / 2 - (rect?.top ?? 0),
      };
      panAnchorRef.current = null;
      return;
    }

    setIsPanning(true);
    panAnchorRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      tx: transformRef.current.tx,
      ty: transformRef.current.ty,
      moved: false,
    };
  };

  const onViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [p1, p2] = [...pointersRef.current.values()];
      const rect = viewportRef.current?.getBoundingClientRect();
      const nextDist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) / 2 - (rect?.left ?? 0);
      const midY = (p1.y + p2.y) / 2 - (rect?.top ?? 0);
      const factor = nextDist / pinchRef.current.dist;
      const dx = midX - pinchRef.current.midX;
      const dy = midY - pinchRef.current.midY;
      pinchRef.current = { dist: nextDist, midX, midY };
      setTransform((cur) => {
        const zoomed = zoomPipelineAroundPoint(cur, midX, midY, factor);
        return { ...zoomed, tx: zoomed.tx + dx, ty: zoomed.ty + dy };
      });
      return;
    }

    const anchor = panAnchorRef.current;
    if (!anchor) return;
    const dx = e.clientX - anchor.startX;
    const dy = e.clientY - anchor.startY;
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) anchor.moved = true;
    setTransform((cur) => ({ ...cur, tx: anchor.tx + dx, ty: anchor.ty + dy }));
  };

  const onViewportPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const anchor = panAnchorRef.current;
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) {
      setIsPanning(false);
      panAnchorRef.current = null;
      if (anchor && !anchor.moved) {
        setSelectedId(null);
        if (bundleId) broadcastBundleSelection(bundleId, null, props.api.id);
      }
    }
  };

  // Dragging individual cards to adjust layout and promote projection to versioned
  const cardDragRef = useRef<{
    nodeId: string;
    label: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const onCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>, card: PipelineCardNode) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    cardDragRef.current = {
      nodeId: card.id,
      label: card.label,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: card.x,
      origY: card.y,
      moved: false,
    };
  };

  const onCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>, card: PipelineCardNode) => {
    const drag = cardDragRef.current;
    if (!drag || drag.nodeId !== card.id) return;
    const dxScreen = e.clientX - drag.startClientX;
    const dyScreen = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dxScreen, dyScreen) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    const k = Math.max(0.05, transformRef.current.scale);
    const nextX = Math.round((drag.origX + dxScreen / k) * 100) / 100;
    const nextY = Math.round((drag.origY + dyScreen / k) * 100) / 100;
    setDragOverrides((prev) => ({
      key: scopeKey,
      nodes: {
        ...(prev.key === scopeKey ? prev.nodes : {}),
        [card.id]: { x: nextX, y: nextY, pinned: true },
      },
    }));
  };

  const onCardPointerUp = (e: ReactPointerEvent<HTMLDivElement>, card: PipelineCardNode) => {
    const drag = cardDragRef.current;
    cardDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!drag || drag.nodeId !== card.id) return;

    if (drag.moved) {
      if (bundleId) {
        const snapshot: PipelineGraphProjectionData = {
          kind: "exoskeleton.pipeline-graph.v1",
          flow: params.flow,
          nodes: Object.fromEntries(
            layout.nodes.map((n) => [
              n.id,
              {
                x: n.x,
                y: n.y,
                ...(n.id === card.id || n.pinned ? { pinned: true } : {}),
              },
            ]),
          ),
        };
        void promoteVersionedProjection(
          bundleId,
          PIPELINE_GRAPH_PROJECTION_KEY,
          snapshot,
          PIPELINE_GRAPH_PROJECTION_OPTS,
        );
      }
      return;
    }

    // Plain click/tap: select and focus across all synced panes
    setSelectedId(card.id);
    if (bundleId) {
      broadcastBundleSelection(bundleId, card.id, props.api.id, card.label);
      broadcastBundleFocus(bundleId, card.id, props.api.id);
    }
  };

  const onSelectEnclosure = (enc: PipelineEnclosure) => {
    setSelectedId(enc.containerId);
    if (bundleId) {
      broadcastBundleSelection(bundleId, enc.containerId, props.api.id, enc.label);
      broadcastBundleFocus(bundleId, enc.containerId, props.api.id);
    }
  };

  // Visible wires: ordering edges are always drawn; actor/artifact/other wires show
  // continuously when `wireMode === "all"`, or dynamically for the active node!
  const visibleWires = useMemo(() => {
    if (params.wireMode === "all") return layout.wires;
    return layout.wires.filter(
      (w) => w.kind === "order" || Boolean(highlight?.relatedWires.has(w.id)),
    );
  }, [layout.wires, params.wireMode, highlight]);

  const stepCount = useMemo(
    () => layout.nodes.filter((n) => n.role === "step").length,
    [layout.nodes],
  );
  const doorCount = useMemo(
    () =>
      layout.nodes.filter(
        (n) =>
          n.role === "step" &&
          (n.stepKind === "front_door" || n.stepKind === "input_step" || Boolean(n.inputKind)),
      ).length,
    [layout.nodes],
  );

  // Inspector detail for active node or phase
  const inspected = useMemo(() => {
    if (!activeId) return null;
    const card = layout.nodesById.get(activeId);
    if (card) {
      const actors = [
        ...card.carriedOutBy.map((a) => a.label),
        ...card.governedBy.map((g) => `governed by ${g.label}`),
      ].join(" · ");
      return {
        id: card.id,
        title: card.label,
        calls: card.calls,
        actors:
          card.role === "actor" ? `${card.targetIds.length} steps/items` : actors || undefined,
        plain: card.plain,
      };
    }
    const enc = layout.enclosures.find((e) => e.containerId === activeId);
    if (enc) {
      return {
        id: enc.containerId,
        title: enc.label,
        calls: undefined,
        actors: `${enc.memberIds.length} steps`,
        plain: enc.plain,
      };
    }
    return null;
  }, [activeId, layout.nodesById, layout.enclosures]);

  const markerPrefix = `pg-arrow-${props.api.id.replace(/[^A-Za-z0-9_-]/g, "-")}`;

  return (
    <div className="pipeline-graph-root">
      <div className="panel-header pipeline-graph-header">
        <div className="pipeline-graph-controls">
          <select
            aria-label="Flow layout"
            value={params.flow}
            onChange={(e) => updateParam("flow", e.target.value as PipelineFlowMode)}
            title="How step order is laid out on screen"
          >
            <option value="wrapped">wrapped</option>
            <option value="horizontal">left → right</option>
            <option value="vertical">top ↓ bottom</option>
          </select>
          <label title="Show the callable module and function on each step">
            <input
              type="checkbox"
              checked={params.showCalls}
              onChange={(e) => updateParam("showCalls", e.target.checked)}
            />
            calls
          </label>
          <label title="Show artifacts produced and read along the pipeline">
            <input
              type="checkbox"
              checked={params.showArtifacts}
              onChange={(e) => updateParam("showArtifacts", e.target.checked)}
            />
            artifacts
          </label>
          <label title="Draw all actor and artifact wires continuously instead of on selection">
            <input
              type="checkbox"
              checked={params.wireMode === "all"}
              onChange={(e) => updateParam("wireMode", e.target.checked ? "all" : "order")}
            />
            all wires
          </label>
          <button
            type="button"
            className="pipeline-graph-reset-btn"
            onClick={fitView}
            title="Fit graph to view"
            aria-label="Fit graph to view"
          >
            ⤢
          </button>
        </div>
        {isGraph && !perfBlocked && (
          <span className="pipeline-graph-summary">
            {doorCount > 0 ? `${doorCount} doors · ` : ""}
            {stepCount} steps
            {layout.orderPredicatesUsed.length > 0
              ? ` · ${layout.orderPredicatesUsed.join(", ")}`
              : ""}
          </span>
        )}
      </div>

      <div className="pipeline-graph-body">
        {!isGraph && (
          <div className="pipeline-graph-empty">
            {bundle === undefined ? "Waiting for bundle…" : "No graph nodes in this bundle view."}
          </div>
        )}

        {isGraph && perfBlocked && (
          <div className="pipeline-graph-perf-warning">
            <p>
              <strong>{nodeCount.toLocaleString()}</strong> nodes detected (threshold{" "}
              {params.nodeThreshold.toLocaleString()}).
            </p>
            <button type="button" onClick={() => setBypassPerf(true)}>
              Render anyway
            </button>
          </div>
        )}

        {isGraph && !perfBlocked && (
          <>
            <div
              ref={viewportRef}
              className={`pipeline-graph-viewport${isPanning ? " is-panning" : ""}`}
              onWheel={onViewportWheel}
              onPointerDown={onViewportPointerDown}
              onPointerMove={onViewportPointerMove}
              onPointerUp={onViewportPointerUp}
              onPointerCancel={onViewportPointerUp}
            >
              <div
                className="pipeline-graph-world"
                style={{
                  transform: `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`,
                }}
              >
                {/* Containment phase enclosures */}
                {layout.enclosures.map((enc) => {
                  const isActive = activeId === enc.containerId;
                  const isDim =
                    Boolean(highlight) &&
                    !isActive &&
                    !enc.memberIds.some((m) => highlight!.relatedNodes.has(m));
                  return (
                    <div
                      key={enc.id}
                      className={`pipeline-graph-enclosure${isActive ? " is-active" : ""}${isDim ? " is-dim" : ""}`}
                      data-enclosure-id={enc.containerId}
                      style={{
                        left: enc.x,
                        top: enc.y,
                        width: enc.width,
                        height: enc.height,
                      }}
                    >
                      <button
                        type="button"
                        className="pipeline-graph-enclosure-header"
                        data-node-id={enc.containerId}
                        title={enc.plain ? `${enc.label} — ${enc.plain}` : enc.label}
                        onMouseEnter={() => {
                          setHoveredId(enc.containerId);
                          if (bundleId) {
                            broadcastBundleSelection(
                              bundleId,
                              enc.containerId,
                              props.api.id,
                              enc.label,
                            );
                          }
                        }}
                        onMouseLeave={() => {
                          setHoveredId(null);
                          if (bundleId && !selectedId) {
                            broadcastBundleSelection(bundleId, null, props.api.id);
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectEnclosure(enc);
                        }}
                      >
                        <span className="pipeline-graph-enclosure-title">{enc.label}</span>
                        <span className="pipeline-graph-enclosure-count">
                          {enc.memberIds.length}
                        </span>
                      </button>
                    </div>
                  );
                })}

                {/* Routed SVG arrows for precedes, feeds_into, carries_out, governs, produces, reads_from */}
                <svg className="pipeline-graph-svg" width="1" height="1">
                  <title>Pipeline execution order and dependencies</title>
                  <defs>
                    <marker
                      id={`${markerPrefix}-order`}
                      viewBox="0 -4 9 8"
                      refX="8"
                      refY="0"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto"
                    >
                      <path d="M0,-3.6L8.5,0L0,3.6Z" fill="#f59e0b" />
                    </marker>
                    <marker
                      id={`${markerPrefix}-feeds`}
                      viewBox="0 -4 9 8"
                      refX="8"
                      refY="0"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto"
                    >
                      <path d="M0,-3.6L8.5,0L0,3.6Z" fill="#38bdf8" />
                    </marker>
                    <marker
                      id={`${markerPrefix}-aux`}
                      viewBox="0 -4 9 8"
                      refX="8"
                      refY="0"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto"
                    >
                      <path d="M0,-3.2L8,0L0,3.2Z" fill="#a78bfa" />
                    </marker>
                  </defs>

                  {visibleWires.map((w: PipelineWire) => {
                    const isHot = Boolean(highlight?.relatedWires.has(w.id));
                    const isDim = Boolean(highlight) && !isHot;
                    const marker = !w.directed
                      ? undefined
                      : w.predicate === "feeds_into"
                        ? `url(#${markerPrefix}-feeds)`
                        : w.kind === "order"
                          ? `url(#${markerPrefix}-order)`
                          : `url(#${markerPrefix}-aux)`;
                    const mid =
                      params.edgeLabels || (isHot && w.kind !== "order")
                        ? wireMidpoint(w.path)
                        : null;

                    return (
                      <g key={w.id}>
                        <path
                          className={`pipeline-graph-wire${isDim ? " pipeline-graph-wire--dim" : ""}`}
                          data-predicate={w.predicate}
                          data-wire-kind={w.kind}
                          d={w.path}
                          stroke={w.color}
                          strokeWidth={isHot ? 2.4 : w.kind === "order" ? 1.75 : 1.25}
                          strokeOpacity={isHot ? 0.95 : w.kind === "order" ? 0.68 : 0.48}
                          strokeDasharray={
                            w.kind === "artifact"
                              ? "4 3"
                              : w.kind === "actor"
                                ? "2 3"
                                : w.isWrap
                                  ? "6 3"
                                  : undefined
                          }
                          markerEnd={marker}
                        />
                        {mid && (
                          <text
                            className="pipeline-graph-wire-label"
                            x={mid.x}
                            y={mid.y - 4}
                            textAnchor="middle"
                          >
                            {w.predicate}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Step, front-door, actor, and artifact cards */}
                {layout.nodes.map((card) => {
                  const isSel = selectedId === card.id || hoveredId === card.id;
                  const isRelated = Boolean(highlight?.relatedNodes.has(card.id)) && !isSel;
                  const isDim = Boolean(highlight) && !isSel && !isRelated;
                  const actorBadge = card.carriedOutBy[0];
                  const governBadge = card.governedBy[0];

                  const subText =
                    card.role === "actor"
                      ? `${card.targetIds.length} ${card.targetIds.length === 1 ? "target" : "targets"}${card.plain ? ` · ${card.plain}` : ""}`
                      : params.showCalls && card.calls
                        ? card.calls
                        : (card.plain ?? "");

                  return (
                    // biome-ignore lint/a11y/noStaticElementInteractions: draggable canvas graph card supporting pointer drag + click focus
                    <div
                      key={card.id}
                      className={[
                        "pipeline-graph-card",
                        `pipeline-graph-card--${card.role}`,
                        isSel ? "is-selected" : "",
                        isRelated ? "is-related" : "",
                        isDim ? "is-dim" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      data-node-id={card.id}
                      data-node-role={card.role}
                      data-step-kind={card.stepKind ?? undefined}
                      style={
                        {
                          left: card.x - card.width / 2,
                          top: card.y - card.height / 2,
                          width: card.width,
                          height: card.height,
                          "--card-accent": card.accentColor,
                        } as React.CSSProperties
                      }
                      title={card.plain ? `${card.label}\n${card.plain}` : card.label}
                      onMouseEnter={() => {
                        setHoveredId(card.id);
                        if (bundleId) {
                          broadcastBundleSelection(bundleId, card.id, props.api.id, card.label);
                        }
                      }}
                      onMouseLeave={() => {
                        setHoveredId(null);
                        if (bundleId && !selectedId) {
                          broadcastBundleSelection(bundleId, null, props.api.id);
                        }
                      }}
                      onPointerDown={(e) => onCardPointerDown(e, card)}
                      onPointerMove={(e) => onCardPointerMove(e, card)}
                      onPointerUp={(e) => onCardPointerUp(e, card)}
                    >
                      <div className="pipeline-graph-card-top">
                        <span className="pipeline-graph-badges-left">
                          {card.stage !== undefined && (
                            <span className="pipeline-graph-stage">#{card.stage}</span>
                          )}
                          {card.inputKind && (
                            <span className="pipeline-graph-input-pill">{card.inputKind}</span>
                          )}
                          {card.role === "actor" && (
                            <span className="pipeline-graph-stage">actor</span>
                          )}
                          {card.role === "artifact" && (
                            <span className="pipeline-graph-stage">artifact</span>
                          )}
                        </span>
                        <span className="pipeline-graph-badges-right">
                          {governBadge && (
                            <span
                              className="pipeline-graph-govern-pill"
                              style={{ "--pill-color": governBadge.color } as React.CSSProperties}
                              title={`Governed by ${governBadge.label}`}
                            >
                              {governBadge.label}
                            </span>
                          )}
                          {actorBadge && (
                            <span
                              className="pipeline-graph-actor-pill"
                              style={{ "--pill-color": actorBadge.color } as React.CSSProperties}
                              title={`Carried out by ${actorBadge.label}`}
                            >
                              {actorBadge.label}
                            </span>
                          )}
                        </span>
                      </div>

                      <div className="pipeline-graph-card-title">{card.label}</div>

                      {subText && <div className="pipeline-graph-card-sub">{subText}</div>}
                    </div>
                  );
                })}
              </div>
            </div>

            {inspected && (
              <div className="pipeline-graph-inspector" role="status">
                <span className="pipeline-graph-inspector-title">{inspected.title}</span>
                <span className="pipeline-graph-inspector-id">{inspected.id}</span>
                {inspected.actors && <span>({inspected.actors})</span>}
                {inspected.calls && (
                  <span className="pipeline-graph-inspector-calls">{inspected.calls}</span>
                )}
                {inspected.plain && (
                  <span className="pipeline-graph-inspector-plain">{inspected.plain}</span>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
