// What the containment view draws, worked out from a bundle's hypergraph.
// Pure: no DOM, no physics.
//
//   tile   one node of the graph, or one relation that joins three or more
//          nodes (a hypergraph relation has no single line to draw)
//   blob   one containment edge that is open: its container and what it holds
//   link   one relation between two tiles
//
// A container's own tile is its blob's name; the view holds it on the blob's
// outline. A node can be held by several containers (their blobs overlap
// around it), and a container can have several containment edges (one blob
// each; the name sits on the first, the others say so with `secondary`).
import { closeContainment, listContainmentEdges, nodeLabel } from "../../bundle/groupings.ts";
import type { CanonicalHypergraph, CanonicalIncidence } from "../../bundle/types.ts";

export interface Tile {
  id: string;
  label: string;
  kind: "node" | "relation";
  /** Blobs this tile names (it is their container). */
  names: string[];
  /** Blobs that hold this tile directly. */
  heldBy: string[];
  /** Closed containment edges whose container this is; opening them brings the members back. */
  closed: string[];
  /** How many nodes those closed edges hold. */
  closedCount: number;
}

export interface Blob {
  /** The containment edge's id. */
  id: string;
  containerId: string;
  label: string;
  predicate: string;
  /** Tiles held directly. */
  memberIds: string[];
  /** Every tile inside the outline: members, and members of blobs they name. Never the container. */
  insideIds: string[];
  /** 0 when nothing inside names a blob; one more than the deepest blob inside otherwise. */
  height: number;
  /** The container names another, earlier blob; this one's outline carries no name tile. */
  secondary: boolean;
}

export interface Link {
  id: string;
  source: string;
  target: string;
  label: string;
  directed: boolean;
}

export interface ContainmentModel {
  tiles: Tile[];
  blobs: Blob[];
  links: Link[];
  /** Tiles held by more than one blob. */
  shared: number;
  /** Every containment edge of the bundle, open or closed. */
  allEdgeIds: string[];
}

const SOURCE_ROLES = new Set(["source", "subject", "agent", "from"]);
const TARGET_ROLES = new Set(["target", "object", "patient", "to"]);

function predicateOf(attrs: Record<string, unknown> | undefined, fallback: string): string {
  for (const k of ["i2t:predicate", "predicate", "label", "name"]) {
    const v = attrs?.[k];
    if (typeof v === "string" && v !== "") return v;
  }
  return fallback;
}

export function buildModel(doc: CanonicalHypergraph, closedEdgeIds: string[]): ContainmentModel {
  const every = listContainmentEdges(doc);
  const allEdgeIds = every.map((g) => g.edgeId);
  const closedSet = new Set(closedEdgeIds);
  const view = closeContainment(doc, closedEdgeIds);
  const open = listContainmentEdges(view);
  const openIds = new Set(open.map((g) => g.edgeId));

  const tiles = new Map<string, Tile>();
  for (const n of view.nodes ?? []) {
    if (tiles.has(n.id)) continue;
    tiles.set(n.id, {
      id: n.id,
      label: nodeLabel(n, n.id),
      kind: "node",
      names: [],
      heldBy: [],
      closed: [],
      closedCount: 0,
    });
  }

  // Closed edges: their container's tile says how much it is holding.
  for (const g of every) {
    if (!closedSet.has(g.edgeId)) continue;
    const tile = tiles.get(g.containerId);
    if (!tile) continue; // the container is itself folded into something closed
    tile.closed.push(g.edgeId);
    tile.closedCount += g.memberIds.length;
  }

  const blobs: Blob[] = [];
  const named = new Set<string>();
  for (const g of open) {
    if (!tiles.has(g.containerId)) continue;
    const memberIds = g.memberIds.filter((m) => m !== g.containerId && tiles.has(m));
    if (memberIds.length === 0) continue;
    const secondary = named.has(g.containerId);
    named.add(g.containerId);
    blobs.push({
      id: g.edgeId,
      containerId: g.containerId,
      label: g.containerLabel,
      predicate: g.predicate,
      memberIds,
      insideIds: [],
      height: 0,
      secondary,
    });
    tiles.get(g.containerId)?.names.push(g.edgeId);
    for (const m of memberIds) tiles.get(m)?.heldBy.push(g.edgeId);
  }

  // What is inside each outline, through any depth. A containment loop
  // (a holds b, b holds a) stops where it would repeat.
  const byContainer = new Map<string, Blob[]>();
  for (const b of blobs) {
    const list = byContainer.get(b.containerId);
    if (list) list.push(b);
    else byContainer.set(b.containerId, [b]);
  }
  const reach = (blob: Blob, trail: Set<string>): { inside: Set<string>; height: number } => {
    const inside = new Set<string>();
    let height = 0;
    for (const m of blob.memberIds) {
      inside.add(m);
      for (const inner of byContainer.get(m) ?? []) {
        if (trail.has(inner.id)) continue;
        const deeper = reach(inner, new Set([...trail, inner.id]));
        for (const id of deeper.inside) inside.add(id);
        height = Math.max(height, deeper.height + 1);
      }
    }
    inside.delete(blob.containerId);
    return { inside, height };
  };
  for (const b of blobs) {
    const r = reach(b, new Set([b.id]));
    b.insideIds = [...r.inside];
    b.height = r.height;
  }

  // Every other relation: a line when it joins two tiles, a tile of its own
  // with a line to each participant when it joins more.
  const incs = new Map<string, CanonicalIncidence[]>();
  for (const i of view.incidences ?? []) {
    const list = incs.get(i.edge);
    if (list) list.push(i);
    else incs.set(i.edge, [i]);
  }
  const links: Link[] = [];
  for (const e of view.edges ?? []) {
    if (openIds.has(e.id)) continue;
    const own = (incs.get(e.id) ?? []).filter((i) => tiles.has(i.node));
    const ends = [...new Set(own.map((i) => i.node))];
    if (ends.length < 2) continue;
    const label = predicateOf(e.attrs, "");
    if (ends.length === 2) {
      const from = own.find((i) => i.role !== undefined && SOURCE_ROLES.has(i.role))?.node;
      const to = own.find((i) => i.role !== undefined && TARGET_ROLES.has(i.role))?.node;
      const source = from ?? ends.find((n) => n !== to) ?? ends[0];
      const target = to ?? ends.find((n) => n !== source) ?? ends[1];
      links.push({
        id: e.id,
        source,
        target,
        label,
        directed: e.directed !== false && (from !== undefined || to !== undefined),
      });
      continue;
    }
    const relationId = `relation:${e.id}`;
    tiles.set(relationId, {
      id: relationId,
      label: label || e.id,
      kind: "relation",
      names: [],
      heldBy: [],
      closed: [],
      closedCount: 0,
    });
    for (const i of own) {
      const outward = i.role !== undefined && TARGET_ROLES.has(i.role);
      links.push({
        id: `${e.id}→${i.node}:${i.role ?? ""}`,
        source: outward ? relationId : i.node,
        target: outward ? i.node : relationId,
        label: i.role ?? "",
        directed: i.role !== undefined && (SOURCE_ROLES.has(i.role) || TARGET_ROLES.has(i.role)),
      });
    }
  }

  // A relation tile that only joins tiles of one blob belongs inside it.
  for (const tile of tiles.values()) {
    if (tile.kind !== "relation") continue;
    const ends = links
      .filter((l) => l.source === tile.id || l.target === tile.id)
      .map((l) => (l.source === tile.id ? l.target : l.source));
    for (const b of blobs) {
      if (ends.length > 0 && ends.every((id) => b.insideIds.includes(id)))
        b.insideIds.push(tile.id);
    }
  }

  let shared = 0;
  for (const t of tiles.values()) if (t.heldBy.length > 1) shared++;
  // Outer blobs first, so inner outlines draw over them.
  blobs.sort((a, b) => b.height - a.height || b.insideIds.length - a.insideIds.length);
  return { tiles: [...tiles.values()], blobs, links, shared, allEdgeIds };
}
