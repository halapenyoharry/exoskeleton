import { detectGraph } from "../../data/json-utils/graphDetect.ts";

export interface NodeBlock {
  id: string;
  title: string;
  content: string | null;
  allAttrs: Record<string, unknown>;
  color: string | null;
}

const TEXT_KEYS = ["text", "description", "content", "detail", "theme", "narrative_arc"];
const SKIP_KEYS = new Set(["id", "label", "name", "title", "attrs"]);

/** Extract per-node text blocks. Falls back to the raw node object
 *  (`data`) when a doc has no `attrs`, so plain `{id, group}` nodes
 *  still render with their fields as pills. */
export function buildNodeBlocks(doc: unknown): NodeBlock[] {
  const graph = doc && typeof doc === "object" ? detectGraph(doc) : null;
  if (!graph) return [];
  return graph.nodes.map((node) => {
    const src: Record<string, unknown> = { ...(node.data ?? {}), ...(node.attrs ?? {}) };
    const allAttrs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src)) {
      if (SKIP_KEYS.has(k)) continue;
      allAttrs[k] = v;
    }
    let text: unknown;
    for (const k of TEXT_KEYS) {
      if (src[k]) {
        text = src[k];
        break;
      }
    }
    const color = (src["instagraph:color"] ?? src.color ?? null) as string | null;
    return {
      id: node.id,
      title: String(node.label || node.id),
      content: text ? (typeof text === "string" ? text : JSON.stringify(text)) : null,
      allAttrs,
      color: typeof color === "string" ? color : null,
    };
  });
}

/** With `textOnly`, keep only the blocks that carry text (a book's paragraphs),
 *  so the panel reads as the document's full text; otherwise every block. */
export function visibleBlocks(blocks: NodeBlock[], textOnly: boolean): NodeBlock[] {
  return textOnly ? blocks.filter((b) => b.content !== null && b.content.trim() !== "") : blocks;
}

/** The block to scroll to for `nodeId`: its own block when it is shown, else
 *  the first shown block (in reading order) linked to it, such as the first
 *  paragraph that mentions an entity. Null when neither exists. */
export function blockIdForNode(
  nodeId: string,
  shown: NodeBlock[],
  links: { source: string; target: string }[],
): string | null {
  if (shown.some((b) => b.id === nodeId)) return nodeId;
  const neighbours = new Set<string>();
  for (const l of links) {
    if (l.source === nodeId) neighbours.add(l.target);
    else if (l.target === nodeId) neighbours.add(l.source);
  }
  return shown.find((b) => neighbours.has(b.id))?.id ?? null;
}

export type NodeBroadcastChannel = "selection" | "focus";

/**
 * Decide whether the text-viewer should follow an incoming cross-panel node
 * broadcast.
 *
 * Across all five graph views (json-cytoscape, json-graph, json-graph3d,
 * json-graph3d-inspect, json-cosmos), pointer hover fires
 * `onNodeSelectionBroadcast` ("selection") and deliberate click or tap fires
 * `onNodeFocusBroadcast` ("focus").
 */
export function shouldFollowNodeBroadcast(
  channel: NodeBroadcastChannel,
  scrollOnHover: boolean,
): boolean {
  if (channel === "focus") return true;
  return scrollOnHover;
}

/**
 * Decide whether an incoming cross-panel node broadcast should scroll the
 * text-viewer to `nodeId`, given the `scrollOnHover` setting.
 */
export function shouldScrollOnBroadcast(
  channel: NodeBroadcastChannel,
  nodeId: string | null,
  scrollOnHover: boolean,
): boolean {
  if (!nodeId) return false;
  return shouldFollowNodeBroadcast(channel, scrollOnHover);
}
