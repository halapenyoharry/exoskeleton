# json-tree

Hierarchical D3 tree of one bundle, read from the bundle bus. The bundles drawer (`bundle-drawer`) loads the bundles; this panel becomes one tab of the viewer group along with `json-graph`, `json-cytoscape`, `json-graph3d`, `json-circles`, `json-mass`.

## What you see

- A `d3.tree` (tidy) or `d3.cluster` layout of the JSON's nested structure.
- Pan with drag; zoom with scroll wheel; drag individual nodes to nudge them.
- Reset (⤢) button restores the default centred view.

## Params

| Param | Default | What it does |
|---|---|---|
| `bundleId` | unset | Which bundle the pane reads. Unset follows the bundle bus default. |
| `layout` | `"cluster"` | `"cluster"` (equal-depth leaves) or `"tidy"` (compact). |
| `direction` | `"LR"` | `"LR"` \| `"RL"` \| `"TB"` \| `"BT"` |
| `spacingX` | `14` | Density along the perpendicular axis (smaller = tighter). |
| `spacingY` | `200` | Spread between depth levels (smaller = compressed depth). |
| `fontSize` | `11` | Label font size in px. |
| `nodeColor` | `#00e5ff` | Leaf-node fill. |
| `linkColor` | `#555555` | Link stroke + internal node fill. |
| `showArrayIndices` | `true` | Show `[N]` prefix on array items. |
| `explodePrimitives` | `false` | Separate `key: value` into `key` → `value` child node. |
| `nodeThreshold` | `10000` | Show warning above this many nodes. |

All params persist via `props.api.updateParameters`.

## Reading a bundle

```ts
import { useBundleView } from "../../bundle";

const { bundle, dyadic } = useBundleView(props.api, params, { component: "json-tree", title: "tree" });
```

`useBundleView` returns the bundle named by `params.bundleId` (or the bundle bus default) and its dyadic projection. If no bundle is loaded yet (the bundles drawer has none), the panel shows a placeholder.

## Dependencies

- `d3 ^7.9.0` — declared in the manifest's `npmDependencies`.
- `_shared/json-utils/jsonToHierarchy.ts` — must be copied to `src/data/json-utils/` in the fork during install (see [_shared/json-utils/README.md](../_shared/json-utils/README.md)).

## Gotchas

- **Large documents.** The d3 hierarchy + SVG rendering scales linearly but rendering 10k+ nodes is sluggish. The perf gate fires above `nodeThreshold`.
- **Drag is visual only.** Dragging a node nudges its position on screen but doesn't relink edges or persist. Reset (⤢) restores the layout.
- **Popout windows.** The bundle bus is in-process (one JS heap), so this panel won't receive bundle updates if popped out into a separate Tauri window. Stay in the main window for now.

## Provenance

Adapted from [`halapenyoharry/json-visual-viewer`](https://github.com/halapenyoharry/json-visual-viewer) `src/components/TreeView.tsx` on 2026-05-19. D3 rendering preserved verbatim; store reads replaced with params + a bundle bus subscription.
