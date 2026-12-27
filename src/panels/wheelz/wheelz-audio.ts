// Web Audio routing for the Exoskeleton-native `wheelz` panel.
//
// Wires both <audio> playback (cached via WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>
// so React StrictMode remounts never throw InvalidStateError) and built-in harmonic
// chime/tone synthesis through a pinned two-branch gain graph:
//   source -> braneSendGain (gain = braneDrive) -> getHostBraneInput(audioChannel)
//   source -> monitorGain   (gain = monitor ? volume : 0) -> audioContext.destination
//
// Teardown and channel switches perform targeted disconnects only and NEVER
// close the shared AudioContext or disconnect the shared brane bus node.

import {
  ensureHostAudioContext,
  getHostBraneInput,
  type AudioContextLike,
  type AudioNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../audio/host-audio.ts";
import type { BuiltInSynthPreset } from "./wheelz-client.ts";

export interface WheelzAudioContextLike extends AudioContextLike {
  createMediaElementSource?(mediaElement: HTMLMediaElement): MediaElementAudioSourceNode;
  close?: () => Promise<void>;
}

export interface WheelzAudioDeps {
  ensureContext?: () => WheelzAudioContextLike | undefined;
  getBraneInput?: (channel?: string) => GainNodeLike | null;
}

export interface WheelzGainSettings {
  audioChannel: string;
  braneDrive: number;
  monitor: boolean;
  volume: number;
}

// Module-level WeakMap so React StrictMode double-mounts reuse the same
// MediaElementAudioSourceNode for a given <audio> element.
const mediaElementSourceCache = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();

export function getOrCreateMediaElementSource(
  audioContext: WheelzAudioContextLike,
  audioElement: HTMLMediaElement,
): MediaElementAudioSourceNode | null {
  const existing = mediaElementSourceCache.get(audioElement);
  if (existing) {
    return existing;
  }
  if (typeof audioContext.createMediaElementSource !== "function") {
    return null;
  }
  const sourceNode = audioContext.createMediaElementSource(audioElement);
  mediaElementSourceCache.set(audioElement, sourceNode);
  return sourceNode;
}

export function prepareCorsMediaElement(audioElement: HTMLMediaElement): void {
  if (audioElement.crossOrigin !== "anonymous") {
    audioElement.crossOrigin = "anonymous";
  }
}

export interface WheelzAudioRouter {
  attachMediaElement(audioElement: HTMLMediaElement): boolean;
  detachMediaElement(): void;
  startBuiltInSynth(preset: BuiltInSynthPreset): boolean;
  stopBuiltInSynth(): void;
  updateSettings(next: Partial<WheelzGainSettings>): void;
  resume(): Promise<void>;
  dispose(): void;
  getState(): WheelzGainSettings & {
    mediaAttached: boolean;
    synthActive: boolean;
  };
}

export function createWheelzAudioRouter(
  initial: Partial<WheelzGainSettings> = {},
  deps: WheelzAudioDeps = {},
): WheelzAudioRouter {
  const ensureCtx =
    deps.ensureContext ?? (() => ensureHostAudioContext() as WheelzAudioContextLike | undefined);
  const getBrane = deps.getBraneInput ?? ((ch?: string) => getHostBraneInput(ch));

  let settings: WheelzGainSettings = {
    audioChannel: initial.audioChannel?.trim() || "main",
    braneDrive:
      typeof initial.braneDrive === "number" && Number.isFinite(initial.braneDrive)
        ? Math.max(0, Math.min(2, initial.braneDrive))
        : 1,
    monitor: initial.monitor !== false,
    volume:
      typeof initial.volume === "number" && Number.isFinite(initial.volume)
        ? Math.max(0, Math.min(1, initial.volume))
        : 0.85,
  };

  let ctx: WheelzAudioContextLike | null = null;
  let braneSendGain: GainNodeLike | null = null;
  let monitorGain: GainNodeLike | null = null;
  let connectedBraneInput: GainNodeLike | null = null;

  let attachedSource: AudioNodeLike | null = null;
  let synthMixGain: GainNodeLike | null = null;
  let synthOscs: OscillatorNodeLike[] = [];
  let synthPulseTimer: ReturnType<typeof setInterval> | null = null;

  function applyGains() {
    if (braneSendGain) {
      braneSendGain.gain.value = settings.braneDrive;
    }
    if (monitorGain) {
      monitorGain.gain.value = settings.monitor ? settings.volume : 0;
    }
  }

  function ensureBuses(): boolean {
    const audioCtx = ctx ?? ensureCtx() ?? null;
    if (!audioCtx) return false;
    ctx = audioCtx;

    if (!braneSendGain) {
      braneSendGain = audioCtx.createGain();
    }
    if (!monitorGain) {
      monitorGain = audioCtx.createGain();
      monitorGain.connect(audioCtx.destination);
    }

    const nextBrane = getBrane(settings.audioChannel);
    if (connectedBraneInput !== nextBrane) {
      if (connectedBraneInput) {
        try {
          braneSendGain.disconnect(connectedBraneInput);
        } catch {
          /* already disconnected */
        }
      }
      connectedBraneInput = nextBrane;
      if (connectedBraneInput) {
        braneSendGain.connect(connectedBraneInput);
      }
    }

    applyGains();
    return true;
  }

  function connectSourceToBuses(source: AudioNodeLike) {
    if (!braneSendGain || !monitorGain) return;
    source.connect(braneSendGain);
    source.connect(monitorGain);
  }

  function disconnectSourceFromBuses(source: AudioNodeLike | null) {
    if (!source) return;
    if (braneSendGain) {
      try {
        source.disconnect(braneSendGain);
      } catch {
        /* ignore */
      }
    }
    if (monitorGain) {
      try {
        source.disconnect(monitorGain);
      } catch {
        /* ignore */
      }
    }
  }

  function attachMediaElement(audioElement: HTMLMediaElement): boolean {
    prepareCorsMediaElement(audioElement);
    if (!ensureBuses() || !ctx) return false;
    const sourceNode = getOrCreateMediaElementSource(ctx, audioElement);
    if (!sourceNode) return false;
    const asLike = sourceNode as unknown as AudioNodeLike;
    if (attachedSource === asLike) {
      return true;
    }
    disconnectSourceFromBuses(attachedSource);
    attachedSource = asLike;
    connectSourceToBuses(attachedSource);
    return true;
  }

  function detachMediaElement() {
    disconnectSourceFromBuses(attachedSource);
    attachedSource = null;
  }

  function stopBuiltInSynth() {
    if (synthPulseTimer !== null) {
      clearInterval(synthPulseTimer);
      synthPulseTimer = null;
    }
    for (const osc of synthOscs) {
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
    synthOscs = [];
    if (synthMixGain) {
      disconnectSourceFromBuses(synthMixGain);
      try {
        synthMixGain.disconnect();
      } catch {
        /* ignore */
      }
      synthMixGain = null;
    }
  }

  function startBuiltInSynth(preset: BuiltInSynthPreset): boolean {
    stopBuiltInSynth();
    if (!ensureBuses() || !ctx) return false;

    const mix = ctx.createGain();
    mix.gain.value = 0.28;
    synthMixGain = mix;
    connectSourceToBuses(mix);

    const now = ctx.currentTime;
    const oscs: OscillatorNodeLike[] = [];
    const ratios = preset.chordRatios.slice(0, 4);
    for (let i = 0; i < ratios.length; i++) {
      const ratio = ratios[i];
      const osc = ctx.createOscillator();
      const partialGain = ctx.createGain();
      osc.type = i === 0 ? "sine" : i === 1 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(preset.baseHz * ratio, now);
      partialGain.gain.value = i === 0 ? 0.55 : 0.2 / i;
      osc.connect(partialGain);
      partialGain.connect(mix);
      osc.onended = () => {
        try {
          partialGain.disconnect();
        } catch {
          /* ignore */
        }
      };
      osc.start(now);
      oscs.push(osc);
    }
    synthOscs = oscs;

    // Gentle rhythmic pulse aligned to preset tempo so membrane waves breathe.
    const beatMs = Math.max(250, Math.round(60000 / Math.max(40, preset.tempoBpm)));
    let step = 0;
    synthPulseTimer = setInterval(() => {
      if (!ctx || !synthMixGain) return;
      step = (step + 1) % ratios.length;
      const t = ctx.currentTime;
      const rootRatio = step === 0 ? 1 : ratios[step % ratios.length];
      if (synthOscs[1]) {
        synthOscs[1].frequency.setValueAtTime(preset.baseHz * rootRatio, t);
      }
      try {
        synthMixGain.gain.cancelScheduledValues(t);
        synthMixGain.gain.setValueAtTime(0.42, t);
        synthMixGain.gain.linearRampToValueAtTime(0.18, t + Math.min(0.35, beatMs / 1200));
      } catch {
        /* ignore mock AudioParam errors */
      }
    }, beatMs);

    return true;
  }

  function updateSettings(next: Partial<WheelzGainSettings>) {
    const prevChannel = settings.audioChannel;
    settings = {
      audioChannel:
        next.audioChannel !== undefined
          ? next.audioChannel.trim() || "main"
          : settings.audioChannel,
      braneDrive:
        typeof next.braneDrive === "number" && Number.isFinite(next.braneDrive)
          ? Math.max(0, Math.min(2, next.braneDrive))
          : settings.braneDrive,
      monitor: next.monitor !== undefined ? Boolean(next.monitor) : settings.monitor,
      volume:
        typeof next.volume === "number" && Number.isFinite(next.volume)
          ? Math.max(0, Math.min(1, next.volume))
          : settings.volume,
    };

    if (next.audioChannel !== undefined && settings.audioChannel !== prevChannel && braneSendGain) {
      ensureBuses();
    } else {
      applyGains();
    }
  }

  async function resume(): Promise<void> {
    const audioCtx = ctx ?? ensureCtx() ?? null;
    if (!audioCtx) return;
    ctx = audioCtx;
    if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
      try {
        await audioCtx.resume();
      } catch {
        /* browser awaiting gesture */
      }
    }
  }

  function dispose() {
    stopBuiltInSynth();
    detachMediaElement();
    if (braneSendGain) {
      if (connectedBraneInput) {
        try {
          braneSendGain.disconnect(connectedBraneInput);
        } catch {
          /* ignore */
        }
      }
      try {
        braneSendGain.disconnect();
      } catch {
        /* ignore */
      }
      braneSendGain = null;
    }
    connectedBraneInput = null;
    if (monitorGain) {
      if (ctx) {
        try {
          monitorGain.disconnect(ctx.destination);
        } catch {
          /* ignore */
        }
      }
      try {
        monitorGain.disconnect();
      } catch {
        /* ignore */
      }
      monitorGain = null;
    }
  }

  return {
    attachMediaElement,
    detachMediaElement,
    startBuiltInSynth,
    stopBuiltInSynth,
    updateSettings,
    resume,
    dispose,
    getState: () => ({
      ...settings,
      mediaAttached: Boolean(attachedSource),
      synthActive: synthOscs.length > 0,
    }),
  };
}
