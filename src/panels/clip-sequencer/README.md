# clip-sequencer

Live-Loops / Session-view quantized clip grid for Exoskeleton.

## Features

- **Scene & Clip Matrix**: 5 starter tracks (`Synth Lead`, `Synth Bass`, `Brane Rhythm`, `OSC Arp`, `Instrument Keys`) across 4 scenes (`Intro`, `Groove`, `Lift`, `Break`) with factory starter patterns ready to launch immediately.
- **24 PPQ Tempo Clock Sync & Watchdog**: Subscribes to `/exoskeleton/clock/tick` (advancing one 16th-note step every 6 ticks) and `/exoskeleton/clock/beat` (launching/stopping queued clips on the configured `beat` or `bar` boundary). Automatically gates step notes (80% step interval) and releases all active notes cleanly if clock ticks stop arriving.
- **Per-Panel & Category Destination Routing**:
  - Category targets (`synth`, `instrument`, `rmix-bae`, `osc`): `instrument` routes directly to mounted `instrument` panels via `/exo/panel/<id>/note-{on,off}` (or `/exo/panel/instrument/note-{on,off}` fallback) without double-triggering `synth`; `rmix-bae` drives `hostAudio.noteOn`/`noteOff` directly.
  - Per-panel targets (`panel:<id>`): discovered dynamically from mounted sound-maker panels (`synth`, `instrument`, `rmix-bae`) via `src/audio/signal-registry.ts`, and preserved verbatim across workspace save/restore even before the target panel mounts.
- **Live Quantized Record / Overdub**:
  - Arm `Record` in the step editor to capture a take snapshot (`Undo take` scoped strictly to the armed `{ trackId, sceneIndex }` clip) and overdub polyphonic notes into the clip without erasing unrelated steps.
  - Listens to `/exoskeleton/player/voice` (edge-triggered on rising `gate` per `voiceId`), `/exoskeleton/piano/note-on`, and focused QWERTY piano keys (`z..m` and `a..;`), previewing on the track's target.
  - Quantizes to the nearest 16th-note step while `tempo-clock` is running (falling back to global clock `tickCount` when the armed track is idle), or writes and advances `selectedStepIdx` in step-input mode when stopped.
- **Inline Step Pattern Editor**: Toggle 8 or 16 steps, shift individual step pitches, seed starter patterns, or clear clips; all patterns and R3 transport settings (`quantize`, `stepsPerBar`, `followClock`) persist in Dockview panel `params`.
