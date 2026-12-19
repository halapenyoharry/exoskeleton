# json-tree

The dyadic graph of one bundle, drawn as a tree, read from the bundle bus. The bundles drawer (`bundle-drawer`) loads the bundles; this panel becomes one tab of the viewer group along with `json-graph`, `json-cytoscape`, `json-graph3d`, `json-circles`, `json-mass`.

## What you see

The pane draws the information itself, not the JSON it is stored in (the bundle's own organization, its manifest and containment groups, is in the bundles drawer). The tree comes from `dyadicToTree` in `src/bundle/graph-tree.ts`, shared with `json-circles` and `json-mass`:

- The top is the bundle's title. Beneath it are the roots: the nodes no link points to, in the order the projection lists them.
- Under each node are the targets of its outgoing links, in the order the links appear, followed from source to target as the projection gives them. Each one shows the link's text on the way in, dimmer, before the node's label: the link's label (for example `Eli eats a berry → agarita berries`), else the role of the member it leads to (for example `speaker → Eli` under an `asks` hyperedge).
- The walk is depth-first, so a chain of links stays one branch (State chain's `S0 → S1 → … → S8`).
- A node is drawn in full the first time the walk meets it. Every later meeting is a leaf drawn as a ring with a dim italic label (its tooltip says it is shown in full elsewhere in this tree), so cycles end.
- Nodes no root reaches, inside a cycle for example, become further roots after the others, the one with the most outgoing links first.
- Every node of the projection appears at least once, and every link exactly once as a branch: the tree has one entry per link, one per root, and the top.

Nothing is folded until you fold it: a pane starts with no containment groups closed. Close or open groups for this pane in the bundles drawer; the tree redraws from the folded projection.

Pan with drag; zoom with the scroll wheel; drag a node to nudge it. Reset (⤢) fits again.

## Layouts

- `indented` (default): one row per entry, children below their parent, like an outline. Labels never overlap, however long the link text.
- `cluster`: d3's dendrogram, every leaf at the same depth.
- `tidy`: d3's tidy tree, each leaf at its own depth.

`direction` (L→R, R→L, T↓B, B↑T) applies to `cluster` and `tidy`; `indented` always reads top to bottom.

## First view

With `fitOnLoad` on, the tree is fitted to the pane when it is drawn. When fitting the whole tree would need a zoom below `fitMinScale`, the view starts at the top node instead, as large as lets the tree's depth fit across the pane (at most 1:1) and never smaller than `fitMinScale`, so the labels stay readable; drag to pan down the rest.

## Params

| Param | Default | What it does |
|---|---|---|
| `bundleId` | unset | Which bundle the pane reads. Unset follows the bundle bus default. |
| `closedEdges` | unset | Containment groups this pane has closed. Unset closes none. |
| `layout` | `"indented"` | `"indented"`, `"cluster"` or `"tidy"`. |
| `direction` | `"LR"` | `"LR"` \| `"RL"` \| `"TB"` \| `"BT"`, for cluster and tidy. |
| `spacingX` | `14` | Density along the perpendicular axis (smaller = tighter); row height when indented. |
| `spacingY` | `200` | Spread between depth levels of cluster and tidy. |
| `fontSize` | `11` | Label font size in px. |
| `nodeColor` | `#00e5ff` | Leaf-node fill, and the ring of a repeat. |
| `linkColor` | `#555555` | Branch stroke + inner node fill. |
| `nodeThreshold` | `10000` | Show the warning above this many tree entries (links + roots + 1). |
| `fitOnLoad` | `true` | Fit the tree to the pane when drawn. |
| `fitPadding` | `40` | Padding (px) around the fitted tree. |
| `fitMaxScale` | `1.5` | Largest zoom fit uses. |
| `fitMinScale` | `0.8` | Smallest zoom fit uses; below it the view starts at the top node (see First view). |

All params persist via `props.api.updateParameters`. The `showArrayIndices` and `explodePrimitives` params, and their `[N]` and `explode` toggles in the Controls `labels` tab, are gone: they only made sense for JSON keys. A saved layout that still holds them is read without them.

## Reading a bundle

```ts
import { dyadicToTree, useBundleView } from "../../bundle";

const { bundle, dyadic } = useBundleView(props.api, params, { component: "json-tree", title: "tree" });
const tree = bundle && dyadic ? dyadicToTree(dyadic, bundle.title) : null;
```

`useBundleView` returns the bundle named by `params.bundleId` (or the bundle bus default) and its dyadic projection with the pane's own closed groups (none unless chosen). If no bundle is loaded yet, the panel shows a placeholder.

## Dependencies

- `d3 ^7.9.0` — declared in the manifest's `npmDependencies`.
- `src/bundle/graph-tree.ts` — the tree builder, pure and tested (`graph-tree.test.ts`).

## Gotchas

- **Large graphs.** The SVG grows with the number of links. The perf gate fires above `nodeThreshold` tree entries, counted on the tree actually built.
- **Drag is visual only.** Dragging a node nudges its position on screen but doesn't relink edges or persist. Reset (⤢) restores the layout.
- **Popout windows.** The bundle bus is in-process (one JS heap), so this panel won't receive bundle updates if popped out into a separate Tauri window. Stay in the main window for now.

## Provenance

Adapted from [`halapenyoharry/json-visual-viewer`](https://github.com/halapenyoharry/json-visual-viewer) `src/components/TreeView.tsx` on 2026-05-19, where it drew the keys of a JSON document. On 2026-12-16 it began drawing the bundle's dyadic graph itself rather than the JSON the bundle is stored in, and gained the indented layout.
