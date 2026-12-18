import { useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { onPanelMenu } from "../../panel-menu";
import * as d3 from "d3";
import { useElementSize } from "../../useElementSize";
import {
  countTreeNodes,
  dyadicToTree,
  graphTreeText,
  useBundleView,
  type GraphTreeNode,
} from "../../bundle";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  getSelectedNodeForBundle,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import {
  applyOscNodeHighlight,
  jsonTreeDefaults,
  layoutTreeEntries,
  type JsonTreeDirection,
  type JsonTreeLayout,
  type JsonTreeParams,
} from "./tree-layout";
import "./JsonTreePanel.css";

export { jsonTreeDefaults, type JsonTreeDirection, type JsonTreeLayout, type JsonTreeParams };

const EMPTY_TREE: GraphTreeNode = { name: "Waiting for bundle…" };
const REPEAT_TIP = "shown in full elsewhere in this tree";

export default function JsonTreePanel(props: IDockviewPanelProps<JsonTreeParams>) {
  const params: JsonTreeParams = {
    ...jsonTreeDefaults,
    ...(props.params ?? {}),
  };

  const updateParam = <K extends keyof JsonTreeParams>(key: K, value: JsonTreeParams[K]) => {
    props.api.updateParameters({ [key]: value });
  };

  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "json-tree",
    title: props.api.title || "tree",
  });
  const bundleIdRef = useRef<string | undefined>(bundleId);
  bundleIdRef.current = bundleId;
  const activeNodeIdRef = useRef<string | null>(null);

  // Container + debounced resize observer.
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

  // D3 rendering.
  const svgRef = useRef<SVGSVGElement | null>(null);
  const resetRef = useRef<() => void>(() => {});

  // Header-action "reset" dispatches to the hidden toolbar's action.
  const menuRef = useRef<(id: string) => void>(() => {});
  menuRef.current = (id) => {
    if (id === "reset") resetRef.current();
  };
  useEffect(() => onPanelMenu(props.api.id, (id) => menuRef.current(id)), [props.api.id]);

  // Subscribe to per-bundle OSC selection & focus without rebuilding the D3 scene.
  useEffect(() => {
    if (!bundleId) {
      activeNodeIdRef.current = null;
      applyOscNodeHighlight(svgRef.current, null);
      return;
    }
    const initial = getSelectedNodeForBundle(bundleId).nodeId;
    activeNodeIdRef.current = initial;
    applyOscNodeHighlight(svgRef.current, initial);

    const unsubSelect = onBundleSelection((e) => {
      if (e.sourcePanelId === props.api.id) return;
      activeNodeIdRef.current = e.nodeId;
      applyOscNodeHighlight(svgRef.current, e.nodeId);
    }, bundleId);
    const unsubFocus = onBundleFocus((e) => {
      if (e.sourcePanelId === props.api.id) return;
      activeNodeIdRef.current = e.nodeId;
      applyOscNodeHighlight(svgRef.current, e.nodeId);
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

    const container = containerRef.current;
    const { width, height } = size;
    const { layout, direction, spacingX, spacingY, fontSize, nodeColor, linkColor } = params;

    type Entry = d3.HierarchyNode<GraphTreeNode>;
    const { root, at, indented, isVertical, mirrored } = layoutTreeEntries(rootData, {
      layout,
      direction,
      spacingX,
      spacingY,
      fontSize,
    });
    const pos = (d: Entry): [number, number] => at.get(d) ?? [0, 0];

    const svg = d3
      .select(container)
      .append("svg")
      .attr("width", width)
      .attr("height", height)
      .style("max-width", "100%")
      .style("height", "auto")
      .style("font-family", "sans-serif")
      .style("font-size", `${fontSize}px`);

    svgRef.current = svg.node();

    const g = svg.append("g");

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.01, 4])
      .on("zoom", (event) => {
        g.attr("transform", event.transform);
      });
    svg.call(zoom);

    const linkPath = (l: d3.HierarchyLink<GraphTreeNode>) => {
      const [sx, sy] = pos(l.source);
      const [tx, ty] = pos(l.target);
      if (indented) return `M${sx},${sy}V${ty}H${tx}`;
      if (isVertical) {
        const my = (sy + ty) / 2;
        return `M${sx},${sy}C${sx},${my} ${tx},${my} ${tx},${ty}`;
      }
      const mx = (sx + tx) / 2;
      return `M${sx},${sy}C${mx},${sy} ${mx},${ty} ${tx},${ty}`;
    };

    g.append("g")
      .attr("fill", "none")
      .attr("stroke", linkColor)
      .attr("stroke-opacity", 0.6)
      .attr("stroke-width", indented ? 1 : 1.5)
      .selectAll("path")
      .data(root.links())
      .join("path")
      .attr("d", linkPath);

    const node = g
      .append("g")
      .attr("stroke-linejoin", "round")
      .attr("stroke-width", 3)
      .selectAll("g")
      .data(root.descendants())
      .join("g")
      .attr("class", "json-tree-node")
      .attr("data-node-id", (d) => d.data.id ?? null)
      .style("cursor", (d) => (d.data.id ? "pointer" : null))
      .attr("transform", (d) => `translate(${pos(d)[0]},${pos(d)[1]})`);

    const drag = d3.drag<SVGGElement, Entry>().on("drag", function (event) {
      const selection = d3.select(this);
      const transform = selection.attr("transform");
      const match = /translate\(([^,]+),([^)]+)\)/.exec(transform);
      if (match) {
        const cx = parseFloat(match[1]) + event.dx;
        const cy = parseFloat(match[2]) + event.dy;
        selection.attr("transform", `translate(${cx},${cy})`);
      }
    });
    node
      .call(drag as unknown as Parameters<typeof node.call>[0])
      .on("mouseover", (_event, d) => {
        const bId = bundleIdRef.current;
        if (d.data.id && bId) {
          broadcastBundleSelection(bId, d.data.id, props.api.id, d.data.name);
        }
      })
      .on("mouseout", (_event, d) => {
        const bId = bundleIdRef.current;
        if (d.data.id && bId) {
          broadcastBundleSelection(bId, null, props.api.id);
        }
      })
      .on("click", (_event, d) => {
        if (!d.data.id) return;
        activeNodeIdRef.current = d.data.id;
        applyOscNodeHighlight(svgRef.current, d.data.id);
        const bId = bundleIdRef.current;
        if (bId) {
          broadcastBundleSelection(bId, d.data.id, props.api.id, d.data.name);
          broadcastBundleFocus(bId, d.data.id, props.api.id);
        }
      });

    // A repeat (a node drawn in full elsewhere) is a ring with a dim italic label.
    node
      .append("circle")
      .attr("fill", (d) => (d.data.repeat ? "none" : d.children ? linkColor : nodeColor))
      .attr("stroke", (d) => (d.data.repeat ? nodeColor : null))
      .attr("stroke-width", (d) => (d.data.repeat ? 1.2 : null))
      .attr("r", 3.5);

    node
      .append("title")
      .text((d) =>
        d.data.repeat ? `${graphTreeText(d.data)}\n${REPEAT_TIP}` : graphTreeText(d.data),
      );

    // Labels: right of every node in the indented layout; otherwise inner
    // nodes on the near side and leaves on the far side, as d3's trees do.
    const labelBefore = (d: Entry) => !indented && !isVertical && Boolean(d.children) !== mirrored;
    node
      .append("text")
      .attr("class", "json-tree-label")
      .attr("dy", isVertical ? "1.25em" : "0.31em")
      .attr("x", (d) => (isVertical ? 0 : indented ? 7 : labelBefore(d) ? -6 : 6))
      .attr("text-anchor", (d) => (isVertical ? "middle" : labelBefore(d) ? "end" : "start"))
      .style("font-size", `${fontSize}px`)
      .style("font-style", (d) => (d.data.repeat ? "italic" : null))
      .attr("fill", (d) => (d.data.repeat ? "#8A979B" : "#DCE5E7"))
      .call((text) => {
        // The link's text on the way in, dimmer, then the node's label.
        text
          .filter((d) => Boolean(d.data.edge))
          .append("tspan")
          .attr("fill", "#7F8C92")
          .text((d) => `${d.data.edge} → `);
        text.append("tspan").text((d) => d.data.name);
      })
      .clone(true)
      .lower()
      .attr("class", "json-tree-label-halo")
      .attr("stroke", "#080c22")
      .attr("stroke-width", 3);

    applyOscNodeHighlight(svgRef.current, activeNodeIdRef.current);

    // Without fit: the top node near the pane's start edge, at 1:1.
    let c0 = Infinity;
    let c1 = -Infinity;
    for (const [x, y] of at.values()) {
      const c = isVertical ? x : y;
      if (c < c0) c0 = c;
      if (c > c1) c1 = c;
    }
    const defaultTransform = indented
      ? d3.zoomIdentity.translate(params.fitPadding / 2, params.fitPadding / 2)
      : d3.zoomIdentity.translate(
          isVertical ? width / 2 : direction === "RL" ? width - spacingY : spacingY,
          isVertical
            ? direction === "BT"
              ? height - spacingY
              : spacingY
            : height / 2 - (c0 + c1) / 2,
        );

    const fitTransform = () => {
      const bounds = g.node()?.getBBox();
      if (!bounds || bounds.width === 0 || bounds.height === 0) return null;
      const pad = params.fitPadding;
      const fit = Math.min(
        width / (bounds.width + pad),
        height / (bounds.height + pad),
        params.fitMaxScale,
      );
      if (fit >= params.fitMinScale) {
        const cx = bounds.x + bounds.width / 2;
        const cy = bounds.y + bounds.height / 2;
        return d3.zoomIdentity
          .translate(width / 2, height / 2)
          .scale(Math.max(0.01, fit))
          .translate(-cx, -cy);
      }
      // Too big to fit readably: start at the top node, as large as lets the
      // tree's depth fit across the pane (at most 1:1), never below fitMinScale.
      const across = isVertical ? height / (bounds.height + pad) : width / (bounds.width + pad);
      const k = Math.max(0.01, params.fitMinScale, Math.min(across, 1, params.fitMaxScale));
      const [topX, topY] = pos(root);
      if (indented) {
        return d3.zoomIdentity.translate(pad / 2 - bounds.x * k, pad / 2 - bounds.y * k).scale(k);
      }
      const tx = isVertical
        ? width / 2 - topX * k
        : direction === "RL"
          ? width - pad / 2 - (bounds.x + bounds.width) * k
          : pad / 2 - bounds.x * k;
      const ty = !isVertical
        ? height / 2 - topY * k
        : direction === "BT"
          ? height - pad / 2 - (bounds.y + bounds.height) * k
          : pad / 2 - bounds.y * k;
      return d3.zoomIdentity.translate(tx, ty).scale(k);
    };

    const initial = params.fitOnLoad ? (fitTransform() ?? defaultTransform) : defaultTransform;
    svg.call(zoom.transform as never, initial);

    // reset = fit.
    resetRef.current = () => {
      svg
        .transition()
        .duration(500)
        .call(zoom.transform as never, fitTransform() ?? defaultTransform);
    };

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
    params.layout,
    params.direction,
    params.spacingX,
    params.spacingY,
    params.fontSize,
    params.nodeColor,
    params.linkColor,
    params.fitOnLoad,
    params.fitPadding,
    params.fitMaxScale,
    params.fitMinScale,
    props.api.id,
  ]);

  return (
    <>
      <div className="panel-header json-tree-header">
        <div className="json-tree-controls">
          <select
            value={params.layout}
            onChange={(e) => updateParam("layout", e.target.value as JsonTreeLayout)}
            title="Layout algorithm"
          >
            <option value="indented">indented</option>
            <option value="cluster">cluster</option>
            <option value="tidy">tidy</option>
          </select>
          <select
            value={params.direction}
            onChange={(e) => updateParam("direction", e.target.value as JsonTreeDirection)}
            title="Orientation"
          >
            <option value="LR">L → R</option>
            <option value="RL">R → L</option>
            <option value="TB">T ↓ B</option>
            <option value="BT">B ↑ T</option>
          </select>
          <button
            type="button"
            className="json-tree-reset-btn"
            onClick={() => resetRef.current()}
            title="Reset view"
          >
            ⤢
          </button>
        </div>
      </div>
      <div className="panel-body json-tree-body" ref={containerRef}>
        {perfBlocked && (
          <div className="json-tree-perf-warning">
            <p>
              <strong>{nodeCount.toLocaleString()}</strong> tree nodes detected (threshold{" "}
              {params.nodeThreshold.toLocaleString()}).
            </p>
            <p>
              Rendering may be slow. Click to proceed anyway, or fold groups in the bundles drawer.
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
