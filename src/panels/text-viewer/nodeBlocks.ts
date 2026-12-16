import type { BundleTextBlock, NormalizedDyadicGraph, ProjectedNode } from "../../bundle/types.ts";

export type NodeBlock = BundleTextBlock;

const TEXT_KEYS = [
  "text",
  "description",
  "content",
  "detail",
  "theme",
  "narrative_arc",
  "i2t:evidence",
];
const SKIP_KEYS = new Set(["id", "label", "name", "title", "attrs"]);

function cleanAttrs(src: Record<string, unknown>): Record<string, unknown> {
  const allAttrs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (SKIP_KEYS.has(k)) continue;
    allAttrs[k] = v;
  }
  return allAttrs;
}

function fallbackText(src: Record<string, unknown>): string | null {
  for (const k of TEXT_KEYS) {
    const v = src[k];
    if (v !== undefined && v !== null && v !== "") {
      if (Array.isArray(v)) {
        const joined = v.filter((x) => typeof x === "string" && x.trim() !== "").join("\n\n");
        if (joined) return joined;
      } else if (typeof v === "string") {
        if (v.trim() !== "") return v;
      } else {
        return JSON.stringify(v);
      }
    }
  }
  return null;
}

/**
 * Synchronous baseline text blocks from a projected dyadic graph (entity and
 * reified edge-as-node rows; synthetic `kind: "hyperedge"` rows are skipped).
 * Used immediately while async `buildBundleTextBlocks` resolves `.md` pointers
 * and incident edge evidence, and merged as a fallback for custom prose keys.
 */
export function buildNodeBlocks(
  doc: Pick<NormalizedDyadicGraph, "nodes"> | { nodes?: unknown[] } | null | undefined,
): NodeBlock[] {
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.nodes)) return [];
  const out: NodeBlock[] = [];
  for (const raw of doc.nodes) {
    if (!raw || typeof raw !== "object") continue;
    const node = raw as Partial<ProjectedNode> & Record<string, unknown>;
    if (typeof node.id !== "string" || node.id === "") continue;
    if (node.kind === "hyperedge") continue;

    const topFields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k !== "id" && k !== "label" && k !== "kind" && k !== "attrs" && k !== "data") {
        topFields[k] = v;
      }
    }
    const src: Record<string, unknown> = {
      ...topFields,
      ...(node.data && typeof node.data === "object" ? node.data : {}),
      ...(node.attrs && typeof node.attrs === "object" ? node.attrs : {}),
    };
    const allAttrs = cleanAttrs(src);
    const rawColor = src["instagraph:color"] ?? src.color ?? node.color ?? null;

    out.push({
      id: node.id,
      title: String(node.label || node.id),
      content: fallbackText(src),
      color: typeof rawColor === "string" ? rawColor : null,
      allAttrs,
    });
  }
  return out;
}

/** Merge async `buildBundleTextBlocks` output with synchronous attribute fallbacks. */
export function mergeResolvedBlocks(
  syncBlocks: NodeBlock[],
  resolvedBlocks: BundleTextBlock[],
): NodeBlock[] {
  const syncById = new Map(syncBlocks.map((b) => [b.id, b]));
  return resolvedBlocks.map((b) => {
    const fallback = syncById.get(b.id);
    return {
      ...b,
      content: b.content ?? fallback?.content ?? null,
      color: b.color ?? fallback?.color ?? null,
      allAttrs: fallback ? fallback.allAttrs : cleanAttrs(b.allAttrs),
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
 * broadcast. Pointer hover fires `onBundleSelection` ("selection") and
 * deliberate click or tap fires `onBundleFocus` ("focus").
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
