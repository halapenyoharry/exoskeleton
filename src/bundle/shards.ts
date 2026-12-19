// Joining a graph split into shard files (a .topothink library, or any
// manifest with `shards`) into one canonical hypergraph, the way merge_docs
// in information2topology/i2t_cli.py does: nodes join by id (the first
// shard's attrs win, later shards only add keys), edges join by id (first
// wins), incidences join on (edge, node, role). Inputs are never changed.

import type {
  CanonicalEdge,
  CanonicalHypergraph,
  CanonicalIncidence,
  CanonicalNode,
} from "./types.ts";

export function mergeHypergraphShards(shards: CanonicalHypergraph[]): CanonicalHypergraph {
  const nodes = new Map<string, CanonicalNode>();
  const edges = new Map<string, CanonicalEdge>();
  const incSeen = new Set<string>();
  const incidences: CanonicalIncidence[] = [];
  let metadata: Record<string, unknown> | undefined;

  for (const doc of shards) {
    if (!metadata && doc.metadata) metadata = { ...doc.metadata };
    for (const n of doc.nodes ?? []) {
      const prev = nodes.get(n.id);
      if (prev) {
        const add = n.attrs ?? {};
        if (Object.keys(add).length === 0) continue;
        const attrs = { ...(prev.attrs ?? {}) };
        for (const [k, v] of Object.entries(add)) if (!(k in attrs)) attrs[k] = v;
        prev.attrs = attrs;
      } else {
        nodes.set(n.id, { id: n.id, attrs: { ...(n.attrs ?? {}) } });
      }
    }
    for (const e of doc.edges ?? []) {
      if (!edges.has(e.id)) edges.set(e.id, { ...e });
    }
    for (const i of doc.incidences ?? []) {
      const key = JSON.stringify([i.edge, i.node, i.role ?? null]);
      if (incSeen.has(key)) continue;
      incSeen.add(key);
      incidences.push({ ...i });
    }
  }

  const out: CanonicalHypergraph = {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    incidences,
  };
  return metadata ? { metadata, ...out } : out;
}
