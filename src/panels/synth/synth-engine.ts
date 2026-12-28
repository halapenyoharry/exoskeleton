// Pure Web Audio synthesizer engine for Exoskeleton.
// Outputs stereo audio into the shared hostAudio channel input and optional
// local speaker monitor, and never closes the shared AudioContext.

import {
  ensureHostAudioContext,
  getHostBraneInput,
  midiToFrequency,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../audio/host-audio.ts";
import { DEFAULT_SYNTH_PATCH, normalizeSynthPatch, type SynthPatch } from "./synth-presets.ts";

export interface SynthBiquadFilterLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly detune: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface SynthWaveShaperLike extends AudioNodeLike {
  curve: Float32Array | null;
  oversample: OverSampleType;
}

export interface SynthDelayLike extends AudioNodeLike {
  readonly delayTime: AudioParamLike;
}

export interface SynthConvolverLike extends AudioNodeLike {
  buffer: AudioBuffer | null;
}

export interface SynthBufferSourceLike extends AudioNodeLike {
  buffer: AudioBuffer | null;
  loop: boolean;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface SynthAudioContextLike extends AudioContextLike {
  createBiquadFilter?(): SynthBiquadFilterLike;
  createWaveShaper?(): SynthWaveShaperLike;
  createDelay?(maxDelayTime?: number): SynthDelayLike;
  createConvolver?(): SynthConvolverLike;
  createBuffer?(numberOfChannels: number, length: number, sampleRate: number): AudioBuffer;
  createBufferSource?(): SynthBufferSourceLike;
  createPeriodicWave?(real: Float32Array, imag: Float32Array): PeriodicWave;
}

export interface SynthEngineDeps {
  ensureContext?: () => SynthAudioContextLike | undefined;
  getChannelInput?: (channel?: string) => GainNodeLike | null;
}

export interface EffectiveSynthParams {
  morph: number;
  oscMix: number;
  cutoff: number;
  lfoDepth: number;
  unison: number;
  delayMix: number;
  reverbMix: number;
}

export const MAX_SYNTH_VOICES = 8;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function clampRange(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function setParamSmooth(param: AudioParamLike | undefined, value: number, now: number, tc = 0.015) {
  if (!param || !Number.isFinite(value)) return;
  if (typeof param.setTargetAtTime === "function") {
    param.setTargetAtTime(value, now, Math.max(0.002, tc));
  } else {
    param.setValueAtTime(value, now);
  }
}

export function computeEffectiveParams(patch: SynthPatch): EffectiveSynthParams {
  const morph = clamp01(patch.morph + (patch.tone - 0.5) * 0.7);
  const oscMix = clamp01(patch.oscMix + (patch.tone - 0.5) * 0.25);
  const cutoff = clampRange(patch.cutoff * 2 ** ((patch.brightness - 0.5) * 4), 40, 18000);
  const lfoDepth = clamp01(patch.lfoDepth + (patch.motion - 0.5) * 0.8);
  const unison = clamp01(patch.unison + (patch.motion - 0.5) * 0.4);
  const spaceScale = patch.space * 2;
  const delayMix = clamp01(patch.delayMix * spaceScale);
  const reverbMix = clamp01(
    patch.reverbMix * spaceScale +
      (patch.reverbMix === 0 ? Math.max(0, patch.space - 0.5) * 0.3 : 0),
  );
  return { morph, oscMix, cutoff, lfoDepth, unison, delayMix, reverbMix };
}

function buildMorphWave(ctx: SynthAudioContextLike, morph: number): PeriodicWave | null {
  if (typeof ctx.createPeriodicWave !== "function") return null;
  const harmonics = 24;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  const m = clamp01(morph);

  for (let k = 1; k <= harmonics; k++) {
    const sine = k === 1 ? 1 : 0;
    const tri = k % 2 === 1 ? (8 / (Math.PI * Math.PI * k * k)) * (-1) ** ((k - 1) / 2) : 0;
    const saw = (2 / (Math.PI * k)) * (-1) ** (k + 1);
    const sqr = k % 2 === 1 ? 4 / (Math.PI * k) : 0;

    if (m <= 1 / 3) {
      const t = m * 3;
      imag[k] = sine + (tri - sine) * t;
    } else if (m <= 2 / 3) {
      const t = (m - 1 / 3) * 3;
      imag[k] = tri + (saw - tri) * t;
    } else {
      const t = (m - 2 / 3) * 3;
      imag[k] = saw + (sqr - saw) * t;
    }
  }
  return ctx.createPeriodicWave(real, imag);
}

function makeDriveCurve(drive: number): Float32Array {
  const samples = 256;
  const curve = new Float32Array(samples);
  const d = clamp01(drive);
  const k = 1 + d * 18;
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = d <= 0.001 ? x : Math.tanh(x * k) / norm;
  }
  return curve;
}

function makeImpulseBuffer(ctx: SynthAudioContextLike, decaySec: number): AudioBuffer | null {
  if (typeof ctx.createBuffer !== "function") return null;
  const sr = ctx.sampleRate && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
  const length = Math.max(256, Math.round(sr * clampRange(decaySec, 0.2, 4.5)));
  const buffer = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const env = (1 - i / length) ** 2.6;
      const white = Math.random() * 2 - 1;
      lp = lp * 0.55 + white * 0.45;
      data[i] = lp * env * 0.65;
    }
  }
  return buffer;
}

function makeNoiseBuffer(ctx: SynthAudioContextLike): AudioBuffer | null {
  if (typeof ctx.createBuffer !== "function") return null;
  const sr = ctx.sampleRate && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
  const length = Math.max(1024, Math.round(sr * 1.5));
  const buffer = ctx.createBuffer(1, length, sr);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

interface ActiveVoice {
  key: string;
  midiFloat: number;
  velocityScale: number;
  amplitude: number;
  timbre: number;
  releasing: boolean;
  createdAt: number;
  osc1: OscillatorNodeLike;
  osc1b: OscillatorNodeLike | null;
  osc2: OscillatorNodeLike;
  osc1Gain: GainNodeLike;
  osc1bGain: GainNodeLike | null;
  osc2Gain: GainNodeLike;
  fmGain: GainNodeLike;
  ringGain: GainNodeLike;
  ringDepthGain: GainNodeLike;
  noiseGain: GainNodeLike | null;
  filter: SynthBiquadFilterLike | null;
  exprGain: GainNodeLike;
  ampGain: GainNodeLike;
  lfoPitchGain: GainNodeLike | null;
  lfoFilterGain: GainNodeLike | null;
  releaseTimer?: ReturnType<typeof setTimeout>;
}

export interface SynthEngine {
  updatePatch(next: Partial<SynthPatch>): void;
  getPatch(): SynthPatch;
  noteOn(midi: number, velocity?: number): void;
  noteOff(midi: number): void;
  setVoice(
    voiceId: number,
    gate: boolean,
    midiFloat: number,
    amplitude: number,
    timbre: number,
  ): void;
  allNotesOff(immediate?: boolean): void;
  getActiveVoiceCount(): number;
  dispose(): void;
}

export function createSynthEngine(
  initialPatch: Partial<SynthPatch> = DEFAULT_SYNTH_PATCH,
  deps: SynthEngineDeps = {},
): SynthEngine {
  const ensureCtx =
    deps.ensureContext ?? (() => ensureHostAudioContext() as SynthAudioContextLike | undefined);
  const getBusInput = deps.getChannelInput ?? ((ch?: string) => getHostBraneInput(ch));

  let patch = normalizeSynthPatch(initialPatch);
  let ctx: SynthAudioContextLike | null = null;
  let disposed = false;

  // Shared engine graph nodes
  let voiceSumGain: GainNodeLike | null = null;
  let driveShaper: SynthWaveShaperLike | null = null;
  let masterGain: GainNodeLike | null = null;
  let outputMix: GainNodeLike | null = null;
  let busSendGain: GainNodeLike | null = null;
  let monitorGain: GainNodeLike | null = null;
  let connectedBusInput: GainNodeLike | null = null;

  // FX nodes
  let delaySendGain: GainNodeLike | null = null;
  let delayNode: SynthDelayLike | null = null;
  let delayFeedbackGain: GainNodeLike | null = null;
  let reverbSendGain: GainNodeLike | null = null;
  let convolverNode: SynthConvolverLike | null = null;
  let lastReverbDecay = -1;

  // Global LFO & noise
  let lfoOsc: OscillatorNodeLike | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let noiseSource: SynthBufferSourceLike | null = null;

  const voices = new Map<string, ActiveVoice>();
  const releasingVoices = new Set<ActiveVoice>();
  const pendingVoices = new Map<
    string,
    {
      gen: number;
      midiFloat: number;
      velocityScale: number;
      amplitude: number;
      timbre: number;
    }
  >();
  let voiceGen = 0;
  let voiceOrder = 0;
  let lastNoteFreq: number | null = null;
  let cachedWave: PeriodicWave | null = null;
  let cachedMorph = -1;

  function getMorphWave(audioCtx: SynthAudioContextLike, morph: number): PeriodicWave | null {
    if (Math.abs(morph - cachedMorph) > 0.015 || !cachedWave) {
      cachedMorph = morph;
      cachedWave = buildMorphWave(audioCtx, morph);
    }
    return cachedWave;
  }

  function applyOscWave(osc: OscillatorNodeLike, audioCtx: SynthAudioContextLike, morph: number) {
    const wave = getMorphWave(audioCtx, morph);
    const asDom = osc as unknown as { setPeriodicWave?: (w: PeriodicWave) => void };
    if (wave && typeof asDom.setPeriodicWave === "function") {
      asDom.setPeriodicWave(wave);
    } else {
      osc.type =
        morph < 0.2 ? "sine" : morph < 0.5 ? "triangle" : morph < 0.8 ? "sawtooth" : "square";
    }
  }

  function ensureGraph(): boolean {
    if (disposed) return false;
    const audioCtx = ctx ?? ensureCtx() ?? null;
    if (!audioCtx) return false;
    ctx = audioCtx;

    if (!voiceSumGain) {
      const eff = computeEffectiveParams(patch);

      voiceSumGain = audioCtx.createGain();
      voiceSumGain.gain.value = 0.85;

      masterGain = audioCtx.createGain();
      masterGain.gain.value = clamp01(patch.volume) * 0.42;
      outputMix = audioCtx.createGain();
      outputMix.gain.value = 1;

      if (typeof audioCtx.createWaveShaper === "function") {
        driveShaper = audioCtx.createWaveShaper();
        driveShaper.oversample = "2x";
        driveShaper.curve = makeDriveCurve(patch.drive);
        voiceSumGain.connect(driveShaper);
        driveShaper.connect(masterGain);
      } else {
        voiceSumGain.connect(masterGain);
      }

      // Dry path
      masterGain.connect(outputMix);

      // Delay FX send
      if (typeof audioCtx.createDelay === "function") {
        delaySendGain = audioCtx.createGain();
        delaySendGain.gain.value = eff.delayMix * 0.6;
        delayNode = audioCtx.createDelay(1.5);
        delayNode.delayTime.value = patch.delayTime;
        delayFeedbackGain = audioCtx.createGain();
        delayFeedbackGain.gain.value = patch.delayFeedback;
        masterGain.connect(delaySendGain);
        delaySendGain.connect(delayNode);
        delayNode.connect(delayFeedbackGain);
        delayFeedbackGain.connect(delayNode);
        delayNode.connect(outputMix);
      }

      // Reverb FX send
      if (typeof audioCtx.createConvolver === "function") {
        reverbSendGain = audioCtx.createGain();
        reverbSendGain.gain.value = eff.reverbMix * 0.55;
        convolverNode = audioCtx.createConvolver();
        const ir = makeImpulseBuffer(audioCtx, patch.reverbDecay);
        if (ir) convolverNode.buffer = ir;
        lastReverbDecay = patch.reverbDecay;
        masterGain.connect(reverbSendGain);
        reverbSendGain.connect(convolverNode);
        convolverNode.connect(outputMix);
      }

      busSendGain = audioCtx.createGain();
      busSendGain.gain.value = 1;
      outputMix.connect(busSendGain);

      monitorGain = audioCtx.createGain();
      monitorGain.gain.value = patch.monitor ? 1 : 0;
      outputMix.connect(monitorGain);
      monitorGain.connect(audioCtx.destination);

      // Global LFO
      lfoOsc = audioCtx.createOscillator();
      lfoOsc.type = "sine";
      lfoOsc.frequency.setValueAtTime(patch.lfoRate, audioCtx.currentTime);
      lfoOsc.start(audioCtx.currentTime);

      // Shared white-noise generator
      if (typeof audioCtx.createBufferSource === "function") {
        noiseBuffer = makeNoiseBuffer(audioCtx);
        if (noiseBuffer) {
          noiseSource = audioCtx.createBufferSource();
          noiseSource.buffer = noiseBuffer;
          noiseSource.loop = true;
          noiseSource.start(audioCtx.currentTime);
        }
      }
    }

    const nextBus = getBusInput(patch.audioChannel);
    if (connectedBusInput !== nextBus && busSendGain) {
      if (connectedBusInput) {
        try {
          busSendGain.disconnect(connectedBusInput);
        } catch {
          /* already disconnected */
        }
      }
      connectedBusInput = nextBus;
      if (connectedBusInput) {
        busSendGain.connect(connectedBusInput);
      }
    }

    applyMasterSettings();
    return true;
  }

  function applyMasterSettings() {
    if (!ctx) return;
    const now = ctx.currentTime;
    const eff = computeEffectiveParams(patch);

    if (driveShaper) {
      driveShaper.curve = makeDriveCurve(patch.drive);
    }
    if (masterGain) {
      setParamSmooth(masterGain.gain, patch.volume * 0.42, now, 0.015);
    }
    if (monitorGain) {
      setParamSmooth(monitorGain.gain, patch.monitor ? 1 : 0, now, 0.015);
    }
    if (delaySendGain && delayNode && delayFeedbackGain) {
      setParamSmooth(delaySendGain.gain, eff.delayMix * 0.6, now, 0.02);
      setParamSmooth(delayNode.delayTime, patch.delayTime, now, 0.03);
      setParamSmooth(delayFeedbackGain.gain, patch.delayFeedback, now, 0.02);
    }
    if (reverbSendGain) {
      setParamSmooth(reverbSendGain.gain, eff.reverbMix * 0.55, now, 0.02);
    }
    if (convolverNode && Math.abs(patch.reverbDecay - lastReverbDecay) > 0.15) {
      const ir = makeImpulseBuffer(ctx, patch.reverbDecay);
      if (ir) convolverNode.buffer = ir;
      lastReverbDecay = patch.reverbDecay;
    }
    if (lfoOsc) {
      setParamSmooth(lfoOsc.frequency, patch.lfoRate, now, 0.02);
    }

    // Update all currently sounding voices smoothly
    for (const v of voices.values()) {
      updateVoiceTimbreAndPitch(v, v.midiFloat, v.amplitude, v.timbre, now, eff, false);
    }
  }

  function osc2Frequency(baseFreq: number): number {
    return baseFreq * 2 ** (patch.osc2Semi / 12 + patch.osc2Detune / 1200);
  }

  function updateVoiceTimbreAndPitch(
    v: ActiveVoice,
    midiFloat: number,
    amplitude: number,
    timbre: number,
    now: number,
    eff: EffectiveSynthParams,
    glidePitch: boolean,
  ) {
    if (!ctx) return;
    v.midiFloat = midiFloat;
    v.amplitude = amplitude;
    v.timbre = timbre;

    const baseFreq = midiToFrequency(midiFloat);
    const freq2 = osc2Frequency(baseFreq);
    const pitchTc = glidePitch ? Math.max(0.012, patch.glide * 0.35) : 0.012;

    if (glidePitch && patch.glide > 0.002) {
      setParamSmooth(v.osc1.frequency, baseFreq, now, pitchTc);
      if (v.osc1b) setParamSmooth(v.osc1b.frequency, baseFreq, now, pitchTc);
      setParamSmooth(v.osc2.frequency, freq2, now, pitchTc);
    } else {
      setParamSmooth(v.osc1.frequency, baseFreq, now, 0.008);
      if (v.osc1b) setParamSmooth(v.osc1b.frequency, baseFreq, now, 0.008);
      setParamSmooth(v.osc2.frequency, freq2, now, 0.008);
    }

    // Expression timbre (0..1) gently offsets morph & filter cutoff
    const exprMorph = clamp01(eff.morph + (timbre - 0.5) * 0.45);
    applyOscWave(v.osc1, ctx, exprMorph);
    if (v.osc1b) applyOscWave(v.osc1b, ctx, exprMorph);
    applyOscWave(v.osc2, ctx, exprMorph);

    if (v.osc1.detune) {
      setParamSmooth(v.osc1.detune, -eff.unison * 16, now, 0.02);
    }
    if (v.osc1b?.detune) {
      setParamSmooth(v.osc1b.detune, eff.unison * 16, now, 0.02);
    }

    const ringAmt = patch.ringAmount;
    const dryScale = 1 - ringAmt * 0.45;
    const unisonScale = v.osc1b ? 0.62 : 1;
    setParamSmooth(v.osc1Gain.gain, (1 - eff.oscMix) * dryScale * unisonScale, now, 0.015);
    if (v.osc1bGain) {
      setParamSmooth(v.osc1bGain.gain, (1 - eff.oscMix) * dryScale * eff.unison * 0.55, now, 0.015);
    }
    setParamSmooth(v.osc2Gain.gain, eff.oscMix * dryScale, now, 0.015);
    setParamSmooth(v.fmGain.gain, patch.fmAmount * baseFreq * 2.2, now, 0.015);
    setParamSmooth(v.ringDepthGain.gain, ringAmt * 0.85, now, 0.015);
    if (v.noiseGain) {
      setParamSmooth(v.noiseGain.gain, patch.noise * 0.28, now, 0.015);
    }

    setParamSmooth(v.exprGain.gain, clamp01(amplitude), now, 0.015);

    if (v.filter) {
      v.filter.type = patch.filterType;
      const timbreCutoff = clampRange(eff.cutoff * 2 ** ((timbre - 0.5) * 3.2), 40, 18000);
      setParamSmooth(v.filter.frequency, timbreCutoff, now, 0.018);
      setParamSmooth(v.filter.Q, patch.resonance, now, 0.018);
    }

    if (v.lfoPitchGain) {
      const pitchDepthCents =
        patch.lfoTarget === "pitch"
          ? eff.lfoDepth * 110
          : patch.lfoTarget === "morph"
            ? eff.lfoDepth * 18
            : 0;
      setParamSmooth(v.lfoPitchGain.gain, pitchDepthCents, now, 0.02);
    }
    if (v.lfoFilterGain) {
      const filterDepthHz =
        patch.lfoTarget === "filter"
          ? eff.lfoDepth * Math.max(120, eff.cutoff * 0.7)
          : patch.lfoTarget === "morph"
            ? eff.lfoDepth * 520
            : 0;
      setParamSmooth(v.lfoFilterGain.gain, filterDepthHz, now, 0.02);
    }
  }

  function destroyVoiceNodes(v: ActiveVoice) {
    releasingVoices.delete(v);
    if (v.releaseTimer !== undefined) {
      clearTimeout(v.releaseTimer);
      v.releaseTimer = undefined;
    }
    if (v.noiseGain) {
      try {
        noiseSource?.disconnect(v.noiseGain);
      } catch {
        /* ignore */
      }
    }
    if (v.lfoPitchGain) {
      try {
        lfoOsc?.disconnect(v.lfoPitchGain);
      } catch {
        /* ignore */
      }
    }
    if (v.lfoFilterGain) {
      try {
        lfoOsc?.disconnect(v.lfoFilterGain);
      } catch {
        /* ignore */
      }
    }
    const oscs = [v.osc1, v.osc1b, v.osc2].filter(Boolean) as OscillatorNodeLike[];
    for (const o of oscs) {
      o.onended = null;
      try {
        o.stop();
      } catch {
        /* already stopped */
      }
      try {
        o.disconnect();
      } catch {
        /* ignore */
      }
    }
    const nodes: (AudioNodeLike | null)[] = [
      v.osc1Gain,
      v.osc1bGain,
      v.osc2Gain,
      v.fmGain,
      v.ringGain,
      v.ringDepthGain,
      v.noiseGain,
      v.filter,
      v.exprGain,
      v.ampGain,
      v.lfoPitchGain,
      v.lfoFilterGain,
    ];
    for (const n of nodes) {
      if (!n) continue;
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  function releaseVoiceKey(key: string, immediate = false) {
    pendingVoices.delete(key);
    const v = voices.get(key);
    if (!v) return;
    voices.delete(key);

    if (immediate || !ctx) {
      destroyVoiceNodes(v);
      return;
    }

    v.releasing = true;
    releasingVoices.add(v);
    const now = ctx.currentTime;
    const ampRel = Math.max(0.012, patch.ampRelease);
    const fltRel = Math.max(0.012, patch.filterRelease);
    const stopDelay = Math.max(ampRel, fltRel) + 0.03;

    try {
      v.ampGain.gain.cancelScheduledValues(now);
      v.ampGain.gain.setValueAtTime(Math.max(v.ampGain.gain.value, 0.0001), now);
      v.ampGain.gain.exponentialRampToValueAtTime(0.0001, now + ampRel);

      if (v.filter) {
        v.filter.detune.cancelScheduledValues(now);
        v.filter.detune.setValueAtTime(v.filter.detune.value, now);
        v.filter.detune.linearRampToValueAtTime(0, now + fltRel);
      }

      v.osc1.stop(now + stopDelay);
      v.osc1b?.stop(now + stopDelay);
      v.osc2.stop(now + stopDelay);
    } catch {
      destroyVoiceNodes(v);
      return;
    }

    if (releasingVoices.has(v)) {
      v.releaseTimer = setTimeout(
        () => {
          destroyVoiceNodes(v);
        },
        Math.ceil(stopDelay * 1000) + 40,
      );
    }
  }

  function stealVoiceIfFull() {
    if (voices.size < MAX_SYNTH_VOICES) return;
    let candidate: ActiveVoice | undefined;
    for (const v of voices.values()) {
      if (
        !candidate ||
        (v.releasing && !candidate.releasing) ||
        v.createdAt < candidate.createdAt
      ) {
        candidate = v;
      }
    }
    if (candidate) {
      releaseVoiceKey(candidate.key, true);
    }
  }

  function startVoice(
    key: string,
    midiFloat: number,
    velocityScale: number,
    amplitude: number,
    timbre: number,
  ) {
    if (!ensureGraph() || !ctx || !voiceSumGain) return;
    const audioCtx = ctx;

    const launch = (
      launchMidi: number,
      launchVelScale: number,
      launchAmp: number,
      launchTimbre: number,
    ) => {
      if (disposed || !voiceSumGain) return;
      if (voices.has(key)) {
        releaseVoiceKey(key, true);
      }
      stealVoiceIfFull();

      const now = audioCtx.currentTime;
      const eff = computeEffectiveParams(patch);
      const targetFreq = midiToFrequency(launchMidi);
      const startFreq = patch.glide > 0.002 && lastNoteFreq !== null ? lastNoteFreq : targetFreq;
      lastNoteFreq = targetFreq;

      const osc1 = audioCtx.createOscillator();
      const osc1b = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();

      osc1.frequency.setValueAtTime(startFreq, now);
      osc1b.frequency.setValueAtTime(startFreq, now);
      osc2.frequency.setValueAtTime(osc2Frequency(startFreq), now);

      const osc1Gain = audioCtx.createGain();
      const osc1bGain = audioCtx.createGain();
      const osc2Gain = audioCtx.createGain();
      const fmGain = audioCtx.createGain();
      const ringGain = audioCtx.createGain();
      ringGain.gain.value = 0;
      const ringDepthGain = audioCtx.createGain();

      // FM: osc2 -> fmGain -> osc1.frequency
      osc2.connect(fmGain);
      fmGain.connect(osc1.frequency as unknown as AudioNodeLike);

      // Ring Mod: osc1 -> ringGain, osc2 -> ringDepthGain -> ringGain.gain
      osc1.connect(ringGain);
      osc2.connect(ringDepthGain);
      ringDepthGain.connect(ringGain.gain as unknown as AudioNodeLike);

      const exprGain = audioCtx.createGain();
      exprGain.gain.setValueAtTime(clamp01(launchAmp), now);

      const ampGain = audioCtx.createGain();
      const peakAmp = Math.max(0.02, launchVelScale) * 0.45;
      const sustainAmp = Math.max(0.0001, peakAmp * patch.ampSustain);
      ampGain.gain.setValueAtTime(0, now);
      ampGain.gain.linearRampToValueAtTime(peakAmp, now + Math.max(0.002, patch.ampAttack));
      ampGain.gain.linearRampToValueAtTime(
        sustainAmp,
        now + Math.max(0.002, patch.ampAttack) + Math.max(0.01, patch.ampDecay),
      );

      const filter =
        typeof audioCtx.createBiquadFilter === "function" ? audioCtx.createBiquadFilter() : null;

      let noiseGain: GainNodeLike | null = null;
      if (noiseSource) {
        noiseGain = audioCtx.createGain();
        noiseSource.connect(noiseGain);
      }

      osc1.connect(osc1Gain);
      osc1b.connect(osc1bGain);
      osc2.connect(osc2Gain);

      if (filter) {
        osc1Gain.connect(filter);
        osc1bGain.connect(filter);
        osc2Gain.connect(filter);
        ringGain.connect(filter);
        noiseGain?.connect(filter);
        filter.connect(exprGain);

        const envDepthCents = patch.filterEnvAmount * 4800;
        const fAttack = Math.max(0.002, patch.filterAttack);
        const fDecay = Math.max(0.01, patch.filterDecay);
        filter.detune.setValueAtTime(0, now);
        filter.detune.linearRampToValueAtTime(envDepthCents, now + fAttack);
        filter.detune.linearRampToValueAtTime(
          envDepthCents * patch.filterSustain,
          now + fAttack + fDecay,
        );
      } else {
        osc1Gain.connect(exprGain);
        osc1bGain.connect(exprGain);
        osc2Gain.connect(exprGain);
        ringGain.connect(exprGain);
        noiseGain?.connect(exprGain);
      }

      exprGain.connect(ampGain);
      ampGain.connect(voiceSumGain);

      let lfoPitchGain: GainNodeLike | null = null;
      let lfoFilterGain: GainNodeLike | null = null;
      if (lfoOsc) {
        if (osc1.detune) {
          lfoPitchGain = audioCtx.createGain();
          lfoOsc.connect(lfoPitchGain);
          lfoPitchGain.connect(osc1.detune as unknown as AudioNodeLike);
          if (osc1b.detune) lfoPitchGain.connect(osc1b.detune as unknown as AudioNodeLike);
          if (osc2.detune) lfoPitchGain.connect(osc2.detune as unknown as AudioNodeLike);
        }
        if (filter) {
          lfoFilterGain = audioCtx.createGain();
          lfoOsc.connect(lfoFilterGain);
          lfoFilterGain.connect(filter.frequency as unknown as AudioNodeLike);
        }
      }

      const voice: ActiveVoice = {
        key,
        midiFloat: launchMidi,
        velocityScale: launchVelScale,
        amplitude: launchAmp,
        timbre: launchTimbre,
        releasing: false,
        createdAt: ++voiceOrder,
        osc1,
        osc1b,
        osc2,
        osc1Gain,
        osc1bGain,
        osc2Gain,
        fmGain,
        ringGain,
        ringDepthGain,
        noiseGain,
        filter,
        exprGain,
        ampGain,
        lfoPitchGain,
        lfoFilterGain,
      };

      updateVoiceTimbreAndPitch(
        voice,
        launchMidi,
        launchAmp,
        launchTimbre,
        now,
        eff,
        patch.glide > 0.002,
      );

      osc1.onended = () => {
        if (!voices.has(key)) {
          destroyVoiceNodes(voice);
        }
      };

      osc1.start(now);
      osc1b.start(now);
      osc2.start(now);
      voices.set(key, voice);
    };

    if (audioCtx.state === "suspended") {
      const existingPending = pendingVoices.get(key);
      if (existingPending) {
        existingPending.midiFloat = midiFloat;
        existingPending.velocityScale = velocityScale;
        existingPending.amplitude = amplitude;
        existingPending.timbre = timbre;
        return;
      }
      const gen = ++voiceGen;
      pendingVoices.set(key, { gen, midiFloat, velocityScale, amplitude, timbre });
      void audioCtx
        .resume()
        .then(() => {
          const pending = pendingVoices.get(key);
          if (!pending || pending.gen !== gen || disposed) return;
          pendingVoices.delete(key);
          launch(pending.midiFloat, pending.velocityScale, pending.amplitude, pending.timbre);
        })
        .catch(() => {
          const pending = pendingVoices.get(key);
          if (pending?.gen === gen) pendingVoices.delete(key);
        });
    } else {
      pendingVoices.delete(key);
      launch(midiFloat, velocityScale, amplitude, timbre);
    }
  }

  function noteOn(midi: number, velocity = 100) {
    if (disposed || !Number.isFinite(midi)) return;
    const safeVel = Number.isFinite(velocity) ? velocity : 100;
    const rounded = Math.max(0, Math.min(127, Math.round(midi)));
    const velScale = Math.max(1, Math.min(127, safeVel)) / 127;
    startVoice(`m:${rounded}`, rounded, velScale, 1, 0.5);
  }

  function noteOff(midi: number) {
    if (!Number.isFinite(midi)) return;
    const rounded = Math.max(0, Math.min(127, Math.round(midi)));
    releaseVoiceKey(`m:${rounded}`);
  }

  function setVoice(
    voiceId: number,
    gate: boolean,
    midiFloat: number,
    amplitude: number,
    timbre: number,
  ) {
    if (disposed || !Number.isFinite(voiceId)) return;
    const key = `v:${Math.max(0, Math.round(voiceId))}`;
    if (!gate) {
      releaseVoiceKey(key);
      return;
    }
    if (!Number.isFinite(midiFloat)) return;
    const clampedMidi = clampRange(midiFloat, 12, 120);
    const clampedAmp = clamp01(Number.isFinite(amplitude) ? amplitude : 0.8);
    const clampedTimbre = clamp01(Number.isFinite(timbre) ? timbre : 0.5);

    const existing = voices.get(key);
    if (existing && !existing.releasing && ctx) {
      const eff = computeEffectiveParams(patch);
      updateVoiceTimbreAndPitch(
        existing,
        clampedMidi,
        clampedAmp,
        clampedTimbre,
        ctx.currentTime,
        eff,
        true,
      );
      lastNoteFreq = midiToFrequency(clampedMidi);
      return;
    }

    startVoice(key, clampedMidi, 1, clampedAmp, clampedTimbre);
  }

  function allNotesOff(immediate = false) {
    pendingVoices.clear();
    for (const key of [...voices.keys()]) {
      releaseVoiceKey(key, immediate);
    }
    voices.clear();
    if (immediate) {
      for (const rv of [...releasingVoices]) {
        destroyVoiceNodes(rv);
      }
      releasingVoices.clear();
    }
  }

  function updatePatch(next: Partial<SynthPatch>) {
    patch = normalizeSynthPatch({ ...patch, ...next });
    if (ctx) {
      ensureGraph();
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    allNotesOff(true);

    if (lfoOsc) {
      try {
        lfoOsc.stop();
      } catch {
        /* ignore */
      }
      try {
        lfoOsc.disconnect();
      } catch {
        /* ignore */
      }
      lfoOsc = null;
    }

    if (noiseSource) {
      try {
        noiseSource.stop();
      } catch {
        /* ignore */
      }
      try {
        noiseSource.disconnect();
      } catch {
        /* ignore */
      }
      noiseSource = null;
    }

    if (busSendGain && connectedBusInput) {
      try {
        busSendGain.disconnect(connectedBusInput);
      } catch {
        /* ignore */
      }
    }
    connectedBusInput = null;

    if (monitorGain && ctx) {
      try {
        monitorGain.disconnect(ctx.destination);
      } catch {
        /* ignore */
      }
    }

    const internalNodes: (AudioNodeLike | null)[] = [
      voiceSumGain,
      driveShaper,
      masterGain,
      delaySendGain,
      delayNode,
      delayFeedbackGain,
      reverbSendGain,
      convolverNode,
      outputMix,
      busSendGain,
      monitorGain,
    ];
    for (const n of internalNodes) {
      if (!n) continue;
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }

    voiceSumGain = null;
    driveShaper = null;
    masterGain = null;
    delaySendGain = null;
    delayNode = null;
    delayFeedbackGain = null;
    reverbSendGain = null;
    convolverNode = null;
    outputMix = null;
    busSendGain = null;
    monitorGain = null;
    noiseBuffer = null;
    // Never close the shared AudioContext!
    ctx = null;
  }

  return {
    updatePatch,
    getPatch: () => ({ ...patch }),
    noteOn,
    noteOff,
    setVoice,
    allNotesOff,
    getActiveVoiceCount: () => voices.size,
    dispose,
  };
}
