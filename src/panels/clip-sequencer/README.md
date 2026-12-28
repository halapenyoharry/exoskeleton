# clip-sequencer

Live-Loops / Session-view quantized clip grid for Exoskeleton.

## Features

- **Scene & Clip Matrix**: 4 tracks (`Synth Lead`, `Synth Bass`, `Brane Rhythm`, `OSC Arp`) across 4 scenes (`Intro`, `Groove`, `Lift`, `Break`) with factory starter patterns ready to launch immediately.
- **24 PPQ Tempo Clock Sync & Watchdog**: Subscribes to `/exoskeleton/clock/tick` (advancing one 16th-note step every 6 ticks) and `/exoskeleton/clock/beat` (launching/stopping queued clips on the configured `beat` or `bar` boundary). Automatically gates step notes (80% step interval) and releases all active notes cleanly if clock ticks stop arriving.
- **Destination Routing**:
  - `synth` tracks emit `/exoskeleton/piano/note-on`/`note-off` when a `synth` panel is mounted (where `rmix-bae` yields), or `/exo/panel/synth/note-on`/`note-off` otherwise.
  - `rmix-bae` tracks drive `hostAudio.noteOn` / `hostAudio.noteOff` directly on the track channel without triggering `/exoskeleton/piano/note-on`.
  - `osc` tracks broadcast `/exoskeleton/piano/note-on` + `/exoskeleton/piano/note-off`.
- **Inline Step Pattern Editor**: Toggle 8 or 16 steps, shift individual step pitches, seed starter patterns, or clear clips; all patterns and R3 transport settings (`quantize`, `stepsPerBar`, `followClock`) persist in Dockview panel `params`.
