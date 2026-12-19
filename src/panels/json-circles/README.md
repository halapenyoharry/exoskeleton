# json-circles

The dyadic graph of one bundle as zoomable nested circles, read from the bundle bus. Click any circle to zoom in; click the background to zoom out; scroll/drag to pan-zoom freely.

## What you see

Bostock's circle packing (D3 `pack` layout) of the same tree the tree pane draws, from `dyadicToTree` in `src/bundle/graph-tree.ts`:

- The outer circle is the bundle; inside it are the roots, the nodes no link points to.
- Inside each node are the targets of its outgoing links, in the order the links appear. Each circle's label is the link's text, then the node's label: `speaker → Eli`, `contained → S0`, `Eli eats a berry → agarita berries`.
- A node is drawn in full the first time the walk meets it; every later meeting is a faint circle with a dashed edge and an italic label (its tooltip says it is shown in full elsewhere), and goes no further, so cycles end.
- Every node of the projection appears at least once.

Every leaf weighs the same, and siblings stay in the order their links appear (they are not sorted by size). Inner circles are coloured by depth (gradient `internalGradientStart` → `internalGradientEnd`); leaves use `leafFill`. Hover highlights; click zooms.

Nothing is folded until you fold it: close or open containment groups for this pane in the bundles drawer.

## Params

| Param | Default | What it does |
|---|---|---|
| `bundleId` | unset | Which bundle the pane reads. Unset follows the bundle bus default. |
| `closedEdges` | unset | Containment groups this pane has closed. Unset closes none. |
| `padding` | `3` | Pixel padding between sibling circles. |
| `leafFontSize` | `16` | Base font size for leaf labels (auto-fit shrinks them). |
| `internalGradientStart` | `#0f1447` | Color of the root container. |
| `internalGradientEnd` | `#00e5ff` | Color of the deepest internal nodes. |
| `leafFill` | `#131940` | Leaf-node fill. |
| `panZoomMin` | `0.25` | Minimum scroll-zoom scale. |
| `panZoomMax` | `12` | Maximum scroll-zoom scale. |
| `nodeThreshold` | `5000` | Show the perf warning above this many tree entries (links + roots + 1). |

All params persist via `props.api.updateParameters`. The `showArrayIndices` and `explodePrimitives` params, and the `[N]` toggle in the Controls `labels` tab, are gone: they only made sense for JSON keys.

## Default layout

This panel defaults to `direction: "within", reference: "json-tree"` — it appears as a tab in the same dockview group as the other viewers. Switch tabs to compare the same graph under different drawings.

## Dependencies

- `d3 ^7.9.0`
- `src/bundle/graph-tree.ts` — the tree builder shared with json-tree and json-mass.

## Provenance

Ported from [`json-visual-viewer`](https://github.com/halapenyoharry/json-visual-viewer) `src/components/CirclesView.tsx` on 2026-05-19, where it packed the keys of a JSON document. Bostock's click-to-zoom layered with `d3.zoom` for free pan/zoom on top. On 2026-12-16 it began drawing the bundle's dyadic graph itself.
