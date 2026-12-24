# rmix-BAE Panel (`rmix-bae`)

Hosts [`rmix-brane-audio-environment`](https://github.com/halapenyoharry/rmix-brane-audio-environment) directly inside an Exoskeleton Dockview panel — no `iframe` or `webview` intermediary.

## Architecture

- **One brane per panel instance**: Each `rmix-bae` tab mounts its own `BraneHandle` via `mount(element, options)` with isolated mesh, physics state, floating tile chrome, and persisted Dockview parameters (`RmixBaeParams`).
- **Shared Web Audio context & stereo input bus**: Uses [`src/audio/host-audio.ts`](../../audio/host-audio.ts) (`ensureHostAudioContext()`, `getHostBraneInput(audioChannel)`), so in-page audio producers (such as `wheelz` or OSC-driven instruments) feed the brane's stereo analysers directly. Disposing a panel uses targeted `input.disconnect(adapter)` and never closes the shared `AudioContext`.
- **OSCQuery control surface**: Publishes all `BRANE_CONTROLS` (membrane physics, mesh palette/coupling/boundary, ball placement, camera presets/moves, synth patch, take transport, and floating chrome visibility) under `/exo/panel/<panel-id>/...` via [`src/osc/described.ts`](../../osc/described.ts). Also listens to broadcast `/brane/...` addresses and `/exoskeleton/piano/note-on` / `note-off`.
- **Hidden-tab pause & WebGL teardown**: Calls `handle.setRunning(false)` whenever the Dockview tab or browser tab is hidden, and `handle.dispose()` on unmount to release geometries, materials, DOM listeners, and the WebGL context.
- **Collector audio outputs**: Intentionally left off per Harold's 2026-12-22 direction.
