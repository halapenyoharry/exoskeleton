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
import "./JsonMassPanel.css";

/**
 * json-mass: circle packing of the bundle's dyadic graph as a tree
 * (src/bundle/graph-tree.ts), each leaf weighed by its node's `mass`
 * attribute when the node carries a positive number there, and by
 * `defaultLeafMass` otherwise. A node's `substrate` attribute ("text",
 * "image") colours its circle.
 */

/** What a node says about its own weight and substrate. */
interface MassAttrs {
  mass?: number;
  substrate?: string;
}

type PackNode = d3.HierarchyCircularNode<GraphTreeNode>;

export interface JsonMassParams extends BundleViewParams {
  padding: number;
  leafFontSize: number;
  textSubstrateColor: string;
  imageSubstrateColor: string;
  internalGradientStart: string;
  internalGradientEnd: string;
  defaultLeafMass: number;
  panZoomMin: number;
  panZoomMax: number;
  /** Tree entries (one per link, one per root, and the top) above which the perf warning fires. */
  nodeThreshold: number;
}

export const jsonMassDefaults: JsonMassParams = {
  padding: 3,
  leafFontSize: 16,
  textSubstrateColor: "#0f1447",
  imageSubstrateColor: "#ff6b9d",
  internalGradientStart: "#0f1447",
  internalGradientEnd: "#00e5ff",
  defaultLeafMass: 1,
  panZoomMin: 0.25,
  panZoomMax: 12,
  nodeThreshold: 5000,
};

const EMPTY: GraphTreeNode = { name: "Waiting for bundle…", children: [] };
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

export default function JsonMassPanel(props: IDockviewPanelProps<JsonMassParams>) {
  const params: JsonMassParams = {
    ...jsonMassDefaults,
    ...(props.params ?? {}),
  };

  const { bundle, dyadic } = useBundleView(props.api, params, {
    component: "json-mass",
    title: props.api.title || "mass",
  });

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
  const rootData = tree && !perfBlocked ? tree : EMPTY;

  // Each projected node's own mass and substrate, by id.
  const massAttrs = useMemo(() => {
    const out = new Map<string, MassAttrs>();
    for (const n of dyadic?.nodes ?? []) {
      const mass = n.attrs?.mass;
      const substrate = n.attrs?.substrate;
      const entry: MassAttrs = {};
      if (typeof mass === "number" && Number.isFinite(mass) && mass > 0) entry.mass = mass;
      if (typeof substrate === "string" && substrate !== "") entry.substrate = substrate;
      if (entry.mass !== undefined || entry.substrate !== undefined) out.set(n.id, entry);
    }
    return out;
  }, [dyadic]);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const resetRef = useRef<() => void>(() => {});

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

    const own = (d: GraphTreeNode) => (d.id === undefined ? undefined : massAttrs.get(d.id));
    // A leaf (a repeat too) weighs its node's mass, else defaultLeafMass;
    // siblings stay in the order their links appear.
    const hierarchy = d3
      .hierarchy<GraphTreeNode>(rootData, (d) => d.children)
      .sum((d) => {
        if (d.children && d.children.length > 0) return 0;
        return own(d)?.mass ?? params.defaultLeafMass;
      });

    const pack = d3.pack<GraphTreeNode>().size([diameter, diameter]).padding(params.padding);

    const root = pack(hierarchy);
    const maxDepth = d3.max(root.descendants(), (d) => d.depth) ?? 1;

    function substrateFill(substrate: string | undefined, depth: number): string {
      if (substrate === "text") return params.textSubstrateColor;
      if (substrate === "image") return params.imageSubstrateColor;
      const t = Math.min(depth / Math.max(maxDepth, 1), 1);
      const interp = d3.interpolateHcl(params.internalGradientStart, params.internalGradientEnd);
      return interp(t);
    }

    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `-${diameter / 2} -${diameter / 2} ${diameter} ${diameter}`)
      .attr("width", width)
      .attr("height", height)
      .attr("preserveAspectRatio", "xMidYMid meet")
      .attr("class", "json-mass-svg");

    svgRef.current = svg.node();

    let focus: PackNode = root;
    let view: [number, number, number] = [root.x, root.y, root.r * 2];

    const panZoomGroup = svg.append("g").attr("class", "json-mass-pan-zoom");

    const node = panZoomGroup
      .append("g")
      .selectAll<SVGCircleElement, PackNode>("circle")
      .data(root.descendants().slice(1))
      .join("circle")
      .attr("class", "json-mass-node")
      .attr("fill", (d) => substrateFill(own(d.data)?.substrate, d.depth))
      .attr("fill-opacity", (d) => (d.data.repeat ? 0.45 : null))
      .attr("stroke", (d) => (d.children ? "rgba(0, 229, 255, 0.18)" : "rgba(0, 229, 255, 0.35)"))
      .attr("stroke-dasharray", (d) => (d.data.repeat ? "3 2" : null))
      .attr("stroke-width", 0.6)
      .attr("pointer-events", (d) => (!d.children ? "none" : null))
      .on("mouseover", function () {
        d3.select(this).attr("stroke", "#00e5ff").attr("stroke-width", 2);
      })
      .on("mouseout", function () {
        const d = d3.select<SVGCircleElement, PackNode>(this).datum();
        d3.select(this)
          .attr("stroke", d.children ? "rgba(0, 229, 255, 0.18)" : "rgba(0, 229, 255, 0.35)")
          .attr("stroke-width", 0.6);
      })
      .on("click", (event: MouseEvent, d) => {
        if (focus !== d) {
          zoom(d);
          event.stopPropagation();
        }
      });

    // A repeat (a node drawn in full elsewhere) is a faint circle with a dashed edge.
    node.append("title").text((d) => {
      const mass = d.value ?? 0;
      const substrate = own(d.data)?.substrate ?? (d.children ? "container" : "unknown");
      const repeat = d.data.repeat ? `\n${REPEAT_TIP}` : "";
      return `${graphTreeText(d.data)}\nmass: ${mass.toLocaleString()}\nsubstrate: ${substrate}${repeat}`;
    });

    const label = panZoomGroup
      .append("g")
      .attr("class", "json-mass-labels")
      .attr("pointer-events", "none")
      .selectAll<SVGGElement, PackNode>("g.json-mass-label")
      .data(root.descendants())
      .join("g")
      .attr("class", "json-mass-label")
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
        const pathId = `mcp-${i}`;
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
        // See json-circles for the rationale on this cast.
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
    // Destructured primitives, not the identity-unstable `params` object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    rootData,
    size,
    perfBlocked,
    params.padding,
    params.leafFontSize,
    params.textSubstrateColor,
    params.imageSubstrateColor,
    params.internalGradientStart,
    params.internalGradientEnd,
    params.defaultLeafMass,
    massAttrs,
    params.panZoomMin,
    params.panZoomMax,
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
      <div className="panel-header json-mass-header">
        <button
          type="button"
          onClick={() => resetRef.current()}
          title="Reset view"
          className="json-mass-reset-btn"
        >
          ⤢
        </button>
      </div>
      <div className="panel-body json-mass-body" ref={containerRef}>
        {perfBlocked && (
          <div className="json-mass-perf-warning">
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
