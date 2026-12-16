# bundle-drawer

A panel in the left edge group. It shows every bundle loaded on the bundle
bus and the panes wired to each, and lets you look inside one bundle.

## Top view

- **Open folder…** opens a `.src-bundle` folder, a `.topothink` library, or a
  folder holding one.
- **Load sample…** loads one of the built-in sample bundles.
- **Drop or paste**: drop one or more `.json` files on the drawer, or click
  the drawer and paste JSON text. A canonical hypergraph (nodes, edges,
  incidences) is taken as it is; a dyadic projection (nodes, links) goes
  through `dyadicToCanonical`. Each becomes an in-memory `bundle` with an id
  that starts `added-` and never collides with a loaded one. Anything else
  leaves the bus alone and the status line says what was wrong. The parsing
  is in `src/bundle/from-json.ts`.
- One card per loaded bundle: its title, a kind badge (`bundle`,
  `structure-only` or `library`) and its counts of nodes, edges, incidences
  and, for a library, shards. Click the title to drill down.
- Under each card, its panes. Each pane has a `<select>` to wire it to another
  loaded bundle and a **Focus** button that brings that pane to the front.
- **New view…** opens a new viewer panel, of the chosen kind, wired to that
  bundle and independent of every other panel.
- Panes whose bundle is not loaded are listed under **Panes on no loaded
  bundle**.

## Drill-down

- **← All bundles** goes back.
- **Manifest**: title, author, year, kind, rights, version, where the content
  is held (in the bundle or beside it), and the counts.
- **Locked files**, each with its lock note verbatim (`locked, no note` when
  the manifest says only `true`), then any files listed as open.
- **Projections**, each marked `derived` (made by a program, safe to remake)
  or `versioned` (hand-edited, kept).
- **Containment groups**, grouped by predicate with member counts. For each
  group, one toggle per connected pane shows whether that pane draws the group
  closed (as one node) or open (its members), and flips it.
- **Export** downloads the bundle; **Remove** takes it off the bus (files on
  disk are untouched).

## How it is wired

The panel holds no bundle state. It reads everything through a
`BundleDrawerDriver` (see `types.ts`) taken from `BundleDrawerContext`
(`context.ts`, also exported from `BundleDrawerPanel.tsx`). Until something
provides a driver, it says "No bundle bus connected."

`drawer-model.ts` turns the driver's data into what the two views show; it is
pure and tested in `drawer-model.test.ts`.

`types.ts` carries local copies of the bundle shapes (`LoadedBundle`,
`BundleManifest`, `ContainmentGroup`, `PaneBinding` and what they use),
structurally identical to `src/bundle/types.ts`, so this folder builds before
that one exists. At integration those copies give way to imports from
`src/bundle/types.ts`.

The labels on screen are working names.
