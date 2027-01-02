# Exoskeleton: notes for AI coding agents

Public, project-only guidance for agents (and the people running them) who work in this repository. Maintainers may keep a private `AGENTS.md` beside this file; git ignores it.

## What this is

A web-first workspace built on Dockview 8 and React 19: one window of docked panels for canonical TopoThink `src-bundle` documents with many synchronized projections, a procedural image generator, a modular Music & Sound Suite, and a webview for local HTTP services. The core workspace chassis is also exported cleanly as `exoskeleton/shell` (`src/shell/`) so separate apps can reuse the UI without pulling in heavy domain panels. A Tauri 2 desktop shell exists but is not tested for the current version; don't use it to verify changes.

## Stack

- React 19 + TypeScript, built with Vite 7
- Dockview 8 for panels, groups, tabs, edge groups, and nested-Dockview per-panel controls
- Canonical `src-bundle` bus (`src/bundle/`) + in-process OSC / OSCQuery bus (`src/osc/`)
- CodeMirror 6, D3, Cytoscape.js, Three.js, cosmos.gl (GPU graph), Rapier 2D (WASM), Web Audio
- Tauri 2 shell with `@xterm/xterm` + a PTY plugin for the terminal (desktop only)

## Run and check

```
npm install
npm run dev          # http://localhost:3805, bound to all interfaces
npm run format       # Biome format
npm run check        # Biome lint + format check
npx tsc --noEmit     # Type check
npm test             # node:test over src/**/*.test.ts
npm run build        # tsc && vite build && check:dist-media
npm run smoke        # headless Chrome (playwright-core) desktop + iPhone 15 suites
```

The dev server uses a fixed port (`strictPort`). If 3805 is taken, start a second server with `npx vite --port <free port> --strictPort`. Pass `PORT=<port> npm run smoke` when testing against another port.

Verify UI changes in a real browser, including an iPhone-sized viewport (about 393px wide). Never launch the Tauri desktop app for verification.

## How the app is put together

- **Reusable shell (`src/shell/`, exported as `exoskeleton/shell`)**: `ExoskeletonShell` owns the Dockview 8 grid, left/bottom edge groups, colored tabs, hover tooltips, right-click / touch long-press tab context menu, nested-Dockview control panels, schema-v8 workspaces, `.exo.json` export/import, phone Deck mode, Settings (`Readable` + `JSON`), and Menu. Keep `src/shell/` free of domain panel imports, sample fixtures, and heavy engine dependencies (`src/shell/shell.test.ts` enforces this via AST walk).
- **Layout engine (`src/persistence/layout-engine.ts`) & registry (`src/persistence/default-layout.ts`)**: `panelRegistry` feeds the menu, `+` blank-tab picker, Watermark, and `Everything` preset. Deprecated panels keep `deprecated: true` so older saved layouts still restore while pickers hide them.
- **Panels** live in `src/panels/<id>/`, each with a manifest (`PanelManifest`, [src/panel-manifest.ts](src/panel-manifest.ts)) and a short README.
- **Dependency-free metadata (`src/panel-meta.ts`)**: Holds tab titles and hover descriptions for every panel key without any `import` statements (enforced by `src/panel-meta.test.ts`) so lazy loading in `App.tsx` stays intact.
- **Nested-Dockview control panels (`src/chrome/panes/`)**: Declared as `PanelPane[]` in `src/chrome/panes/<id>.panes.ts`, imported in [src/chrome/panes/index.ts](src/chrome/panes/index.ts), and rendered inside each panel by [src/PanelPanes.tsx](src/PanelPanes.tsx). Shown by default; clicking or tapping the active outer tab hides or restores them.
- **Canonical bundle bus (`src/bundle/`)**: The left-edge `bundle-drawer` holds loaded `.src-bundle` folders, graph `.json` drops/pastes, and plain-folder structure bundles behind a **Bundles | Signals** switch. Viewers mark `bundleView: true` in `panelRegistry` and subscribe through `useBundleView(props.api, bundleId)` (kept in sync by `src/bundle/bundle-view-registry.test.ts`).
- **Selection, focus, audio, and OSCQuery**: Cross-panel coordination travels on `src/osc/channels/` (`broadcastNodeSelection`, `broadcastNodeFocus`, `/exo/describe`, `/exo/panel/<id>/...`). Audio panels publish to `hostAudio` and register live descriptors in `src/audio/signal-registry.ts`.

### Adding a panel

1. Create a folder `src/panels/<id>/` with the component, CSS, `manifest.ts`, and `README.md`.
2. Load heavy panels lazily: in [src/App.tsx](src/App.tsx), add a `lazy(() => import(...))` and wrap it with `lazyPanel(...)` inside the top-level `components` map.
3. Add a `panelRegistry` entry in [src/persistence/default-layout.ts](src/persistence/default-layout.ts) (setting `bundleView: true` if it reads from the bundle bus via `useBundleView`). Don't bump `CURRENT_VERSION` for a panel that is not auto-added.
4. Add its metadata to [src/panel-meta.ts](src/panel-meta.ts) (no imports allowed).
5. Give the tab an accent and a glyph: `accents` and `glyphs` in [src/ColoredTab.tsx](src/ColoredTab.tsx), and `--accent-<id>` in [src/App.css](src/App.css).
6. Optionally add a panes file in `src/chrome/panes/<id>.panes.ts`, imported in [src/chrome/panes/index.ts](src/chrome/panes/index.ts).
7. Pin new npm dependencies to exact versions, and list them in the manifest's `npmDependencies`.

### Using `exoskeleton/shell` in another project

Install `github:halapenyoharry/exoskeleton`, import `dockview-react/dist/styles/dockview.css` and `exoskeleton/shell.css`, and mount `<ExoskeletonShell panels={...} presets={...} storageKey="..." />` from `exoskeleton/shell`. Pass `documentTab={null}` and `statusBarComponent={null}` if your app doesn't use the bundle drawer or status bar. See [src/shell/MinimalShellDemo.tsx](src/shell/MinimalShellDemo.tsx) (`/?exoShellDemo=minimal`) for a complete working example.

## Conventions

- **Add beside, don't replace.** A new way of seeing something becomes a new panel or option next to the existing ones. Don't silently change defaults or remove a view.
- **No runtime calls to third-party hosts.** Bundle fonts, icons, and other assets with the build instead of loading them from a CDN.
- **No licensed media in `dist/`.** `npm run build` runs `check:dist-media` to keep the public build clean.
- **GPU-heavy panels** pause and stop their render loop while their tab is hidden, and release their WebGL context on unmount.
- **Keep the invariants** listed in [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/ship-plan.md](docs/ship-plan.md); each fixes a real bug.
- **Use Dockview's own vocabulary** (panel, group, tab, edge group, sash, header actions). When something has no name there, describe it plainly and ask a maintainer before inventing one.
- **Ask a maintainer before** changing the Dockview composition in `ExoskeletonShell.tsx` / `App.tsx`, renaming files, adding UI that is not Dockview, or adding new backend technology.
- **Note on `docs/SESSIONS.md`**: `docs/SESSIONS.md` is the historical public log up through 2026-11-10 and is no longer appended to.

## Where to read first

1. [README.md](README.md) (including `# Forking Exoskeleton` and `Using Exoskeleton as a shell in a new project`)
2. [docs/AGENTS-FAQ.md](docs/AGENTS-FAQ.md): recurring design questions, answered in test-case shape.
3. [docs/panel-capability-map.md](docs/panel-capability-map.md): what each panel needs from its host.

## Licenses

Exoskeleton is AGPL-3.0-or-later. Third-party panels keep their own licenses (for example, cosmos.gl is MIT).
