import { useCallback, useEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { onPanelMenu } from "../../panel-menu";
import * as d3 from "d3";
import {
  broadcastBundleSelection,
  onBundleSelection,
  broadcastBundleFocus,
  onBundleFocus,
} from "../../osc/channels";
import {
  JSON_GRAPH_PROJECTION_KEY,
  JSON_GRAPH_PROJECTION_OPTS,
  buildLayerVisibility,
  colorForLayer,
  getBundle,
  graphStats,
  promoteVersionedProjection,
  readBundleProjection,
  recordDerivedProjection,
  useBundleView,
  type BundleViewParams,
  type DetectedGraph,
  type GraphNode,
  type JsonGraphNodeProjection,
  type JsonGraphProjectionData,
} from "../../bundle";
import { useElementSize } from "../../useElementSize";
import "./JsonGraphPanel.css";

interface SimNode extends GraphNode, d3.SimulationNodeDatum {
  userPinned?: boolean;
}
interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  label?: string;
  directed?: boolean;
  layer?: string;
}

export interface JsonGraphParams extends BundleViewParams {
  freezeLayout: boolean;
  layerVisibility: Record<string, boolean>;
  // Force simulation
  linkDistance: number;
  chargeStrength: number;
  collideRadius: number;
  collideStrength: number;
  velocityDecay: number;
  alphaDecay: number;
  alphaMin: number;
  // Sizing
  nodeRadius: number;
  // Camera
  fitOnLoad: boolean;
  fitPadding: number;
  fitMaxScale: number;
  fitDelayMs: number;
  zoomMin: number;
  zoomMax: number;
  // Labels
  nodeLabelMaxLength: number;
  nodeLabelOffset: number;
  // Perf
  nodeThreshold: number;
}

export const jsonGraphDefaults: JsonGraphParams = {
  freezeLayout: false,
  layerVisibility: {},
  linkDistance: 120,
  chargeStrength: -300,
  collideRadius: 30,
  collideStrength: 0.9,
  velocityDecay: 0.85,
  alphaDecay: 0.05,
  alphaMin: 0.01,
  nodeRadius: 14,
  fitOnLoad: true,
  fitPadding: 100,
  fitMaxScale: 1.5,
  fitDelayMs: 1500,
  zoomMin: 0.1,
  zoomMax: 8,
  nodeLabelMaxLength: 20,
  nodeLabelOffset: 28,
  nodeThreshold: 500,
};

export default function JsonGraphPanel(props: IDockviewPanelProps<JsonGraphParams>) {
  const params: JsonGraphParams = {
    ...jsonGraphDefaults,
    ...(props.params ?? {}),
  };

  const updateParam = <K extends keyof JsonGraphParams>(key: K, value: JsonGraphParams[K]) => {
    props.api.updateParameters({ [key]: value });
  };

  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "json-graph",
    title: props.api.title || "graph",
  });

  // Perf gate BEFORE rendering: counts come from cached graphStats,
  // and bypassPerf stays session-only.
  const [bypassPerf, setBypassPerf] = useState(false);
  const stats = dyadic ? graphStats(dyadic) : null;
  const nodeCount = stats?.nodeCount ?? 0;
  const isGraph = nodeCount > 0;
  const perfBlocked = nodeCount > params.nodeThreshold && !bypassPerf;
  const graph: DetectedGraph | null = dyadic && isGraph && !perfBlocked ? dyadic : null;

  // Keep layerVisibility synced with detected layers.
  useEffect(() => {
    const next = buildLayerVisibility(graph, params.layerVisibility);
    if (JSON.stringify(next) !== JSON.stringify(params.layerVisibility)) {
      updateParam("layerVisibility", next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const size = useElementSize(containerRef);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const simulationRef = useRef<d3.Simulation<SimNode, SimLink> | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const linkSelectionRef = useRef<d3.Selection<
    SVGLineElement,
    SimLink,
    SVGGElement,
    unknown
  > | null>(null);
  const linkLabelSelectionRef = useRef<d3.Selection<
    SVGTextElement,
    SimLink,
    SVGGElement,
    unknown
  > | null>(null);
  const resetRef = useRef<() => void>(() => {});
  const relayoutRef = useRef<() => void>(() => {});

  // Header-action "fit" (and optional "release" / "relayout") dispatches to graph actions.
  const menuRef = useRef<(id: string) => void>(() => {});
  menuRef.current = (id) => {
    if (id === "fit") resetRef.current();
    else if (id === "release" || id === "relayout") relayoutRef.current();
  };
  useEffect(() => onPanelMenu(props.api.id, (id) => menuRef.current(id)), [props.api.id]);

  const destroyGraph = useCallback(() => {
    if (simulationRef.current) {
      simulationRef.current.stop();
      simulationRef.current = null;
    }
    if (svgRef.current) {
      svgRef.current.remove();
      svgRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!containerRef.current || !graph) return;
    if (size.width === 0 || size.height === 0) return;
    if (perfBlocked) return;

    destroyGraph();

    const container = containerRef.current;
    const { width, height } = size;

    const currentBundle = bundleId ? (getBundle(bundleId) ?? bundle) : bundle;
    const savedProj = readBundleProjection<JsonGraphProjectionData>(
      currentBundle,
      JSON_GRAPH_PROJECTION_KEY,
    );
    const savedNodes =
      savedProj?.data?.kind === "exoskeleton.json-graph.v1" && savedProj.data.nodes
        ? savedProj.data.nodes
        : null;

    let seededCount = 0;
    let pinnedCount = 0;
    const nodes: SimNode[] = graph.nodes.map((n) => {
      const saved = savedNodes?.[n.id];
      if (
        saved &&
        typeof saved.x === "number" &&
        Number.isFinite(saved.x) &&
        typeof saved.y === "number" &&
        Number.isFinite(saved.y)
      ) {
        seededCount++;
        const pinned = saved.pinned === true;
        if (pinned) pinnedCount++;
        return {
          ...n,
          x: saved.x,
          y: saved.y,
          userPinned: pinned,
          ...(pinned ? { fx: saved.x, fy: saved.y } : {}),
        };
      }
      return { ...n };
    });
    const links: SimLink[] = graph.links.map((l) => ({ ...l }));
    simNodesRef.current = nodes;

    const snapshotProjection = (): JsonGraphProjectionData => {
      const out: Record<string, JsonGraphNodeProjection> = {};
      for (const n of nodes) {
        if (
          typeof n.x === "number" &&
          Number.isFinite(n.x) &&
          typeof n.y === "number" &&
          Number.isFinite(n.y)
        ) {
          out[n.id] = {
            x: Math.round(n.x * 100) / 100,
            y: Math.round(n.y * 100) / 100,
            ...(n.userPinned ? { pinned: true } : {}),
          };
        }
      }
      return { kind: "exoskeleton.json-graph.v1", nodes: out };
    };

    const svg = d3.select(container).append("svg").attr("width", width).attr("height", height);
    svgRef.current = svg.node();

    const g = svg.append("g");
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([params.zoomMin, params.zoomMax])
      .on("zoom", (event) => {
        g.attr("transform", event.transform);
      });
    svg.call(zoom);

    const fitToBounds = () => {
      const bounds = g.node()?.getBBox();
      if (!bounds || !svgRef.current) return;
      if (bounds.width === 0 && bounds.height === 0) return;
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      const scale = Math.min(
        width / (bounds.width + params.fitPadding),
        height / (bounds.height + params.fitPadding),
        params.fitMaxScale,
      );
      svg
        .transition()
        .duration(500)
        .call(
          zoom.transform as never,
          d3.zoomIdentity
            .translate(width / 2, height / 2)
            .scale(scale)
            .translate(-cx, -cy),
        );
    };
    resetRef.current = fitToBounds;

    const markerId = `json-graph-arrowhead-${props.api.id}`;
    svg
      .append("defs")
      .append("marker")
      .attr("id", markerId)
      .attr("viewBox", "0 -5 10 10")
      .attr("refX", 20)
      .attr("refY", 0)
      .attr("markerWidth", 6)
      .attr("markerHeight", 6)
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M0,-5L10,0L0,5")
      .attr("fill", "rgba(0, 229, 255, 0.4)");

    const simulation = d3
      .forceSimulation<SimNode>(nodes)
      .force(
        "link",
        d3
          .forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance(params.linkDistance),
      )
      .force("charge", d3.forceManyBody().strength(params.chargeStrength))
      .force(
        "collide",
        d3
          .forceCollide<SimNode>()
          .radius(params.collideRadius)
          .strength(params.collideStrength)
          .iterations(1),
      )
      .velocityDecay(params.velocityDecay)
      .alphaDecay(params.alphaDecay)
      .alphaMin(params.alphaMin);

    if (!(savedProj?.versioned && pinnedCount > 0)) {
      simulation.force("center", d3.forceCenter(width / 2, height / 2));
    }
    if (savedProj?.versioned && seededCount === nodes.length) {
      simulation.alpha(0.15);
    }

    simulationRef.current = simulation;
    relayoutRef.current = () => {
      for (const n of nodes) {
        n.userPinned = false;
        n.fx = null;
        n.fy = null;
      }
      simulation.force("center", d3.forceCenter(width / 2, height / 2));
      simulation.alpha(0.8).restart();
    };

    const link = g
      .selectAll<SVGLineElement, SimLink>(".json-graph-link")
      .data(links)
      .enter()
      .append("line")
      .attr("class", "json-graph-link")
      .attr("marker-end", (d) =>
        (d as SimLink & { directed?: boolean }).directed === false ? null : `url(#${markerId})`,
      )
      .attr("stroke", (d) => (d.layer ? colorForLayer(d.layer) : ""))
      .style("display", (d) =>
        d.layer && params.layerVisibility[d.layer] === false ? "none" : null,
      );
    linkSelectionRef.current = link;

    const linkLabel = g
      .selectAll<SVGTextElement, SimLink>(".json-graph-link-label")
      .data(links.filter((l) => l.label))
      .enter()
      .append("text")
      .attr("class", "json-graph-link-label")
      .text((d) => d.label || "")
      .style("display", (d) =>
        d.layer && params.layerVisibility[d.layer] === false ? "none" : null,
      );
    linkLabelSelectionRef.current = linkLabel;

    let dragStartX = 0;
    let dragStartY = 0;
    let pointerMoved = false;

    const node = g
      .selectAll<SVGGElement, SimNode>(".json-graph-node")
      .data(nodes)
      .enter()
      .append("g")
      .attr("class", "json-graph-node")
      .call(
        d3
          .drag<SVGGElement, SimNode>()
          .on("start", (event, d) => {
            dragStartX = d.x ?? event.x;
            dragStartY = d.y ?? event.y;
            pointerMoved = false;
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on("drag", (event, d) => {
            if (Math.hypot(event.x - dragStartX, event.y - dragStartY) > 1.5) {
              pointerMoved = true;
            }
            d.fx = event.x;
            d.fy = event.y;
            d.x = event.x;
            d.y = event.y;
          })
          .on("end", (event, d) => {
            if (!event.active) simulation.alphaTarget(0);
            if (pointerMoved) {
              d.userPinned = true;
              d.fx = d.x ?? event.x;
              d.fy = d.y ?? event.y;
              if (bundleId) {
                void promoteVersionedProjection(
                  bundleId,
                  JSON_GRAPH_PROJECTION_KEY,
                  snapshotProjection(),
                  JSON_GRAPH_PROJECTION_OPTS,
                );
              }
            } else if (!params.freezeLayout && !d.userPinned) {
              d.fx = null;
              d.fy = null;
            }
          }),
      )
      .on("mouseover", (_event, d) => {
        if (bundleId) {
          broadcastBundleSelection(bundleId, d.id, props.api.id, d.label || d.id);
        }
      })
      .on("mouseout", () => {
        if (bundleId) {
          broadcastBundleSelection(bundleId, null, props.api.id);
        }
      })
      .on("click", (_event, d) => {
        if (bundleId) {
          broadcastBundleFocus(bundleId, d.id, props.api.id);
        }
      });

    node.append("circle").attr("r", params.nodeRadius).attr("class", "json-graph-node-circle");

    node
      .append("text")
      .attr("class", "json-graph-node-label")
      .attr("dy", params.nodeLabelOffset)
      .attr("text-anchor", "middle")
      .text((d) => {
        const label = d.label || d.id;
        return label.length > params.nodeLabelMaxLength
          ? `${label.slice(0, params.nodeLabelMaxLength - 2)}...`
          : label;
      });

    const renderPositions = () => {
      link
        .attr("x1", (d) => (d.source as SimNode).x!)
        .attr("y1", (d) => (d.source as SimNode).y!)
        .attr("x2", (d) => (d.target as SimNode).x!)
        .attr("y2", (d) => (d.target as SimNode).y!);

      linkLabel
        .attr("x", (d) => ((d.source as SimNode).x! + (d.target as SimNode).x!) / 2)
        .attr("y", (d) => ((d.source as SimNode).y! + (d.target as SimNode).y!) / 2);

      node.attr("transform", (d) => `translate(${d.x},${d.y})`);
    };

    renderPositions();
    simulation.on("tick", renderPositions);

    let alive = true;
    const saveDerivedIfNeeded = () => {
      if (!alive || !bundleId) return;
      void recordDerivedProjection(
        bundleId,
        JSON_GRAPH_PROJECTION_KEY,
        snapshotProjection(),
        JSON_GRAPH_PROJECTION_OPTS,
      );
    };

    simulation.on("end", saveDerivedIfNeeded);
    const derivedTimer =
      !savedProj?.versioned && bundleId ? setTimeout(saveDerivedIfNeeded, 350) : null;

    const fitTimer = params.fitOnLoad ? setTimeout(fitToBounds, params.fitDelayMs) : null;

    if (params.freezeLayout) {
      simulation.stop();
      for (const n of nodes) {
        n.fx = n.x ?? null;
        n.fy = n.y ?? null;
      }
      saveDerivedIfNeeded();
    }

    const unsubSelection = bundleId
      ? onBundleSelection((event) => {
          if (event.sourcePanelId === props.api.id) return;
          node.classed("selected", (d) => d.id === event.nodeId);
        }, bundleId)
      : () => {};

    const unsubFocus = bundleId
      ? onBundleFocus((event) => {
          if (event.sourcePanelId === props.api.id) return;
          const target = nodes.find((n) => n.id === event.nodeId);
          if (target && target.x !== undefined && target.y !== undefined) {
            svg
              .transition()
              .duration(500)
              .call(
                zoom.transform,
                d3.zoomIdentity
                  .translate(width / 2, height / 2)
                  .scale(1.2)
                  .translate(-target.x, -target.y),
              );
          }
        }, bundleId)
      : () => {};

    return () => {
      alive = false;
      if (derivedTimer !== null) clearTimeout(derivedTimer);
      if (fitTimer !== null) clearTimeout(fitTimer);
      unsubSelection();
      unsubFocus();
      destroyGraph();
    };
    // freezeLayout intentionally omitted — separate effect toggles without rebuild
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, bundleId, destroyGraph, size, perfBlocked]);

  // Toggle freeze without rebuilding.
  useEffect(() => {
    const sim = simulationRef.current;
    if (!sim) return;
    if (params.freezeLayout) {
      sim.stop();
      for (const n of simNodesRef.current) {
        n.fx = n.x ?? null;
        n.fy = n.y ?? null;
      }
    } else {
      for (const n of simNodesRef.current) {
        if (!n.userPinned) {
          n.fx = null;
          n.fy = null;
        }
      }
      sim.alpha(0.3).restart();
    }
  }, [params.freezeLayout]);

  // Apply layer visibility without rebuilding.
  useEffect(() => {
    const link = linkSelectionRef.current;
    const label = linkLabelSelectionRef.current;
    const visible = (l: SimLink) => !l.layer || params.layerVisibility[l.layer] !== false;
    if (link) link.style("display", (d) => (visible(d) ? null : "none"));
    if (label) label.style("display", (d) => (visible(d) ? null : "none"));
  }, [params.layerVisibility]);

  return (
    <>
      <div className="panel-header json-graph-header">
        <div className="json-graph-controls">
          <label title="Freeze the physics simulation">
            <input
              type="checkbox"
              checked={params.freezeLayout}
              onChange={(e) => updateParam("freezeLayout", e.target.checked)}
            />
            freeze
          </label>
          <button
            type="button"
            onClick={() => resetRef.current()}
            title="Fit graph to view"
            className="json-graph-reset-btn"
          >
            ⤢
          </button>
        </div>
      </div>
      <div className="panel-body json-graph-body">
        {!isGraph && (
          <div className="json-graph-empty">
            {bundle === undefined ? "Waiting for bundle…" : "No graph nodes in this bundle view."}
          </div>
        )}
        {isGraph && perfBlocked && (
          <div className="json-graph-perf-warning">
            <p>
              <strong>{nodeCount.toLocaleString()}</strong> nodes detected (threshold{" "}
              {params.nodeThreshold.toLocaleString()}).
            </p>
            <button type="button" onClick={() => setBypassPerf(true)}>
              Render anyway
            </button>
          </div>
        )}
        {isGraph && !perfBlocked && <div className="json-graph-canvas" ref={containerRef} />}
      </div>
    </>
  );
}
