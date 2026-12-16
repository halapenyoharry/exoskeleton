// Folding a node's containment groups in one pane: which containment edges
// a node belongs to, whether a pane has each one closed, and where the
// pane's current node lands when a fold hides it.
//
// "Fold" here is closing a containment edge in one pane's view
// (closeContainment, params.closedEdges); "unfold" is opening it again.
// The bundle is never changed.

import { foldedInto, listContainmentEdges, nodeLabel } from "./groupings.ts";
import type { CanonicalHypergraph } from "./types.ts";

/** How a node stands to a containment edge. */
export type NodeFoldRelation =
  /** The node is the edge itself, drawn as a hyperedge node. */
  | "edge"
  /** The node is the container. */
  | "container"
  /** The node is one of the members. */
  | "member";

export interface NodeFoldRow {
  edgeId: string;
  containerId: string;
  containerLabel: string;
  predicate: string;
  memberCount: number;
  relation: NodeFoldRelation;
  /** True when the pane has this edge closed. */
  folded: boolean;
}

const RELATION_ORDER: NodeFoldRelation[] = ["edge", "container", "member"];

/**
 * The containment edges `nodeId` belongs to, in the order: the edge it is
 * (a hyperedge node), the edges it contains, the edges it is a member of;
 * edge order within each. Each edge appears once.
 */
export function nodeFoldRows(
  doc: CanonicalHypergraph,
  nodeId: string,
  closedEdges: Iterable<string>,
): NodeFoldRow[] {
  const closed = new Set(closedEdges);
  const groups = listContainmentEdges(doc);
  const rows: NodeFoldRow[] = [];
  const seen = new Set<string>();
  for (const relation of RELATION_ORDER) {
    for (const g of groups) {
      if (seen.has(g.edgeId)) continue;
      const hit =
        relation === "edge"
          ? g.edgeId === nodeId
          : relation === "container"
            ? g.containerId === nodeId
            : g.memberIds.includes(nodeId);
      if (!hit) continue;
      seen.add(g.edgeId);
      rows.push({
        edgeId: g.edgeId,
        containerId: g.containerId,
        containerLabel: g.containerLabel,
        predicate: g.predicate,
        memberCount: g.memberIds.length,
        relation,
        folded: closed.has(g.edgeId),
      });
    }
  }
  return rows;
}

/** `closedEdges` with `edgeId` closed (folded) or open; order is kept and nothing repeats. */
export function setEdgeFolded(closedEdges: string[], edgeId: string, folded: boolean): string[] {
  const rest = closedEdges.filter((id) => id !== edgeId);
  return folded ? [...rest, edgeId] : rest;
}

/** True when `id` names a node or an edge of `doc`. */
export function isInBundle(doc: CanonicalHypergraph, id: string): boolean {
  return (doc.nodes ?? []).some((n) => n.id === id) || (doc.edges ?? []).some((e) => e.id === id);
}

/** A readable name for a node or an edge of `doc`, falling back to its id. */
export function labelFor(doc: CanonicalHypergraph, id: string): string {
  const node = (doc.nodes ?? []).find((n) => n.id === id);
  if (node) return nodeLabel(node, id);
  const edge = (doc.edges ?? []).find((e) => e.id === id);
  if (edge) {
    const a = edge.attrs;
    for (const k of ["label", "name", "i2t:predicate", "predicate"]) {
      const v = a?.[k];
      if (typeof v === "string" && v !== "") return v;
    }
  }
  return id;
}

/** Where `id` shows in the view with `closedEdges` closed: itself, the node it folded into, or null. */
function standIn(doc: CanonicalHypergraph, closedEdges: string[], id: string): string | null {
  if ((doc.nodes ?? []).some((n) => n.id === id)) return foldedInto(doc, closedEdges, id);
  if (!(doc.edges ?? []).some((e) => e.id === id)) return null;
  // A closed containment edge drops out of the view; it stands at its container.
  if (!closedEdges.includes(id)) return id;
  const group = listContainmentEdges(doc).find((g) => g.edgeId === id);
  return group ? foldedInto(doc, closedEdges, group.containerId) : id;
}

export interface FoldResult {
  /** The pane's new closed edges. */
  closedEdges: string[];
  /**
   * Where the pane's current node goes: a node id when the fold hid it (the
   * container it folded into), null when it is gone from the bundle, and
   * undefined when it stays where it is.
   */
  landOn?: string | null;
}

/**
 * Fold (close) or unfold (open) `edgeId` in a pane whose closed edges are
 * `closedEdges` and whose current node is `currentNode`. When the fold hides
 * a current node that the pane was showing, it lands on the node it folded
 * into.
 */
export function foldNodeEdge(
  doc: CanonicalHypergraph,
  closedEdges: string[],
  edgeId: string,
  folded: boolean,
  currentNode: string | null,
): FoldResult {
  const next = setEdgeFolded(closedEdges, edgeId, folded);
  if (currentNode === null) return { closedEdges: next };
  const after = standIn(doc, next, currentNode);
  if (after === null) return { closedEdges: next, landOn: null };
  const before = standIn(doc, closedEdges, currentNode);
  if (before === currentNode && after !== currentNode) return { closedEdges: next, landOn: after };
  return { closedEdges: next };
}
