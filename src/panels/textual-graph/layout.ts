// Graph projection onto text-as-node boxes, deterministic synchronous force
// layout, and camera pan/zoom math for textual-graph.

import * as d3 from "d3";
import { colorForLayer } from "../../bundle/layers.ts";
import type { RevealLevel, TextualGraphNodeProjection } from "../../bundle/projections.ts";
import type { NormalizedDyadicGraph, ProjectedNode } from "../../bundle/types.ts";
import { CATEGORY_TOKENS } from "../json-dyadic/categories.ts";
import type { EdgeCategory } from "../json-dyadic/types.ts";
import type { NodeBlock } from "../text-viewer/nodeBlocks.ts";
import {
  SLUG_BOX_HEIGHT,
  SLUG_BOX_WIDTH,
  type TextualBoxGeometry,
  type TextualNodeBoxState,
} from "./reveal.ts";

export interface TextualGraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  directed: boolean;
  category?: EdgeCategory;
  color: string;
}

export interface TextualGraphModel {
  blocks: NodeBlock[];
  edges: TextualGraphEdge[];
}

export interface StageTransform {
  tx: number;
  ty: number;
  scale: number;
}

const VALID_CATEGORIES = new Set<EdgeCategory>([
  "containment",
  "state_change",
  "interactivity",
  "reference",
]);

const ORIGIN_ROLES = new Set([
  "source",
  "container",
  "parent",
  "input",
  "subject",
  "agent",
  "from",
  "whole",
  "group",
]);

function asCategory(v: unknown): EdgeCategory | undefined {
  return typeof v === "string" && VALID_CATEGORIES.has(v as EdgeCategory)
    ? (v as EdgeCategory)
    : undefined;
}

function colorForEdge(category: EdgeCategory | undefined, layer: string | undefined): string {
  if (category) return CATEGORY_TOKENS[category].color;
  return colorForLayer(layer);
}

/**
 * Project a bundle's `dyadic` graph onto text-as-node blocks (entity and
 * reified `edge-as-node` rows). Synthetic `kind: "hyperedge"` hub rows are not
 * drawn as abstract circles; instead their incident links connect the
 * participating text boxes directly with the hyperedge's predicate and category.
 */
export function buildTextualGraphModel(
  dyadic: NormalizedDyadicGraph | undefined,
  blocks: NodeBlock[],
): TextualGraphModel {
  if (!dyadic || blocks.length === 0) {
    return { blocks, edges: [] };
  }

  const entityIds = new Set(blocks.map((b) => b.id));
  const nodeById = new Map<string, ProjectedNode>(dyadic.nodes.map((n) => [n.id, n]));
  const hyperedgeIds = new Set(dyadic.nodes.filter((n) => n.kind === "hyperedge").map((n) => n.id));

  const edges: TextualGraphEdge[] = [];
  const seenKeys = new Set<string>();

  const pushEdge = (
    source: string,
    target: string,
    label: string | undefined,
    directed: boolean,
    category: EdgeCategory | undefined,
    layer: string | undefined,
  ) => {
    if (source === target) return;
    if (!entityIds.has(source) || !entityIds.has(target)) return;
    const normPair = directed ? `${source}->${target}` : [source, target].sort().join("<->");
    const dedupKey = `${normPair}|${label ?? ""}|${category ?? ""}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    edges.push({
      id: `tg-edge-${edges.length}:${normPair}`,
      source,
      target,
      ...(label ? { label } : {}),
      directed,
      ...(category ? { category } : {}),
      color: colorForEdge(category, layer),
    });
  };

  // 1. Direct links between rendered text-as-node boxes
  const byHyperedge = new Map<
    string,
    Array<{ endpoint: string; role?: string; pointedAtHub: boolean; directed: boolean }>
  >();

  for (const link of dyadic.links) {
    const { source, target } = link;
    if (entityIds.has(source) && entityIds.has(target)) {
      const srcNode = nodeById.get(source);
      const tgtNode = nodeById.get(target);
      const cat =
        asCategory(link.attrs?.["i2t:edge_category"]) ??
        (srcNode?.kind === "edge-as-node"
          ? asCategory(srcNode.attrs?.["i2t:edge_category"])
          : undefined) ??
        (tgtNode?.kind === "edge-as-node"
          ? asCategory(tgtNode.attrs?.["i2t:edge_category"])
          : undefined);
      const directed = link.directed !== false;
      const label =
        link.label ??
        link.role ??
        (typeof link.layer === "string" && link.layer !== "" ? link.layer : undefined);
      pushEdge(source, target, label, directed, cat, link.layer);
      continue;
    }

    // Collect incidences touching an unreified hyperedge hub
    if (hyperedgeIds.has(source) && entityIds.has(target)) {
      const list = byHyperedge.get(source) ?? [];
      list.push({
        endpoint: target,
        role: link.role,
        pointedAtHub: false,
        directed: link.directed !== false,
      });
      byHyperedge.set(source, list);
    } else if (hyperedgeIds.has(target) && entityIds.has(source)) {
      const list = byHyperedge.get(target) ?? [];
      list.push({
        endpoint: source,
        role: link.role,
        pointedAtHub: true,
        directed: link.directed !== false,
      });
      byHyperedge.set(target, list);
    }
  }

  // 2. Project unreified hyperedges directly between participating text boxes
  for (const [hubId, members] of byHyperedge.entries()) {
    if (members.length < 2) continue;
    const hub = nodeById.get(hubId);
    const cat = asCategory(hub?.attrs?.["i2t:edge_category"]);
    const predicate =
      (typeof hub?.attrs?.["i2t:predicate"] === "string" && hub.attrs["i2t:predicate"]) ||
      (hub?.label && hub.label !== hubId ? hub.label : undefined);
    const layer =
      (typeof hub?.attrs?.["i2t:layer"] === "string" && hub.attrs["i2t:layer"]) || predicate;
    const anyDirected = members.some((m) => m.directed);

    const origins = members.filter(
      (m) => m.pointedAtHub || (m.role !== undefined && ORIGIN_ROLES.has(m.role)),
    );
    const targets = members.filter(
      (m) => !m.pointedAtHub && !(m.role !== undefined && ORIGIN_ROLES.has(m.role)),
    );

    if (origins.length > 0 && targets.length > 0) {
      for (const o of origins) {
        for (const t of targets) {
          pushEdge(o.endpoint, t.endpoint, predicate, anyDirected, cat, layer);
        }
      }
    } else {
      // Symmetric hyperedge (e.g. all role="member"): connect sequential members without clutter
      for (let i = 0; i < members.length - 1; i++) {
        pushEdge(members[i].endpoint, members[i + 1].endpoint, predicate, false, cat, layer);
      }
    }
  }

  return { blocks, edges };
}

interface ForceSimNode extends d3.SimulationNodeDatum {
  id: string;
  width: number;
  height: number;
  revealLevel: RevealLevel;
  customSized?: boolean;
}

interface ForceSimLink extends d3.SimulationLinkDatum<ForceSimNode> {
  source: string | ForceSimNode;
  target: string | ForceSimNode;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

const VALID_REVEAL_LEVELS = new Set<RevealLevel>([
  "slug",
  "sentence",
  "paragraph",
  "section",
  "document",
]);

/**
 * Compute initial 2D positions and slug-box states for `nodeIds` and `edges`.
 * - Runs `d3.forceSimulation` synchronously (~220 ticks) with collision radii
 *   sized to the rectangular boxes so initial slug cards never pile on top of
 *   each other.
 * - Restores any entries provided in `saved` verbatim (pinning them if new
 *   unsaved nodes need to settle around them).
 */
export function computeInitialTextualLayout(
  nodeIds: readonly string[],
  edges: ReadonlyArray<{ source: string; target: string }>,
  opts: {
    saved?: Record<string, Partial<TextualNodeBoxState> | TextualGraphNodeProjection | undefined>;
    ticks?: number;
  } = {},
): Record<string, TextualNodeBoxState> {
  const out: Record<string, TextualNodeBoxState> = {};
  if (nodeIds.length === 0) return out;

  const saved = opts.saved ?? {};
  const ticks = opts.ticks ?? 220;

  let unsavedCount = 0;
  const simNodes: ForceSimNode[] = nodeIds.map((id, idx) => {
    const entry = saved[id];
    const width =
      entry && isFiniteNum(entry.width) && entry.width > 0 ? entry.width : SLUG_BOX_WIDTH;
    const height =
      entry && isFiniteNum(entry.height) && entry.height > 0 ? entry.height : SLUG_BOX_HEIGHT;
    const revealLevel: RevealLevel =
      entry?.revealLevel && VALID_REVEAL_LEVELS.has(entry.revealLevel) ? entry.revealLevel : "slug";
    const customSized =
      entry && "customSized" in entry && typeof entry.customSized === "boolean"
        ? entry.customSized
        : undefined;

    if (entry && isFiniteNum(entry.x) && isFiniteNum(entry.y)) {
      return {
        id,
        x: entry.x,
        y: entry.y,
        fx: entry.x,
        fy: entry.y,
        width,
        height,
        revealLevel,
        ...(customSized !== undefined ? { customSized } : {}),
      };
    }

    unsavedCount++;
    // Deterministic phyllotaxis spiral spaced wide enough for slug boxes
    const r = 175 * Math.sqrt(idx + 1);
    const theta = idx * GOLDEN_ANGLE;
    return {
      id,
      x: Math.cos(theta) * r,
      y: Math.sin(theta) * r,
      width,
      height,
      revealLevel,
    };
  });

  if (unsavedCount > 0 && simNodes.length > 1) {
    const presentIds = new Set(nodeIds);
    const simLinks: ForceSimLink[] = edges
      .filter((e) => presentIds.has(e.source) && presentIds.has(e.target))
      .map((e) => ({ source: e.source, target: e.target }));

    const sim = d3
      .forceSimulation<ForceSimNode>(simNodes)
      .force(
        "link",
        d3
          .forceLink<ForceSimNode, ForceSimLink>(simLinks)
          .id((d) => d.id)
          .distance(300)
          .strength(0.55),
      )
      .force("charge", d3.forceManyBody<ForceSimNode>().strength(-950))
      .force(
        "collide",
        d3
          .forceCollide<ForceSimNode>()
          .radius((d) => Math.hypot(d.width, d.height) / 2 + 20)
          .strength(0.95)
          .iterations(2),
      )
      .force("x", d3.forceX<ForceSimNode>(0).strength(0.03))
      .force("y", d3.forceY<ForceSimNode>(0).strength(0.03))
      .stop();

    if (unsavedCount === simNodes.length) {
      sim.force("center", d3.forceCenter(0, 0));
    }

    for (let i = 0; i < ticks; i++) {
      sim.tick();
    }
  } else if (unsavedCount === 1 && simNodes.length === 1) {
    simNodes[0].x = 0;
    simNodes[0].y = 0;
  }

  for (const n of simNodes) {
    out[n.id] = {
      x: Math.round((n.x ?? 0) * 100) / 100,
      y: Math.round((n.y ?? 0) * 100) / 100,
      width: Math.round(n.width * 100) / 100,
      height: Math.round(n.height * 100) / 100,
      revealLevel: n.revealLevel,
      ...(n.customSized ? { customSized: true } : {}),
    };
  }
  return out;
}

/**
 * Convert per-node box states into the serializable `"textual-graph"` bundle
 * projection payload.
 */
export function toTextualProjectionData(boxes: Record<string, TextualNodeBoxState>): {
  kind: "exoskeleton.textual-graph.v1";
  nodes: Record<string, TextualGraphNodeProjection>;
} {
  const nodes: Record<string, TextualGraphNodeProjection> = {};
  for (const [id, b] of Object.entries(boxes)) {
    nodes[id] = {
      x: Math.round(b.x * 100) / 100,
      y: Math.round(b.y * 100) / 100,
      width: Math.round(b.width * 100) / 100,
      height: Math.round(b.height * 100) / 100,
      revealLevel: b.revealLevel,
    };
  }
  return {
    kind: "exoskeleton.textual-graph.v1",
    nodes,
  };
}

/**
 * Compute camera `{ tx, ty, scale }` framing all `boxes` inside a viewport of
 * `(viewportWidth, viewportHeight)`.
 */
export function computeFitTransform(
  boxes: ReadonlyArray<TextualBoxGeometry>,
  viewportWidth: number,
  viewportHeight: number,
  opts: { padding?: number; minScale?: number; maxScale?: number } = {},
): StageTransform {
  const padding = opts.padding ?? 56;
  const minScale = opts.minScale ?? 0.08;
  const maxScale = opts.maxScale ?? 1.25;

  if (boxes.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return { tx: viewportWidth / 2, ty: viewportHeight / 2, scale: 1 };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const b of boxes) {
    minX = Math.min(minX, b.x - b.width / 2);
    maxX = Math.max(maxX, b.x + b.width / 2);
    minY = Math.min(minY, b.y - b.height / 2);
    maxY = Math.max(maxY, b.y + b.height / 2);
  }

  const spanW = Math.max(1, maxX - minX);
  const spanH = Math.max(1, maxY - minY);
  const availW = Math.max(64, viewportWidth - padding * 2);
  const availH = Math.max(64, viewportHeight - padding * 2);

  const scale = Math.max(minScale, Math.min(maxScale, Math.min(availW / spanW, availH / spanH)));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  return {
    tx: viewportWidth / 2 - cx * scale,
    ty: viewportHeight / 2 - cy * scale,
    scale,
  };
}

/**
 * Zoom the stage camera uniformly around viewport point `(cursorX, cursorY)`.
 * Only `{ tx, ty, scale }` changes — node boxes and reveal levels never change.
 */
export function zoomAroundPoint(
  current: StageTransform,
  cursorX: number,
  cursorY: number,
  factor: number,
  minScale = 0.08,
  maxScale = 4,
): StageTransform {
  const nextScale = Math.max(minScale, Math.min(maxScale, current.scale * factor));
  const worldX = (cursorX - current.tx) / current.scale;
  const worldY = (cursorY - current.ty) / current.scale;
  return {
    tx: cursorX - worldX * nextScale,
    ty: cursorY - worldY * nextScale,
    scale: nextScale,
  };
}
