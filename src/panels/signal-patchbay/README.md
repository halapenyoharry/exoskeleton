# signal-patchbay

Live modular audio and signal routing patch bay (`id: "signal-patchbay"`, title `"signals"`).

## Overview

`SignalPatchbayView` reads the live Sound Suite graph from `src/audio/signal-registry.ts` (synced from both `DockviewApi` panel presence and mounted React sound panels) and renders four live-editable sections:

1. **Players & Clocks**: `tempo-clock` BPM and play/stop status, `piano` global OSC address, `expressive-player` destination (`synth` | `rmix-bae` | `osc`) and `audioChannel`, and `clip-sequencer` per-track destination routing across live panel instances and category targets.
2. **Sound Makers**: `synth`, `instrument`, and `wheelz` ("audio player") panels with live `audioChannel` (`main` | `aux` | `voice`) selection and `monitor` toggles.
3. **Audio Buses & Nodes**: `main`, `aux`, and `voice` bus topology showing feeding Sound Makers and listening `rmix-bae` / `scope` panels, with live `audioChannel` rewiring for each listener.
4. **Brane Modulations**: per `rmix-bae` panel, active `modRoutes` connecting membrane `energy` or `peak` outputs to any live `synth` or `instrument` macro parameter with depth (`-1..1`), base (`0..1`), enable/mute toggle, and `Unplug` / `+ Add modulation route` actions.

The lightweight `SignalPatchbayView` component is also embedded inside `BundleDrawerPanel` under the `Bundles | Signals` switch (defaulting to `Bundles`), without pulling heavy panel modules into the main bundle.
