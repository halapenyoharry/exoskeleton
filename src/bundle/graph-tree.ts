// The dyadic graph of a bundle drawn as a tree, for the tree, circles and
// mass panes. Pure: no React, no d3, no browser globals.
//
// The tree adds nothing the graph does not say:
//   - the top is the bundle's title; its children are the roots, the nodes
//     no link points to, in the order the projection lists them;
//   - a node's children are the targets of its outgoing links, in the order
//     the links appear, each carrying the link's text (its label, else the
//     role of the member it leads to);
//   - links are followed from source to target as the projection gives them;
//   - the walk is depth-first, so a chain of links stays one branch; a node
//     is drawn in full the first time the walk meets it, and every later
//     meeting is a leaf marked `repeat` and not expanded again, so cycles end;
//   - nodes no root reaches (inside a cycle, for example) become further
//     roots, the one with the most outgoing links first, then projection
//     order; so every node of the projection appears at least once.
// Each link appears exactly once as a branch, so the tree has one entry
// per link, one per root, and the top.

import type { NormalizedDyadicGraph, ProjectedLink } from "./types.ts";

export interface GraphTreeNode {
  /** The projected node's label; at the top, the bundle's title. */
  name: string;
  /** The projected node's id; absent at the top. */
  id?: string;
  /** Text of the link that leads here from the parent: its label, else its role. */
  edge?: string;
  /** True when this node is drawn in full elsewhere in the tree; here it is a leaf. */
  repeat?: boolean;
  children?: GraphTreeNode[];
}

/** The text a link shows on its way to its target: its label, else its role. */
export function linkText(link: ProjectedLink): string | undefined {
  if (typeof link.label === "string" && link.label !== "") return link.label;
  if (typeof link.role === "string" && link.role !== "") return link.role;
  return undefined;
}

/** A tree entry's text with its link text in front: "speaker → Eli", or just "Eli". */
export function graphTreeText(node: GraphTreeNode): string {
  return node.edge ? `${node.edge} → ${node.name}` : node.name;
}

/**
 * The dyadic graph as a tree under `title` (see the top of this file).
 * A link end that is not among the projection's nodes is kept as a node
 * labelled by its id, after the listed nodes.
 */
export function dyadicToTree(
  graph: Pick<NormalizedDyadicGraph, "nodes" | "links">,
  title: string,
): GraphTreeNode {
  const order: string[] = [];
  const labelOf = new Map<string, string>();
  const add = (id: string, label: string) => {
    if (labelOf.has(id)) return;
    labelOf.set(id, label);
    order.push(id);
  };
  for (const n of graph.nodes) add(n.id, typeof n.label === "string" && n.label ? n.label : n.id);

  const outgoing = new Map<string, ProjectedLink[]>();
  const pointedTo = new Set<string>();
  for (const link of graph.links) {
    add(link.source, link.source);
    add(link.target, link.target);
    let list = outgoing.get(link.source);
    if (!list) {
      list = [];
      outgoing.set(link.source, list);
    }
    list.push(link);
    pointedTo.add(link.target);
  }

  const top: GraphTreeNode = { name: title };
  const roots: GraphTreeNode[] = [];
  const shown = new Set<string>();

  const entry = (id: string, link?: ProjectedLink): GraphTreeNode => {
    const e: GraphTreeNode = { name: labelOf.get(id) ?? id, id };
    const text = link ? linkText(link) : undefined;
    if (text !== undefined) e.edge = text;
    return e;
  };

  // Depth-first from one root, without recursion so a long chain cannot
  // overflow the stack.
  const walk = (rootId: string) => {
    shown.add(rootId);
    const rootEntry = entry(rootId);
    roots.push(rootEntry);
    const stack: { id: string; node: GraphTreeNode; next: number }[] = [
      { id: rootId, node: rootEntry, next: 0 },
    ];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const links = outgoing.get(frame.id) ?? [];
      if (frame.next >= links.length) {
        stack.pop();
        continue;
      }
      const link = links[frame.next++];
      const child = entry(link.target, link);
      if (!frame.node.children) frame.node.children = [];
      frame.node.children.push(child);
      if (shown.has(link.target)) {
        child.repeat = true;
        continue;
      }
      shown.add(link.target);
      stack.push({ id: link.target, node: child, next: 0 });
    }
  };

  for (const id of order) if (!pointedTo.has(id)) walk(id);

  // What no root reached: the most outgoing links first, then listed order.
  const position = new Map(order.map((id, i) => [id, i]));
  const outCount = (id: string) => outgoing.get(id)?.length ?? 0;
  const rest = order
    .filter((id) => !shown.has(id))
    .sort((a, b) => outCount(b) - outCount(a) || (position.get(a) ?? 0) - (position.get(b) ?? 0));
  for (const id of rest) if (!shown.has(id)) walk(id);

  if (roots.length > 0) top.children = roots;
  return top;
}

/** How many entries a tree has, the top included. */
export function countTreeNodes(root: { children?: unknown[] }): number {
  let count = 0;
  const stack: { children?: unknown[] }[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as { children?: unknown[] };
    count++;
    if (node.children) for (const c of node.children) stack.push(c as { children?: unknown[] });
  }
  return count;
}
