// Shared Web Audio host context and named stereo input buses for Exoskeleton.
//
// Components hosted in the same page (rmix-bae, wheelz, OSC instruments)
// share one Web Audio context so an audio source can feed the brane's
// stereo analysers directly without a webview boundary, and disposing one
// panel never closes the shared AudioContext or breaks sibling connections.

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
  setTargetAtTime?(target: number, startTime: number, timeConstant: number): void;
  cancelScheduledValues(startTime: number): void;
}

export interface AudioNodeLike {
  channelCount?: number;
  channelCountMode?: string;
  channelInterpretation?: string;
  connect(destinationNode: AudioNodeLike, output?: number, input?: number): AudioNodeLike;
  disconnect(destinationNode?: AudioNodeLike): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface AnalyserNodeLike extends AudioNodeLike {
  fftSize: number;
  smoothingTimeConstant: number;
  getFloatTimeDomainData?(array: Float32Array): void;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  readonly detune?: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
  onended: (() => void) | null;
}

export interface AudioContextLike {
  readonly state: AudioContextState;
  readonly currentTime: number;
  readonly sampleRate?: number;
  readonly destination: AudioNodeLike;
  resume(): Promise<void>;
  createGain(): GainNodeLike;
  createOscillator(): OscillatorNodeLike;
  createAnalyser?(): AnalyserNodeLike;
}

export interface HostAudioBus {
  /** Lazily obtain the shared host AudioContext (null when Web Audio is unavailable, e.g. Node). */
  ensureContext(): AudioContextLike | null;
  /** Return the shared stereo input GainNode for `channel` (defaults to `"main"`). */
  getChannelInput(channel?: string): GainNodeLike | null;
  /** Lazily tap a 2048-FFT AnalyserNode onto `getChannelInput(channel)` without altering GainNode identity. */
  getChannelAnalyser(channel?: string): AnalyserNode | null;
  /** Track active brane consumers so OSC piano notes only synthesize when at least one brane listens. */
  retainBraneConsumer(): () => void;
  /** Number of currently mounted brane consumers. */
  consumerCount(): number;
  /** Track active synth panel consumers so fallback sine bridges yield without double-triggering. */
  retainSynthConsumer(): () => void;
  /** Number of currently mounted synth panel consumers. */
  synthCount(): number;
  /** Synthesize an OSC piano note into `getChannelInput(channel)` (and speakers when `toDestination` is true). */
  noteOn(
    midi: number,
    velocity?: number,
    opts?: { channel?: string; toDestination?: boolean },
  ): void;
  /** Release an active OSC piano note. */
  noteOff(midi: number): void;
  /** Stop and clear all active OSC piano voices immediately. */
  allNotesOff(): void;
}

const ATTACK_SEC = 0.01;
const RELEASE_SEC = 0.12;

export function midiToFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function defaultCreateAudioContext(): AudioContextLike | null {
  if (typeof globalThis === "undefined") return null;
  const g = globalThis as unknown as {
    AudioContext?: new (opts?: AudioContextOptions) => AudioContext;
    webkitAudioContext?: new (opts?: AudioContextOptions) => AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor({ latencyHint: "interactive" }) as unknown as AudioContextLike;
}

export function createHostAudioBus(
  createContext: () => AudioContextLike | null = defaultCreateAudioContext,
): HostAudioBus {
  let ctx: AudioContextLike | null = null;
  let gestureHooked = false;
  const channels = new Map<string, GainNodeLike>();
  const analysers = new Map<string, AnalyserNodeLike>();
  const voices = new Map<number, { osc: OscillatorNodeLike; gain: GainNodeLike }>();
  let consumers = 0;
  let synthConsumers = 0;

  function hookUserGestureResume(targetCtx: AudioContextLike) {
    if (gestureHooked || typeof window === "undefined") return;
    if (typeof window.addEventListener !== "function") return;
    gestureHooked = true;
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    const cleanup = () => {
      for (const ev of events) {
        window.removeEventListener(ev, wake, true);
      }
    };
    const wake = () => {
      if (targetCtx.state === "running") {
        cleanup();
        return;
      }
      if (targetCtx.state === "suspended") {
        void targetCtx
          .resume()
          .then(() => {
            if (targetCtx.state === "running") cleanup();
          })
          .catch(() => {
            /* browser still awaiting user gesture */
          });
      }
    };
    for (const ev of events) {
      window.addEventListener(ev, wake, { capture: true, passive: true });
    }
  }

  function ensureContext(): AudioContextLike | null {
    if (!ctx) {
      ctx = createContext();
      if (ctx) hookUserGestureResume(ctx);
    }
    return ctx;
  }

  function getChannelInput(channel = "main"): GainNodeLike | null {
    const key = channel.trim() || "main";
    const existing = channels.get(key);
    if (existing) return existing;
    const audioCtx = ensureContext();
    if (!audioCtx) return null;
    const node = audioCtx.createGain();
    node.gain.value = 1;
    node.channelCount = 2;
    node.channelCountMode = "explicit";
    node.channelInterpretation = "speakers";
    channels.set(key, node);
    return node;
  }

  function getChannelAnalyser(channel = "main"): AnalyserNode | null {
    const key = channel.trim() || "main";
    const existing = analysers.get(key);
    if (existing) return existing as unknown as AnalyserNode;
    const audioCtx = ensureContext();
    if (!audioCtx || typeof audioCtx.createAnalyser !== "function") return null;
    const bus = getChannelInput(key);
    if (!bus) return null;
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    bus.connect(analyser);
    // Keep the analyser scheduled in Chromium's Web Audio pull graph even when
    // no speaker monitor or downstream brane connects to destination.
    const silentSink = audioCtx.createGain();
    silentSink.gain.value = 0;
    analyser.connect(silentSink);
    silentSink.connect(audioCtx.destination);
    analysers.set(key, analyser);
    return analyser as unknown as AnalyserNode;
  }

  function releaseVoice(midi: number, releaseSec = RELEASE_SEC) {
    const voice = voices.get(midi);
    if (!voice || !ctx) return;
    voices.delete(midi);
    const now = ctx.currentTime;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 0.0001), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + releaseSec);
      voice.osc.stop(now + releaseSec + 0.02);
    } catch {
      try {
        voice.gain.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  function allNotesOff() {
    for (const midi of [...voices.keys()]) {
      releaseVoice(midi, 0.015);
    }
    voices.clear();
  }

  function retainBraneConsumer(): () => void {
    consumers += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      consumers = Math.max(0, consumers - 1);
      if (consumers === 0) {
        allNotesOff();
      }
    };
  }

  function retainSynthConsumer(): () => void {
    synthConsumers += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      synthConsumers = Math.max(0, synthConsumers - 1);
    };
  }

  function noteOn(
    midi: number,
    velocity = 100,
    opts?: { channel?: string; toDestination?: boolean },
  ) {
    if (consumers <= 0) return;
    if (!Number.isFinite(midi)) return;
    const audioCtx = ensureContext();
    const bus = getChannelInput(opts?.channel ?? "main");
    if (!audioCtx || !bus) return;

    const start = () => {
      if (voices.has(midi)) {
        releaseVoice(midi, 0.02);
      }
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(midiToFrequency(midi), now);

      const clampedVel = Math.max(1, Math.min(127, velocity));
      const peak = (clampedVel / 127) * 0.24;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(peak, now + ATTACK_SEC);

      osc.connect(gain);
      gain.connect(bus);
      if (opts?.toDestination !== false) {
        gain.connect(audioCtx.destination);
      }
      osc.onended = () => {
        try {
          gain.disconnect();
        } catch {
          /* ignore */
        }
      };
      osc.start(now);
      voices.set(midi, { osc, gain });
    };

    if (audioCtx.state === "suspended") {
      void audioCtx
        .resume()
        .then(start)
        .catch(() => {
          /* resume blocked without gesture */
        });
    } else {
      start();
    }
  }

  function noteOff(midi: number) {
    if (!Number.isFinite(midi)) return;
    releaseVoice(midi);
  }

  return {
    ensureContext,
    getChannelInput,
    getChannelAnalyser,
    retainBraneConsumer,
    consumerCount: () => consumers,
    retainSynthConsumer,
    synthCount: () => synthConsumers,
    noteOn,
    noteOff,
    allNotesOff,
  };
}

export const hostAudio = createHostAudioBus();

/** Convenience helpers typed to DOM Web Audio interfaces for browser components (rmix-bae, wheelz). */
export function ensureHostAudioContext(): AudioContext | undefined {
  return (hostAudio.ensureContext() as unknown as AudioContext | null) ?? undefined;
}

export function getHostBraneInput(channel = "main"): GainNode | null {
  return hostAudio.getChannelInput(channel) as unknown as GainNode | null;
}
