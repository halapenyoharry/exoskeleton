# expressive-player

Continuous slide / theremin performance instrument panel (`id: "expressive-player"`, title `"player"`).

## Features

- **2D Pitch & Expression Surface**: X axis maps smoothly across `[minMidi, maxMidi]` with optional scale snapping (`free`, `chromatic`, `major`, `minor`, `pentatonic`, `dorian`, `blues`) and exponential `glide` (`0..1s`); Y axis maps to amplitude and timbre.
- **Multi-Touch & Computer Keyboard**: Tracks concurrent pointers (`touch-action: none` with pointer capture) and supports focused QWERTY play (`a w s e d f t g y h u j k o l p ;`, `z`/`x` octave shift). Automatically releases all active voices on tab hide, window blur, and unmount.
- **Live Oscilloscope**: Renders the active `hostAudio.getChannelAnalyser(audioChannel)` waveform right behind the playing surface, pausing its animation loop when hidden.
- **Destination Routing**:
  - `synth`: emits `/exoskeleton/player/voice` `[voiceId, gate, midiFloat, amplitude, timbre]` without double-triggering `rmix-BAE`'s fallback piano bridge.
  - `rmix-bae`: drives continuous gliding Web Audio voices directly into `hostAudio.getChannelInput(audioChannel)`.
  - `osc`: emits `/exoskeleton/piano/note-on` and `/exoskeleton/piano/note-off` with integer-MIDI deduplication alongside `/exoskeleton/player/voice`.
