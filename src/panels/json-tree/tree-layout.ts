import * as d3 from "d3";
import type { BundleViewParams, GraphTreeNode } from "../../bundle/index.ts";

export type JsonTreeLayout = "indented" | "cluster" | "tidy";
export type JsonTreeDirection = "LR" | "RL" | "TB" | "BT";

export interface JsonTreeParams extends BundleViewParams {
  /**
   * Tree layout: "indented" (one row per entry, children below their parent,
   * like an outline), "cluster" (equal-depth leaves) or "tidy" (compact).
   */
  layout: JsonTreeLayout;
  /** Reading direction of the cluster and tidy layouts. */
  direction: JsonTreeDirection;
  /** Density along the perpendicular axis (was `dx` in the original viewer); row height when indented. */
  spacingX: number;
  /** Spread between depth levels of the cluster and tidy layouts (was `dy`). */
  spacingY: number;
  /** Label font size in px. */
  fontSize: number;
  /** Color for leaf nodes. */
  nodeColor: string;
  /** Color for internal nodes and links. */
  linkColor: string;
  /** Tree entries (one per link, one per root, and the top) above which the perf warning fires. */
  nodeThreshold: number;
  /** Fit the laid-out tree to the viewport on draw / doc change / reset. */
  fitOnLoad: boolean;
  /** Padding (px) around the fitted bounds. */
  fitPadding: number;
  /** Maximum zoom scale applied by fit. */
  fitMaxScale: number;
  /**
   * Smallest zoom fit uses. When the whole tree would need a smaller zoom to
   * fit the pane, the view starts at the tree's top node instead, as large as
   * lets the tree's depth fit across the pane (at most 1:1) and never smaller
   * than this, so the labels stay readable; drag to pan, scroll to zoom out.
   */
  fitMinScale: number;
}

export const jsonTreeDefaults: JsonTreeParams = {
  layout: "indented",
  direction: "LR",
  spacingX: 14,
  spacingY: 200,
  fontSize: 11,
  nodeColor: "#00e5ff",
  linkColor: "#555555",
  nodeThreshold: 10000,
  fitOnLoad: true,
  fitPadding: 40,
  fitMaxScale: 1.5,
  fitMinScale: 0.8,
};

export interface TreeGeometry {
  root: d3.HierarchyNode<GraphTreeNode>;
  at: Map<d3.HierarchyNode<GraphTreeNode>, [number, number]>;
  indented: boolean;
  isVertical: boolean;
  mirrored: boolean;
}

/**
 * Compute node coordinates for a `GraphTreeNode` under `layout` and `direction`.
 * Pure math over `d3-hierarchy`: indented always reads top-to-bottom; cluster
 * and tidy honor `LR`, `RL`, `TB`, and `BT`.
 */
export function layoutTreeEntries(
  rootData: GraphTreeNode,
  opts: Pick<JsonTreeParams, "layout" | "direction" | "spacingX" | "spacingY" | "fontSize">,
): TreeGeometry {
  const { layout, direction, spacingX, spacingY, fontSize } = opts;
  const indented = layout === "indented";
  const xMult = !indented && direction === "RL" ? -1 : 1;
  const yMult = !indented && direction === "BT" ? -1 : 1;
  const isVertical = !indented && (direction === "TB" || direction === "BT");
  const mirrored = !indented && direction === "RL";

  const root = d3.hierarchy<GraphTreeNode>(rootData, (d) => d.children);
  const at = new Map<d3.HierarchyNode<GraphTreeNode>, [number, number]>();

  if (indented) {
    const row = Math.max(spacingX, fontSize + 4);
    const indent = Math.round(fontSize * 1.8);
    let i = 0;
    root.eachBefore((d) => {
      at.set(d, [d.depth * indent, i++ * row]);
    });
  } else {
    const engine = layout === "cluster" ? d3.cluster<GraphTreeNode>() : d3.tree<GraphTreeNode>();
    engine
      .nodeSize([spacingX, spacingY])(root)
      .each((d) => {
        at.set(d, isVertical ? [d.x * xMult, d.y * yMult] : [d.y * xMult, d.x * yMult]);
      });
  }

  return { root, at, indented, isVertical, mirrored };
}

export interface OscHighlightTarget {
  getAttribute(name: string): string | null;
  classList: { toggle(token: string, force?: boolean): unknown };
}

export interface OscHighlightRoot {
  querySelectorAll(selectors: string): Iterable<OscHighlightTarget>;
}

/**
 * Imperatively toggle `.is-osc-active` on every `[data-node-id]` element whose
 * `data-node-id` equals `nodeId` (including repeat occurrences), without
 * interpolating arbitrary node IDs into a CSS selector or rebuilding the SVG.
 */
export function applyOscNodeHighlight(root: OscHighlightRoot | null, nodeId: string | null): void {
  if (!root) return;
  for (const el of root.querySelectorAll("[data-node-id]")) {
    const match = nodeId !== null && el.getAttribute("data-node-id") === nodeId;
    el.classList.toggle("is-osc-active", match);
  }
}
