// Pure topological layout and SVG edge routing for ordered step / pipeline
// hypergraphs (and any canonical or dyadic bundle on the bundle bus).
//
// Exoskeleton keeps zero copy of any bundle's step names, phases, actors, or
// execution order: everything here is recovered directly from the bundle's
// nodes, edges, and incidences.

import { dyadicToCanonical } from "../../bundle/dyadic.ts";
import { listContainmentEdges, nodeLabel } from "../../bundle/groupings.ts";
import type { PipelineGraphNodeProjection } from "../../bundle/projections.ts";
import type {
  CanonicalEdge,
  CanonicalHypergraph,
  CanonicalIncidence,
  CanonicalNode,
  NormalizedDyadicGraph,
} from "../../bundle/types.ts";
import { CATEGORY_TOKENS } from "../json-dyadic/categories.ts";
import type { EdgeCategory } from "../json-dyadic/types.ts";

export type PipelineFlowMode = "wrapped" | "horizontal" | "vertical";
export type PipelineWireMode = "order" | "all";
export type PipelineNodeRole = "step" | "actor" | "artifact";

export interface ActorBadge {
  actorId: string;
  label: string;
  relation: "carries_out" | "governs";
  roleNote?: string;
  color: string;
}

export interface PipelineCardNode {
  id: string;
  label: string;
  role: PipelineNodeRole;
  plain?: string;
  stepKind?: string;
  inputKind?: string;
  calls?: string;
  phaseId?: string;
  phaseLabel?: string;
  /** 1-based topological stage index for step nodes (parallel branches share a stage). */
  stage?: number;
  rank: number;
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  pinned?: boolean;
  carriedOutBy: ActorBadge[];
  governedBy: ActorBadge[];
  /** For actor nodes: how many steps/artifacts this actor carries out or governs. */
  targetIds: string[];
  accentColor: string;
  attrs: Record<string, unknown>;
}

export interface PipelineEnclosure {
  id: string;
  edgeId: string;
  containerId: string;
  label: string;
  plain?: string;
  predicate: string;
  memberIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PipelineWireKind = "order" | "actor" | "artifact" | "other";

export interface PipelineWire {
  id: string;
  edgeId: string;
  source: string;
  target: string;
  predicate: string;
  label?: string;
  category: EdgeCategory;
  kind: PipelineWireKind;
  directed: boolean;
  color: string;
  path: string;
  isWrap?: boolean;
}

export interface PipelineGraphLayout {
  nodes: PipelineCardNode[];
  nodesById: Map<string, PipelineCardNode>;
  enclosures: PipelineEnclosure[];
  wires: PipelineWire[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  orderPredicatesUsed: string[];
}

export interface StageTransform {
  tx: number;
  ty: number;
  scale: number;
}

export interface BuildPipelineLayoutOptions {
  flow?: PipelineFlowMode;
  showArtifacts?: boolean;
  maxChainRows?: number;
  saved?: Record<string, PipelineGraphNodeProjection | undefined>;
}

const EXPLICIT_ORDER_PREDICATES = new Set([
  "precedes",
  "feeds_into",
  "next_step",
  "next_turn",
  "next_paragraph",
  "transforms_to",
  "leads_to",
  "then",
]);

const ACTOR_CARRY_PREDICATES = new Set(["carries_out", "executes", "performs", "runs"]);
const ACTOR_GOVERN_PREDICATES = new Set(["governs", "approves", "sets_rules_for"]);
const ARTIFACT_PRODUCE_PREDICATES = new Set(["produces", "emits", "writes", "generates"]);
const ARTIFACT_READ_PREDICATES = new Set(["reads_from", "consumes", "takes_input"]);
const PROMPT_SECTION_CONTAINMENT_PREDICATES = new Set(["prompt_contains_sections"]);

const VALID_CATEGORIES = new Set<EdgeCategory>([
  "containment",
  "state_change",
  "interactivity",
  "reference",
]);

// High-contrast actor palette: primary bulk actor gets cool sky/cyan,
// secondary actors (e.g. chapter reader) get bright rose/pink, governors get
// warm gold, followed by violet, emerald, and orange.
const ACTOR_PALETTE = ["#38bdf8", "#f472b6", "#fbbf24", "#a78bfa", "#34d399", "#fb923c"];

export const STEP_CARD_WIDTH = 228;
export const STEP_CARD_HEIGHT = 86;
export const ACTOR_CARD_WIDTH = 236;
export const ACTOR_CARD_HEIGHT = 64;
export const ARTIFACT_CARD_WIDTH = 188;
export const ARTIFACT_CARD_HEIGHT = 60;

const COL_GAP_WRAPPED = 86;
const ROW_GAP_WRAPPED = 22;
const COL_GAP_VERTICAL = 28;
const ROW_GAP_VERTICAL = 58;
const ENCLOSURE_PAD_X = 18;
const ENCLOSURE_PAD_TOP = 36;
const ENCLOSURE_PAD_BOTTOM = 16;
const LANE_GAP_Y = 76;

function strAttr(attrs: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = attrs?.[key];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function edgePredicate(edge: CanonicalEdge): string {
  const a = edge.attrs;
  return (
    strAttr(a, "i2t:predicate") ??
    strAttr(a, "predicate") ??
    strAttr(a, "relation") ??
    strAttr(a, "type") ??
    strAttr(a, "label") ??
    edge.id
  );
}

function edgeCategory(edge: CanonicalEdge): EdgeCategory {
  const raw = strAttr(edge.attrs, "i2t:edge_category");
  if (raw && VALID_CATEGORIES.has(raw as EdgeCategory)) return raw as EdgeCategory;
  return "reference";
}

function isCanonical(
  input: CanonicalHypergraph | NormalizedDyadicGraph,
): input is CanonicalHypergraph {
  return Array.isArray((input as CanonicalHypergraph).incidences);
}

interface DirectedPair {
  edgeId: string;
  source: string;
  target: string;
  predicate: string;
  label?: string;
  category: EdgeCategory;
  directed: boolean;
  targetFn?: string;
}

const ORIGIN_ROLES = new Set(["source", "agent", "actor", "producer", "consumer", "from"]);

function expandDirectedPairs(
  edges: readonly CanonicalEdge[],
  incByEdge: Map<string, CanonicalIncidence[]>,
  validNodes: Set<string>,
): DirectedPair[] {
  const out: DirectedPair[] = [];
  for (const edge of edges) {
    const incs = (incByEdge.get(edge.id) ?? []).filter((i) => validNodes.has(i.node));
    if (incs.length < 2) continue;
    const category = edgeCategory(edge);
    if (category === "containment") continue;
    const predicate = edgePredicate(edge);
    const label = strAttr(edge.attrs, "label");
    const directed = edge.directed !== false;

    const origins = incs.filter((i) => i.role !== undefined && ORIGIN_ROLES.has(i.role));
    const rest = incs.filter((i) => !(i.role !== undefined && ORIGIN_ROLES.has(i.role)));

    if (origins.length > 0 && rest.length > 0) {
      for (const o of origins) {
        for (const t of rest) {
          if (o.node === t.node) continue;
          out.push({
            edgeId: edge.id,
            source: o.node,
            target: t.node,
            predicate,
            label,
            category,
            directed,
            targetFn: strAttr(t.attrs, "i2t:function"),
          });
        }
      }
    } else {
      for (let i = 0; i < incs.length - 1; i++) {
        if (incs[i].node === incs[i + 1].node) continue;
        out.push({
          edgeId: edge.id,
          source: incs[i].node,
          target: incs[i + 1].node,
          predicate,
          label,
          category,
          directed,
          targetFn: strAttr(incs[i + 1].attrs, "i2t:function"),
        });
      }
    }
  }
  return out;
}

/**
 * Compute cycle-safe longest-path topological ranks over `nodeIds` and
 * `orderPairs`, preserving declaration order as tie-breaker.
 */
function computeTopologicalRanks(
  nodeIds: readonly string[],
  orderPairs: readonly { source: string; target: string }[],
): Map<string, number> {
  const indexOf = new Map<string, number>(nodeIds.map((id, idx) => [id, idx]));
  const nodeSet = new Set(nodeIds);

  // Build deduplicated adjacency list
  const rawAdj = new Map<string, Set<string>>();
  for (const id of nodeIds) rawAdj.set(id, new Set());
  for (const p of orderPairs) {
    if (p.source !== p.target && nodeSet.has(p.source) && nodeSet.has(p.target)) {
      rawAdj.get(p.source)!.add(p.target);
    }
  }

  // Break cycles deterministically via DFS back-edge removal in declaration order
  const state = new Map<string, 0 | 1 | 2>();
  for (const id of nodeIds) state.set(id, 0);
  const dagAdj = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const id of nodeIds) {
    dagAdj.set(id, []);
    indeg.set(id, 0);
  }

  const visit = (start: string) => {
    const stack: { id: string; neighbors: string[]; idx: number }[] = [
      {
        id: start,
        neighbors: [...(rawAdj.get(start) ?? [])].sort(
          (a, b) => (indexOf.get(a) ?? 0) - (indexOf.get(b) ?? 0),
        ),
        idx: 0,
      },
    ];
    state.set(start, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.idx >= top.neighbors.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const nxt = top.neighbors[top.idx++];
      const st = state.get(nxt) ?? 0;
      if (st === 1) {
        // Back-edge -> skip to break cycle cleanly
        continue;
      }
      dagAdj.get(top.id)!.push(nxt);
      indeg.set(nxt, (indeg.get(nxt) ?? 0) + 1);
      if (st === 0) {
        state.set(nxt, 1);
        stack.push({
          id: nxt,
          neighbors: [...(rawAdj.get(nxt) ?? [])].sort(
            (a, b) => (indexOf.get(a) ?? 0) - (indexOf.get(b) ?? 0),
          ),
          idx: 0,
        });
      }
    }
  };

  for (const id of nodeIds) {
    if ((state.get(id) ?? 0) === 0) visit(id);
  }

  // Kahn's algorithm with longest-path rank propagation
  const rank = new Map<string, number>();
  for (const id of nodeIds) rank.set(id, 0);

  const ready = nodeIds
    .filter((id) => (indeg.get(id) ?? 0) === 0)
    .sort((a, b) => (indexOf.get(a) ?? 0) - (indexOf.get(b) ?? 0));

  let head = 0;
  while (head < ready.length) {
    const u = ready[head++];
    const ru = rank.get(u) ?? 0;
    const newly: string[] = [];
    for (const v of dagAdj.get(u) ?? []) {
      if (ru + 1 > (rank.get(v) ?? 0)) {
        rank.set(v, ru + 1);
      }
      const nextDeg = (indeg.get(v) ?? 1) - 1;
      indeg.set(v, nextDeg);
      if (nextDeg === 0) newly.push(v);
    }
    if (newly.length > 0) {
      newly.sort((a, b) => (indexOf.get(a) ?? 0) - (indexOf.get(b) ?? 0));
      ready.push(...newly);
    }
  }

  return rank;
}

function emptyBounds() {
  return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
}

/**
 * Build the complete 2D pipeline/step graph layout from a canonical hypergraph
 * or normalized-dyadic projection.
 */
export function buildPipelineGraphLayout(
  input: CanonicalHypergraph | NormalizedDyadicGraph | undefined,
  opts: BuildPipelineLayoutOptions = {},
): PipelineGraphLayout {
  const flow: PipelineFlowMode = opts.flow ?? "wrapped";
  const showArtifacts = opts.showArtifacts ?? true;
  const maxChainRows = Math.max(2, opts.maxChainRows ?? 5);
  const saved = opts.saved ?? {};

  if (!input) {
    return {
      nodes: [],
      nodesById: new Map(),
      enclosures: [],
      wires: [],
      bounds: emptyBounds(),
      orderPredicatesUsed: [],
    };
  }

  const hg: CanonicalHypergraph = isCanonical(input) ? input : dyadicToCanonical(input);
  const srcNodes = hg.nodes ?? [];
  if (srcNodes.length === 0) {
    return {
      nodes: [],
      nodesById: new Map(),
      enclosures: [],
      wires: [],
      bounds: emptyBounds(),
      orderPredicatesUsed: [],
    };
  }

  const nodeMap = new Map<string, CanonicalNode>();
  const declOrder: string[] = [];
  for (const n of srcNodes) {
    if (!n.id || nodeMap.has(n.id)) continue;
    nodeMap.set(n.id, n);
    declOrder.push(n.id);
  }
  const validNodeSet = new Set(declOrder);

  const incByEdge = new Map<string, CanonicalIncidence[]>();
  for (const inc of hg.incidences ?? []) {
    let list = incByEdge.get(inc.edge);
    if (!list) {
      list = [];
      incByEdge.set(inc.edge, list);
    }
    list.push(inc);
  }

  const containmentGroups = listContainmentEdges(hg);
  const pairs = expandDirectedPairs(hg.edges ?? [], incByEdge, validNodeSet);

  // Identify prompt_section nodes (either explicitly typed `system_type === "prompt_section"`
  // or contained inside `prompt_contains_sections` edges). Prompt sections and any internal
  // `prompt_section -> prompt_section` `precedes` edges describe prompt anatomy inside prompt
  // artifacts and must never be classified as pipeline `step` stages or checked for `carries_out`.
  const promptSectionIdSet = new Set<string>();
  for (const id of declOrder) {
    if (strAttr(nodeMap.get(id)?.attrs, "system_type") === "prompt_section") {
      promptSectionIdSet.add(id);
    }
  }
  for (const g of containmentGroups) {
    if (!PROMPT_SECTION_CONTAINMENT_PREDICATES.has(g.predicate)) continue;
    for (const m of g.memberIds) {
      if (!validNodeSet.has(m) || m === g.containerId) continue;
      const st = strAttr(nodeMap.get(m)?.attrs, "system_type");
      if (st !== "step" && st !== "actor" && st !== "phase") {
        promptSectionIdSet.add(m);
      }
    }
  }

  // Determine which edges carry step execution order:
  // Tier 1: explicit precedes / feeds_into / sequence predicates among non-prompt-section nodes.
  const tier1Pairs = pairs.filter(
    (p) =>
      EXPLICIT_ORDER_PREDICATES.has(p.predicate) &&
      !promptSectionIdSet.has(p.source) &&
      !promptSectionIdSet.has(p.target),
  );
  const hasExplicitSteps =
    tier1Pairs.length > 0 ||
    declOrder.some(
      (id) =>
        !promptSectionIdSet.has(id) && strAttr(nodeMap.get(id)?.attrs, "system_type") === "step",
    );

  // Container nodes that enclose open non-prompt members and do NOT themselves
  // participate in explicit ordering edges (nor declare `system_type === "artifact"`
  // or `prompt_contains_sections`) act as phase enclosure frames rather than separate cards.
  const stepOrderEndpointIds = new Set<string>();
  for (const p of tier1Pairs) {
    stepOrderEndpointIds.add(p.source);
    stepOrderEndpointIds.add(p.target);
  }

  const activeContainerIds = new Set<string>();
  for (const g of containmentGroups) {
    if (PROMPT_SECTION_CONTAINMENT_PREDICATES.has(g.predicate)) continue;
    const containerType = strAttr(nodeMap.get(g.containerId)?.attrs, "system_type");
    if (containerType === "artifact") continue;
    const openMembers = g.memberIds.filter(
      (m) => validNodeSet.has(m) && m !== g.containerId && !promptSectionIdSet.has(m),
    );
    if (openMembers.length > 0 && !stepOrderEndpointIds.has(g.containerId)) {
      activeContainerIds.add(g.containerId);
    }
  }

  // Identify actor nodes (system_type === "actor", or carry/govern sources outside step order)
  const carryPairs = pairs.filter((p) => ACTOR_CARRY_PREDICATES.has(p.predicate));
  const governPairs = pairs.filter((p) => ACTOR_GOVERN_PREDICATES.has(p.predicate));

  const actorIds: string[] = [];
  const actorIdSet = new Set<string>();
  for (const id of declOrder) {
    if (activeContainerIds.has(id) || promptSectionIdSet.has(id)) continue;
    const st = strAttr(nodeMap.get(id)?.attrs, "system_type");
    const isActorSource =
      !stepOrderEndpointIds.has(id) &&
      (carryPairs.some((p) => p.source === id) ||
        (st === "actor" && governPairs.some((p) => p.source === id)));
    if (st === "actor" || isActorSource) {
      actorIds.push(id);
      actorIdSet.add(id);
    }
  }

  // Assign deterministic palette colors to actors (carry-count descending first so
  // the primary bulk runner gets sky/cyan, specialist readers get bright rose, and
  // governors get warm gold).
  const actorCarryCount = new Map<string, number>();
  const actorGovernCount = new Map<string, number>();
  const actorTargets = new Map<string, Set<string>>();
  for (const id of actorIds) {
    actorCarryCount.set(id, 0);
    actorGovernCount.set(id, 0);
    actorTargets.set(id, new Set());
  }
  for (const p of carryPairs) {
    if (
      actorIdSet.has(p.source) &&
      !actorIdSet.has(p.target) &&
      !promptSectionIdSet.has(p.target)
    ) {
      actorCarryCount.set(p.source, (actorCarryCount.get(p.source) ?? 0) + 1);
      actorTargets.get(p.source)!.add(p.target);
    }
  }
  for (const p of governPairs) {
    if (
      actorIdSet.has(p.source) &&
      !actorIdSet.has(p.target) &&
      !promptSectionIdSet.has(p.target)
    ) {
      actorGovernCount.set(p.source, (actorGovernCount.get(p.source) ?? 0) + 1);
      actorTargets.get(p.source)!.add(p.target);
    }
  }

  const actorColor = new Map<string, string>();
  const sortedForColor = [...actorIds].sort((a, b) => {
    const ca = actorCarryCount.get(a) ?? 0;
    const cb = actorCarryCount.get(b) ?? 0;
    if (ca !== cb) return cb - ca;
    return (actorGovernCount.get(b) ?? 0) - (actorGovernCount.get(a) ?? 0);
  });
  sortedForColor.forEach((id, idx) => {
    const carries = actorCarryCount.get(id) ?? 0;
    if (carries === 0 && idx >= 1) {
      // Pure governor -> prefer gold slot (#fbbf24) when free
      const used = new Set(actorColor.values());
      const gold = ACTOR_PALETTE[2];
      actorColor.set(id, !used.has(gold) ? gold : ACTOR_PALETTE[idx % ACTOR_PALETTE.length]);
    } else {
      const used = new Set(actorColor.values());
      const pick =
        ACTOR_PALETTE.find((c) => !used.has(c)) ?? ACTOR_PALETTE[idx % ACTOR_PALETTE.length];
      actorColor.set(id, pick);
    }
  });

  // Identify artifact nodes when the bundle distinguishes steps from artifacts
  const artifactIds: string[] = [];
  const artifactIdSet = new Set<string>();
  if (hasExplicitSteps) {
    for (const id of declOrder) {
      if (activeContainerIds.has(id) || actorIdSet.has(id) || promptSectionIdSet.has(id)) continue;
      const a = nodeMap.get(id)?.attrs;
      const st = strAttr(a, "system_type");
      const isStep =
        st === "step" || Boolean(strAttr(a, "i2t:step_kind")) || stepOrderEndpointIds.has(id);
      if (
        !isStep &&
        (st === "artifact" ||
          pairs.some(
            (p) =>
              (ARTIFACT_PRODUCE_PREDICATES.has(p.predicate) ||
                ARTIFACT_READ_PREDICATES.has(p.predicate)) &&
              (p.target === id || p.source === id),
          ))
      ) {
        artifactIds.push(id);
        artifactIdSet.add(id);
      }
    }
  }

  // Primary step / flow nodes: everything not an active container frame, actor, side-lane artifact, or prompt_section
  const stepIds = declOrder.filter(
    (id) =>
      !activeContainerIds.has(id) &&
      !actorIdSet.has(id) &&
      !artifactIdSet.has(id) &&
      !promptSectionIdSet.has(id),
  );
  const stepIdSet = new Set(stepIds);

  // Choose active ordering pairs among stepIds
  let orderPairs = tier1Pairs.filter((p) => stepIdSet.has(p.source) && stepIdSet.has(p.target));
  if (orderPairs.length === 0) {
    // Tier 2: state_change edges among stepIds
    const statePairs = pairs.filter(
      (p) =>
        p.category === "state_change" &&
        !ARTIFACT_PRODUCE_PREDICATES.has(p.predicate) &&
        !ACTOR_GOVERN_PREDICATES.has(p.predicate) &&
        stepIdSet.has(p.source) &&
        stepIdSet.has(p.target),
    );
    orderPairs =
      statePairs.length > 0
        ? statePairs
        : pairs.filter((p) => stepIdSet.has(p.source) && stepIdSet.has(p.target));
  }

  const orderPredicatesUsed = [...new Set(orderPairs.map((p) => p.predicate))];

  // Map each step to its primary enclosing phase/container (first matching containment group)
  const primaryGroupOf = new Map<string, (typeof containmentGroups)[number]>();
  for (const g of containmentGroups) {
    if (!activeContainerIds.has(g.containerId)) continue;
    for (const m of g.memberIds) {
      if (stepIdSet.has(m) && !primaryGroupOf.has(m)) {
        primaryGroupOf.set(m, g);
      }
    }
  }

  // Compute topological ranks of stepIds
  const stepRanks = computeTopologicalRanks(stepIds, orderPairs);
  let maxRank = 0;
  for (const r of stepRanks.values()) if (r > maxRank) maxRank = r;

  const byRank: string[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const id of stepIds) {
    byRank[stepRanks.get(id) ?? 0].push(id);
  }

  // Map each step to `(col, row)` according to `flow`
  const colOf = new Map<string, number>();
  const rowOf = new Map<string, number>();
  const wrapEdgeKeys = new Set<string>();

  if (flow === "horizontal") {
    let nextCol = 0;
    for (let r = 0; r <= maxRank; r++) {
      const group = byRank[r];
      if (group.length === 0) continue;
      for (let i = 0; i < group.length; i++) {
        colOf.set(group[i], nextCol);
        rowOf.set(group[i], i);
      }
      nextCol++;
    }
  } else if (flow === "vertical") {
    let nextRow = 0;
    for (let r = 0; r <= maxRank; r++) {
      const group = byRank[r];
      if (group.length === 0) continue;
      // Wrap wide parallel fan-outs (e.g. 8 front doors) into at most 2 side-by-side
      // columns so portrait / phone viewports stay compact and legible.
      const maxParallelCols = group.length > 3 ? 2 : group.length;
      const subRows = Math.ceil(group.length / Math.max(1, maxParallelCols));
      for (let i = 0; i < group.length; i++) {
        const subCol = i % maxParallelCols;
        const subRow = Math.floor(i / maxParallelCols);
        colOf.set(group[i], subCol - (maxParallelCols - 1) / 2);
        rowOf.set(group[i], nextRow + subRow);
      }
      nextRow += subRows;
    }
  } else {
    // "wrapped": parallel ranks take 1 column stacked vertically; consecutive
    // single-node ranks sharing the same containment group wrap into balanced
    // columns of at most `maxChainRows` steps each.
    const nonEmptyRanks: number[] = [];
    for (let r = 0; r <= maxRank; r++) {
      if (byRank[r].length > 0) nonEmptyRanks.push(r);
    }

    let nextCol = 0;
    let idx = 0;
    while (idx < nonEmptyRanks.length) {
      const r0 = nonEmptyRanks[idx];
      const firstGroup = byRank[r0];
      if (firstGroup.length > 1) {
        for (let i = 0; i < firstGroup.length; i++) {
          colOf.set(firstGroup[i], nextCol);
          rowOf.set(firstGroup[i], i);
        }
        nextCol++;
        idx++;
        continue;
      }

      // Single-node rank: extend chain while consecutive ranks also have 1 node
      // and share the same containment containerId.
      const container0 = primaryGroupOf.get(firstGroup[0])?.containerId ?? "";
      const chainNodeIds: string[] = [firstGroup[0]];
      idx++;
      while (idx < nonEmptyRanks.length) {
        const rk = nonEmptyRanks[idx];
        const gk = byRank[rk];
        if (gk.length !== 1) break;
        const containerK = primaryGroupOf.get(gk[0])?.containerId ?? "";
        if (containerK !== container0) break;
        // Also verify there is an order edge from the previous chain node to this one
        const prevNode = chainNodeIds[chainNodeIds.length - 1];
        const linked = orderPairs.some((p) => p.source === prevNode && p.target === gk[0]);
        if (!linked) break;
        chainNodeIds.push(gk[0]);
        idx++;
      }

      const numCols = Math.ceil(chainNodeIds.length / maxChainRows);
      const perCol = Math.ceil(chainNodeIds.length / numCols);
      for (let c = 0; c < numCols; c++) {
        const slice = chainNodeIds.slice(c * perCol, (c + 1) * perCol);
        for (let row = 0; row < slice.length; row++) {
          colOf.set(slice[row], nextCol + c);
          rowOf.set(slice[row], row);
        }
        if (c + 1 < numCols) {
          const tail = slice[slice.length - 1];
          const headNext = chainNodeIds[(c + 1) * perCol];
          if (tail && headNext) {
            wrapEdgeKeys.add(`${tail}->${headNext}`);
          }
        }
      }
      nextCol += numCols;
    }
  }

  // Convert `(col, row)` of step nodes into pixel center `(x, y)` coordinates
  const stepPositions = new Map<string, { x: number; y: number }>();
  if (flow === "vertical") {
    const pitchX = STEP_CARD_WIDTH + COL_GAP_VERTICAL;
    const pitchY = STEP_CARD_HEIGHT + ROW_GAP_VERTICAL;
    for (const id of stepIds) {
      const c = colOf.get(id) ?? 0;
      const r = rowOf.get(id) ?? 0;
      stepPositions.set(id, {
        x: Math.round(c * pitchX * 100) / 100,
        y: Math.round(r * pitchY * 100) / 100,
      });
    }
  } else {
    // Center each column vertically around y = 0 so fan-out and fan-in columns
    // align symmetrically around the horizontal midline!
    const byCol = new Map<number, string[]>();
    for (const id of stepIds) {
      const c = colOf.get(id) ?? 0;
      let list = byCol.get(c);
      if (!list) {
        list = [];
        byCol.set(c, list);
      }
      list.push(id);
    }
    const pitchX = STEP_CARD_WIDTH + COL_GAP_WRAPPED;
    const pitchY = STEP_CARD_HEIGHT + ROW_GAP_WRAPPED;
    for (const [c, members] of byCol.entries()) {
      members.sort((a, b) => (rowOf.get(a) ?? 0) - (rowOf.get(b) ?? 0));
      const totalH =
        members.length * STEP_CARD_HEIGHT + Math.max(0, members.length - 1) * ROW_GAP_WRAPPED;
      const topY = -totalH / 2 + STEP_CARD_HEIGHT / 2;
      members.forEach((id, i) => {
        stepPositions.set(id, {
          x: Math.round(c * pitchX * 100) / 100,
          y: Math.round((topY + i * pitchY) * 100) / 100,
        });
      });
    }
  }

  // Build carriedOutBy / governedBy lookup per node
  const carriedByMap = new Map<string, ActorBadge[]>();
  const governedByMap = new Map<string, ActorBadge[]>();
  for (const p of carryPairs) {
    if (!actorIdSet.has(p.source)) continue;
    const actorNode = nodeMap.get(p.source);
    const badge: ActorBadge = {
      actorId: p.source,
      label: nodeLabel(actorNode, p.source),
      relation: "carries_out",
      roleNote: p.targetFn,
      color: actorColor.get(p.source) ?? ACTOR_PALETTE[0],
    };
    const list = carriedByMap.get(p.target) ?? [];
    if (!list.some((b) => b.actorId === badge.actorId)) list.push(badge);
    carriedByMap.set(p.target, list);
  }
  for (const p of governPairs) {
    if (!actorIdSet.has(p.source)) continue;
    const actorNode = nodeMap.get(p.source);
    const badge: ActorBadge = {
      actorId: p.source,
      label: nodeLabel(actorNode, p.source),
      relation: "governs",
      roleNote: p.targetFn,
      color: actorColor.get(p.source) ?? ACTOR_PALETTE[2],
    };
    const list = governedByMap.get(p.target) ?? [];
    if (!list.some((b) => b.actorId === badge.actorId)) list.push(badge);
    governedByMap.set(p.target, list);
  }

  const cards: PipelineCardNode[] = [];

  for (const id of stepIds) {
    const n = nodeMap.get(id)!;
    const a = n.attrs ?? {};
    const computed = stepPositions.get(id) ?? { x: 0, y: 0 };
    const sv = saved[id];
    const hasSaved =
      sv &&
      typeof sv.x === "number" &&
      Number.isFinite(sv.x) &&
      typeof sv.y === "number" &&
      Number.isFinite(sv.y);
    const x = hasSaved ? sv.x : computed.x;
    const y = hasSaved ? sv.y : computed.y;
    const group = primaryGroupOf.get(id);
    const carried = carriedByMap.get(id) ?? [];
    const governed = governedByMap.get(id) ?? [];
    const rank = stepRanks.get(id) ?? 0;

    // Accent color reflects who carries out the step (or category default)
    const accent = carried[0]?.color ?? governed[0]?.color ?? CATEGORY_TOKENS.state_change.color;

    cards.push({
      id,
      label: nodeLabel(n, id),
      role: "step",
      plain: strAttr(a, "i2t:plain"),
      stepKind: strAttr(a, "i2t:step_kind"),
      inputKind: strAttr(a, "i2t:input_kind"),
      calls: strAttr(a, "i2t:calls"),
      phaseId: group?.containerId ?? strAttr(a, "i2t:phase"),
      phaseLabel: group?.containerLabel,
      stage: rank + 1,
      rank,
      col: colOf.get(id) ?? 0,
      row: rowOf.get(id) ?? 0,
      x,
      y,
      width: STEP_CARD_WIDTH,
      height: STEP_CARD_HEIGHT,
      ...(sv?.pinned ? { pinned: true } : {}),
      carriedOutBy: carried,
      governedBy: governed,
      targetIds: [],
      accentColor: accent,
      attrs: a,
    });
  }

  // Build non-overlapping containment enclosures around step cards
  const stepCards = [...cards];
  const enclosures: PipelineEnclosure[] = [];

  for (const g of containmentGroups) {
    if (!activeContainerIds.has(g.containerId)) continue;
    const memberCards = stepCards.filter((c) => g.memberIds.includes(c.id));
    if (memberCards.length === 0) continue;
    const nonMembers = stepCards.filter((c) => !g.memberIds.includes(c.id));
    const containerNode = nodeMap.get(g.containerId);
    const plain = strAttr(containerNode?.attrs, "i2t:plain");

    // Partition memberCards into contiguous primary-axis clusters whenever a
    // non-member card would otherwise fall inside the bounding box.
    const axisKey = (c: PipelineCardNode) => (flow === "vertical" ? c.row : c.col);
    const sortedMembers = [...memberCards].sort((a, b) => axisKey(a) - axisKey(b));
    const clusters: PipelineCardNode[][] = [];
    let current: PipelineCardNode[] = [sortedMembers[0]];

    for (let i = 1; i < sortedMembers.length; i++) {
      const cand = sortedMembers[i];
      const testCluster = [...current, cand];
      const box = measureCardClusterBox(testCluster);
      const intrudes = nonMembers.some((nm) => boxesOverlap(box, cardRect(nm)));
      if (intrudes) {
        clusters.push(current);
        current = [cand];
      } else {
        current.push(cand);
      }
    }
    clusters.push(current);

    clusters.forEach((cluster, idx) => {
      const box = measureCardClusterBox(cluster);
      enclosures.push({
        id: clusters.length === 1 ? g.containerId : `${g.containerId}#${idx + 1}`,
        edgeId: g.edgeId,
        containerId: g.containerId,
        label: g.containerLabel,
        plain,
        predicate: g.predicate,
        memberIds: cluster.map((c) => c.id),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      });
    });
  }

  // Measure step + enclosure bounding box so actor lane sits cleanly above and
  // artifact lane sits cleanly below!
  let flowMinX = Number.POSITIVE_INFINITY;
  let flowMaxX = Number.NEGATIVE_INFINITY;
  let flowMinY = Number.POSITIVE_INFINITY;
  let flowMaxY = Number.NEGATIVE_INFINITY;

  for (const c of stepCards) {
    flowMinX = Math.min(flowMinX, c.x - c.width / 2);
    flowMaxX = Math.max(flowMaxX, c.x + c.width / 2);
    flowMinY = Math.min(flowMinY, c.y - c.height / 2);
    flowMaxY = Math.max(flowMaxY, c.y + c.height / 2);
  }
  for (const enc of enclosures) {
    flowMinX = Math.min(flowMinX, enc.x);
    flowMaxX = Math.max(flowMaxX, enc.x + enc.width);
    flowMinY = Math.min(flowMinY, enc.y);
    flowMaxY = Math.max(flowMaxY, enc.y + enc.height);
  }
  if (!Number.isFinite(flowMinX)) {
    flowMinX = -200;
    flowMaxX = 200;
    flowMinY = -100;
    flowMaxY = 100;
  }
  const flowCenterX = (flowMinX + flowMaxX) / 2;

  // Position actor cards in a clean horizontal bar above the pipeline
  if (actorIds.length > 0) {
    const actorGap = 28;
    const totalActorW =
      actorIds.length * ACTOR_CARD_WIDTH + Math.max(0, actorIds.length - 1) * actorGap;
    const startX = flowCenterX - totalActorW / 2 + ACTOR_CARD_WIDTH / 2;
    const actorY = Math.round((flowMinY - LANE_GAP_Y - ACTOR_CARD_HEIGHT / 2) * 100) / 100;

    actorIds.forEach((id, idx) => {
      const n = nodeMap.get(id)!;
      const a = n.attrs ?? {};
      const computedX = Math.round((startX + idx * (ACTOR_CARD_WIDTH + actorGap)) * 100) / 100;
      const sv = saved[id];
      const hasSaved =
        sv &&
        typeof sv.x === "number" &&
        Number.isFinite(sv.x) &&
        typeof sv.y === "number" &&
        Number.isFinite(sv.y);
      const color = actorColor.get(id) ?? ACTOR_PALETTE[idx % ACTOR_PALETTE.length];
      cards.push({
        id,
        label: nodeLabel(n, id),
        role: "actor",
        plain: strAttr(a, "i2t:plain"),
        rank: -1,
        col: idx,
        row: -1,
        x: hasSaved ? sv.x : computedX,
        y: hasSaved ? sv.y : actorY,
        width: ACTOR_CARD_WIDTH,
        height: ACTOR_CARD_HEIGHT,
        ...(sv?.pinned ? { pinned: true } : {}),
        carriedOutBy: [],
        governedBy: [],
        targetIds: [...(actorTargets.get(id) ?? [])],
        accentColor: color,
        attrs: a,
      });
    });
  }

  // Position artifact cards in pipeline flow order along the bottom lane
  // (or along a right side column when flow === "vertical")
  const visibleArtifacts = showArtifacts ? artifactIds : [];
  if (visibleArtifacts.length > 0) {
    const cardByIdTmp = new Map(cards.map((c) => [c.id, c]));
    const artifactAnchorRank = new Map<string, number>();
    for (const aid of visibleArtifacts) {
      const producerSteps = pairs
        .filter((p) => ARTIFACT_PRODUCE_PREDICATES.has(p.predicate) && p.target === aid)
        .map((p) => cardByIdTmp.get(p.source))
        .filter((c): c is PipelineCardNode => Boolean(c));
      const readerSteps = pairs
        .filter(
          (p) =>
            ARTIFACT_READ_PREDICATES.has(p.predicate) && (p.target === aid || p.source === aid),
        )
        .map((p) => cardByIdTmp.get(p.target === aid ? p.source : p.target))
        .filter((c): c is PipelineCardNode => Boolean(c));
      const refs = producerSteps.length > 0 ? producerSteps : readerSteps;
      if (refs.length > 0) {
        const minRank = Math.min(...refs.map((r) => r.rank));
        artifactAnchorRank.set(aid, minRank);
      } else {
        artifactAnchorRank.set(aid, Number.POSITIVE_INFINITY);
      }
    }

    const orderedArtifacts = [...visibleArtifacts].sort(
      (a, b) =>
        (artifactAnchorRank.get(a) ?? 0) - (artifactAnchorRank.get(b) ?? 0) ||
        declOrder.indexOf(a) - declOrder.indexOf(b),
    );

    if (flow === "vertical") {
      const artX = Math.round((flowMaxX + 72 + ARTIFACT_CARD_WIDTH / 2) * 100) / 100;
      const artGapY = 22;
      const totalArtH =
        orderedArtifacts.length * ARTIFACT_CARD_HEIGHT +
        Math.max(0, orderedArtifacts.length - 1) * artGapY;
      const startY = (flowMinY + flowMaxY) / 2 - totalArtH / 2 + ARTIFACT_CARD_HEIGHT / 2;
      orderedArtifacts.forEach((id, idx) => {
        const n = nodeMap.get(id)!;
        const a = n.attrs ?? {};
        const computedY = Math.round((startY + idx * (ARTIFACT_CARD_HEIGHT + artGapY)) * 100) / 100;
        const sv = saved[id];
        const hasSaved =
          sv &&
          typeof sv.x === "number" &&
          Number.isFinite(sv.x) &&
          typeof sv.y === "number" &&
          Number.isFinite(sv.y);
        cards.push({
          id,
          label: nodeLabel(n, id),
          role: "artifact",
          plain: strAttr(a, "i2t:plain"),
          rank: artifactAnchorRank.get(id) ?? idx,
          col: 99,
          row: idx,
          x: hasSaved ? sv.x : artX,
          y: hasSaved ? sv.y : computedY,
          width: ARTIFACT_CARD_WIDTH,
          height: ARTIFACT_CARD_HEIGHT,
          ...(sv?.pinned ? { pinned: true } : {}),
          carriedOutBy: carriedByMap.get(id) ?? [],
          governedBy: governedByMap.get(id) ?? [],
          targetIds: [],
          accentColor: CATEGORY_TOKENS.reference.color,
          attrs: a,
        });
      });
    } else {
      // Arrange artifacts in 1 row (or 2 balanced rows if wider than the step flow)
      const artGapX = 18;
      const maxPerRow = Math.max(
        4,
        Math.min(
          orderedArtifacts.length,
          Math.floor(
            (Math.max(960, flowMaxX - flowMinX + 220) + artGapX) / (ARTIFACT_CARD_WIDTH + artGapX),
          ),
        ),
      );
      const rows = Math.ceil(orderedArtifacts.length / maxPerRow);
      const perRow = Math.ceil(orderedArtifacts.length / rows);
      const baseArtY = flowMaxY + LANE_GAP_Y + ARTIFACT_CARD_HEIGHT / 2;

      orderedArtifacts.forEach((id, idx) => {
        const r = Math.floor(idx / perRow);
        const c = idx % perRow;
        const rowLen = Math.min(perRow, orderedArtifacts.length - r * perRow);
        const rowW = rowLen * ARTIFACT_CARD_WIDTH + Math.max(0, rowLen - 1) * artGapX;
        const startX = flowCenterX - rowW / 2 + ARTIFACT_CARD_WIDTH / 2;
        const computedX = Math.round((startX + c * (ARTIFACT_CARD_WIDTH + artGapX)) * 100) / 100;
        const computedY = Math.round((baseArtY + r * (ARTIFACT_CARD_HEIGHT + 18)) * 100) / 100;
        const n = nodeMap.get(id)!;
        const a = n.attrs ?? {};
        const sv = saved[id];
        const hasSaved =
          sv &&
          typeof sv.x === "number" &&
          Number.isFinite(sv.x) &&
          typeof sv.y === "number" &&
          Number.isFinite(sv.y);
        cards.push({
          id,
          label: nodeLabel(n, id),
          role: "artifact",
          plain: strAttr(a, "i2t:plain"),
          rank: artifactAnchorRank.get(id) ?? idx,
          col: c,
          row: r,
          x: hasSaved ? sv.x : computedX,
          y: hasSaved ? sv.y : computedY,
          width: ARTIFACT_CARD_WIDTH,
          height: ARTIFACT_CARD_HEIGHT,
          ...(sv?.pinned ? { pinned: true } : {}),
          carriedOutBy: carriedByMap.get(id) ?? [],
          governedBy: governedByMap.get(id) ?? [],
          targetIds: [],
          accentColor: CATEGORY_TOKENS.reference.color,
          attrs: a,
        });
      });
    }
  }

  const nodesById = new Map<string, PipelineCardNode>(cards.map((c) => [c.id, c]));

  // Build routed SVG wires for every rendered node pair
  const orderPairKeys = new Set(orderPairs.map((p) => `${p.edgeId}|${p.source}->${p.target}`));
  const wires: PipelineWire[] = [];
  const seenWires = new Set<string>();

  for (const p of pairs) {
    const src = nodesById.get(p.source);
    const tgt = nodesById.get(p.target);
    if (!src || !tgt || src.id === tgt.id) continue;

    const dedup = `${p.edgeId}|${p.source}->${p.target}|${p.predicate}`;
    if (seenWires.has(dedup)) continue;
    seenWires.add(dedup);

    const isOrder = orderPairKeys.has(`${p.edgeId}|${p.source}->${p.target}`);
    const isActor = src.role === "actor" || tgt.role === "actor";
    const isArtifact = src.role === "artifact" || tgt.role === "artifact";
    const kind: PipelineWireKind = isOrder
      ? "order"
      : isActor
        ? "actor"
        : isArtifact
          ? "artifact"
          : "other";

    const isWrap = isOrder && wrapEdgeKeys.has(`${src.id}->${tgt.id}`);
    const color =
      kind === "actor"
        ? src.accentColor
        : kind === "order"
          ? p.predicate === "feeds_into"
            ? "#38bdf8"
            : CATEGORY_TOKENS[p.category].color
          : CATEGORY_TOKENS[p.category].color;

    const path = routePipelineWire(src, tgt, flow, kind, isWrap);
    wires.push({
      id: `pw-${wires.length}:${p.edgeId}:${src.id}->${tgt.id}`,
      edgeId: p.edgeId,
      source: src.id,
      target: tgt.id,
      predicate: p.predicate,
      label: p.label,
      category: p.category,
      kind,
      directed: p.directed,
      color,
      path,
      ...(isWrap ? { isWrap: true } : {}),
    });
  }

  // Compute overall stage bounds
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const c of cards) {
    minX = Math.min(minX, c.x - c.width / 2);
    maxX = Math.max(maxX, c.x + c.width / 2);
    minY = Math.min(minY, c.y - c.height / 2);
    maxY = Math.max(maxY, c.y + c.height / 2);
  }
  for (const enc of enclosures) {
    minX = Math.min(minX, enc.x);
    maxX = Math.max(maxX, enc.x + enc.width);
    minY = Math.min(minY, enc.y);
    maxY = Math.max(maxY, enc.y + enc.height);
  }
  if (!Number.isFinite(minX)) {
    return {
      nodes: cards,
      nodesById,
      enclosures,
      wires,
      bounds: emptyBounds(),
      orderPredicatesUsed,
    };
  }

  return {
    nodes: cards,
    nodesById,
    enclosures,
    wires,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    },
    orderPredicatesUsed,
  };
}

function cardRect(c: PipelineCardNode) {
  return {
    x: c.x - c.width / 2,
    y: c.y - c.height / 2,
    width: c.width,
    height: c.height,
  };
}

function measureCardClusterBox(cluster: readonly PipelineCardNode[]) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const c of cluster) {
    minX = Math.min(minX, c.x - c.width / 2);
    maxX = Math.max(maxX, c.x + c.width / 2);
    minY = Math.min(minY, c.y - c.height / 2);
    maxY = Math.max(maxY, c.y + c.height / 2);
  }
  return {
    x: Math.round((minX - ENCLOSURE_PAD_X) * 100) / 100,
    y: Math.round((minY - ENCLOSURE_PAD_TOP) * 100) / 100,
    width: Math.round((maxX - minX + ENCLOSURE_PAD_X * 2) * 100) / 100,
    height: Math.round((maxY - minY + ENCLOSURE_PAD_TOP + ENCLOSURE_PAD_BOTTOM) * 100) / 100,
  };
}

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/**
 * Route an SVG path between `src` and `tgt` without cutting across sibling
 * step cards in wrapped columns.
 */
export function routePipelineWire(
  src: Pick<PipelineCardNode, "x" | "y" | "width" | "height" | "col" | "row">,
  tgt: Pick<PipelineCardNode, "x" | "y" | "width" | "height" | "col" | "row">,
  flow: PipelineFlowMode,
  kind: PipelineWireKind,
  isWrap = false,
): string {
  const fmt = (n: number) => Math.round(n * 10) / 10;

  if (kind === "actor") {
    const x1 = src.x;
    const y1 = src.y + src.height / 2;
    const x2 = tgt.x;
    const y2 = tgt.y - tgt.height / 2;
    const my = (y1 + y2) / 2;
    return `M ${fmt(x1)} ${fmt(y1)} C ${fmt(x1)} ${fmt(my)}, ${fmt(x2)} ${fmt(my)}, ${fmt(x2)} ${fmt(y2)}`;
  }

  if (kind === "artifact") {
    if (flow === "vertical") {
      const fromStep = src.x < tgt.x;
      const x1 = fromStep ? src.x + src.width / 2 : src.x - src.width / 2;
      const y1 = src.y;
      const x2 = fromStep ? tgt.x - tgt.width / 2 : tgt.x + tgt.width / 2;
      const y2 = tgt.y;
      const mx = (x1 + x2) / 2;
      return `M ${fmt(x1)} ${fmt(y1)} C ${fmt(mx)} ${fmt(y1)}, ${fmt(mx)} ${fmt(y2)}, ${fmt(x2)} ${fmt(y2)}`;
    }
    const down = src.y <= tgt.y;
    const x1 = src.x;
    const y1 = down ? src.y + src.height / 2 : src.y - src.height / 2;
    const x2 = tgt.x;
    const y2 = down ? tgt.y - tgt.height / 2 : tgt.y + tgt.height / 2;
    const my = (y1 + y2) / 2;
    return `M ${fmt(x1)} ${fmt(y1)} C ${fmt(x1)} ${fmt(my)}, ${fmt(x2)} ${fmt(my)}, ${fmt(x2)} ${fmt(y2)}`;
  }

  if (flow === "vertical") {
    const down = tgt.y >= src.y;
    const x1 = src.x;
    const y1 = down ? src.y + src.height / 2 : src.y - src.height / 2;
    const x2 = tgt.x;
    const y2 = down ? tgt.y - tgt.height / 2 : tgt.y + tgt.height / 2;
    const my = (y1 + y2) / 2;
    return `M ${fmt(x1)} ${fmt(y1)} C ${fmt(x1)} ${fmt(my)}, ${fmt(x2)} ${fmt(my)}, ${fmt(x2)} ${fmt(y2)}`;
  }

  // Same-column downward step inside a wrapped chain
  if (Math.abs(src.x - tgt.x) < 8 && tgt.y > src.y) {
    const x1 = src.x;
    const y1 = src.y + src.height / 2;
    const x2 = tgt.x;
    const y2 = tgt.y - tgt.height / 2;
    return `M ${fmt(x1)} ${fmt(y1)} L ${fmt(x2)} ${fmt(y2)}`;
  }

  // Inter-column wrap from bottom of column c up to top of column c + 1:
  // route cleanly through the inter-column gutter with rounded corners.
  if (isWrap && tgt.x > src.x) {
    const x1 = src.x + src.width / 2;
    const y1 = src.y;
    const x2 = tgt.x - tgt.width / 2;
    const y2 = tgt.y;
    const midX = (x1 + x2) / 2;
    const r = Math.min(16, Math.abs(midX - x1) * 0.45, Math.abs(y1 - y2) * 0.3 + 1);
    if (Math.abs(y1 - y2) < r * 2.2) {
      return `M ${fmt(x1)} ${fmt(y1)} C ${fmt(midX)} ${fmt(y1)}, ${fmt(midX)} ${fmt(y2)}, ${fmt(x2)} ${fmt(y2)}`;
    }
    const dirY = y2 < y1 ? -1 : 1;
    return [
      `M ${fmt(x1)} ${fmt(y1)}`,
      `L ${fmt(midX - r)} ${fmt(y1)}`,
      `Q ${fmt(midX)} ${fmt(y1)}, ${fmt(midX)} ${fmt(y1 + dirY * r)}`,
      `L ${fmt(midX)} ${fmt(y2 - dirY * r)}`,
      `Q ${fmt(midX)} ${fmt(y2)}, ${fmt(midX + r)} ${fmt(y2)}`,
      `L ${fmt(x2)} ${fmt(y2)}`,
    ].join(" ");
  }

  // Standard horizontal left -> right Bezier curve
  const right = tgt.x >= src.x;
  const x1 = right ? src.x + src.width / 2 : src.x - src.width / 2;
  const y1 = src.y;
  const x2 = right ? tgt.x - tgt.width / 2 : tgt.x + tgt.width / 2;
  const y2 = tgt.y;
  const mx = (x1 + x2) / 2;
  return `M ${fmt(x1)} ${fmt(y1)} C ${fmt(mx)} ${fmt(y1)}, ${fmt(mx)} ${fmt(y2)}, ${fmt(x2)} ${fmt(y2)}`;
}

/**
 * Compute camera `{ tx, ty, scale }` fitting `bounds` inside `(viewportWidth, viewportHeight)`.
 */
export function computePipelineFitTransform(
  bounds: PipelineGraphLayout["bounds"],
  viewportWidth: number,
  viewportHeight: number,
  opts: { padding?: number; minScale?: number; maxScale?: number } = {},
): StageTransform {
  const padding = opts.padding ?? 36;
  const minScale = opts.minScale ?? 0.12;
  const maxScale = opts.maxScale ?? 1.15;

  if (bounds.width <= 0 || bounds.height <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return { tx: viewportWidth / 2, ty: viewportHeight / 2, scale: 1 };
  }

  const availW = Math.max(64, viewportWidth - padding * 2);
  const availH = Math.max(64, viewportHeight - padding * 2);
  const scale = Math.max(
    minScale,
    Math.min(maxScale, Math.min(availW / bounds.width, availH / bounds.height)),
  );
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;

  return {
    tx: viewportWidth / 2 - cx * scale,
    ty: viewportHeight / 2 - cy * scale,
    scale,
  };
}

export function zoomPipelineAroundPoint(
  current: StageTransform,
  cursorX: number,
  cursorY: number,
  factor: number,
  minScale = 0.12,
  maxScale = 3.5,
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
