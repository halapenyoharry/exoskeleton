// What the containment view draws, worked out from a bundle's hypergraph.
// Pure: no DOM, no layout.
//
//   the file    the outside of everything. Whatever the bundle is a graph of
//               is one container, and all the rest is in it.
//   containers  what holds something, inside the file or inside each other
//   things      everything else, loose in the file or in a container
//   relations   what is not containment; not drawn unless asked for
import { closeContainment, listContainmentEdges, nodeLabel } from "../../bundle/groupings.ts";
import type { CanonicalHypergraph, CanonicalIncidence } from "../../bundle/types.ts";

/** Stands for the file when no node of the graph does. */
export const FILE_ID = "file:";
/** The id i2t gives the node that is the source itself. */
const SOURCE_NODE = "source-text";

export interface Thing {
  id: string;
  label: string;
  /** What it is, in the graph's own words; shown under the label when there is room. */
  about: string;
  /** Where its content is, from the bundle's resolver. */
  path?: string;
  /** Mime type of the content. */
  format?: string;
  /** Containers that hold it directly. */
  heldBy: string[];
  /** Containment edges folded into this tile; opening them brings the contents back. */
  closed: string[];
  closedCount: number;
}

export interface Container {
  /** The node that contains. */
  id: string;
  label: string;
  /** Containment edges it stands for; none when the file is not a node. */
  edgeIds: string[];
  predicates: string[];
  memberIds: string[];
  /** Everything inside, through any depth. Never itself. */
  insideIds: string[];
}

export interface Relation {
  id: string;
  label: string;
  /** What it joins; more than two meet at a point. */
  ends: string[];
  /** Of `ends`, those it points to. */
  to: string[];
}

export interface ContainmentModel {
  fileId: string;
  things: Thing[];
  /** The file first, then larger before smaller. */
  containers: Container[];
  relations: Relation[];
  /** Things held by more than one container. */
  shared: number;
  /** Every containment edge that can be closed. */
  closable: string[];
}

const TARGET_ROLES = new Set(["target", "object", "patient", "to"]);

function text(attrs: Record<string, unknown> | undefined, ...keys: string[]): string {
  for (const k of keys) {
    const v = attrs?.[k];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return "";
}

/** The node that is the file: the source itself, or the one container that holds all the rest. */
function findFile(doc: CanonicalHypergraph): string {
  const holds = new Map<string, Set<string>>();
  for (const g of listContainmentEdges(doc)) {
    const s = holds.get(g.containerId) ?? new Set<string>();
    for (const m of g.memberIds) s.add(m);
    holds.set(g.containerId, s);
  }
  if (holds.has(SOURCE_NODE)) return SOURCE_NODE;
  const held = new Set<string>();
  for (const s of holds.values()) for (const m of s) held.add(m);
  const outermost = (doc.nodes ?? []).filter((n) => !held.has(n.id));
  return outermost.length === 1 && holds.has(outermost[0].id) ? outermost[0].id : FILE_ID;
}

export function buildModel(
  doc: CanonicalHypergraph,
  title: string,
  closedEdgeIds: string[],
): ContainmentModel {
  const fileId = findFile(doc);
  // What the file itself holds is always open, and an edge that puts the
  // file inside one of its own parts (a narrator frames the chapter) has no
  // place in a picture whose outside is the file: that part sits in the file.
  const groups = listContainmentEdges(doc);
  const closable = groups
    .filter((g) => g.containerId !== fileId && !g.memberIds.includes(fileId))
    .map((g) => g.edgeId);
  const may = new Set(closable);
  const closedIds = closedEdgeIds.filter((id) => may.has(id));
  const closedSet = new Set(closedIds);
  const view = closeContainment(doc, closedIds);

  const things = new Map<string, Thing>();
  let fileLabel = title;
  for (const n of view.nodes ?? []) {
    if (n.id === fileId) {
      fileLabel = nodeLabel(n, title);
      continue;
    }
    if (things.has(n.id)) continue;
    const thing: Thing = {
      id: n.id,
      label: nodeLabel(n, n.id),
      about: text(n.attrs, "description", "schema:description", "summary", "i2t:evidence"),
      heldBy: [],
      closed: [],
      closedCount: 0,
    };
    const path = text(n.attrs, "i2t:path");
    if (path) thing.path = path;
    const format = text(n.attrs, "schema:encodingFormat");
    if (format) thing.format = format;
    things.set(n.id, thing);
  }
  for (const g of groups) {
    const t = closedSet.has(g.edgeId) ? things.get(g.containerId) : undefined;
    if (!t) continue;
    t.closed.push(g.edgeId);
    t.closedCount += g.memberIds.length;
  }

  const file: Container = {
    id: fileId,
    label: fileLabel,
    edgeIds: [],
    predicates: [],
    memberIds: [],
    insideIds: [...things.keys()],
  };
  const byId = new Map<string, Container>();
  for (const g of listContainmentEdges(view)) {
    if (g.containerId === fileId || g.memberIds.includes(fileId)) continue;
    if (!things.has(g.containerId)) continue;
    const members = g.memberIds.filter((m) => m !== g.containerId && things.has(m));
    if (members.length === 0) continue;
    let c = byId.get(g.containerId);
    if (!c) {
      c = {
        id: g.containerId,
        label: g.containerLabel,
        edgeIds: [],
        predicates: [],
        memberIds: [],
        insideIds: [],
      };
      byId.set(g.containerId, c);
    }
    c.edgeIds.push(g.edgeId);
    const predicate = g.predicate || "contains";
    if (!c.predicates.includes(predicate)) c.predicates.push(predicate);
    for (const m of members) if (!c.memberIds.includes(m)) c.memberIds.push(m);
  }
  for (const c of byId.values()) {
    for (const m of c.memberIds) things.get(m)?.heldBy.push(c.id);
    // through any depth; a loop (a holds b, b holds a) stops where it repeats
    const inside = new Set<string>();
    const queue = [...c.memberIds];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (id === c.id || inside.has(id)) continue;
      inside.add(id);
      for (const m of byId.get(id)?.memberIds ?? []) queue.push(m);
    }
    c.insideIds = [...inside];
  }
  for (const t of things.values()) if (t.heldBy.length === 0) file.memberIds.push(t.id);

  const open = new Set(listContainmentEdges(view).map((g) => g.edgeId));
  const incs = new Map<string, CanonicalIncidence[]>();
  for (const i of view.incidences ?? []) {
    const list = incs.get(i.edge);
    if (list) list.push(i);
    else incs.set(i.edge, [i]);
  }
  const relations: Relation[] = [];
  for (const e of view.edges ?? []) {
    if (open.has(e.id)) continue;
    const own = (incs.get(e.id) ?? []).filter((i) => things.has(i.node));
    const ends = [...new Set(own.map((i) => i.node))];
    if (ends.length < 2) continue;
    relations.push({
      id: e.id,
      label: text(e.attrs, "label", "i2t:predicate", "predicate", "name"),
      ends,
      to: [...new Set(own.filter((i) => TARGET_ROLES.has(i.role ?? "")).map((i) => i.node))],
    });
  }

  let shared = 0;
  for (const t of things.values()) if (t.heldBy.length > 1) shared++;
  const containers = [...byId.values()].sort((a, b) => b.insideIds.length - a.insideIds.length);
  return {
    fileId,
    things: [...things.values()],
    containers: [file, ...containers],
    relations,
    shared,
    closable,
  };
}
