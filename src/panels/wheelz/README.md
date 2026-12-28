# audio player

Exoskeleton-native simple audio player panel (`id: "wheelz"`, `component: "wheelz"`, visible title: `"audio player"`, companion: `rmix-bae`) that drives `rmix-BAE`'s 2D wave-equation membrane over the shared host Web Audio bus (`ensureHostAudioContext` + `getHostBraneInput`) and OSCQuery (`/exo/panel/<id>/*`).

## Controls & Layout

- **Transport & Seek**: `Prev`, `Play`/`Pause`, `Next`, `Loop` toggle, scrubbable timeline with elapsed and `-remaining` readouts, and a live `hostAudio` waveform visualizer strip (paused when tab or document is hidden).
- **Tracks & Chapters**: scrollable track list for built-in harmonic test tones, picked or drag-and-dropped local audio files (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`), and items/chapters from the local `:2002` audio server when online.
- **Nested Dockview Controls**: toggled by clicking the active outer tab — exposes `volume` (`0..1`), `monitor` (`on`/`off`), `audioChannel` (`main`/`aux`/`voice`), `braneDrive` (`0..2`), and `loop` (`on`/`off`).

## Audio Sources

- **Local audio server (`:2002`)**: probed on demand via `Reconnect` (and automatically in Vite dev mode) through `/__wheelz/__status` and `/__wheelz/api/...` so desktop LAN and phone browsers load metadata and audio streams same-origin.
- **Built-in Web Audio & local files**: plays built-in harmonic tones or dropped/picked local audio files through the same `braneSendGain -> getHostBraneInput(audioChannel)` and `monitorGain -> destination` bus even when `:2002` is offline.
