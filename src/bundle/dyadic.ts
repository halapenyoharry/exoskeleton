// Dyadic projection of a canonical TopoThink hypergraph, and its inverse.
//
// hypergraphToDyadic is a line-for-line port of `normalize` in
// information2topology/adapters/hypergraph_to_dyadic.py, with two additions
// for viewers: every projected node carries a string `label` (falling back
// to its id), and every plain link made from an unreified two-member edge
// carries that edge's id in attrs["i2t:edge_id"], so the projection can be
// turned back into the hypergraph (dyadicToCanonical).

import type {
  CanonicalEdge,
  CanonicalHypergraph,
  CanonicalIncidence,
  CanonicalNode,
  NormalizedDyadicGraph,
  ProjectedLink,
  ProjectedNode,
} from "./types.ts";

const PREDICATE_FALLBACK_KEYS = ["i2t:predicate", "predicate", "relation", "type", "label"];

export const EDGE_ID_ATTR = "i2t:edge_id";
/** Where dyadicToCanonical keeps a link layer that is not the edge predicate. */
export const LAYER_ATTR = "i2t:layer";

type Attrs = Record<string, unknown>;
type HifNode = CanonicalNode & { node?: string };
type HifEdge = CanonicalEdge & { edge?: string; label?: unknown };

/** Python truthiness for JSON values: empty strings, lists and objects are false. */
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === "") return false;
  if (typeof v === "number" && Number.isNaN(v)) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

function nodeId(n: HifNode): string {
  return (n.id || n.node) as string;
}

function edgeId(e: HifEdge): string {
  return (e.id || e.edge) as string;
}

function predicateOf(edge: HifEdge): unknown {
  const attrs = edge.attrs ?? {};
  for (const k of PREDICATE_FALLBACK_KEYS) {
    const v = attrs[k];
    if (truthy(v)) return v;
  }
  return truthy(edge.label) ? edge.label : null;
}

interface WorkNode {
  id: string;
  kind: ProjectedNode["kind"];
  label?: unknown;
  attrs?: Attrs;
}

export function hypergraphToDyadic(doc: CanonicalHypergraph): NormalizedDyadicGraph {
  const srcNodes = (doc.nodes ?? []) as HifNode[];
  const srcEdges = (doc.edges ?? []) as HifEdge[];
  const srcIncidences = doc.incidences ?? [];

  const srcNodeIds = new Set(srcNodes.map(nodeId));

  const incByEdge = new Map<string, CanonicalIncidence[]>();
  for (const inc of srcIncidences) {
    let list = incByEdge.get(inc.edge);
    if (!list) {
      list = [];
      incByEdge.set(inc.edge, list);
    }
    list.push(inc);
  }

  const outNodes: WorkNode[] = [];
  const outLinks: ProjectedLink[] = [];
  const seenNodeIds = new Set<string>();

  // Pass 1: every source node as kind "node" (upgraded later if reified).
  for (const n of srcNodes) {
    const nid = nodeId(n);
    if (seenNodeIds.has(nid)) continue;
    seenNodeIds.add(nid);
    const entry: WorkNode = { id: nid, kind: "node" };
    const attrs = n.attrs;
    if (truthy(attrs) && attrs) {
      entry.attrs = attrs;
      for (const k of ["schema:name", "name", "label", "title"]) {
        if (truthy(attrs[k])) {
          entry.label = attrs[k];
          break;
        }
      }
    }
    outNodes.push(entry);
  }

  const outNodeById = new Map<string, WorkNode>(outNodes.map((n) => [n.id, n]));

  // Pass 2: project edges.
  for (const e of srcEdges) {
    const eid = edgeId(e);
    const incidences = incByEdge.get(eid) ?? [];
    const arity = incidences.length;
    const reified = srcNodeIds.has(eid);
    const predicate = predicateOf(e);
    const edgeAttrs: Attrs = e.attrs ?? {};
    const directed = e.directed === undefined ? true : e.directed;

    if (arity === 0) continue;

    if (arity === 2 && !reified) {
      let srcInc = incidences.find((i) => i.role === "source");
      let tgtInc = incidences.find((i) => i.role === "target");
      if (!(srcInc && tgtInc)) {
        srcInc = incidences[0];
        tgtInc = incidences[1];
      }
      const link: ProjectedLink = {
        source: srcInc.node,
        target: tgtInc.node,
        directed,
      };
      const textLabel = edgeAttrs.label;
      if (truthy(textLabel)) link.label = textLabel as string;
      else if (truthy(predicate)) link.label = predicate as string;
      if (truthy(predicate)) link.layer = predicate as string;
      if (truthy(srcInc.role)) link.source_role = srcInc.role;
      if (truthy(tgtInc.role)) link.target_role = tgtInc.role;
      link.attrs = { ...edgeAttrs, [EDGE_ID_ATTR]: eid };
      outLinks.push(link);
    } else {
      if (reified) {
        const existing = outNodeById.get(eid);
        if (existing) {
          existing.kind = "edge-as-node";
          if (truthy(predicate) && !("label" in existing)) existing.label = predicate;
          if (truthy(edgeAttrs)) {
            const merged: Attrs = { ...(existing.attrs ?? {}) };
            for (const [k, v] of Object.entries(edgeAttrs)) if (!(k in merged)) merged[k] = v;
            existing.attrs = merged;
          }
        } else {
          const entry: WorkNode = { id: eid, kind: "edge-as-node" };
          if (truthy(predicate)) entry.label = predicate;
          if (truthy(edgeAttrs)) entry.attrs = edgeAttrs;
          outNodes.push(entry);
          outNodeById.set(eid, entry);
        }
      } else {
        const entry: WorkNode = { id: eid, kind: "hyperedge" };
        if (truthy(predicate)) entry.label = predicate;
        if (truthy(edgeAttrs)) entry.attrs = edgeAttrs;
        outNodes.push(entry);
        outNodeById.set(eid, entry);
      }

      // role=source: node -> hyperedge; anything else: hyperedge -> node.
      for (const inc of incidences) {
        const role = inc.role;
        const incNode = inc.node;
        const [linkSrc, linkTgt] = role === "source" ? [incNode, eid] : [eid, incNode];
        const incLink: ProjectedLink = { source: linkSrc, target: linkTgt, directed };
        if (truthy(role)) incLink.role = role;
        if (truthy(predicate)) incLink.layer = predicate as string;
        if (truthy(inc.attrs)) incLink.attrs = inc.attrs;
        outLinks.push(incLink);
      }
    }
  }

  const srcMeta = truthy(doc.metadata) ? doc.metadata : {};
  const metadata: Attrs = {
    format: "normalized-dyadic",
    flavor: "dyadic-projection-from-hypergraph",
    "i2t:relation_to_canonical": "dyadic-projection",
    originalCounts: {
      nodes: srcNodes.length,
      edges: srcEdges.length,
      incidences: srcIncidences.length,
    },
    "source-metadata": srcMeta,
  };

  const nodes: ProjectedNode[] = outNodes.map((n) => {
    const out: ProjectedNode = {
      id: n.id,
      kind: n.kind,
      label: truthy(n.label) ? String(n.label) : n.id,
    };
    if (n.attrs) out.attrs = n.attrs;
    return out;
  });

  return { metadata, nodes, links: outLinks };
}

// ── Inverse ─────────────────────────────────────────────────────────

function isObject(v: unknown): v is Attrs {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Turn a dyadic projection (or a legacy TopoThink dyadic document) back into
 * a canonical hypergraph:
 *   - a kind "node" row becomes a node;
 *   - a kind "hyperedge" row becomes an edge whose incidences are its links
 *     (role from link.role; a link pointing at the hyperedge with no role is
 *     the "source" end);
 *   - a kind "edge-as-node" row becomes both a node and an edge;
 *   - a plain link becomes a two-member edge, its id from
 *     attrs["i2t:edge_id"] or `edge:<source>-><target>#<n>`, its roles from
 *     source_role / target_role, else source / target.
 * A node's top-level label is kept in attrs.label when attrs name it no
 * other way, and a link layer that differs from the predicate is kept in
 * attrs["i2t:layer"], so nothing visible is lost. Rows that are not objects
 * or have no id are skipped.
 */
export function dyadicToCanonical(
  input: NormalizedDyadicGraph | Record<string, unknown>,
): CanonicalHypergraph {
  const dyadic = input as Record<string, unknown>;
  const rawNodes = Array.isArray(dyadic.nodes) ? dyadic.nodes.filter(isObject) : [];
  const rawLinks = Array.isArray(dyadic.links) ? dyadic.links.filter(isObject) : [];

  let metadata: Attrs | undefined;
  if (isObject(dyadic.metadata)) {
    const src = dyadic.metadata["source-metadata"];
    metadata =
      dyadic.metadata["i2t:relation_to_canonical"] === "dyadic-projection" && isObject(src)
        ? { ...src }
        : { ...dyadic.metadata };
  } else {
    const top: Attrs = {};
    for (const [k, v] of Object.entries(dyadic)) {
      if (k !== "nodes" && k !== "links" && k !== "metadata") top[k] = v;
    }
    if (Object.keys(top).length > 0) metadata = top;
  }

  const nodes: CanonicalNode[] = [];
  const edges: CanonicalEdge[] = [];
  const incidences: CanonicalIncidence[] = [];
  const edgeRows = new Map<string, CanonicalEdge>();
  const kindOf = new Map<string, string>();

  for (const row of rawNodes) {
    const id = row.id;
    if (typeof id !== "string" || id === "" || kindOf.has(id)) continue;
    const kind = typeof row.kind === "string" ? row.kind : "node";
    kindOf.set(id, kind);
    const attrs: Attrs = isObject(row.attrs) ? { ...row.attrs } : {};
    const label = typeof row.label === "string" && row.label !== "" ? row.label : undefined;
    if (kind === "hyperedge") {
      if (label !== undefined && label !== id && !truthy(predicateOf({ id, attrs }))) {
        attrs.label = label;
      }
      const edge: CanonicalEdge = { id };
      if (Object.keys(attrs).length > 0) edge.attrs = attrs;
      edges.push(edge);
      edgeRows.set(id, edge);
      continue;
    }
    if (label !== undefined && label !== id && !hasNameKey(attrs)) {
      if (kind === "node" || label !== predicateOf({ id, attrs })) attrs.label = label;
    }
    const node: CanonicalNode = { id };
    if (Object.keys(attrs).length > 0) node.attrs = attrs;
    nodes.push(node);
    if (kind === "edge-as-node") {
      const edge: CanonicalEdge = { id };
      if (Object.keys(attrs).length > 0) edge.attrs = { ...attrs };
      edges.push(edge);
      edgeRows.set(id, edge);
    }
  }

  const plainCounts = new Map<string, number>();
  const directedSeen = new Map<string, boolean[]>();
  const layerSeen = new Map<string, Set<string>>();
  const usedEdgeIds = new Set(edgeRows.keys());
  const firstLink = new Map<string, number>();
  let linkIndex = -1;

  for (const link of rawLinks) {
    linkIndex++;
    const source = link.source;
    const target = link.target;
    if (typeof source !== "string" || typeof target !== "string") continue;
    const role = typeof link.role === "string" && link.role !== "" ? link.role : undefined;
    const incAttrs = isObject(link.attrs) && Object.keys(link.attrs).length > 0 ? link.attrs : null;

    const fromHub = edgeRows.has(source);
    const toHub = edgeRows.has(target);
    const carriesEdgeId = isObject(link.attrs) && truthy(link.attrs[EDGE_ID_ATTR]);
    if ((fromHub || toHub) && !carriesEdgeId) {
      // A link to or from a hyperedge row: one incidence. The projection
      // draws node -> hyperedge only for role "source".
      let hub: string;
      let node: string;
      let incRole: string | undefined = role;
      if (fromHub && (!toHub || role !== "source")) {
        hub = source;
        node = target;
      } else {
        hub = target;
        node = source;
        incRole = role ?? "source";
      }
      const inc: CanonicalIncidence = { edge: hub, node };
      if (incRole !== undefined) inc.role = incRole;
      if (incAttrs) inc.attrs = { ...incAttrs };
      incidences.push(inc);
      if (!firstLink.has(hub)) firstLink.set(hub, linkIndex);
      noteDirected(directedSeen, hub, link.directed);
      noteLayer(layerSeen, hub, link.layer);
      continue;
    }

    // A plain link: one two-member edge.
    const attrs: Attrs = isObject(link.attrs) ? { ...link.attrs } : {};
    let id = typeof attrs[EDGE_ID_ATTR] === "string" ? (attrs[EDGE_ID_ATTR] as string) : "";
    delete attrs[EDGE_ID_ATTR];
    if (id === "" || usedEdgeIds.has(id)) {
      const base = `edge:${source}->${target}`;
      let n = plainCounts.get(base) ?? 0;
      do {
        id = `${base}#${n}`;
        n++;
      } while (usedEdgeIds.has(id));
      plainCounts.set(base, n);
    }
    usedEdgeIds.add(id);
    firstLink.set(id, linkIndex);
    const label = typeof link.label === "string" && link.label !== "" ? link.label : undefined;
    const predicate = predicateOf({ id, attrs });
    if (label !== undefined && !truthy(attrs.label) && label !== predicate) attrs.label = label;
    if (!truthy(predicateOf({ id, attrs })) && typeof link.layer === "string" && link.layer) {
      attrs["i2t:predicate"] = link.layer;
    } else if (
      typeof link.layer === "string" &&
      link.layer !== "" &&
      link.layer !== predicateOf({ id, attrs })
    ) {
      attrs[LAYER_ATTR] = link.layer;
    }
    const edge: CanonicalEdge = { id };
    if (link.directed === false) edge.directed = false;
    if (Object.keys(attrs).length > 0) edge.attrs = attrs;
    edges.push(edge);
    const sourceRole =
      typeof link.source_role === "string" && link.source_role ? link.source_role : "source";
    const targetRole =
      typeof link.target_role === "string" && link.target_role ? link.target_role : "target";
    incidences.push({ edge: id, node: source, role: sourceRole });
    incidences.push({ edge: id, node: target, role: targetRole });
  }

  for (const [id, flags] of directedSeen) {
    const edge = edgeRows.get(id);
    if (edge && flags.length > 0 && flags.every((f) => f === false)) edge.directed = false;
  }
  for (const [id, layers] of layerSeen) {
    const edge = edgeRows.get(id);
    if (!edge || layers.size !== 1) continue;
    const [layer] = [...layers];
    const predicate = predicateOf(edge);
    if (!truthy(predicate)) edge.attrs = { ...(edge.attrs ?? {}), "i2t:predicate": layer };
    else if (layer !== predicate) edge.attrs = { ...(edge.attrs ?? {}), [LAYER_ATTR]: layer };
  }

  // Edges in the order their links appear, which is the order the
  // projection walked them; edges with no links keep their place at the end.
  const order = (e: CanonicalEdge) => firstLink.get(e.id) ?? Number.POSITIVE_INFINITY;
  const sorted = edges
    .map((e, i) => ({ e, i }))
    .sort((a, b) => order(a.e) - order(b.e) || a.i - b.i)
    .map((x) => x.e);
  const out: CanonicalHypergraph = { nodes, edges: sorted, incidences };
  if (metadata) return { metadata, ...out };
  return out;
}

function hasNameKey(attrs: Attrs): boolean {
  return ["schema:name", "name", "label", "title"].some((k) => truthy(attrs[k]));
}

function noteDirected(seen: Map<string, boolean[]>, id: string, directed: unknown): void {
  if (typeof directed !== "boolean") return;
  const list = seen.get(id) ?? [];
  list.push(directed);
  seen.set(id, list);
}

function noteLayer(seen: Map<string, Set<string>>, id: string, layer: unknown): void {
  if (typeof layer !== "string" || layer === "") return;
  const set = seen.get(id) ?? new Set<string>();
  set.add(layer);
  seen.set(id, set);
}

// ── Stats ───────────────────────────────────────────────────────────

const statsCache = new WeakMap<NormalizedDyadicGraph, { nodeCount: number; linkCount: number }>();

export function graphStats(dyadic: NormalizedDyadicGraph): {
  nodeCount: number;
  linkCount: number;
} {
  let s = statsCache.get(dyadic);
  if (!s) {
    s = { nodeCount: dyadic.nodes.length, linkCount: dyadic.links.length };
    statsCache.set(dyadic, s);
  }
  return s;
}
