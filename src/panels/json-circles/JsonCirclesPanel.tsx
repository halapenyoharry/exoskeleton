import { useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import * as d3 from "d3";
import { onPanelMenu } from "../../panel-menu";
import { useElementSize } from "../../useElementSize";
import {
  countTreeNodes,
  dyadicToTree,
  graphTreeText,
  useBundleView,
  type BundleViewParams,
  type GraphTreeNode,
} from "../../bundle";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  getSelectedNodeForBundle,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import "./JsonCirclesPanel.css";

type PackNode = d3.HierarchyCircularNode<GraphTreeNode>;

export interface JsonCirclesParams extends BundleViewParams {
  padding: number;
  leafFontSize: number;
  internalGradientStart: string;
  internalGradientEnd: string;
  leafFill: string;
  panZoomMin: number;
  panZoomMax: number;
  /** Tree entries (one per link, one per root, and the top) above which the perf warning fires. */
  nodeThreshold: number;
}

export const jsonCirclesDefaults: JsonCirclesParams = {
  padding: 3,
  leafFontSize: 16,
  internalGradientStart: "#0f1447",
  internalGradientEnd: "#00e5ff",
  leafFill: "#131940",
  panZoomMin: 0.25,
  panZoomMax: 12,
  nodeThreshold: 5000,
};

const EMPTY_TREE: GraphTreeNode = { name: "Waiting for bundle…" };
const REPEAT_TIP = "shown in full elsewhere in this tree";

function splitIntoLines(words: string[], n: number): string[] {
  if (n <= 1) return [words.join(" ")];
  if (words.length <= n) return words.slice();
  const totalChars = words.reduce((s, w) => s + w.length, 0);
  const target = totalChars / n;
  const lines: string[][] = Array.from({ length: n }, () => [] as string[]);
  let currentLine = 0;
  let currentChars = 0;
  for (const w of words) {
    if (currentChars > 0 && currentChars + w.length / 2 >= target && currentLine < n - 1) {
      currentLine++;
      currentChars = 0;
    }
    lines[currentLine].push(w);
    currentChars += w.length;
  }
  return lines.map((l) => l.join(" ")).filter((l) => l.length > 0);
}

function renderLines<TDatum>(
  textSel: d3.Selection<SVGTextElement, TDatum, null, undefined>,
  lines: string[],
): void {
  textSel.selectAll("tspan").remove();
  const n = lines.length;
  const firstDy = n > 1 ? `${-(n - 1) * 0.55}em` : "0";
  lines.forEach((line, i) => {
    textSel
      .append("tspan")
      .attr("x", 0)
      .attr("dy", i === 0 ? firstDy : "1.1em")
      .text(line);
  });
}

function fitWrappedLeafText<TDatum>(
  textSel: d3.Selection<SVGTextElement, TDatum, null, undefined>,
  text: string,
  r: number,
): void {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    textSel.text("");
    return;
  }
  const node = textSel.node() as SVGTextElement;
  const maxDiag = r * 1.85;
  const maxLines = Math.min(words.length, 6);
  let bestScale = 0;
  let bestLines: string[] = [text];
  for (let n = 1; n <= maxLines; n++) {
    const lines = splitIntoLines(words, n);
    renderLines(textSel, lines);
    const bbox = node.getBBox();
    const diag = Math.hypot(bbox.width, bbox.height);
    const scale = diag > 0 ? maxDiag / diag : 0;
    if (scale > bestScale) {
      bestScale = scale;
      bestLines = lines;
    }
  }
  renderLines(textSel, bestLines);
  textSel.attr("transform", `scale(${bestScale})`);
}

function circlePathTopClockwise(r: number): string {
  return `M 0 ${-r} A ${r} ${r} 0 0 1 0 ${r} A ${r} ${r} 0 0 1 0 ${-r}`;
}

function applyOscCircleHighlight(svg: SVGSVGElement | null, nodeId: string | null): void {
  if (!svg) return;
  for (const el of svg.querySelectorAll<SVGCircleElement>("circle[data-node-id]")) {
    const match = nodeId !== null && el.getAttribute("data-node-id") === nodeId;
    el.classList.toggle("is-osc-active", match);
  }
}

export default function JsonCirclesPanel(props: IDockviewPanelProps<JsonCirclesParams>) {
  const params: JsonCirclesParams = {
    ...jsonCirclesDefaults,
    ...(props.params ?? {}),
  };

  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "json-circles",
    title: props.api.title || "circles",
  });
  const bundleIdRef = useRef<string | undefined>(bundleId);
  bundleIdRef.current = bundleId;
  const activeNodeIdRef = useRef<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const size = useElementSize(containerRef);

  // The dyadic graph itself, as a tree (src/bundle/graph-tree.ts).
  const tree = useMemo<GraphTreeNode | null>(
    () => (bundle && dyadic ? dyadicToTree(dyadic, bundle.title || "root") : null),
    [bundle, dyadic],
  );
  const [bypassPerf, setBypassPerf] = useState(false);
  const nodeCount = useMemo(() => (tree ? countTreeNodes(tree) : 0), [tree]);
  const perfBlocked = nodeCount > params.nodeThreshold && !bypassPerf;
  const rootData = tree && !perfBlocked ? tree : EMPTY_TREE;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const resetRef = useRef<() => void>(() => {});

  // Subscribe to per-bundle OSC selection & focus without re-running d3.pack.
  useEffect(() => {
    if (!bundleId) {
      activeNodeIdRef.current = null;
      applyOscCircleHighlight(svgRef.current, null);
      return;
    }
    const initial = getSelectedNodeForBundle(bundleId).nodeId;
    activeNodeIdRef.current = initial;
    applyOscCircleHighlight(svgRef.current, initial);

    const unsubSelect = onBundleSelection((e) => {
      if (e.sourcePanelId === props.api.id) return;
      activeNodeIdRef.current = e.nodeId;
      applyOscCircleHighlight(svgRef.current, e.nodeId);
    }, bundleId);
    const unsubFocus = onBundleFocus((e) => {
      if (e.sourcePanelId === props.api.id) return;
      activeNodeIdRef.current = e.nodeId;
      applyOscCircleHighlight(svgRef.current, e.nodeId);
    }, bundleId);
    return () => {
      unsubSelect();
      unsubFocus();
    };
  }, [bundleId, props.api.id]);

  useEffect(() => {
    if (!containerRef.current) return;
    if (size.width === 0 || size.height === 0) return;
    if (perfBlocked) return;

    if (svgRef.current) {
      svgRef.current.remove();
      svgRef.current = null;
    }

    const { width, height } = size;
    const diameter = Math.min(width, height);
    const container = containerRef.current;

    // Every leaf weighs the same; siblings stay in the order their links appear.
    const hierarchy = d3
      .hierarchy<GraphTreeNode>(rootData, (d) => d.children)
      .sum((d) => (d.children && d.children.length > 0 ? 0 : 1));

    const pack = d3.pack<GraphTreeNode>().size([diameter, diameter]).padding(params.padding);

    const root = pack(hierarchy);

    const maxDepth = d3.max(root.descendants(), (d) => d.depth) ?? 1;
    const color = d3
      .scaleLinear<string>()
      .domain([0, Math.max(maxDepth, 1)])
      .range([params.internalGradientStart, params.internalGradientEnd])
      .interpolate(d3.interpolateHcl);

    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `-${diameter / 2} -${diameter / 2} ${diameter} ${diameter}`)
      .attr("width", width)
      .attr("height", height)
      .attr("preserveAspectRatio", "xMidYMid meet")
      .attr("class", "json-circles-svg");

    svgRef.current = svg.node();

    let focus: PackNode = root;
    let view: [number, number, number] = [root.x, root.y, root.r * 2];

    const panZoomGroup = svg.append("g").attr("class", "json-circles-pan-zoom");

    const node = panZoomGroup
      .append("g")
      .selectAll<SVGCircleElement, PackNode>("circle")
      .data(root.descendants().slice(1))
      .join("circle")
      .attr("class", "json-circle-node")
      .attr("data-node-id", (d) => d.data.id ?? null)
      .style("cursor", (d) => (d.data.id || d.children ? "pointer" : null))
      .attr("fill", (d) => (d.children ? color(d.depth) : params.leafFill))
      .attr("fill-opacity", (d) => (d.data.repeat ? 0.45 : null))
      .attr("stroke", (d) => (d.children ? "rgba(0, 229, 255, 0.18)" : "rgba(0, 229, 255, 0.35)"))
      .attr("stroke-dasharray", (d) => (d.data.repeat ? "3 2" : null))
      .attr("stroke-width", 0.6)
      .on("mouseover", function (_event, d) {
        d3.select(this).attr("stroke", "#00e5ff").attr("stroke-width", 2);
        const bId = bundleIdRef.current;
        if (d.data.id && bId) {
          broadcastBundleSelection(bId, d.data.id, props.api.id, d.data.name);
        }
      })
      .on("mouseout", function (_event, d) {
        d3.select(this)
          .attr("stroke", d.children ? "rgba(0, 229, 255, 0.18)" : "rgba(0, 229, 255, 0.35)")
          .attr("stroke-width", 0.6);
        const bId = bundleIdRef.current;
        if (d.data.id && bId) {
          broadcastBundleSelection(bId, null, props.api.id);
        }
      })
      .on("click", (event: MouseEvent, d) => {
        if (d.data.id) {
          activeNodeIdRef.current = d.data.id;
          applyOscCircleHighlight(svgRef.current, d.data.id);
          const bId = bundleIdRef.current;
          if (bId) {
            broadcastBundleSelection(bId, d.data.id, props.api.id, d.data.name);
            broadcastBundleFocus(bId, d.data.id, props.api.id);
          }
        }
        if (d.children) {
          if (focus !== d) {
            zoom(d);
            event.stopPropagation();
          }
        } else {
          event.stopPropagation();
          if (d.parent && focus !== d.parent) {
            zoom(d.parent);
          }
        }
      });

    // A repeat (a node drawn in full elsewhere) is a faint circle with a dashed edge.
    node
      .append("title")
      .text((d) =>
        d.data.repeat ? `${graphTreeText(d.data)}\n${REPEAT_TIP}` : graphTreeText(d.data),
      );

    const label = panZoomGroup
      .append("g")
      .attr("class", "json-circle-labels")
      .attr("pointer-events", "none")
      .selectAll<SVGGElement, PackNode>("g.json-circle-label")
      .data(root.descendants())
      .join("g")
      .attr("class", "json-circle-label")
      .style("opacity", (d) => (d.parent === root ? 1 : 0))
      .style("display", (d) => (d.parent === root ? null : "none"));

    label.each(function (d, i) {
      const g = d3.select<SVGGElement, PackNode>(this);
      const isLeaf = !d.children || d.children.length === 0;

      if (isLeaf) {
        const textEl = g
          .append("text")
          .attr("class", "leaf-text")
          .attr("text-anchor", "middle")
          .attr("dominant-baseline", "middle")
          .style("font-size", `${params.leafFontSize}px`)
          .style("font-style", d.data.repeat ? "italic" : "normal")
          .style("opacity", d.data.repeat ? 0.7 : 1);
        fitWrappedLeafText(textEl, graphTreeText(d.data), d.r);
      } else {
        const pathId = `cp-${i}`;
        const pathR = d.r * 0.92;
        g.append("path")
          .attr("id", pathId)
          .attr("d", circlePathTopClockwise(pathR))
          .attr("fill", "none")
          .attr("stroke", "none");
        const fontSize = Math.max(d.r * 0.16, 3);
        g.append("text")
          .attr("class", "container-text")
          .style("font-size", `${fontSize}px`)
          .append("textPath")
          .attr("href", `#${pathId}`)
          .attr("startOffset", "0")
          .style("text-anchor", "start")
          .text(graphTreeText(d.data));
      }
    });

    let isZoomDrag = false;
    const zoomBehavior = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([params.panZoomMin, params.panZoomMax])
      .on("start", () => {
        isZoomDrag = false;
      })
      .on("zoom", (event) => {
        if (event.sourceEvent) isZoomDrag = true;
        panZoomGroup.attr("transform", event.transform.toString());
      });

    svg.call(zoomBehavior).on("dblclick.zoom", null);

    svg.on("click", () => {
      if (isZoomDrag) return;
      if (focus !== root) zoom(root);
    });

    resetRef.current = () => {
      svg
        .transition()
        .duration(500)
        .call(zoomBehavior.transform as never, d3.zoomIdentity);
      if (focus !== root) zoom(root);
    };

    zoomTo(view);
    applyOscCircleHighlight(svgRef.current, activeNodeIdRef.current);

    function zoomTo(v: [number, number, number]) {
      const k = diameter / v[2];
      view = v;
      label.attr(
        "transform",
        (d) => `translate(${(d.x - v[0]) * k},${(d.y - v[1]) * k}) scale(${k})`,
      );
      node.attr("transform", (d) => `translate(${(d.x - v[0]) * k},${(d.y - v[1]) * k})`);
      node.attr("r", (d) => d.r * k);
    }

    function zoom(d: PackNode) {
      focus = d;
      const transition = svg
        .transition()
        .duration(750)
        .tween("zoom", () => {
          const i = d3.interpolateZoom(view, [focus.x, focus.y, focus.r * 2]);
          return (t) => zoomTo(i(t) as [number, number, number]);
        });

      label
        .filter(function (d) {
          return d.parent === focus || (this as SVGGElement).style.display !== "none";
        })
        // d3's `.transition(other)` signature has invariant generics that
        // we can't satisfy from this call site without a deep rebuild of
        // the selection chain. Cast away — the runtime contract is fine.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .transition(transition as any)
        .style("opacity", (d) => (d.parent === focus ? 1 : 0))
        .on("start", function (d) {
          if (d.parent === focus) (this as SVGGElement).style.display = "";
        })
        .on("end", function (d) {
          if (d.parent !== focus) (this as SVGGElement).style.display = "none";
        });
    }

    return () => {
      if (svgRef.current) {
        svgRef.current.remove();
        svgRef.current = null;
      }
    };
    // Destructured primitives, not the identity-unstable `params` object —
    // with `params` here, ANY re-render rebuilt the whole scene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    rootData,
    size,
    perfBlocked,
    params.padding,
    params.leafFontSize,
    params.internalGradientStart,
    params.internalGradientEnd,
    params.leafFill,
    params.panZoomMin,
    params.panZoomMax,
    props.api.id,
  ]);

  useEffect(
    () =>
      onPanelMenu(props.api.id, (id) => {
        if (id === "reset") resetRef.current();
      }),
    [props.api.id],
  );

  return (
    <>
      <div className="panel-header json-circles-header">
        <div className="json-circles-controls">
          <button
            type="button"
            onClick={() => resetRef.current()}
            title="Reset view"
            className="json-circles-reset-btn"
          >
            ⤢
          </button>
        </div>
      </div>
      <div className="panel-body json-circles-body" ref={containerRef}>
        {perfBlocked && (
          <div className="json-circles-perf-warning">
            <p>
              <strong>{nodeCount.toLocaleString()}</strong> tree nodes detected (threshold{" "}
              {params.nodeThreshold.toLocaleString()}).
            </p>
            <button type="button" onClick={() => setBypassPerf(true)}>
              Render anyway
            </button>
          </div>
        )}
      </div>
    </>
  );
}
