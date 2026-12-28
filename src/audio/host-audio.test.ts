import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createHostAudioBus,
  midiToFrequency,
  type AnalyserNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "./host-audio.ts";

function makeFakeAudioContext() {
  let state: AudioContextState = "suspended";
  let closed = false;
  const createdGains: (GainNodeLike & { connections: AudioNodeLike[] })[] = [];
  const createdOscs: (OscillatorNodeLike & {
    started: boolean;
    stoppedAt: number | null;
    connections: AudioNodeLike[];
  })[] = [];

  function makeParam(initial: number): AudioParamLike {
    return {
      value: initial,
      setValueAtTime(v: number) {
        this.value = v;
      },
      linearRampToValueAtTime(v: number) {
        this.value = v;
      },
      exponentialRampToValueAtTime(v: number) {
        this.value = v;
      },
      cancelScheduledValues() {},
    };
  }

  function makeNode(): {
    connections: AudioNodeLike[];
    connect(dest: AudioNodeLike): AudioNodeLike;
    disconnect(dest?: AudioNodeLike): void;
  } {
    const connections: AudioNodeLike[] = [];
    return {
      connections,
      connect(dest: AudioNodeLike) {
        connections.push(dest);
        return dest;
      },
      disconnect(dest?: AudioNodeLike) {
        if (!dest) {
          connections.length = 0;
          return;
        }
        const idx = connections.indexOf(dest);
        if (idx >= 0) connections.splice(idx, 1);
      },
    };
  }

  const destination = makeNode();

  const ctx: AudioContextLike & {
    close(): Promise<void>;
    readonly closed: boolean;
    readonly createdGains: typeof createdGains;
    readonly createdOscs: typeof createdOscs;
  } = {
    get state() {
      return state;
    },
    currentTime: 1.5,
    destination,
    get closed() {
      return closed;
    },
    createdGains,
    createdOscs,
    async resume() {
      state = "running";
    },
    async close() {
      closed = true;
      state = "closed";
    },
    createGain() {
      const base = makeNode();
      const g = {
        ...base,
        gain: makeParam(1),
      };
      createdGains.push(g);
      return g;
    },
    createOscillator() {
      const base = makeNode();
      const osc = {
        ...base,
        type: "sine" as OscillatorType,
        frequency: makeParam(440),
        started: false,
        stoppedAt: null as number | null,
        onended: null as (() => void) | null,
        start() {
          this.started = true;
        },
        stop(when = 0) {
          this.stoppedAt = when;
          if (this.onended) this.onended();
        },
      };
      createdOscs.push(osc);
      return osc;
    },
  };

  return ctx;
}

test("createHostAudioBus shares one AudioContext and returns stable stereo channel GainNodes", () => {
  let creations = 0;
  const fakeCtx = makeFakeAudioContext();
  const bus = createHostAudioBus(() => {
    creations += 1;
    return fakeCtx;
  });

  assert.equal(creations, 0, "AudioContext is lazy until requested");
  const mainA = bus.getChannelInput();
  const mainB = bus.getChannelInput("main");
  const aux = bus.getChannelInput("wheelz");

  assert.equal(creations, 1, "only one shared AudioContext is created");
  assert.ok(mainA);
  assert.equal(mainA, mainB, "same channel returns same GainNode");
  assert.notEqual(mainA, aux, "distinct channel name returns independent GainNode");
  assert.equal(mainA.channelCount, 2);
  assert.equal(mainA.channelCountMode, "explicit");
  assert.equal(fakeCtx.closed, false);
});

test("retainBraneConsumer gates OSC piano voice synthesis and releases active notes when last consumer unmounts", async () => {
  const fakeCtx = makeFakeAudioContext();
  const bus = createHostAudioBus(() => fakeCtx);

  // With zero consumers, noteOn is a no-op and does not allocate an AudioContext or oscillators
  bus.noteOn(60, 100);
  assert.equal(fakeCtx.createdOscs.length, 0);

  const releaseA = bus.retainBraneConsumer();
  const releaseB = bus.retainBraneConsumer();
  assert.equal(bus.consumerCount(), 2);

  bus.noteOn(69, 127);
  // Wait microtask for suspended -> resume() -> start()
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(fakeCtx.state, "running");
  assert.equal(fakeCtx.createdOscs.length, 1);
  const osc = fakeCtx.createdOscs[0];
  assert.equal(osc.started, true);
  assert.ok(Math.abs(osc.frequency.value - 440) < 1e-6);
  assert.ok(Math.abs(midiToFrequency(60) - 261.625565) < 1e-3);

  // Disposing first consumer keeps shared voice alive for second consumer
  releaseA();
  assert.equal(bus.consumerCount(), 1);
  assert.equal(osc.stoppedAt, null);

  // Disposing last consumer stops active voices without closing the shared AudioContext
  releaseB();
  assert.equal(bus.consumerCount(), 0);
  assert.notEqual(osc.stoppedAt, null);
  assert.equal(fakeCtx.closed, false);
});

test("getChannelAnalyser returns null when createAnalyser is absent and lazily taps GainNode when present", () => {
  const noAnalyserCtx = makeFakeAudioContext();
  const busWithout = createHostAudioBus(() => noAnalyserCtx);
  const inputWithout = busWithout.getChannelInput("main");
  assert.equal(busWithout.getChannelAnalyser("main"), null);
  assert.equal(busWithout.getChannelInput("main"), inputWithout);

  const createdAnalysers: (AnalyserNodeLike & { connections: AudioNodeLike[] })[] = [];
  const baseCtx = makeFakeAudioContext();
  const ctxWithAnalyser: AudioContextLike = {
    get state() {
      return baseCtx.state;
    },
    get currentTime() {
      return baseCtx.currentTime;
    },
    get destination() {
      return baseCtx.destination;
    },
    resume: () => baseCtx.resume(),
    createGain: () => baseCtx.createGain(),
    createOscillator: () => baseCtx.createOscillator(),
    createAnalyser() {
      const connections: AudioNodeLike[] = [];
      const node: AnalyserNodeLike & { connections: AudioNodeLike[] } = {
        fftSize: 2048,
        smoothingTimeConstant: 0.8,
        connections,
        connect(dest: AudioNodeLike) {
          connections.push(dest);
          return dest;
        },
        disconnect(dest?: AudioNodeLike) {
          if (!dest) {
            connections.length = 0;
            return;
          }
          const idx = connections.indexOf(dest);
          if (idx >= 0) connections.splice(idx, 1);
        },
      };
      createdAnalysers.push(node);
      return node;
    },
  };

  const busWith = createHostAudioBus(() => ctxWithAnalyser);
  const inputBefore = busWith.getChannelInput("main");
  const a1 = busWith.getChannelAnalyser("main");
  const a2 = busWith.getChannelAnalyser("main");
  const inputAfter = busWith.getChannelInput("main");

  assert.ok(a1);
  assert.equal(a1, a2, "same channel returns cached AnalyserNode");
  assert.equal(inputBefore, inputAfter, "GainNode identity must not change");
  assert.equal(createdAnalysers.length, 1);
  assert.equal(createdAnalysers[0].fftSize, 2048);
  assert.equal(createdAnalysers[0].smoothingTimeConstant, 0);
  const inputConnections = (inputBefore as GainNodeLike & { connections: AudioNodeLike[] })
    .connections;
  assert.ok(
    inputConnections.includes(createdAnalysers[0]),
    "channel GainNode must tap into the channel AnalyserNode",
  );
});

test("retainSynthConsumer refcounts active synth instances idempotently", () => {
  const fakeCtx = makeFakeAudioContext();
  const bus = createHostAudioBus(() => fakeCtx);
  assert.equal(bus.synthCount(), 0);

  const rel1 = bus.retainSynthConsumer();
  const rel2 = bus.retainSynthConsumer();
  assert.equal(bus.synthCount(), 2);

  rel1();
  rel1(); // idempotent double-release
  assert.equal(bus.synthCount(), 1);

  rel2();
  assert.equal(bus.synthCount(), 0);
});
