import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  TEXTUAL_GRAPH_PROJECTION_KEY,
  TEXTUAL_GRAPH_PROJECTION_OPTS,
  buildBundleTextBlocks,
  getBundle,
  promoteVersionedProjection,
  readBundleProjection,
  recordDerivedProjection,
  useBundleView,
  type BundleViewParams,
  type LoadedBundle,
  type NormalizedDyadicGraph,
  type TextualGraphProjectionData,
} from "../../bundle";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import { onPanelMenu } from "../../panel-menu";
import { useElementSize } from "../../useElementSize";
import {
  blockIdForNode,
  buildNodeBlocks,
  mergeResolvedBlocks,
  type NodeBlock,
} from "../text-viewer/nodeBlocks";
import {
  buildTextualGraphModel,
  computeFitTransform,
  computeInitialTextualLayout,
  toTextualProjectionData,
  zoomAroundPoint,
  type StageTransform,
} from "./layout";
import {
  RESIZE_HANDLES,
  SLUG_BOX_HEIGHT,
  SLUG_BOX_WIDTH,
  buildFallbackDocumentText,
  clipEdgeBetweenBoxes,
  discretePassageForLevel,
  findPassageSpan,
  fitTextToBox,
  resizeBoxFromHandle,
  stepBoxReveal,
  type ResizeHandle,
  type TextualNodeBoxState,
} from "./reveal";
import "./TextualGraphPanel.css";

export interface TextualGraphParams extends BundleViewParams {
  edgeLabels: boolean;
  layoutBundleId?: string;
  nodeLayout?: Record<string, TextualNodeBoxState>;
}

export const textualGraphDefaults: TextualGraphParams = {
  edgeLabels: true,
};

const DOUBLE_TAP_WINDOW_MS = 230;
const DRAG_THRESHOLD_PX = 4;

function nodeHasHeader(block: NodeBlock): boolean {
  const body = block.content?.trim();
  if (!body) return false;
  return body !== block.title.trim();
}

function DocumentPassageView({
  documentText,
  passage,
  title,
}: {
  documentText: string;
  passage: string | null;
  title: string;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const markRef = useRef<HTMLElement | null>(null);

  const span = useMemo(
    () => findPassageSpan(documentText, passage, title),
    [documentText, passage, title],
  );

  // Scroll only the card's own scroll container so `<mark>` sits near the middle,
  // never scrolling parent Dockview panes.
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const markEl = markRef.current;
    if (!scrollEl || !markEl) return;
    if (span && markEl.textContent !== span.match) return;
    const targetTop =
      markEl.offsetTop - scrollEl.clientHeight / 2 + Math.min(markEl.offsetHeight / 2, 60);
    scrollEl.scrollTop = Math.max(0, targetTop);
  }, [span]);

  return (
    <div
      ref={scrollRef}
      className="textual-graph-doc-scroll"
      onWheel={(e) => {
        e.stopPropagation();
      }}
    >
      {span ? (
        <>
          {span.before}
          <mark ref={markRef} className="textual-graph-doc-mark">
            {span.match}
          </mark>
          {span.after}
        </>
      ) : (
        <>
          <mark ref={markRef} className="textual-graph-doc-mark">
            {passage?.trim() || title}
          </mark>
          {documentText ? `\n\n${documentText}` : ""}
        </>
      )}
    </div>
  );
}

export default function TextualGraphPanel(props: IDockviewPanelProps<TextualGraphParams>) {
  const params: TextualGraphParams = {
    ...textualGraphDefaults,
    ...(props.params ?? {}),
  };

  useEffect(() => {
    if (props.params?.edgeLabels === undefined) {
      props.api.updateParameters({ edgeLabels: textualGraphDefaults.edgeLabels });
    }
  }, [props.api, props.params?.edgeLabels]);

  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "textual-graph",
    title: props.api.title || "textual-graph",
  });

  // Synchronous baseline blocks + async resolved fulltext (reusing text-viewer's pipeline).
  const syncBlocks = useMemo(() => buildNodeBlocks(dyadic), [dyadic]);
  const [resolved, setResolved] = useState<{
    bundle: LoadedBundle;
    dyadic: NormalizedDyadicGraph;
    blocks: NodeBlock[];
  } | null>(null);

  useEffect(() => {
    if (!bundle || !dyadic) {
      setResolved(null);
      return;
    }
    let alive = true;
    void buildBundleTextBlocks(bundle, dyadic)
      .then((asyncBlocks) => {
        if (!alive) return;
        setResolved({
          bundle,
          dyadic,
          blocks: mergeResolvedBlocks(syncBlocks, asyncBlocks),
        });
      })
      .catch(() => {
        /* keep synchronous attributes fallback */
      });
    return () => {
      alive = false;
    };
  }, [bundle, dyadic, syncBlocks]);

  const rawBlocks =
    resolved && resolved.bundle === bundle && resolved.dyadic === dyadic
      ? resolved.blocks
      : syncBlocks;

  const model = useMemo(() => buildTextualGraphModel(dyadic, rawBlocks), [dyadic, rawBlocks]);

  // Cache full file text by `${bundleId}\0${path}` for `document` reveal mode on structure-only bundles.
  const [fileDocs, setFileDocs] = useState<Record<string, string>>({});
  const bundleRef = useRef(bundle);
  bundleRef.current = bundle;

  const fallbackDocumentText = useMemo(() => buildFallbackDocumentText(rawBlocks), [rawBlocks]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const viewportSize = useElementSize(viewportRef);

  const [boxes, setBoxes] = useState<Record<string, TextualNodeBoxState>>({});
  const boxesRef = useRef<Record<string, TextualNodeBoxState>>({});
  boxesRef.current = boxes;

  const [transform, setTransform] = useState<StageTransform>({ tx: 0, ty: 0, scale: 1 });
  const transformRef = useRef<StageTransform>(transform);
  transformRef.current = transform;

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeGestureNode, setActiveGestureNode] = useState<{
    id: string;
    kind: "move" | "resize";
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const needsInitialFitRef = useRef(false);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const persistUserBoxes = useCallback(
    (nextBoxes: Record<string, TextualNodeBoxState>) => {
      if (bundleId) {
        props.api.updateParameters({
          layoutBundleId: bundleId,
          nodeLayout: nextBoxes,
        });
        void promoteVersionedProjection(
          bundleId,
          TEXTUAL_GRAPH_PROJECTION_KEY,
          toTextualProjectionData(nextBoxes),
          TEXTUAL_GRAPH_PROJECTION_OPTS,
        );
      } else {
        props.api.updateParameters({ nodeLayout: nextBoxes });
      }
    },
    [bundleId, props.api],
  );

  // Initialize or restore box positions/sizes ONLY when the graph topology (`dyadic`) or
  // `bundleId` changes — NEVER on hover, selection, window resize, zoom, or async text fetch.
  useEffect(() => {
    if (!dyadic) {
      setBoxes({});
      return;
    }
    const baseBlocks = buildNodeBlocks(dyadic);
    if (baseBlocks.length === 0) {
      setBoxes({});
      return;
    }
    const baseModel = buildTextualGraphModel(dyadic, baseBlocks);
    const ids = baseBlocks.map((b) => b.id);

    const curParams = paramsRef.current;
    const hasMatchingPanelLayout =
      curParams.nodeLayout &&
      curParams.layoutBundleId === bundleId &&
      ids.some((id) => curParams.nodeLayout?.[id] !== undefined);

    const liveBundle = bundleId ? (getBundle(bundleId) ?? bundleRef.current) : bundleRef.current;
    const bundleProj = readBundleProjection<TextualGraphProjectionData>(
      liveBundle,
      TEXTUAL_GRAPH_PROJECTION_KEY,
    );
    const validBundleNodes =
      bundleProj?.data?.kind === "exoskeleton.textual-graph.v1" && bundleProj.data.nodes
        ? bundleProj.data.nodes
        : undefined;

    const savedSeed = hasMatchingPanelLayout
      ? curParams.nodeLayout
      : bundleProj?.versioned && validBundleNodes
        ? validBundleNodes
        : validBundleNodes;

    const computed = computeInitialTextualLayout(ids, baseModel.edges, {
      saved: savedSeed,
    });

    setBoxes(computed);
    boxesRef.current = computed;
    needsInitialFitRef.current = true;

    props.api.updateParameters({
      layoutBundleId: bundleId,
      nodeLayout: computed,
    });

    if (bundleId && !bundleProj?.versioned) {
      void recordDerivedProjection(
        bundleId,
        TEXTUAL_GRAPH_PROJECTION_KEY,
        toTextualProjectionData(computed),
        TEXTUAL_GRAPH_PROJECTION_OPTS,
      );
    }
  }, [bundleId, dyadic, props.api]);

  // Trigger lazy file loading when any box enters `document` reveal mode on a bundle with `block.path`.
  useEffect(() => {
    if (!bundle?.resolver || typeof bundle.inlineText === "string") return;
    const resolver = bundle.resolver;
    const prefix = `${bundleId ?? bundle.id}\u0000`;
    for (const block of rawBlocks) {
      const box = boxes[block.id];
      const cacheKey = `${prefix}${block.path ?? ""}`;
      if (box?.revealLevel === "document" && block.path && fileDocs[cacheKey] === undefined) {
        const path = block.path;
        void resolver
          .readText(path)
          .then((txt) => {
            if (typeof txt === "string") {
              setFileDocs((prev) => (prev[cacheKey] === txt ? prev : { ...prev, [cacheKey]: txt }));
            }
          })
          .catch(() => {
            /* fallbackDocumentText handles missing external files */
          });
      }
    }
  }, [boxes, bundle, bundleId, fileDocs, rawBlocks]);

  const fitCamera = useCallback(() => {
    const list = Object.values(boxesRef.current);
    if (list.length === 0 || viewportSize.width <= 0 || viewportSize.height <= 0) return;
    const next = computeFitTransform(list, viewportSize.width, viewportSize.height);
    setTransform(next);
  }, [viewportSize.height, viewportSize.width]);

  // Perform one camera fit when a new bundle's layout first gets a measured viewport.
  // Subsequent window resizes NEVER resize or re-layout any node boxes.
  useEffect(() => {
    if (!needsInitialFitRef.current) return;
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return;
    if (Object.keys(boxes).length === 0) return;
    needsInitialFitRef.current = false;
    setTransform(
      computeFitTransform(Object.values(boxes), viewportSize.width, viewportSize.height),
    );
  }, [boxes, viewportSize.height, viewportSize.width]);

  const resetLayoutToSlugs = useCallback(() => {
    const ids = model.blocks.map((b) => b.id);
    if (ids.length === 0) return;
    const fresh = computeInitialTextualLayout(ids, model.edges);
    setBoxes(fresh);
    boxesRef.current = fresh;
    if (viewportSize.width > 0 && viewportSize.height > 0) {
      setTransform(
        computeFitTransform(Object.values(fresh), viewportSize.width, viewportSize.height),
      );
    }
    if (bundleId) {
      props.api.updateParameters({ layoutBundleId: bundleId, nodeLayout: fresh });
      const existing = readBundleProjection(getBundle(bundleId), TEXTUAL_GRAPH_PROJECTION_KEY);
      if (existing?.versioned) {
        void promoteVersionedProjection(
          bundleId,
          TEXTUAL_GRAPH_PROJECTION_KEY,
          toTextualProjectionData(fresh),
          TEXTUAL_GRAPH_PROJECTION_OPTS,
        );
      } else {
        void recordDerivedProjection(
          bundleId,
          TEXTUAL_GRAPH_PROJECTION_KEY,
          toTextualProjectionData(fresh),
          TEXTUAL_GRAPH_PROJECTION_OPTS,
        );
      }
    }
  }, [bundleId, model.blocks, model.edges, props.api, viewportSize.height, viewportSize.width]);

  // Header action "fit" and Controls action "resetLayout"
  const menuHandlerRef = useRef<(actionId: string) => void>(() => {});
  menuHandlerRef.current = (actionId) => {
    if (actionId === "fit") fitCamera();
    else if (actionId === "resetLayout") resetLayoutToSlugs();
  };
  useEffect(() => onPanelMenu(props.api.id, (id) => menuHandlerRef.current(id)), [props.api.id]);

  // Cross-panel OSC selection & focus: highlight matching box border WITHOUT ever resizing any box!
  const modelRef = useRef({ blocks: model.blocks, links: dyadic?.links ?? [] });
  modelRef.current = { blocks: model.blocks, links: dyadic?.links ?? [] };

  useEffect(() => {
    if (!bundleId) return;
    const resolveIncoming = (nodeId: string | null) => {
      if (!nodeId) {
        setSelectedNodeId(null);
        return;
      }
      const { blocks, links } = modelRef.current;
      const match = blockIdForNode(nodeId, blocks, links) ?? nodeId;
      setSelectedNodeId(match);
    };

    const offSel = onBundleSelection((e) => {
      if (e.sourcePanelId === props.api.id) return;
      resolveIncoming(e.nodeId);
    }, bundleId);

    const offFocus = onBundleFocus((e) => {
      if (e.sourcePanelId === props.api.id) return;
      resolveIncoming(e.nodeId);
    }, bundleId);

    return () => {
      offSel();
      offFocus();
    };
  }, [bundleId, props.api.id]);

  // Non-passive wheel listener on viewport: zooms stage uniformly around pointer,
  // while wheel events inside `.textual-graph-doc-scroll` or `.textual-graph-box-body--scrollable`
  // scroll the text normally without zooming the stage.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(".textual-graph-doc-scroll") ||
        target?.closest(".textual-graph-box-body--scrollable")
      ) {
        return;
      }
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0015);
      setTransform((prev) => zoomAroundPoint(prev, cursorX, cursorY, factor));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, []);

  // Cleanup pending single-tap timer on unmount
  const pendingTapRef = useRef<{
    nodeId: string;
    time: number;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  useEffect(() => {
    return () => {
      if (pendingTapRef.current) {
        clearTimeout(pendingTapRef.current.timer);
        pendingTapRef.current = null;
      }
    };
  }, []);

  const selectAndBroadcast = useCallback(
    (nodeId: string, label: string) => {
      setSelectedNodeId(nodeId);
      if (!bundleId) return;
      broadcastBundleSelection(bundleId, nodeId, props.api.id, label);
      broadcastBundleFocus(bundleId, nodeId, props.api.id);
    },
    [bundleId, props.api.id],
  );

  // Canvas background pan & two-finger pinch zoom (never changes box sizes or reveal levels)
  const activeCanvasPointers = useRef<Map<number, { x: number; y: number }>>(new Map());

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest(".textual-graph-box")) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const el = viewportRef.current;
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    activeCanvasPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setIsPanning(true);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const map = activeCanvasPointers.current;
    const prevPt = map.get(e.pointerId);
    if (!prevPt) return;
    const nextPt = { x: e.clientX, y: e.clientY };

    if (map.size === 1) {
      const dx = nextPt.x - prevPt.x;
      const dy = nextPt.y - prevPt.y;
      map.set(e.pointerId, nextPt);
      setTransform((t) => ({ ...t, tx: t.tx + dx, ty: t.ty + dy }));
      return;
    }

    if (map.size === 2) {
      const others = [...map.entries()].filter(([id]) => id !== e.pointerId);
      if (others.length === 1) {
        const otherPt = others[0][1];
        const prevDist = Math.hypot(prevPt.x - otherPt.x, prevPt.y - otherPt.y);
        const nextDist = Math.hypot(nextPt.x - otherPt.x, nextPt.y - otherPt.y);
        map.set(e.pointerId, nextPt);
        if (prevDist > 4 && nextDist > 4 && viewportRef.current) {
          const rect = viewportRef.current.getBoundingClientRect();
          const midX = (nextPt.x + otherPt.x) / 2 - rect.left;
          const midY = (nextPt.y + otherPt.y) / 2 - rect.top;
          setTransform((t) => zoomAroundPoint(t, midX, midY, nextDist / prevDist));
        }
        return;
      }
    }
    map.set(e.pointerId, nextPt);
  };

  const handleViewportPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeCanvasPointers.current.has(e.pointerId)) return;
    activeCanvasPointers.current.delete(e.pointerId);
    try {
      viewportRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore if already released */
    }
    if (activeCanvasPointers.current.size === 0) {
      setIsPanning(false);
    }
  };

  // Interior drag-to-move + single-click vs double-tap disambiguation
  const moveDragRef = useRef<{
    nodeId: string;
    block: NodeBlock;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>, block: NodeBlock) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // Allow native scrollbar dragging inside scrollable document/section text
    const scrollContainer = (e.target as HTMLElement | null)?.closest(
      ".textual-graph-doc-scroll, .textual-graph-box-body--scrollable",
    ) as HTMLElement | null;
    if (scrollContainer) {
      const r = scrollContainer.getBoundingClientRect();
      const scale = transformRef.current.scale || 1;
      if (e.clientX > r.left + scrollContainer.clientWidth * scale) {
        e.stopPropagation();
        return;
      }
    }

    e.stopPropagation();
    const box = boxesRef.current[block.id];
    if (!box) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    moveDragRef.current = {
      nodeId: block.id,
      block,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: box.x,
      startY: box.y,
      moved: false,
    };
  };

  const handleBoxPointerMove = (e: React.PointerEvent<HTMLDivElement>, nodeId: string) => {
    const drag = moveDragRef.current;
    if (!drag || drag.nodeId !== nodeId || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dxScreen = e.clientX - drag.startClientX;
    const dyScreen = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dxScreen, dyScreen) < DRAG_THRESHOLD_PX) {
      return;
    }
    if (!drag.moved) {
      drag.moved = true;
      setActiveGestureNode({ id: nodeId, kind: "move" });
      if (pendingTapRef.current) {
        clearTimeout(pendingTapRef.current.timer);
        pendingTapRef.current = null;
      }
    }
    const scale = transformRef.current.scale || 1;
    const nextX = drag.startX + dxScreen / scale;
    const nextY = drag.startY + dyScreen / scale;
    setBoxes((prev) => {
      const cur = prev[nodeId];
      if (!cur) return prev;
      const updated = {
        ...prev,
        [nodeId]: {
          ...cur,
          x: nextX,
          y: nextY,
        },
      };
      boxesRef.current = updated;
      return updated;
    });
  };

  const handleBoxPointerUp = (e: React.PointerEvent<HTMLDivElement>, block: NodeBlock) => {
    const drag = moveDragRef.current;
    if (!drag || drag.nodeId !== block.id || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    moveDragRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }

    if (drag.moved) {
      setActiveGestureNode(null);
      persistUserBoxes(boxesRef.current);
      return;
    }

    // Clean tap / click without drag: distinguish single-click from double-tap!
    const now = performance.now();
    const pending = pendingTapRef.current;
    if (pending && pending.nodeId === block.id && now - pending.time <= DOUBLE_TAP_WINDOW_MS) {
      clearTimeout(pending.timer);
      pendingTapRef.current = null;

      const curBox = boxesRef.current[block.id];
      if (!curBox) return;
      const stepped = stepBoxReveal(curBox, block.content, block.title, nodeHasHeader(block));
      const nextBoxes = {
        ...boxesRef.current,
        [block.id]: stepped,
      };
      setBoxes(nextBoxes);
      boxesRef.current = nextBoxes;
      persistUserBoxes(nextBoxes);
      return;
    }

    if (pending) {
      clearTimeout(pending.timer);
      pendingTapRef.current = null;
    }

    const timer = setTimeout(() => {
      pendingTapRef.current = null;
      selectAndBroadcast(block.id, String(block.title));
    }, DOUBLE_TAP_WINDOW_MS);

    pendingTapRef.current = {
      nodeId: block.id,
      time: now,
      timer,
    };
  };

  const handleBoxPointerCancel = (e: React.PointerEvent<HTMLDivElement>, nodeId: string) => {
    const drag = moveDragRef.current;
    if (!drag || drag.nodeId !== nodeId || drag.pointerId !== e.pointerId) return;
    moveDragRef.current = null;
    setActiveGestureNode(null);
  };

  // Border & corner drag-to-resize (anchors opposite edge/corner strictly in place)
  const resizeDragRef = useRef<{
    nodeId: string;
    handle: ResizeHandle;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startBox: TextualNodeBoxState;
    changed: boolean;
  } | null>(null);

  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    nodeId: string,
    handle: ResizeHandle,
  ) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.stopPropagation();
    e.preventDefault();
    const cur = boxesRef.current[nodeId];
    if (!cur) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    resizeDragRef.current = {
      nodeId,
      handle,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox: { ...cur },
      changed: false,
    };
    setActiveGestureNode({ id: nodeId, kind: "resize" });
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>, nodeId: string) => {
    const r = resizeDragRef.current;
    if (!r || r.nodeId !== nodeId || r.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const scale = transformRef.current.scale || 1;
    const dxWorld = (e.clientX - r.startClientX) / scale;
    const dyWorld = (e.clientY - r.startClientY) / scale;
    const geom = resizeBoxFromHandle(r.startBox, r.handle, dxWorld, dyWorld);
    if (geom.width !== r.startBox.width || geom.height !== r.startBox.height) {
      r.changed = true;
    }
    setBoxes((prev) => {
      const cur = prev[nodeId];
      if (!cur) return prev;
      const updated: Record<string, TextualNodeBoxState> = {
        ...prev,
        [nodeId]: {
          ...cur,
          ...geom,
          customSized: cur.revealLevel !== "document" ? true : cur.customSized,
        },
      };
      boxesRef.current = updated;
      return updated;
    });
  };

  const handleResizePointerEnd = (e: React.PointerEvent<HTMLDivElement>, nodeId: string) => {
    const r = resizeDragRef.current;
    if (!r || r.nodeId !== nodeId || r.pointerId !== e.pointerId) return;
    e.stopPropagation();
    resizeDragRef.current = null;
    setActiveGestureNode(null);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (r.changed) {
      persistUserBoxes(boxesRef.current);
    }
  };

  const markerId = `tg-arrow-${props.api.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  return (
    <div className="textual-graph-root">
      {model.blocks.length === 0 ? (
        <div className="textual-graph-empty">
          {bundle === undefined ? "Waiting for bundle…" : "No graph nodes in this bundle view."}
        </div>
      ) : (
        <div
          ref={viewportRef}
          className={`textual-graph-viewport${isPanning ? " textual-graph-viewport--panning" : ""}`}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerEnd}
          onPointerCancel={handleViewportPointerEnd}
        >
          <div
            className="textual-graph-stage"
            style={{
              transform: `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`,
            }}
          >
            <svg className="textual-graph-edges-svg" aria-hidden="true">
              <defs>
                <marker
                  id={markerId}
                  viewBox="0 -4 10 8"
                  refX="9"
                  refY="0"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0,-4 L9,0 L0,4 Z" fill="context-stroke" />
                </marker>
              </defs>
              {model.edges.map((edge) => {
                const srcBox = boxes[edge.source];
                const tgtBox = boxes[edge.target];
                if (!srcBox || !tgtBox) return null;
                const clipped = clipEdgeBetweenBoxes(srcBox, tgtBox);
                const isIncidentSelected =
                  selectedNodeId !== null &&
                  (edge.source === selectedNodeId || edge.target === selectedNodeId);
                let lineClass = "textual-graph-edge-line";
                if (edge.category) lineClass += ` textual-graph-edge-line--${edge.category}`;
                if (isIncidentSelected) lineClass += " textual-graph-edge-line--highlighted";

                const midX = (clipped.x1 + clipped.x2) / 2;
                const midY = (clipped.y1 + clipped.y2) / 2;

                return (
                  <g key={edge.id}>
                    <line
                      className={lineClass}
                      x1={clipped.x1}
                      y1={clipped.y1}
                      x2={clipped.x2}
                      y2={clipped.y2}
                      stroke={edge.color}
                      markerEnd={
                        edge.directed && !clipped.overlapping ? `url(#${markerId})` : undefined
                      }
                    />
                    {params.edgeLabels && edge.label && !clipped.overlapping && (
                      <text
                        className="textual-graph-edge-label"
                        x={midX}
                        y={midY - 4}
                        textAnchor="middle"
                      >
                        {edge.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {model.blocks.map((block) => {
              const box = boxes[block.id] ?? {
                x: 0,
                y: 0,
                width: SLUG_BOX_WIDTH,
                height: SLUG_BOX_HEIGHT,
                revealLevel: "slug" as const,
              };
              const isSelected = selectedNodeId === block.id;
              const hasHeader = nodeHasHeader(block);
              const isMoving =
                activeGestureNode?.id === block.id && activeGestureNode.kind === "move";
              const isResizing =
                activeGestureNode?.id === block.id && activeGestureNode.kind === "resize";

              let boxClass = "textual-graph-box";
              if (isSelected) boxClass += " textual-graph-box--selected";
              if (isMoving) boxClass += " textual-graph-box--dragging";
              if (isResizing) boxClass += " textual-graph-box--resizing";

              const customBorderStyle: React.CSSProperties =
                isSelected && block.color
                  ? {
                      borderColor: block.color,
                      boxShadow: `0 0 0 1px ${block.color}, 0 8px 24px rgba(0, 0, 0, 0.52)`,
                    }
                  : {};

              let passageText = "";
              if (box.revealLevel !== "document") {
                if (box.customSized || box.revealLevel === "slug") {
                  passageText = fitTextToBox(
                    block.content,
                    block.title,
                    box.width,
                    box.height,
                    hasHeader,
                  ).text;
                } else {
                  passageText = discretePassageForLevel(
                    block.content,
                    block.title,
                    box.revealLevel,
                  );
                }
              }

              const fileCacheKey = block.path
                ? `${bundleId ?? bundle?.id ?? ""}\u0000${block.path}`
                : undefined;
              const docText =
                typeof bundle?.inlineText === "string" && bundle.inlineText.trim() !== ""
                  ? bundle.inlineText
                  : ((fileCacheKey ? fileDocs[fileCacheKey] : undefined) ?? fallbackDocumentText);

              const showBodyScroll =
                box.revealLevel === "section" && !box.customSized && passageText.length > 520;

              return (
                <div
                  key={block.id}
                  className={boxClass}
                  data-node-id={block.id}
                  data-reveal-level={box.revealLevel}
                  style={{
                    left: `${box.x - box.width / 2}px`,
                    top: `${box.y - box.height / 2}px`,
                    width: `${box.width}px`,
                    height: `${box.height}px`,
                    ...customBorderStyle,
                  }}
                  onPointerDown={(e) => handleBoxPointerDown(e, block)}
                  onPointerMove={(e) => handleBoxPointerMove(e, block.id)}
                  onPointerUp={(e) => handleBoxPointerUp(e, block)}
                  onPointerCancel={(e) => handleBoxPointerCancel(e, block.id)}
                >
                  <div className="textual-graph-box-inner">
                    {(hasHeader || box.revealLevel === "document") && (
                      <div className="textual-graph-box-header">
                        <span
                          className="textual-graph-box-title"
                          style={block.color ? { color: block.color } : undefined}
                        >
                          {block.title}
                        </span>
                        {(box.revealLevel !== "slug" || box.customSized) && (
                          <span className="textual-graph-box-level">
                            {box.customSized && box.revealLevel !== "document"
                              ? "sized"
                              : box.revealLevel}
                          </span>
                        )}
                      </div>
                    )}

                    {box.revealLevel === "document" ? (
                      <DocumentPassageView
                        documentText={docText}
                        passage={block.content}
                        title={block.title}
                      />
                    ) : (
                      <div
                        className={`textual-graph-box-body${showBodyScroll ? " textual-graph-box-body--scrollable" : ""}`}
                        onWheel={
                          showBodyScroll
                            ? (e) => {
                                e.stopPropagation();
                              }
                            : undefined
                        }
                      >
                        {passageText}
                      </div>
                    )}
                  </div>

                  {RESIZE_HANDLES.map((dir) => (
                    <div
                      key={dir}
                      className={`textual-graph-handle textual-graph-handle--${dir}`}
                      data-resize-handle={dir}
                      onPointerDown={(e) => handleResizePointerDown(e, block.id, dir)}
                      onPointerMove={(e) => handleResizePointerMove(e, block.id)}
                      onPointerUp={(e) => handleResizePointerEnd(e, block.id)}
                      onPointerCancel={(e) => handleResizePointerEnd(e, block.id)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
