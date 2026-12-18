import { test } from "node:test";
import assert from "node:assert";
import * as d3 from "d3";
import { countTreeNodes, dyadicToTree, graphTreeText, type GraphTreeNode } from "./graph-tree.ts";
import { hypergraphToDyadic } from "./dyadic.ts";
import { openSampleBundle } from "./sample-bundles.ts";
import { buildMassHierarchy, extractMassAttrs } from "../panels/json-mass/mass.ts";
import type { ProjectedLink, ProjectedNode } from "./types.ts";

const node = (id: string, label = id.toUpperCase()): ProjectedNode => ({ id, label, kind: "node" });
const link = (
  source: string,
  target: string,
  extra: Partial<ProjectedLink> = {},
): ProjectedLink => ({
  source,
  target,
  ...extra,
});

/** Compact picture of a tree: "name" or "edge→name", "*" for a repeat, children in brackets. */
function shape(t: GraphTreeNode): string {
  const self = `${t.edge ? `${t.edge}→` : ""}${t.name}${t.repeat ? "*" : ""}`;
  return t.children ? `${self}[${t.children.map(shape).join(" ")}]` : self;
}

/** Every id in the tree, and how often each is drawn in full (not as a repeat). */
function census(t: GraphTreeNode): { all: Set<string>; full: Map<string, number> } {
  const all = new Set<string>();
  const full = new Map<string, number>();
  const stack = [t];
  while (stack.length > 0) {
    const n = stack.pop() as GraphTreeNode;
    if (n.id !== undefined) {
      all.add(n.id);
      if (!n.repeat) full.set(n.id, (full.get(n.id) ?? 0) + 1);
    }
    for (const c of n.children ?? []) stack.push(c);
  }
  return { all, full };
}

test("the top is the title and its children are the nodes no link points to, in listed order", () => {
  const tree = dyadicToTree(
    {
      nodes: [node("b"), node("a"), node("c"), node("d")],
      links: [link("a", "c"), link("b", "d")],
    },
    "My bundle",
  );
  assert.strictEqual(tree.name, "My bundle");
  assert.strictEqual(tree.id, undefined);
  assert.deepStrictEqual(
    tree.children?.map((c) => c.id),
    ["b", "a"],
  );
  assert.strictEqual(shape(tree), "My bundle[B[D] A[C]]");
});

test("children follow the links from source to target, in the order the links appear", () => {
  const tree = dyadicToTree(
    {
      nodes: [node("r"), node("x"), node("y"), node("z")],
      links: [link("r", "z"), link("r", "x"), link("r", "y")],
    },
    "t",
  );
  assert.strictEqual(shape(tree), "t[R[Z X Y]]");
});

test("a link's label shows on the way to its target, else the member's role", () => {
  const tree = dyadicToTree(
    {
      nodes: [node("asks", "asks"), node("eli", "Eli"), node("rook", "Rook"), node("jam", "jam")],
      links: [
        link("asks", "eli", { role: "speaker", layer: "asks" }),
        link("asks", "rook", { role: "addressee", layer: "asks" }),
        link("eli", "jam", { label: "Eli wants jam", layer: "wants" }),
      ],
    },
    "t",
  );
  assert.strictEqual(shape(tree), "t[asks[speaker→Eli[Eli wants jam→jam] addressee→Rook]]");
  const eli = tree.children?.[0].children?.[0] as GraphTreeNode;
  assert.strictEqual(graphTreeText(eli), "speaker → Eli");
  assert.strictEqual(graphTreeText(tree), "t");
});

test("a node met a second time is a leaf marked as a repeat, and not expanded again", () => {
  const tree = dyadicToTree(
    {
      nodes: [node("a"), node("b"), node("c"), node("d")],
      links: [link("a", "c"), link("b", "c"), link("c", "d")],
    },
    "t",
  );
  assert.strictEqual(shape(tree), "t[A[C[D]] B[C*]]");
  const repeat = tree.children?.[1].children?.[0] as GraphTreeNode;
  assert.strictEqual(repeat.repeat, true);
  assert.strictEqual(repeat.children, undefined);
});

test("the walk is depth-first, so a chain stays one branch", () => {
  const tree = dyadicToTree(
    {
      nodes: [node("hub"), node("s0"), node("s1"), node("s2")],
      links: [
        link("hub", "s0"),
        link("hub", "s1"),
        link("hub", "s2"),
        link("s0", "s1"),
        link("s1", "s2"),
      ],
    },
    "t",
  );
  assert.strictEqual(shape(tree), "t[HUB[S0[S1[S2]] S1* S2*]]");
});

test("cycles end, and a self-link is a repeat of its own node", () => {
  const tree = dyadicToTree(
    {
      nodes: [node("r"), node("a"), node("b")],
      links: [link("r", "a"), link("a", "b"), link("b", "a"), link("b", "b")],
    },
    "t",
  );
  assert.strictEqual(shape(tree), "t[R[A[B[A* B*]]]]");
});

test("a graph with no roots starts from the node with the most outgoing links", () => {
  // a -> b -> c -> a, and c also -> d -> c: every node is pointed to.
  const tree = dyadicToTree(
    {
      nodes: [node("a"), node("b"), node("c"), node("d")],
      links: [link("a", "b"), link("b", "c"), link("c", "a"), link("c", "d"), link("d", "c")],
    },
    "t",
  );
  assert.strictEqual(shape(tree), "t[C[A[B[C*]] D[C*]]]");
});

test("ties for an extra root go to the node listed first, and each cycle gets its root", () => {
  const tree = dyadicToTree(
    {
      nodes: [node("r"), node("p"), node("q"), node("x"), node("y")],
      links: [link("p", "q"), link("q", "p"), link("x", "y"), link("y", "x")],
    },
    "t",
  );
  assert.strictEqual(shape(tree), "t[R P[Q[P*]] X[Y[X*]]]");
});

test("every node appears, each drawn in full exactly once; one entry per link and per root", () => {
  const nodes = ["a", "b", "c", "d", "e", "f", "lonely"].map((id) => node(id));
  const links = [
    link("a", "b"),
    link("a", "c"),
    link("b", "c"),
    link("c", "a"),
    link("d", "e"),
    link("e", "f"),
    link("f", "d"),
    link("f", "b"),
  ];
  const tree = dyadicToTree({ nodes, links }, "t");
  const { all, full } = census(tree);
  assert.deepStrictEqual([...all].sort(), nodes.map((n) => n.id).sort());
  for (const n of nodes) assert.strictEqual(full.get(n.id), 1, n.id);
  const roots = tree.children?.length ?? 0;
  assert.strictEqual(countTreeNodes(tree), 1 + roots + links.length);
});

test("a link end that is not among the nodes is kept, labelled by its id", () => {
  const tree = dyadicToTree({ nodes: [node("a")], links: [link("a", "ghost")] }, "t");
  assert.strictEqual(shape(tree), "t[A[ghost]]");
});

test("an empty graph is the title alone", () => {
  const tree = dyadicToTree({ nodes: [], links: [] }, "Empty");
  assert.deepStrictEqual(tree, { name: "Empty" });
  assert.strictEqual(countTreeNodes(tree), 1);
});

test("a long chain builds without overflowing the stack", () => {
  const n = 50000;
  const nodes = Array.from({ length: n }, (_, i) => node(`n${i}`));
  const links = Array.from({ length: n - 1 }, (_, i) => link(`n${i}`, `n${i + 1}`));
  const tree = dyadicToTree({ nodes, links }, "chain");
  assert.strictEqual(countTreeNodes(tree), n + 1);
});

test("the sample bundles, with nothing folded, draw every node; the size is links + roots + 1", async () => {
  for (const slug of ["berry-thief", "state-chain"]) {
    const bundle = await openSampleBundle(slug);
    const dyadic = hypergraphToDyadic(bundle.hypergraph);
    const tree = dyadicToTree(dyadic, bundle.title);
    assert.strictEqual(tree.name, bundle.title);
    const { all, full } = census(tree);
    assert.strictEqual(all.size, dyadic.nodes.length, slug);
    for (const n of dyadic.nodes) assert.strictEqual(full.get(n.id), 1, `${slug} ${n.id}`);
    const roots = tree.children?.length ?? 0;
    assert.strictEqual(countTreeNodes(tree), dyadic.links.length + roots + 1, slug);
  }
});

test("State chain keeps its chain of states in one branch", async () => {
  const bundle = await openSampleBundle("state-chain");
  const tree = dyadicToTree(hypergraphToDyadic(bundle.hypergraph), bundle.title);
  // Follow "transforms" links from S0 down the first branch.
  const s0 = tree.children?.[0].children?.find((c) => c.name === "S0") as GraphTreeNode;
  const path: string[] = [];
  let cur: GraphTreeNode | undefined = s0;
  while (cur) {
    path.push(cur.name);
    cur = cur.children?.find((c) => c.edge === "transforms" && !c.repeat);
  }
  assert.deepStrictEqual(path, ["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"]);
});

test("mass packing uses positive finite mass and falls back to defaultLeafMass for zero, negative, or missing mass", () => {
  const nodes: ProjectedNode[] = [
    { id: "container", label: "Container", kind: "node", attrs: { mass: 999 } },
    { id: "heavy", label: "Heavy", kind: "node", attrs: { mass: 9, substrate: "image" } },
    { id: "zero", label: "Zero", kind: "node", attrs: { mass: 0, substrate: "text" } },
    { id: "neg", label: "Negative", kind: "node", attrs: { mass: -4 } },
    { id: "nan", label: "NaN", kind: "node", attrs: { mass: Number.NaN } },
    { id: "missing", label: "Missing", kind: "node" },
  ];
  const links: ProjectedLink[] = [
    link("container", "heavy"),
    link("container", "zero"),
    link("container", "neg"),
    link("container", "nan"),
    link("container", "missing"),
    // A second root pointing to `heavy` produces a repeat leaf that keeps id "heavy" and its mass.
    link("extra", "heavy"),
  ];
  const tree = dyadicToTree({ nodes, links }, "Mass Bundle");
  const attrs = extractMassAttrs(nodes);

  assert.strictEqual(attrs.get("heavy")?.mass, 9);
  assert.strictEqual(attrs.get("heavy")?.substrate, "image");
  assert.strictEqual(attrs.get("zero")?.mass, undefined);
  assert.strictEqual(attrs.get("zero")?.substrate, "text");
  assert.strictEqual(attrs.has("neg"), false);
  assert.strictEqual(attrs.has("nan"), false);
  assert.strictEqual(attrs.has("missing"), false);

  const hierarchy = buildMassHierarchy(tree, attrs, 2);
  const packed = d3.pack<GraphTreeNode>().size([400, 400]).padding(3)(hierarchy);

  // Container ignores its own 999 mass because it has children: 9 + 2 + 2 + 2 + 2 = 17.
  // Extra root has repeat child "heavy" (mass 9), so total root value is 17 + 9 = 26.
  const byName = new Map(
    packed.descendants().map((d) => [`${d.data.name}${d.data.repeat ? "*" : ""}`, d]),
  );
  assert.strictEqual(packed.value, 26);
  assert.strictEqual(byName.get("Container")?.value, 17);
  assert.strictEqual(byName.get("Heavy")?.value, 9);
  assert.strictEqual(byName.get("Heavy*")?.value, 9);
  assert.strictEqual(byName.get("Heavy*")?.data.id, "heavy");
  assert.strictEqual(byName.get("Zero")?.value, 2);
  assert.strictEqual(byName.get("Negative")?.value, 2);
  assert.strictEqual(byName.get("NaN")?.value, 2);
  assert.strictEqual(byName.get("Missing")?.value, 2);

  for (const d of packed.descendants()) {
    assert.ok(Number.isFinite(d.r) && d.r > 0, `finite positive radius for ${d.data.name}`);
  }
  assert.ok((byName.get("Heavy")?.r ?? 0) > (byName.get("Zero")?.r ?? 0));
});
