# json-mass

The dyadic graph of one bundle as nested circles, like `json-circles`, with each leaf weighed by its node's **mass** rather than counted evenly.

## What you see

The same tree the tree and circles panes draw, from `dyadicToTree` in `src/bundle/graph-tree.ts`: the roots (nodes no link points to) inside the bundle's circle, each node's link targets inside it in the order the links appear, each label the link's text then the node's label (`speaker → Eli`). A node met a second time is a faint circle with a dashed edge and an italic label, and goes no further. Siblings keep their link order; they are not sorted by size.

## How a node is weighed

- A leaf weighs its node's `mass` attribute when the node carries a positive number there (the field this panel has always read, for example from project-mass-scanner).
- Otherwise it weighs `defaultLeafMass` (1), so a graph whose nodes carry no mass, like the shipped samples, packs evenly and looks like `json-circles`.
- A repeat weighs the same as its node.
- A node with children is the circle around them; its own mass, if any, does not add to it.
- A node's `substrate` attribute (`"text"`, `"image"`) colours its circle; other circles take the depth gradient.

Each circle's tooltip gives the label, the summed mass and the substrate.

Nothing is folded until you fold it: close or open containment groups for this pane in the bundles drawer.

## Params

| Param | Default | What it does |
|---|---|---|
| `bundleId` | unset | Which bundle the pane reads. Unset follows the bundle bus default. |
| `closedEdges` | unset | Containment groups this pane has closed. Unset closes none. |
| `padding` | `3` | Pixel padding between sibling circles. |
| `leafFontSize` | `16` | Base font size for leaf labels. |
| `textSubstrateColor` | `#0f1447` | Fill for nodes with `substrate: "text"`. |
| `imageSubstrateColor` | `#ff6b9d` | Fill for nodes with `substrate: "image"`. |
| `internalGradientStart` | `#0f1447` | Container fill at root depth. |
| `internalGradientEnd` | `#00e5ff` | Container fill at deepest depth. |
| `defaultLeafMass` | `1` | Weight of a leaf whose node has no `mass`. |
| `panZoomMin` | `0.25` | Minimum scroll-zoom scale. |
| `panZoomMax` | `12` | Maximum scroll-zoom scale. |
| `nodeThreshold` | `5000` | Show the perf warning above this many tree entries (links + roots + 1). |

The JSON shapes this panel used to look for (`{ tree: … }`, `{ name, children }`) are no longer read: a pane reads a bundle, and draws its graph.

## Native SVG tooltip

Each circle gets a `<title>` element with its label, computed mass and substrate. Browsers render these as native tooltips on hover.

## Dependencies

- `d3 ^7.9.0`
- `src/bundle/graph-tree.ts` — the tree builder shared with json-tree and json-circles.

## Provenance

Ported from [`json-visual-viewer`](https://github.com/halapenyoharry/json-visual-viewer) `src/components/MassCirclesView.tsx` on 2026-05-19. On 2026-12-16 it began drawing the bundle's dyadic graph itself.
