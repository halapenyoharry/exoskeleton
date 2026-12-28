# instrument

Free SoundFont instrument and local audio sample loader panel (`id: "instrument"`, title `"instrument"`).

## Features

- **Lazy WebAudioFont SoundFont Presets**: loads multi-zone SoundFont `.js` instruments (`Grand Piano`, `Warm Electric Piano`, `Stage Electric Piano`, `Acoustic Steel Guitar`, `Concert Flute`) lazily via Vite `?raw` imports so zero raw audio files enter `dist/`.
- **Local Audio Sample Loader**: drop or file-pick `.wav`, `.mp3`, `.ogg`, `.flac`, or `.m4a` audio files and play them chromatically across MIDI notes around a selectable root note (`C2`–`C6`, MIDI `36..84`) with optional sustain loop. Only lightweight metadata (`presetId`, `sampleName`, `rootMidi`, `sampleLoop`) is persisted in Dockview panel params; raw audio bytes are never serialized.
- **Dynamic Descriptor-Driven Surface**: generates plain-word sliders (`Attack`, `Release`, `Brightness`, `Detune`, `Space`, `Volume` — normalized `0..1`) and conditional sample controls (`Root note`, `Sustain loop`) from `InstrumentDescriptor`, plus nested Dockview panes (`Tone & Envelope`, `Space & Tuning`, `Routing`).
- **Host Audio Integration**: retains `hostAudio.retainSynthConsumer()` while mounted so `rmix-BAE` and `scope` yield fallback sine oscillators, and routes stereo audio into `hostAudio.getChannelInput(audioChannel)` plus optional speaker `monitor`.

## OSC Interface

- Listens on `/exoskeleton/piano/note-on`, `/exoskeleton/piano/note-off`, `/exoskeleton/player/voice`, `/exo/panel/<id>/note-on`, `/exo/panel/<id>/note-off`, `/exo/panel/<id>/all-notes-off`, `/exo/panel/<id>/voice`, `/exo/panel/<id>/macro/<name>`, and `/exo/panel/<id>/preset`.
- Publishes OSCQuery descriptions merged across `host` (`Tone & Envelope`, `Space & Tuning`, `Routing`) and `panel` (`macro/*`, `preset`, `all-notes-off`) parts.
