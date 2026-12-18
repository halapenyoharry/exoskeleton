import * as d3 from "d3";
import type { GraphTreeNode, ProjectedNode } from "../../bundle/index.ts";

/** What a node says about its own weight and substrate. */
export interface MassAttrs {
  mass?: number;
  substrate?: string;
}

/**
 * Collect positive finite `mass` numbers and non-empty `substrate` strings
 * from projected nodes. Zero, negative, NaN, infinite, missing, or non-numeric
 * `mass` values are ignored so leaves fall back to `defaultLeafMass`.
 */
export function extractMassAttrs(nodes: readonly ProjectedNode[]): Map<string, MassAttrs> {
  const out = new Map<string, MassAttrs>();
  for (const n of nodes) {
    const mass = n.attrs?.mass;
    const substrate = n.attrs?.substrate;
    const entry: MassAttrs = {};
    if (typeof mass === "number" && Number.isFinite(mass) && mass > 0) entry.mass = mass;
    if (typeof substrate === "string" && substrate !== "") entry.substrate = substrate;
    if (entry.mass !== undefined || entry.substrate !== undefined) out.set(n.id, entry);
  }
  return out;
}

/**
 * Weight contributed directly by one tree entry to `d3.hierarchy.sum`:
 * 0 for internal containers (whose weight is the sum of their descendants),
 * and the node's own positive `mass` (else `defaultLeafMass`) for leaves
 * (including `repeat` leaves).
 */
export function leafMassValue(
  node: GraphTreeNode,
  massAttrs: ReadonlyMap<string, MassAttrs>,
  defaultLeafMass: number,
): number {
  if (node.children && node.children.length > 0) return 0;
  const own = node.id === undefined ? undefined : massAttrs.get(node.id);
  return own?.mass ?? defaultLeafMass;
}

export function buildMassHierarchy(
  rootData: GraphTreeNode,
  massAttrs: ReadonlyMap<string, MassAttrs>,
  defaultLeafMass: number,
): d3.HierarchyNode<GraphTreeNode> {
  return d3
    .hierarchy<GraphTreeNode>(rootData, (d) => d.children)
    .sum((d) => leafMassValue(d, massAttrs, defaultLeafMass));
}
