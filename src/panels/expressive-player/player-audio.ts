// Direct Web Audio continuous voice engine used when `expressive-player`
// targets `"rmix-bae"` (driving `hostAudio.getChannelInput(audioChannel)` directly).
// Cleanly disconnects all voice/bus nodes on release or unmount and NEVER closes
// the shared AudioContext.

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
import { clamp01, clampRange } from "./player-surface.ts";

export interface DirectFilterLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface DirectAudioContextLike extends AudioContextLike {
  createBiquadFilter?(): DirectFilterLike;
}

export interface DirectBusAudioDeps {
  ensureContext?: () => DirectAudioContextLike | undefined;
  getChannelInput?: (channel?: string) => GainNodeLike | null;
}

export interface DirectBusAudioSettings {
  audioChannel: string;
  monitor: boolean;
}

interface DirectVoice {
  voiceId: number;
  midiFloat: number;
  amplitude: number;
  timbre: number;
  osc1: OscillatorNodeLike;
  osc2: OscillatorNodeLike;
  osc1Gain: GainNodeLike;
  osc2Gain: GainNodeLike;
  filter: DirectFilterLike | null;
  ampGain: GainNodeLike;
  releaseTimer?: ReturnType<typeof setTimeout>;
}

export interface DirectBusAudio {
  setVoice(
    voiceId: number,
    gate: boolean,
    midiFloat: number,
    amplitude: number,
    timbre: number,
  ): void;
  updateSettings(next: Partial<DirectBusAudioSettings>): void;
  allNotesOff(immediate?: boolean): void;
  getActiveVoiceCount(): number;
  dispose(): void;
}

function setSmooth(param: AudioParamLike | undefined, value: number, now: number, tc = 0.014) {
  if (!param || !Number.isFinite(value)) return;
  if (typeof param.setTargetAtTime === "function") {
    param.setTargetAtTime(value, now, Math.max(0.002, tc));
  } else {
    param.setValueAtTime(value, now);
  }
}

export function createDirectBusAudio(
  initial: Partial<DirectBusAudioSettings> = {},
  deps: DirectBusAudioDeps = {},
): DirectBusAudio {
  const ensureCtx =
    deps.ensureContext ?? (() => ensureHostAudioContext() as DirectAudioContextLike | undefined);
  const getBusInput = deps.getChannelInput ?? ((ch?: string) => getHostBraneInput(ch));

  let settings: DirectBusAudioSettings = {
    audioChannel: initial.audioChannel?.trim() || "main",
    monitor: initial.monitor !== false,
  };

  let ctx: DirectAudioContextLike | null = null;
  let disposed = false;
  let voiceSumGain: GainNodeLike | null = null;
  let busSendGain: GainNodeLike | null = null;
  let monitorGain: GainNodeLike | null = null;
  let connectedBusInput: GainNodeLike | null = null;

  const voices = new Map<number, DirectVoice>();
  const releasingVoices = new Set<DirectVoice>();
  const pendingVoices = new Map<
    number,
    { gen: number; midiFloat: number; amplitude: number; timbre: number }
  >();
  let voiceGen = 0;

  function ensureBuses(): boolean {
    if (disposed) return false;
    const audioCtx = ctx ?? ensureCtx() ?? null;
    if (!audioCtx) return false;
    ctx = audioCtx;

    if (!voiceSumGain) {
      voiceSumGain = audioCtx.createGain();
      voiceSumGain.gain.value = 0.85;

      busSendGain = audioCtx.createGain();
      busSendGain.gain.value = 1;
      voiceSumGain.connect(busSendGain);

      monitorGain = audioCtx.createGain();
      monitorGain.gain.value = settings.monitor ? 0.45 : 0;
      voiceSumGain.connect(monitorGain);
      monitorGain.connect(audioCtx.destination);
    }

    const nextBus = getBusInput(settings.audioChannel);
    if (connectedBusInput !== nextBus && busSendGain) {
      if (connectedBusInput) {
        try {
          busSendGain.disconnect(connectedBusInput);
        } catch {
          /* ignore */
        }
      }
      connectedBusInput = nextBus;
      if (connectedBusInput) {
        busSendGain.connect(connectedBusInput);
      }
    }

    if (monitorGain) {
      monitorGain.gain.value = settings.monitor ? 0.45 : 0;
    }
    return true;
  }

  function destroyVoice(v: DirectVoice) {
    releasingVoices.delete(v);
    if (v.releaseTimer !== undefined) {
      clearTimeout(v.releaseTimer);
      v.releaseTimer = undefined;
    }
    for (const osc of [v.osc1, v.osc2]) {
      osc.onended = null;
      try {
        osc.stop();
      } catch {
        /* ignore */
      }
      try {
        osc.disconnect();
      } catch {
        /* ignore */
      }
    }
    for (const node of [v.osc1Gain, v.osc2Gain, v.filter, v.ampGain]) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  function releaseVoice(voiceId: number, immediate = false) {
    pendingVoices.delete(voiceId);
    const v = voices.get(voiceId);
    if (!v) return;
    voices.delete(voiceId);

    if (immediate || !ctx) {
      destroyVoice(v);
      return;
    }

    releasingVoices.add(v);
    const now = ctx.currentTime;
    const rel = 0.08;
    try {
      v.ampGain.gain.cancelScheduledValues(now);
      v.ampGain.gain.setValueAtTime(Math.max(v.ampGain.gain.value, 0.0001), now);
      v.ampGain.gain.exponentialRampToValueAtTime(0.0001, now + rel);
      v.osc1.stop(now + rel + 0.02);
      v.osc2.stop(now + rel + 0.02);
    } catch {
      destroyVoice(v);
      return;
    }

    if (releasingVoices.has(v)) {
      v.releaseTimer = setTimeout(
        () => {
          destroyVoice(v);
        },
        Math.ceil((rel + 0.04) * 1000),
      );
    }
  }

  function applyVoiceValues(v: DirectVoice, midiFloat: number, amplitude: number, timbre: number) {
    if (!ctx) return;
    v.midiFloat = midiFloat;
    v.amplitude = amplitude;
    v.timbre = timbre;
    const now = ctx.currentTime;
    const freq = midiToFrequency(midiFloat);
    setSmooth(v.osc1.frequency, freq, now, 0.01);
    setSmooth(v.osc2.frequency, freq * 1.003, now, 0.01);
    setSmooth(v.osc1Gain.gain, 0.65 - timbre * 0.2, now, 0.015);
    setSmooth(v.osc2Gain.gain, 0.15 + timbre * 0.35, now, 0.015);
    setSmooth(v.ampGain.gain, clamp01(amplitude) * 0.35, now, 0.015);
    if (v.filter) {
      const cutoff = 220 + timbre * 4600;
      setSmooth(v.filter.frequency, cutoff, now, 0.018);
      setSmooth(v.filter.Q, 1.4 + timbre * 2.4, now, 0.018);
    }
  }

  function launchVoice(voiceId: number, midiFloat: number, amplitude: number, timbre: number) {
    if (disposed || !ctx || !voiceSumGain) return;
    if (voices.has(voiceId)) releaseVoice(voiceId, true);

    const now = ctx.currentTime;
    const freq = midiToFrequency(midiFloat);
    const osc1 = ctx.createOscillator();
    osc1.type = "triangle";
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = ctx.createOscillator();
    osc2.type = "sawtooth";
    osc2.frequency.setValueAtTime(freq * 1.003, now);

    const osc1Gain = ctx.createGain();
    osc1Gain.gain.value = 0.55;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.25;

    const filter = typeof ctx.createBiquadFilter === "function" ? ctx.createBiquadFilter() : null;
    if (filter) {
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(220 + timbre * 4600, now);
      filter.Q.setValueAtTime(1.4 + timbre * 2.4, now);
    }

    const ampGain = ctx.createGain();
    ampGain.gain.setValueAtTime(0, now);
    ampGain.gain.linearRampToValueAtTime(clamp01(amplitude) * 0.35, now + 0.012);

    osc1.connect(osc1Gain);
    osc2.connect(osc2Gain);
    if (filter) {
      osc1Gain.connect(filter);
      osc2Gain.connect(filter);
      filter.connect(ampGain);
    } else {
      osc1Gain.connect(ampGain);
      osc2Gain.connect(ampGain);
    }
    ampGain.connect(voiceSumGain);

    const voice: DirectVoice = {
      voiceId,
      midiFloat,
      amplitude,
      timbre,
      osc1,
      osc2,
      osc1Gain,
      osc2Gain,
      filter,
      ampGain,
    };

    osc1.onended = () => {
      if (!voices.has(voiceId)) {
        destroyVoice(voice);
      }
    };

    osc1.start(now);
    osc2.start(now);
    voices.set(voiceId, voice);
    applyVoiceValues(voice, midiFloat, amplitude, timbre);
  }

  function setVoice(
    voiceId: number,
    gate: boolean,
    midiFloat: number,
    amplitude: number,
    timbre: number,
  ) {
    if (disposed || !Number.isFinite(voiceId)) return;
    const safeId = Math.max(0, Math.round(voiceId));
    if (!gate) {
      releaseVoice(safeId);
      return;
    }
    if (!Number.isFinite(midiFloat)) return;
    const safeMidi = clampRange(midiFloat, 12, 120);
    const safeAmp = clamp01(Number.isFinite(amplitude) ? amplitude : 0.8);
    const safeTimbre = clamp01(Number.isFinite(timbre) ? timbre : 0.5);

    if (!ensureBuses() || !ctx) return;

    const existing = voices.get(safeId);
    if (existing) {
      applyVoiceValues(existing, safeMidi, safeAmp, safeTimbre);
      return;
    }

    if (ctx.state === "suspended") {
      const pending = pendingVoices.get(safeId);
      if (pending) {
        pending.midiFloat = safeMidi;
        pending.amplitude = safeAmp;
        pending.timbre = safeTimbre;
        return;
      }
      const gen = ++voiceGen;
      pendingVoices.set(safeId, {
        gen,
        midiFloat: safeMidi,
        amplitude: safeAmp,
        timbre: safeTimbre,
      });
      void ctx
        .resume()
        .then(() => {
          const cur = pendingVoices.get(safeId);
          if (!cur || cur.gen !== gen || disposed) return;
          pendingVoices.delete(safeId);
          launchVoice(safeId, cur.midiFloat, cur.amplitude, cur.timbre);
        })
        .catch(() => {
          const cur = pendingVoices.get(safeId);
          if (cur?.gen === gen) pendingVoices.delete(safeId);
        });
      return;
    }

    pendingVoices.delete(safeId);
    launchVoice(safeId, safeMidi, safeAmp, safeTimbre);
  }

  function updateSettings(next: Partial<DirectBusAudioSettings>) {
    settings = {
      audioChannel:
        next.audioChannel !== undefined
          ? next.audioChannel.trim() || "main"
          : settings.audioChannel,
      monitor: next.monitor !== undefined ? Boolean(next.monitor) : settings.monitor,
    };
    if (ctx) {
      ensureBuses();
    }
  }

  function allNotesOff(immediate = false) {
    pendingVoices.clear();
    for (const id of [...voices.keys()]) {
      releaseVoice(id, immediate);
    }
    voices.clear();
    if (immediate) {
      for (const rv of [...releasingVoices]) {
        destroyVoice(rv);
      }
      releasingVoices.clear();
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    allNotesOff(true);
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
    for (const n of [voiceSumGain, busSendGain, monitorGain]) {
      if (!n) continue;
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    voiceSumGain = null;
    busSendGain = null;
    monitorGain = null;
    ctx = null;
  }

  return {
    setVoice,
    updateSettings,
    allNotesOff,
    getActiveVoiceCount: () => voices.size,
    dispose,
  };
}
