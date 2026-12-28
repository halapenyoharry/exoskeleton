# synth

Pure Web Audio polyphonic synthesizer panel (`id: "synth"`, title `"synth"`).

## Signal Chain & Features

- **Oscillators (`osc`)**: up to 8 polyphonic voices + glide (`0..1s`), dual oscillators with continuous harmonic waveform `morph` (`0..1` sine → triangle → sawtooth → square), `osc2Semi`, `osc2Detune`, stereo `unison`, `oscMix`, `fmAmount`, `ringAmount`, and white `noise`.
- **Filter & Envelopes (`filter`)**: `WaveShaperNode` soft `drive`, resonant multimode `BiquadFilterNode` (`lowpass`, `bandpass`, `highpass`, `notch`) with dedicated Filter ADSR, plus Amp ADSR.
- **Mod & FX (`mod`)**: LFO routable to `pitch`, `filter`, or `morph`; stereo feedback Delay + synthetic impulse Reverb.
- **Host Audio Integration**: outputs to `hostAudio.getChannelInput(audioChannel)` (feeding `rmix-BAE` and `scope`) and optional speaker `monitor`. Retains `hostAudio.retainSynthConsumer()` while mounted so `rmix-BAE` and `scope` yield their fallback sine synthesizers without double-triggering.
- **Up-front View & R3 Panels**: preset selector (`Warm Brass`, `Glass Bell`, `Acid Bass`, `Sub Pad`, `Ring Pluck`, `Trombone Lead`), 6 plain-word macro sliders (`Tone`, `Brightness`, `Motion`, `Space`, `Drive`, `Volume`), quick audition Trigger/All off buttons, and live voice/level indicator. Deeper parameters live in the R3 control panels `Oscillators`, `Filter & Env`, and `Mod & FX`.

## OSC Interface

- Listens on `/exoskeleton/piano/note-on`, `/exoskeleton/piano/note-off`, `/exoskeleton/player/voice`, `/exo/panel/<id>/note-on`, `/exo/panel/<id>/note-off`, `/exo/panel/<id>/all-notes-off`, `/exo/panel/<id>/voice`, `/exo/panel/<id>/macro/<name>`, and `/exo/panel/<id>/preset`.
- Publishes OSCQuery descriptions merged across `host` (`osc`, `filter`, `mod`) and `panel` (`macro/*`, `preset`, `all-notes-off`) parts.
