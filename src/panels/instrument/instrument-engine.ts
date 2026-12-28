// Polyphonic Web Audio engine for the Exoskeleton Instrument & Sample Loader.
// Plays multi-zone WebAudioFont SoundFont presets and user-loaded audio samples
// pitched around a selectable root note, with graceful oscillator fallback while
// decoding or in headless test environments, outputting stereo audio to hostAudio.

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
import {
  computeSamplePlaybackRate,
  computeZoneLoopPoints,
  computeZonePlaybackRate,
  decodeAudioBytes,
  DEFAULT_INSTRUMENT_PARAMS,
  getDecodedZoneBuffer,
  loadSoundFontPreset,
  normalizeInstrumentParams,
  selectZoneForMidi,
  type AudioDecoderLike,
  type InstrumentParams,
  type SoundFontPresetData,
  type SoundFontZone,
} from "./soundfonts.ts";

export interface InstrumentBiquadFilterLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface InstrumentDelayLike extends AudioNodeLike {
  readonly delayTime: AudioParamLike;
}

export interface InstrumentConvolverLike extends AudioNodeLike {
  buffer: AudioBuffer | null;
}

export interface InstrumentBufferSourceLike extends AudioNodeLike {
  buffer: AudioBuffer | null;
  loop: boolean;
  loopStart?: number;
  loopEnd?: number;
  readonly playbackRate: AudioParamLike;
  readonly detune?: AudioParamLike;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
  onended: (() => void) | null;
}

export interface InstrumentAudioContextLike extends AudioContextLike, AudioDecoderLike {
  createBiquadFilter?(): InstrumentBiquadFilterLike;
  createDelay?(maxDelayTime?: number): InstrumentDelayLike;
  createConvolver?(): InstrumentConvolverLike;
  createBuffer?(numberOfChannels: number, length: number, sampleRate: number): AudioBuffer;
  createBufferSource?(): InstrumentBufferSourceLike;
}

export interface InstrumentEngineStatus {
  state: "idle" | "loading" | "ready" | "sample-empty" | "sample-ready" | "error";
  zoneCount: number;
  decodedZones: number;
  message: string;
}

export interface InstrumentEngineDeps {
  ensureContext?: () => InstrumentAudioContextLike | undefined;
  getChannelInput?: (channel?: string) => GainNodeLike | null;
  loadPreset?: (presetId: string) => Promise<SoundFontPresetData | null>;
  onStatusChange?: (status: InstrumentEngineStatus) => void;
}

export const MAX_INSTRUMENT_VOICES = 12;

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

export interface MappedInstrumentControls {
  attackSec: number;
  releaseSec: number;
  cutoffHz: number;
  detuneCents: number;
  delayMix: number;
  reverbMix: number;
  masterGain: number;
}

export function mapInstrumentMacros(params: InstrumentParams): MappedInstrumentControls {
  const attack = clamp01(params.attack);
  const release = clamp01(params.release);
  const brightness = clamp01(params.brightness);
  const detune = clamp01(params.detune);
  const space = clamp01(params.space);
  const volume = clamp01(params.volume);

  return {
    attackSec: 0.002 + attack * attack * 1.4,
    releaseSec: 0.02 + release ** 1.8 * 2.8,
    cutoffHz: 220 * (18000 / 220) ** brightness,
    detuneCents: (detune - 0.5) * 100,
    delayMix: space * 0.42,
    reverbMix: space * 0.48,
    masterGain: volume * 0.65,
  };
}

function makeImpulseBuffer(ctx: InstrumentAudioContextLike, decaySec = 1.9): AudioBuffer | null {
  if (typeof ctx.createBuffer !== "function") return null;
  const sr = ctx.sampleRate && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
  const length = Math.max(256, Math.round(sr * clampRange(decaySec, 0.2, 4.0)));
  const buffer = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const env = (1 - i / length) ** 2.4;
      const white = Math.random() * 2 - 1;
      lp = lp * 0.55 + white * 0.45;
      data[i] = lp * env * 0.6;
    }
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
  mode: "zone" | "sample" | "fallback";
  zone?: SoundFontZone;
  bufferSource: InstrumentBufferSourceLike | null;
  osc1: OscillatorNodeLike | null;
  osc2: OscillatorNodeLike | null;
  osc2Gain: GainNodeLike | null;
  filter: InstrumentBiquadFilterLike | null;
  exprGain: GainNodeLike;
  ampGain: GainNodeLike;
  releaseTimer?: ReturnType<typeof setTimeout>;
}

export interface InstrumentEngine {
  updateParams(next: Partial<InstrumentParams>): void;
  getParams(): InstrumentParams;
  ensurePresetLoaded(presetId?: string): Promise<void>;
  setCustomSampleBuffer(buffer: AudioBuffer | null, sampleName?: string): void;
  loadSampleFileBytes(bytes: ArrayBuffer, sampleName: string): Promise<boolean>;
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
  getStatus(): InstrumentEngineStatus;
  dispose(): void;
}

export function createInstrumentEngine(
  initialParams: Partial<InstrumentParams> = DEFAULT_INSTRUMENT_PARAMS,
  deps: InstrumentEngineDeps = {},
): InstrumentEngine {
  const ensureCtx =
    deps.ensureContext ??
    (() => ensureHostAudioContext() as InstrumentAudioContextLike | undefined);
  const getBusInput = deps.getChannelInput ?? ((ch?: string) => getHostBraneInput(ch));
  const loadPresetFn = deps.loadPreset ?? loadSoundFontPreset;

  let params = normalizeInstrumentParams(initialParams);
  let ctx: InstrumentAudioContextLike | null = null;
  let disposed = false;

  // Shared master & FX graph
  let voiceSumGain: GainNodeLike | null = null;
  let masterGain: GainNodeLike | null = null;
  let outputMix: GainNodeLike | null = null;
  let busSendGain: GainNodeLike | null = null;
  let monitorGain: GainNodeLike | null = null;
  let connectedBusInput: GainNodeLike | null = null;
  let delaySendGain: GainNodeLike | null = null;
  let delayNode: InstrumentDelayLike | null = null;
  let delayFeedbackGain: GainNodeLike | null = null;
  let reverbSendGain: GainNodeLike | null = null;
  let convolverNode: InstrumentConvolverLike | null = null;

  // Preset & sample state
  const loadedPresets = new Map<string, SoundFontPresetData>();
  const decodedZoneBuffers = new Map<string, AudioBuffer>();
  const decodingPresets = new Set<string>();
  let customSampleBuffer: AudioBuffer | null = null;
  let status: InstrumentEngineStatus = {
    state: params.presetId === "custom-sample" ? "sample-empty" : "idle",
    zoneCount: 0,
    decodedZones: 0,
    message: params.presetId === "custom-sample" ? "Drop or pick an audio file" : "Loading preset…",
  };

  const voices = new Map<string, ActiveVoice>();
  const releasingVoices = new Set<ActiveVoice>();
  const pendingVoices = new Map<
    string,
    { gen: number; midiFloat: number; velocityScale: number; amplitude: number; timbre: number }
  >();
  let voiceGen = 0;
  let voiceOrder = 0;

  function emitStatus(next: InstrumentEngineStatus) {
    status = next;
    deps.onStatusChange?.(next);
  }

  function ensureGraph(): boolean {
    if (disposed) return false;
    const audioCtx = ctx ?? ensureCtx() ?? null;
    if (!audioCtx) return false;
    ctx = audioCtx;

    if (!voiceSumGain) {
      const mapped = mapInstrumentMacros(params);
      voiceSumGain = audioCtx.createGain();
      voiceSumGain.gain.value = 0.9;

      masterGain = audioCtx.createGain();
      masterGain.gain.value = mapped.masterGain;

      outputMix = audioCtx.createGain();
      outputMix.gain.value = 1;

      voiceSumGain.connect(masterGain);
      masterGain.connect(outputMix);

      if (typeof audioCtx.createDelay === "function") {
        delaySendGain = audioCtx.createGain();
        delaySendGain.gain.value = mapped.delayMix;
        delayNode = audioCtx.createDelay(1.0);
        delayNode.delayTime.value = 0.26;
        delayFeedbackGain = audioCtx.createGain();
        delayFeedbackGain.gain.value = 0.32;
        masterGain.connect(delaySendGain);
        delaySendGain.connect(delayNode);
        delayNode.connect(delayFeedbackGain);
        delayFeedbackGain.connect(delayNode);
        delayNode.connect(outputMix);
      }

      if (typeof audioCtx.createConvolver === "function") {
        reverbSendGain = audioCtx.createGain();
        reverbSendGain.gain.value = mapped.reverbMix;
        convolverNode = audioCtx.createConvolver();
        const ir = makeImpulseBuffer(audioCtx, 1.9);
        if (ir) convolverNode.buffer = ir;
        masterGain.connect(reverbSendGain);
        reverbSendGain.connect(convolverNode);
        convolverNode.connect(outputMix);
      }

      busSendGain = audioCtx.createGain();
      busSendGain.gain.value = 1;
      outputMix.connect(busSendGain);

      monitorGain = audioCtx.createGain();
      monitorGain.gain.value = params.monitor ? 1 : 0;
      outputMix.connect(monitorGain);
      monitorGain.connect(audioCtx.destination);
    }

    const nextBus = getBusInput(params.audioChannel);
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
    const mapped = mapInstrumentMacros(params);

    if (masterGain) {
      setParamSmooth(masterGain.gain, mapped.masterGain, now, 0.015);
    }
    if (monitorGain) {
      setParamSmooth(monitorGain.gain, params.monitor ? 1 : 0, now, 0.015);
    }
    if (delaySendGain) {
      setParamSmooth(delaySendGain.gain, mapped.delayMix, now, 0.02);
    }
    if (reverbSendGain) {
      setParamSmooth(reverbSendGain.gain, mapped.reverbMix, now, 0.02);
    }

    for (const v of voices.values()) {
      updateVoiceState(v, v.midiFloat, v.amplitude, v.timbre, now, mapped);
    }
  }

  function updateVoiceState(
    v: ActiveVoice,
    midiFloat: number,
    amplitude: number,
    timbre: number,
    now: number,
    mapped: MappedInstrumentControls,
  ) {
    v.midiFloat = midiFloat;
    v.amplitude = amplitude;
    v.timbre = timbre;

    if (v.bufferSource) {
      const rate =
        v.mode === "sample"
          ? computeSamplePlaybackRate(params.rootMidi, midiFloat)
          : v.zone
            ? computeZonePlaybackRate(v.zone, midiFloat)
            : computeSamplePlaybackRate(60, midiFloat);
      setParamSmooth(v.bufferSource.playbackRate, clampRange(rate, 0.05, 16), now, 0.012);
      if (v.bufferSource.detune) {
        setParamSmooth(v.bufferSource.detune, mapped.detuneCents, now, 0.015);
      }
      if (v.mode === "sample") {
        v.bufferSource.loop = params.sampleLoop;
      }
    }

    const freq = midiToFrequency(midiFloat);
    if (v.osc1) {
      setParamSmooth(v.osc1.frequency, freq, now, 0.012);
      if (v.osc1.detune) setParamSmooth(v.osc1.detune, mapped.detuneCents, now, 0.015);
    }
    if (v.osc2) {
      setParamSmooth(v.osc2.frequency, freq * 2, now, 0.012);
      if (v.osc2.detune) setParamSmooth(v.osc2.detune, mapped.detuneCents + 4, now, 0.015);
    }

    setParamSmooth(v.exprGain.gain, clamp01(amplitude), now, 0.015);

    if (v.filter) {
      const timbreCutoff = clampRange(mapped.cutoffHz * 2 ** ((timbre - 0.5) * 2.5), 80, 18000);
      setParamSmooth(v.filter.frequency, timbreCutoff, now, 0.018);
    }
  }

  function destroyVoiceNodes(v: ActiveVoice) {
    releasingVoices.delete(v);
    if (v.releaseTimer !== undefined) {
      clearTimeout(v.releaseTimer);
      v.releaseTimer = undefined;
    }
    if (v.bufferSource) {
      v.bufferSource.onended = null;
      try {
        v.bufferSource.stop();
      } catch {
        /* already stopped */
      }
      try {
        v.bufferSource.disconnect();
      } catch {
        /* ignore */
      }
    }
    for (const osc of [v.osc1, v.osc2]) {
      if (!osc) continue;
      osc.onended = null;
      try {
        osc.stop();
      } catch {
        /* already stopped */
      }
      try {
        osc.disconnect();
      } catch {
        /* ignore */
      }
    }
    const nodes: (AudioNodeLike | null)[] = [v.osc2Gain, v.filter, v.exprGain, v.ampGain];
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
    const mapped = mapInstrumentMacros(params);
    const relSec = Math.max(0.02, mapped.releaseSec);
    const stopDelay = relSec + 0.03;

    try {
      v.ampGain.gain.cancelScheduledValues(now);
      v.ampGain.gain.setValueAtTime(Math.max(v.ampGain.gain.value, 0.0001), now);
      v.ampGain.gain.exponentialRampToValueAtTime(0.0001, now + relSec);

      v.bufferSource?.stop(now + stopDelay);
      v.osc1?.stop(now + stopDelay);
      v.osc2?.stop(now + stopDelay);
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
    if (voices.size < MAX_INSTRUMENT_VOICES) return;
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

  function decodeAllZonesInBackground(
    preset: SoundFontPresetData,
    audioCtx: InstrumentAudioContextLike,
  ) {
    if (decodingPresets.has(preset.id)) return;
    if (typeof audioCtx.decodeAudioData !== "function") {
      emitStatus({
        state: "ready",
        zoneCount: preset.zones.length,
        decodedZones: 0,
        message: `${preset.name} (${preset.zones.length} zones · synth fallback)`,
      });
      return;
    }

    decodingPresets.add(preset.id);
    // Prioritize middle-C zones first so immediate audition chords use decoded samples right away.
    const orderedIndices = preset.zones
      .map((z, idx) => ({
        idx,
        dist: Math.abs((z.keyRangeLow + z.keyRangeHigh) / 2 - 60),
      }))
      .sort((a, b) => a.dist - b.dist)
      .map((item) => item.idx);

    void (async () => {
      let decodedCount = 0;
      for (const idx of orderedIndices) {
        if (disposed) break;
        const zoneKey = `${preset.id}:${idx}`;
        if (decodedZoneBuffers.has(zoneKey)) {
          decodedCount += 1;
          continue;
        }
        const buf = await getDecodedZoneBuffer(audioCtx, preset.id, idx, preset.zones[idx]);
        if (disposed) break;
        if (buf) {
          decodedZoneBuffers.set(zoneKey, buf);
          decodedCount += 1;
          if (params.presetId === preset.id) {
            emitStatus({
              state: decodedCount >= preset.zones.length ? "ready" : "loading",
              zoneCount: preset.zones.length,
              decodedZones: decodedCount,
              message:
                decodedCount >= preset.zones.length
                  ? `${preset.name} · ${preset.zones.length} zones ready`
                  : `${preset.name} · decoding ${decodedCount}/${preset.zones.length}`,
            });
          }
        }
      }
      decodingPresets.delete(preset.id);
      if (!disposed && params.presetId === preset.id) {
        emitStatus({
          state: "ready",
          zoneCount: preset.zones.length,
          decodedZones: decodedCount,
          message:
            decodedCount > 0
              ? `${preset.name} · ${preset.zones.length} zones ready`
              : `${preset.name} · synth fallback`,
        });
      }
    })();
  }

  async function ensurePresetLoaded(presetId = params.presetId): Promise<void> {
    if (disposed) return;
    if (presetId === "custom-sample") {
      if (customSampleBuffer) {
        emitStatus({
          state: "sample-ready",
          zoneCount: 1,
          decodedZones: 1,
          message: params.sampleName ? `Sample: ${params.sampleName}` : "Sample ready",
        });
      } else {
        emitStatus({
          state: "sample-empty",
          zoneCount: 0,
          decodedZones: 0,
          message: "Drop or pick an audio file",
        });
      }
      return;
    }

    const existing = loadedPresets.get(presetId);
    if (existing) {
      const audioCtx = ctx ?? ensureCtx() ?? null;
      if (audioCtx) {
        ctx = audioCtx;
        decodeAllZonesInBackground(existing, audioCtx);
      } else {
        emitStatus({
          state: "ready",
          zoneCount: existing.zones.length,
          decodedZones: 0,
          message: `${existing.name} · ${existing.zones.length} zones`,
        });
      }
      return;
    }

    emitStatus({
      state: "loading",
      zoneCount: 0,
      decodedZones: 0,
      message: "Loading SoundFont…",
    });

    try {
      const data = await loadPresetFn(presetId);
      if (disposed) return;
      if (!data) {
        emitStatus({
          state: "error",
          zoneCount: 0,
          decodedZones: 0,
          message: `Unknown preset: ${presetId}`,
        });
        return;
      }
      loadedPresets.set(presetId, data);
      const audioCtx = ctx ?? ensureCtx() ?? null;
      if (audioCtx) {
        ctx = audioCtx;
        decodeAllZonesInBackground(data, audioCtx);
      } else {
        emitStatus({
          state: "ready",
          zoneCount: data.zones.length,
          decodedZones: 0,
          message: `${data.name} · ${data.zones.length} zones`,
        });
      }
    } catch (err) {
      if (disposed) return;
      emitStatus({
        state: "error",
        zoneCount: 0,
        decodedZones: 0,
        message: err instanceof Error ? err.message : "Failed to load SoundFont",
      });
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

    // Trigger lazy preset load if not loaded yet
    if (params.presetId !== "custom-sample" && !loadedPresets.has(params.presetId)) {
      void ensurePresetLoaded(params.presetId);
    }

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
      const mapped = mapInstrumentMacros(params);
      const exprGain = audioCtx.createGain();
      exprGain.gain.setValueAtTime(clamp01(launchAmp), now);

      const ampGain = audioCtx.createGain();
      const peakAmp = Math.max(0.02, launchVelScale) * 0.55;
      ampGain.gain.setValueAtTime(0, now);
      ampGain.gain.linearRampToValueAtTime(peakAmp, now + mapped.attackSec);

      const filter =
        typeof audioCtx.createBiquadFilter === "function" ? audioCtx.createBiquadFilter() : null;
      if (filter) {
        filter.type = "lowpass";
        filter.Q.setValueAtTime(0.85, now);
        filter.connect(exprGain);
      }
      exprGain.connect(ampGain);
      ampGain.connect(voiceSumGain);

      const sourceDest: AudioNodeLike = filter ?? exprGain;

      let bufferSource: InstrumentBufferSourceLike | null = null;
      let osc1: OscillatorNodeLike | null = null;
      let osc2: OscillatorNodeLike | null = null;
      let osc2Gain: GainNodeLike | null = null;
      let mode: ActiveVoice["mode"] = "fallback";
      let matchedZone: SoundFontZone | undefined;

      const createBufferSource = audioCtx.createBufferSource?.bind(audioCtx);

      if (params.presetId === "custom-sample" && customSampleBuffer && createBufferSource) {
        mode = "sample";
        bufferSource = createBufferSource();
        bufferSource.buffer = customSampleBuffer;
        bufferSource.loop = params.sampleLoop;
        bufferSource.connect(sourceDest);
      } else if (params.presetId !== "custom-sample") {
        const preset = loadedPresets.get(params.presetId);
        if (preset && preset.zones.length > 0) {
          matchedZone = selectZoneForMidi(preset.zones, Math.round(launchMidi));
          if (matchedZone) {
            const zoneIndex = preset.zones.indexOf(matchedZone);
            const zoneBuf = decodedZoneBuffers.get(`${preset.id}:${zoneIndex}`);
            if (zoneBuf && createBufferSource) {
              mode = "zone";
              bufferSource = createBufferSource();
              bufferSource.buffer = zoneBuf;
              const loopCfg = computeZoneLoopPoints(matchedZone);
              bufferSource.loop = loopCfg.loop;
              if (loopCfg.loop) {
                bufferSource.loopStart = loopCfg.loopStart;
                bufferSource.loopEnd = loopCfg.loopEnd;
              }
              bufferSource.connect(sourceDest);
            } else if (zoneIndex >= 0 && typeof audioCtx.decodeAudioData === "function") {
              void getDecodedZoneBuffer(audioCtx, preset.id, zoneIndex, matchedZone).then((buf) => {
                if (!disposed && buf) {
                  decodedZoneBuffers.set(`${preset.id}:${zoneIndex}`, buf);
                }
              });
            }
          }
        }
      }

      if (!bufferSource) {
        mode = "fallback";
        osc1 = audioCtx.createOscillator();
        osc1.type = params.presetId === "concert-flute" ? "sine" : "triangle";
        osc1.connect(sourceDest);

        osc2 = audioCtx.createOscillator();
        osc2.type = "sine";
        osc2Gain = audioCtx.createGain();
        osc2Gain.gain.value = 0.22;
        osc2.connect(osc2Gain);
        osc2Gain.connect(sourceDest);
      }

      const voice: ActiveVoice = {
        key,
        midiFloat: launchMidi,
        velocityScale: launchVelScale,
        amplitude: launchAmp,
        timbre: launchTimbre,
        releasing: false,
        createdAt: ++voiceOrder,
        mode,
        zone: matchedZone,
        bufferSource,
        osc1,
        osc2,
        osc2Gain,
        filter,
        exprGain,
        ampGain,
      };

      updateVoiceState(voice, launchMidi, launchAmp, launchTimbre, now, mapped);

      const onEnded = () => {
        if (voices.get(key) === voice) {
          voices.delete(key);
        }
        destroyVoiceNodes(voice);
      };

      if (bufferSource) {
        bufferSource.onended = onEnded;
        bufferSource.start(now, matchedZone?.delay ?? 0);
      } else if (osc1 && osc2) {
        osc1.onended = onEnded;
        osc1.start(now);
        osc2.start(now);
      }

      voices.set(key, voice);
    };

    if (audioCtx.state === "suspended") {
      const gen = ++voiceGen;
      pendingVoices.set(key, {
        gen,
        midiFloat,
        velocityScale,
        amplitude,
        timbre,
      });
      void audioCtx
        .resume()
        .then(() => {
          const pending = pendingVoices.get(key);
          if (!pending || pending.gen !== gen || disposed) return;
          pendingVoices.delete(key);
          launch(pending.midiFloat, pending.velocityScale, pending.amplitude, pending.timbre);
        })
        .catch(() => {
          pendingVoices.delete(key);
        });
    } else {
      launch(midiFloat, velocityScale, amplitude, timbre);
    }
  }

  function updateParams(next: Partial<InstrumentParams>) {
    const prevPresetId = params.presetId;
    params = normalizeInstrumentParams({ ...params, ...next });
    ensureGraph();
    if (params.presetId !== prevPresetId) {
      void ensurePresetLoaded(params.presetId);
    }
  }

  function setCustomSampleBuffer(buffer: AudioBuffer | null, sampleName?: string) {
    customSampleBuffer = buffer;
    if (sampleName !== undefined) {
      params = normalizeInstrumentParams({ ...params, sampleName });
    }
    if (params.presetId === "custom-sample") {
      void ensurePresetLoaded("custom-sample");
    }
  }

  async function loadSampleFileBytes(bytes: ArrayBuffer, sampleName: string): Promise<boolean> {
    const audioCtx = ctx ?? ensureCtx() ?? null;
    if (!audioCtx) return false;
    ctx = audioCtx;
    const decoded = await decodeAudioBytes(audioCtx, bytes);
    if (disposed || !decoded) return false;
    customSampleBuffer = decoded;
    params = normalizeInstrumentParams({
      ...params,
      presetId: "custom-sample",
      sampleName,
    });
    emitStatus({
      state: "sample-ready",
      zoneCount: 1,
      decodedZones: 1,
      message: `Sample: ${sampleName} (${decoded.duration.toFixed(2)}s)`,
    });
    return true;
  }

  function noteOn(midi: number, velocity = 100) {
    if (!Number.isFinite(midi)) return;
    const m = clampRange(Math.round(midi), 0, 127);
    const vel = clampRange(velocity, 1, 127) / 127;
    startVoice(`midi-${m}`, m, vel, 1, 0.5);
  }

  function noteOff(midi: number) {
    if (!Number.isFinite(midi)) return;
    const m = clampRange(Math.round(midi), 0, 127);
    releaseVoiceKey(`midi-${m}`, false);
  }

  function setVoice(
    voiceId: number,
    gate: boolean,
    midiFloat: number,
    amplitude: number,
    timbre: number,
  ) {
    const key = `voice-${Math.max(0, Math.round(voiceId))}`;
    if (!gate) {
      releaseVoiceKey(key, false);
      return;
    }
    const clampedMidi = clampRange(midiFloat, 12, 120);
    const clampedAmp = clamp01(amplitude);
    const clampedTimbre = clamp01(timbre);

    const existing = voices.get(key);
    if (existing && !existing.releasing && ctx) {
      updateVoiceState(
        existing,
        clampedMidi,
        clampedAmp,
        clampedTimbre,
        ctx.currentTime,
        mapInstrumentMacros(params),
      );
      return;
    }

    const pending = pendingVoices.get(key);
    if (pending) {
      pending.midiFloat = clampedMidi;
      pending.amplitude = clampedAmp;
      pending.timbre = clampedTimbre;
      return;
    }

    startVoice(key, clampedMidi, 0.9, clampedAmp, clampedTimbre);
  }

  function allNotesOff(immediate = false) {
    pendingVoices.clear();
    for (const key of [...voices.keys()]) {
      releaseVoiceKey(key, immediate);
    }
    if (immediate) {
      for (const v of [...releasingVoices]) {
        destroyVoiceNodes(v);
      }
      releasingVoices.clear();
    }
  }

  function dispose() {
    disposed = true;
    allNotesOff(true);
    const nodes: (AudioNodeLike | null)[] = [
      voiceSumGain,
      masterGain,
      outputMix,
      busSendGain,
      monitorGain,
      delaySendGain,
      delayNode,
      delayFeedbackGain,
      reverbSendGain,
      convolverNode,
    ];
    for (const n of nodes) {
      if (!n) continue;
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    connectedBusInput = null;
    voiceSumGain = null;
    masterGain = null;
    outputMix = null;
    busSendGain = null;
    monitorGain = null;
    delaySendGain = null;
    delayNode = null;
    delayFeedbackGain = null;
    reverbSendGain = null;
    convolverNode = null;
  }

  // Trigger initial preset load lazily when running with a preset
  if (params.presetId !== "custom-sample") {
    void ensurePresetLoaded(params.presetId);
  }

  return {
    updateParams,
    getParams: () => ({ ...params }),
    ensurePresetLoaded,
    setCustomSampleBuffer,
    loadSampleFileBytes,
    noteOn,
    noteOff,
    setVoice,
    allNotesOff,
    getActiveVoiceCount: () => voices.size,
    getStatus: () => ({ ...status }),
    dispose,
  };
}
