// Containment groupings: which hyperedges say "these belong inside that",
// and the view that closes them.
//
// The bundle holds the finest parts and their memberships (TopoThink rules
// G1-G4 in information2topology/hypergraph.topothink.spec.md). Closing a
// containment edge is a view: each member's relations move onto its nearest
// open container, and the members and the closed edges are left out. The
// input is never changed, so closing nothing gives back the input as it is.
// This generalizes close_groups in information2topology/i2t_cli.py from
// i2t:member_of_group edges to every containment edge.

import type {
  CanonicalEdge,
  CanonicalHypergraph,
  CanonicalIncidence,
  CanonicalNode,
  ContainmentGroup,
} from "./types.ts";

export const MEMBERSHIP_PREDICATE = "i2t:member_of_group";

/** Predicates whose source is the container and target the member. */
export const CONTAINER_IS_SOURCE = new Set([
  "chapter_contains",
  "scene_contains",
  "dcterms:hasPart",
  "contains",
  "includes",
  "has_part",
  "has_member",
]);

/** Predicates whose target is the container and source the member. */
export const CONTAINER_IS_TARGET = new Set([
  "member_of",
  "inside",
  "located_in",
  "during",
  "subset_of",
  "is_a_kind_of",
  "part_of",
  "dcterms:isPartOf",
  MEMBERSHIP_PREDICATE,
]);

const CONTAINER_ROLES = new Set(["container", "whole", "parent", "group"]);
const MEMBER_ROLES = new Set(["member", "contained", "part", "child"]);

function attrString(attrs: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = attrs?.[key];
  return typeof v === "string" && v !== "" ? v : undefined;
}

export function nodeLabel(node: CanonicalNode | undefined, fallback: string): string {
  const a = node?.attrs;
  for (const k of ["schema:name", "name", "label", "title"]) {
    const v = a?.[k];
    if (v !== undefined && v !== null && v !== "") return String(v);
  }
  return fallback;
}

function incidencesByEdge(doc: CanonicalHypergraph): Map<string, CanonicalIncidence[]> {
  const out = new Map<string, CanonicalIncidence[]>();
  for (const inc of doc.incidences ?? []) {
    let list = out.get(inc.edge);
    if (!list) {
      list = [];
      out.set(inc.edge, list);
    }
    list.push(inc);
  }
  return out;
}

/** Container and members of one edge, or null when it is not containment. */
function containmentEnds(
  edge: CanonicalEdge,
  incs: CanonicalIncidence[],
): { container: string; members: string[]; predicate: string } | null {
  const attrs = edge.attrs;
  const predicate = attrString(attrs, "i2t:predicate") ?? attrString(attrs, "predicate") ?? "";
  const byRole = (role: string) => incs.find((i) => i.role === role)?.node;

  if (predicate === MEMBERSHIP_PREDICATE) {
    const member = byRole("source");
    const group = byRole("target");
    if (member === undefined || group === undefined) return null;
    return { container: group, members: [member], predicate };
  }

  if (attrs?.["i2t:edge_category"] !== "containment") return null;

  const containerInc = incs.find((i) => i.role !== undefined && CONTAINER_ROLES.has(i.role));
  if (containerInc) {
    const container = containerInc.node;
    const rest = incs.filter((i) => i !== containerInc && i.node !== container);
    const named = rest.filter((i) => i.role !== undefined && MEMBER_ROLES.has(i.role));
    const members = unique((named.length > 0 ? named : rest).map((i) => i.node));
    if (members.length === 0) return null;
    return { container, members, predicate };
  }

  const source = byRole("source");
  const target = byRole("target");
  if (source !== undefined && target !== undefined && source !== target) {
    if (CONTAINER_IS_SOURCE.has(predicate)) {
      return { container: source, members: [target], predicate };
    }
    // CONTAINER_IS_TARGET predicates, and any unknown containment predicate.
    return { container: target, members: [source], predicate };
  }
  return null;
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

/** Every containment hyperedge in `doc`, in edge order. */
export function listContainmentEdges(doc: CanonicalHypergraph): ContainmentGroup[] {
  const incs = incidencesByEdge(doc);
  const nodes = new Map<string, CanonicalNode>();
  for (const n of doc.nodes ?? []) if (!nodes.has(n.id)) nodes.set(n.id, n);
  const out: ContainmentGroup[] = [];
  for (const edge of doc.edges ?? []) {
    const ends = containmentEnds(edge, incs.get(edge.id) ?? []);
    if (!ends) continue;
    const group: ContainmentGroup = {
      edgeId: edge.id,
      containerId: ends.container,
      containerLabel: nodeLabel(nodes.get(ends.container), ends.container),
      predicate: ends.predicate,
      memberIds: ends.members,
    };
    const groupedBy = attrString(edge.attrs, "i2t:grouped_by");
    if (groupedBy !== undefined) group.groupedBy = groupedBy;
    out.push(group);
  }
  return out;
}

/** Containment hyperedges where `nodeId` is the container, and where it is a member. */
export function containmentEdgesForNode(
  doc: CanonicalHypergraph,
  nodeId: string,
): { asContainer: ContainmentGroup[]; asMember: ContainmentGroup[] } {
  const asContainer: ContainmentGroup[] = [];
  const asMember: ContainmentGroup[] = [];
  for (const g of listContainmentEdges(doc)) {
    if (g.containerId === nodeId) asContainer.push(g);
    if (g.memberIds.includes(nodeId)) asMember.push(g);
  }
  return { asContainer, asMember };
}

/** The edges a view closes when it has not chosen: every i2t:member_of_group edge. */
export function defaultClosedEdges(doc: CanonicalHypergraph): string[] {
  return listContainmentEdges(doc)
    .filter((g) => g.predicate === MEMBERSHIP_PREDICATE)
    .map((g) => g.edgeId);
}

/**
 * A view of `doc` with the named containment edges closed. Ids that are not
 * containment edges are ignored. Members map transitively to their nearest
 * open container; closed edges and hidden members drop out; incidences that
 * moved onto a container are deduplicated on (edge, node, role). `doc` is
 * never changed, and an empty set gives back a copy equal to `doc`.
 */
export function closeContainment(
  doc: CanonicalHypergraph,
  closedEdgeIds: Iterable<string>,
): CanonicalHypergraph {
  const { closing, resolve, hidden } = closure(doc, closedEdgeIds);

  const kept = (doc.incidences ?? []).filter((i) => !closing.has(i.edge));
  const key = (edge: string, node: string, role: string | undefined) =>
    JSON.stringify([edge, node, role ?? null]);
  const unmovedKeys = new Set<string>();
  for (const i of kept) if (!hidden.has(i.node)) unmovedKeys.add(key(i.edge, i.node, i.role));
  const emitted = new Set<string>();
  const incidences: CanonicalIncidence[] = [];
  for (const i of kept) {
    if (!hidden.has(i.node)) {
      incidences.push({ ...i });
      continue;
    }
    const node = resolve(i.node);
    const k = key(i.edge, node, i.role);
    if (unmovedKeys.has(k) || emitted.has(k)) continue;
    emitted.add(k);
    incidences.push({ ...i, node });
  }

  const out: CanonicalHypergraph = { ...doc, nodes: [], edges: [], incidences };
  out.nodes = (doc.nodes ?? []).filter((n) => !hidden.has(n.id)).map((n) => ({ ...n }));
  out.edges = (doc.edges ?? []).filter((e) => !closing.has(e.id)).map((e) => ({ ...e }));
  return out;
}

/**
 * The node that stands for `nodeId` in the view of `doc` with
 * `closedEdgeIds` closed (closeContainment): `nodeId` itself when that view
 * shows it, the open container its members were folded into when it is
 * hidden, and null when `doc` has no node `nodeId`.
 */
export function foldedInto(
  doc: CanonicalHypergraph,
  closedEdgeIds: Iterable<string>,
  nodeId: string,
): string | null {
  if (!(doc.nodes ?? []).some((n) => n.id === nodeId)) return null;
  return closure(doc, closedEdgeIds).resolve(nodeId);
}

/**
 * Which edges close, and where each hidden member goes. A member of several
 * closed edges goes to the container of the first in edge order; members
 * map transitively to their nearest open container.
 */
function closure(
  doc: CanonicalHypergraph,
  closedEdgeIds: Iterable<string>,
): { closing: Set<string>; resolve: (id: string) => string; hidden: Set<string> } {
  const wanted = new Set(closedEdgeIds);
  const closing = new Set<string>();
  const parentOf = new Map<string, string>();
  if (wanted.size > 0) {
    for (const g of listContainmentEdges(doc)) {
      if (!wanted.has(g.edgeId)) continue;
      closing.add(g.edgeId);
      for (const m of g.memberIds) {
        if (m !== g.containerId && !parentOf.has(m)) parentOf.set(m, g.containerId);
      }
    }
  }

  const resolved = new Map<string, string>();
  const resolve = (id: string): string => {
    const known = resolved.get(id);
    if (known !== undefined) return known;
    const seen = new Set<string>([id]);
    let cur = id;
    for (;;) {
      const next = parentOf.get(cur);
      if (next === undefined || seen.has(next)) break;
      seen.add(next);
      cur = next;
    }
    resolved.set(id, cur);
    return cur;
  };
  const hidden = new Set<string>();
  for (const m of parentOf.keys()) if (resolve(m) !== m) hidden.add(m);
  return { closing, resolve, hidden };
}
