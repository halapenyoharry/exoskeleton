import { useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { onPanelMenu } from "../../panel-menu";
import ForceGraph3D from "react-force-graph-3d";
import type { ForceGraphMethods } from "react-force-graph-3d";
import SpriteText from "three-spritetext";
import type { Object3D } from "three";
import {
  broadcastBundleSelection,
  onBundleSelection,
  broadcastBundleFocus,
  onBundleFocus,
} from "../../osc/channels";
import {
  buildLayerVisibility,
  colorForLayer,
  graphStats,
  useBundleView,
  type BundleViewParams,
  type DetectedGraph,
} from "../../bundle";
import { useElementSize } from "../../useElementSize";
import "./JsonGraph3DPanel.css";

export type Graph3DLabelMode = "always" | "hover" | "never";

export interface JsonGraph3DParams extends BundleViewParams {
  dimensions: 2 | 3;
  particles: boolean;
  labelMode: Graph3DLabelMode;
  curvature: number;
  freezeLayout: boolean;
  layerVisibility: Record<string, boolean>;
  nodeRelSize: number;
  nodeOpacity: number;
  linkOpacity: number;
  linkWidth: number;
  arrowLength: number;
  arrowRelPos: number;
  particleCount: number;
  particleWidth: number;
  particleSpeed: number;
  backgroundColor: string;
  nodeKindColors: { node: string; hyperedge: string; "edge-as-node": string };
  inlineLabelTextHeight: number;
  inlineLabelBg: string;
  inlineLabelPadding: number;
  tooltipMaxAttrs: number;
  tooltipValueMaxLen: number;
  fitDuration: number;
  fitPadding: number;
  fitDelayMs: number;
  cooldownTicks: number;
  showNavInfo: boolean;
  nodeThreshold: number;
}

export const jsonGraph3DDefaults: JsonGraph3DParams = {
  dimensions: 3,
  particles: true,
  labelMode: "hover",
  curvature: 0.3,
  freezeLayout: false,
  layerVisibility: {},
  nodeRelSize: 4,
  nodeOpacity: 0.9,
  linkOpacity: 0.6,
  linkWidth: 0.6,
  arrowLength: 3,
  arrowRelPos: 1,
  particleCount: 2,
  particleWidth: 1.5,
  particleSpeed: 0.006,
  backgroundColor: "#0a0e26",
  nodeKindColors: {
    node: "#00e5ff",
    hyperedge: "#7a7f99",
    "edge-as-node": "#b388ff",
  },
  inlineLabelTextHeight: 2,
  inlineLabelBg: "rgba(10, 14, 38, 0.7)",
  inlineLabelPadding: 2,
  tooltipMaxAttrs: 12,
  tooltipValueMaxLen: 80,
  fitDuration: 600,
  fitPadding: 60,
  fitDelayMs: 800,
  cooldownTicks: 150,
  showNavInfo: false,
  nodeThreshold: 50000,
};

const BIG_GRAPH = 5000;

interface FGLink {
  source: string;
  target: string;
  label: string;
  curvature: number;
  rotation: number;
  directed: boolean;
  attrs?: Record<string, unknown>;
  role?: string;
  layer?: string;
}

interface FGNode {
  id: string;
  name: string;
  kind?: "node" | "hyperedge" | "edge-as-node";
  attrs?: Record<string, unknown>;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function attrsToHtml(
  attrs: Record<string, unknown> | undefined,
  header: string,
  maxAttrs: number,
  maxLen: number,
): string {
  if (!attrs) return escapeHtml(header);
  const rows = Object.entries(attrs)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .slice(0, maxAttrs)
    .map(([k, v]) => {
      const val = typeof v === "object" ? JSON.stringify(v) : String(v);
      const truncated = val.length > maxLen ? `${val.slice(0, maxLen - 3)}...` : val;
      return `<div><span style="opacity:0.6">${escapeHtml(k)}</span>: ${escapeHtml(truncated)}</div>`;
    })
    .join("");
  return `<div><strong>${escapeHtml(header)}</strong>${rows}</div>`;
}

function annotateLinks(
  links: {
    source: string;
    target: string;
    label?: string;
    directed?: boolean;
    role?: string;
    layer?: string;
    attrs?: Record<string, unknown>;
  }[],
  baseCurvature: number,
): FGLink[] {
  const groups = new Map<string, number[]>();
  links.forEach((_, i) => {
    const a = links[i].source;
    const b = links[i].target;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const arr = groups.get(key) ?? [];
    arr.push(i);
    groups.set(key, arr);
  });

  const out = new Array<FGLink>(links.length);
  for (const indices of groups.values()) {
    const n = indices.length;
    indices.forEach((idx, i) => {
      const link = links[idx];
      out[idx] = {
        source: link.source,
        target: link.target,
        label: link.label ?? "",
        curvature: n === 1 ? 0 : baseCurvature,
        rotation: n === 1 ? 0 : (i / n) * Math.PI * 2,
        directed: link.directed !== false,
        role: link.role,
        layer: link.layer,
        attrs: link.attrs,
      };
    });
  }
  return out;
}

export default function JsonGraph3DPanel(props: IDockviewPanelProps<JsonGraph3DParams>) {
  const params: JsonGraph3DParams = {
    ...jsonGraph3DDefaults,
    ...(props.params ?? {}),
  };

  const updateParam = <K extends keyof JsonGraph3DParams>(key: K, value: JsonGraph3DParams[K]) => {
    props.api.updateParameters({ [key]: value });
  };

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "json-graph3d",
    title: props.api.title || "3d",
  });

  // Perf gate BEFORE rendering; bypass stays session-only.
  const [bypassPerf, setBypassPerf] = useState(false);
  const stats = dyadic ? graphStats(dyadic) : null;
  const nodeCount = stats?.nodeCount ?? 0;
  const isGraph = nodeCount > 0;
  const perfBlocked = nodeCount > params.nodeThreshold && !bypassPerf;
  const bigGraph = nodeCount > BIG_GRAPH;

  const fx = {
    cooldownTicks: bigGraph ? Math.min(params.cooldownTicks, 60) : params.cooldownTicks,
    curvature: bigGraph ? 0 : params.curvature,
    linkWidth: bigGraph ? 0 : params.linkWidth,
    linkOpacity: bigGraph ? Math.min(params.linkOpacity, 0.3) : params.linkOpacity,
    particles: bigGraph ? false : params.particles,
    arrowLength: bigGraph ? 0 : params.arrowLength,
    nodeResolution: bigGraph ? 4 : 8,
  };

  const graph: DetectedGraph | null = dyadic && isGraph && !perfBlocked ? dyadic : null;

  useEffect(() => {
    const next = buildLayerVisibility(graph, params.layerVisibility);
    if (JSON.stringify(next) !== JSON.stringify(params.layerVisibility)) {
      updateParam("layerVisibility", next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const size = useElementSize(containerRef);

  const prevFreezeRef = useRef(false);
  const fgRef = useRef<ForceGraphMethods<FGNode, FGLink> | undefined>(undefined);

  const data = useMemo(() => {
    if (!graph) return { nodes: [] as FGNode[], links: [] as FGLink[] };
    const nodes: FGNode[] = graph.nodes.map((n) => ({
      id: n.id,
      name: n.label || n.id,
      kind: n.kind,
      attrs: n.attrs,
    }));
    const links = annotateLinks(graph.links, fx.curvature);
    return { nodes, links };
  }, [graph, fx.curvature]);

  useEffect(() => {
    if (!fgRef.current || perfBlocked) return;
    const t = setTimeout(
      () => fgRef.current?.zoomToFit(params.fitDuration, params.fitPadding),
      params.fitDelayMs,
    );
    return () => clearTimeout(t);
  }, [data, perfBlocked, params.fitDuration, params.fitPadding, params.fitDelayMs]);

  // Freeze: pin every node to its current position.
  useEffect(() => {
    if (perfBlocked) return;
    const nodes = data.nodes as Array<
      FGNode & {
        x?: number;
        y?: number;
        z?: number;
        fx?: number;
        fy?: number;
        fz?: number;
      }
    >;
    if (params.freezeLayout) {
      for (const n of nodes) {
        n.fx = n.x;
        n.fy = n.y;
        n.fz = n.z;
      }
    } else {
      for (const n of nodes) {
        n.fx = undefined;
        n.fy = undefined;
        n.fz = undefined;
      }
      if (prevFreezeRef.current) fgRef.current?.d3ReheatSimulation();
    }
    prevFreezeRef.current = params.freezeLayout;
  }, [params.freezeLayout, data, perfBlocked]);

  const resetView = () => {
    fgRef.current?.zoomToFit(params.fitDuration, params.fitPadding);
  };

  // Header-action "fit" dispatches to the hidden toolbar's action.
  const menuRef = useRef<(id: string) => void>(() => {});
  menuRef.current = (id) => {
    if (id === "fit") resetView();
  };
  useEffect(() => onPanelMenu(props.api.id, (id) => menuRef.current(id)), [props.api.id]);

  // Listen for external Selection & Focus broadcasts on this pane's bundle
  useEffect(() => {
    if (!bundleId) return;
    const unsubSelection = onBundleSelection((event) => {
      if (event.sourcePanelId === props.api.id) return;
      setSelectedNodeId(event.nodeId);
    }, bundleId);

    const unsubFocus = onBundleFocus((event) => {
      if (event.sourcePanelId === props.api.id) return;
      const target = data.nodes.find((n) => n.id === event.nodeId) as
        | (FGNode & { x?: number; y?: number; z?: number })
        | undefined;
      if (target && target.x !== undefined && target.y !== undefined && fgRef.current) {
        const x = target.x;
        const y = target.y;
        const z = target.z ?? 0;
        const distance = 80;
        const distRatio = 1 + distance / Math.max(Math.hypot(x, y, z), 1e-6);
        fgRef.current.cameraPosition(
          { x: x * distRatio, y: y * distRatio, z: z * distRatio },
          target as { x: number; y: number; z: number },
          1000,
        );
      }
    }, bundleId);

    return () => {
      unsubSelection();
      unsubFocus();
    };
  }, [bundleId, data, props.api.id]);

  const showInlineLabels = params.labelMode === "always";
  const tooltipsEnabled = params.labelMode !== "never";

  return (
    <>
      <div className="panel-header json-graph3d-header">
        <div className="json-graph3d-controls">
          <select
            value={params.dimensions}
            onChange={(e) => updateParam("dimensions", Number(e.target.value) as 2 | 3)}
            title="2D or 3D layout"
          >
            <option value={2}>2D</option>
            <option value={3}>3D</option>
          </select>
          <select
            value={params.labelMode}
            onChange={(e) => updateParam("labelMode", e.target.value as Graph3DLabelMode)}
            title="Label visibility mode"
          >
            <option value="always">always</option>
            <option value="hover">hover</option>
            <option value="never">never</option>
          </select>
          <label title="Show traveling particles on directed edges">
            <input
              type="checkbox"
              checked={params.particles}
              onChange={(e) => updateParam("particles", e.target.checked)}
            />
            particles
          </label>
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
            onClick={resetView}
            title="Fit graph to view"
            className="json-graph3d-reset-btn"
          >
            ⤢
          </button>
        </div>
      </div>
      <div className="panel-body json-graph3d-body" ref={containerRef}>
        {!isGraph && (
          <div className="json-graph3d-empty">
            {bundle === undefined ? "Waiting for bundle…" : "No graph nodes in this bundle view."}
          </div>
        )}
        {isGraph && perfBlocked && (
          <div className="json-graph3d-perf-warning">
            <p>
              <strong>{nodeCount.toLocaleString()}</strong> nodes detected (threshold{" "}
              {params.nodeThreshold.toLocaleString()}).
            </p>
            <button type="button" onClick={() => setBypassPerf(true)}>
              Render anyway
            </button>
          </div>
        )}
        {isGraph && !perfBlocked && size.width > 0 && size.height > 0 && (
          <ForceGraph3D<FGNode, FGLink>
            key={bundleId ?? "none"}
            ref={fgRef}
            graphData={data}
            width={size.width}
            height={size.height}
            numDimensions={params.dimensions}
            backgroundColor={params.backgroundColor}
            showNavInfo={params.showNavInfo}
            nodeRelSize={params.nodeRelSize}
            nodeVal={(n) => (n.kind && n.kind !== "node" ? 0.5 : 1)}
            nodeColor={(n) =>
              n.id === selectedNodeId
                ? "#ff007f"
                : (params.nodeKindColors[n.kind ?? "node"] ?? "#00e5ff")
            }
            onNodeHover={(node) => {
              if (bundleId) {
                broadcastBundleSelection(
                  bundleId,
                  node ? node.id : null,
                  props.api.id,
                  node ? node.name : undefined,
                );
              }
              setSelectedNodeId(node ? node.id : null);
            }}
            onNodeClick={(node) => {
              if (node && bundleId) {
                broadcastBundleFocus(bundleId, node.id, props.api.id);
              }
            }}
            nodeOpacity={params.nodeOpacity}
            nodeLabel={
              tooltipsEnabled
                ? (n) =>
                    attrsToHtml(n.attrs, n.name, params.tooltipMaxAttrs, params.tooltipValueMaxLen)
                : () => ""
            }
            linkColor={(l) => (l.layer ? colorForLayer(l.layer) : "rgba(0, 229, 255, 0.45)")}
            linkOpacity={fx.linkOpacity}
            linkWidth={fx.linkWidth}
            linkVisibility={(l) => !l.layer || params.layerVisibility[l.layer] !== false}
            linkCurvature={(l) => l.curvature}
            linkCurveRotation={(l) => l.rotation}
            linkDirectionalArrowLength={(l) => (l.directed ? fx.arrowLength : 0)}
            linkDirectionalArrowRelPos={params.arrowRelPos}
            linkDirectionalArrowColor={(l) =>
              l.layer ? colorForLayer(l.layer) : "rgba(0, 229, 255, 0.8)"
            }
            linkDirectionalParticles={(l) =>
              fx.particles &&
              !params.freezeLayout &&
              (!l.layer || params.layerVisibility[l.layer] !== false)
                ? params.particleCount
                : 0
            }
            linkDirectionalParticleWidth={params.particleWidth}
            linkDirectionalParticleSpeed={params.particleSpeed}
            linkDirectionalParticleColor={(l) => (l.layer ? colorForLayer(l.layer) : "#00e5ff")}
            linkLabel={
              tooltipsEnabled
                ? (l) =>
                    attrsToHtml(
                      l.attrs,
                      l.role ? `${l.label} (${l.role})` : l.label,
                      params.tooltipMaxAttrs,
                      params.tooltipValueMaxLen,
                    )
                : () => ""
            }
            linkThreeObjectExtend={showInlineLabels}
            linkThreeObject={
              showInlineLabels
                ? (l: FGLink) => {
                    const sprite = new SpriteText(l.label || l.role || "");
                    sprite.color = "#7ddff5";
                    sprite.textHeight = params.inlineLabelTextHeight;
                    sprite.backgroundColor = params.inlineLabelBg;
                    sprite.padding = params.inlineLabelPadding;
                    sprite.borderRadius = 2;
                    return sprite as unknown as Object3D;
                  }
                : undefined
            }
            linkPositionUpdate={
              showInlineLabels
                ? (sprite, { start, end }) => {
                    const mid = {
                      x: start.x + (end.x - start.x) / 2,
                      y: start.y + (end.y - start.y) / 2,
                      z: start.z + (end.z - start.z) / 2,
                    };
                    Object.assign((sprite as unknown as { position: typeof mid }).position, mid);
                  }
                : undefined
            }
            cooldownTicks={fx.cooldownTicks}
            warmupTicks={0}
            nodeResolution={fx.nodeResolution}
          />
        )}
      </div>
    </>
  );
}
