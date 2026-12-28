import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createHostAudioBus,
  type AudioNodeLike,
  type AudioParamLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../audio/host-audio.ts";
import { synthPanes } from "../../chrome/panes/synth.panes.ts";
import { describePaneCells, findNode, mergeNodes, panelBase } from "../../osc/describe.ts";
import { createDescriptionRegistry } from "../../osc/described.ts";
import {
  computeEffectiveParams,
  createSynthEngine,
  MAX_SYNTH_VOICES,
  type SynthAudioContextLike,
  type SynthBiquadFilterLike,
  type SynthBufferSourceLike,
  type SynthConvolverLike,
  type SynthDelayLike,
  type SynthWaveShaperLike,
} from "./synth-engine.ts";
import {
  decodeMidiArg,
  decodeNoteOnArgs,
  decodeVoiceArgs,
  describeSynthPanel,
  parseSynthOscMessage,
} from "./synth-osc.ts";
import {
  SYNTH_MACRO_DEFS,
  SYNTH_PRESETS,
  DEFAULT_SYNTH_PATCH,
  applyPresetToPatch,
  getSynthPreset,
  normalizeSynthPatch,
} from "./synth-presets.ts";

function makeFakeSynthContext() {
  let state: AudioContextState = "suspended";
  let closed = false;
  let now = 1.0;

  const createdOscs: (OscillatorNodeLike & {
    started: boolean;
    stoppedAt: number | null;
    connections: AudioNodeLike[];
  })[] = [];
  const createdFilters: (SynthBiquadFilterLike & { connections: AudioNodeLike[] })[] = [];
  const createdGains: (GainNodeLike & { connections: AudioNodeLike[] })[] = [];
  const createdShapers: SynthWaveShaperLike[] = [];
  const createdDelays: SynthDelayLike[] = [];
  const createdConvolvers: SynthConvolverLike[] = [];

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
      setTargetAtTime(v: number) {
        this.value = v;
      },
      cancelScheduledValues() {},
    };
  }

  function makeNode() {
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

  const ctx: SynthAudioContextLike & {
    close(): Promise<void>;
    readonly closed: boolean;
    advanceTime(dt: number): void;
    readonly createdOscs: typeof createdOscs;
    readonly createdFilters: typeof createdFilters;
    readonly createdGains: typeof createdGains;
    readonly createdShapers: typeof createdShapers;
    readonly createdDelays: typeof createdDelays;
    readonly createdConvolvers: typeof createdConvolvers;
  } = {
    get state() {
      return state;
    },
    get currentTime() {
      return now;
    },
    sampleRate: 44100,
    destination,
    get closed() {
      return closed;
    },
    advanceTime(dt: number) {
      now += dt;
    },
    createdOscs,
    createdFilters,
    createdGains,
    createdShapers,
    createdDelays,
    createdConvolvers,
    async resume() {
      state = "running";
    },
    async close() {
      closed = true;
      state = "closed";
    },
    createGain() {
      const g = { ...makeNode(), gain: makeParam(1) };
      createdGains.push(g);
      return g;
    },
    createOscillator() {
      const osc = {
        ...makeNode(),
        type: "sine" as OscillatorType,
        frequency: makeParam(440),
        detune: makeParam(0),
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
    createBiquadFilter() {
      const f = {
        ...makeNode(),
        type: "lowpass" as BiquadFilterType,
        frequency: makeParam(1000),
        detune: makeParam(0),
        Q: makeParam(1),
      };
      createdFilters.push(f);
      return f;
    },
    createWaveShaper() {
      const s: SynthWaveShaperLike = {
        ...makeNode(),
        curve: null,
        oversample: "none",
      };
      createdShapers.push(s);
      return s;
    },
    createDelay() {
      const d: SynthDelayLike = {
        ...makeNode(),
        delayTime: makeParam(0.25),
      };
      createdDelays.push(d);
      return d;
    },
    createConvolver() {
      const c: SynthConvolverLike = {
        ...makeNode(),
        buffer: null,
      };
      createdConvolvers.push(c);
      return c;
    },
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (ch: number) => data[ch],
      } as unknown as AudioBuffer;
    },
    createBufferSource() {
      const src: SynthBufferSourceLike = {
        ...makeNode(),
        buffer: null,
        loop: false,
        start() {},
        stop() {},
      };
      return src;
    },
  };

  return ctx;
}

test("SYNTH_PRESETS and normalizeSynthPatch keep all parameters bounded and JSON-safe", () => {
  assert.equal(SYNTH_PRESETS.length, 6);
  for (const name of [
    "Warm Brass",
    "Glass Bell",
    "Acid Bass",
    "Sub Pad",
    "Ring Pluck",
    "Trombone Lead",
  ]) {
    assert.ok(getSynthPreset(name), `Expected preset "${name}"`);
  }

  const clamped = normalizeSynthPatch({
    tone: 9,
    brightness: -2,
    cutoff: 50000,
    resonance: 100,
    osc2Semi: -99,
    delayFeedback: 0.99,
    filterType: "invalid" as unknown as "lowpass",
    audioChannel: "   ",
  });
  assert.equal(clamped.tone, 1);
  assert.equal(clamped.brightness, 0);
  assert.equal(clamped.cutoff, 18000);
  assert.equal(clamped.resonance, 20);
  assert.equal(clamped.osc2Semi, -24);
  assert.equal(clamped.delayFeedback, 0.85);
  assert.equal(clamped.filterType, "lowpass");
  assert.equal(clamped.audioChannel, "main");

  const next = applyPresetToPatch(
    { ...DEFAULT_SYNTH_PATCH, audioChannel: "aux", monitor: false },
    "acid-bass",
  );
  assert.ok(next);
  assert.equal(next.presetId, "acid-bass");
  assert.equal(next.audioChannel, "aux");
  assert.equal(next.monitor, false);
  assert.ok(next.resonance > 5);
});

test("computeEffectiveParams maps macro sliders musically without clamping distortion", () => {
  const dark = computeEffectiveParams({ ...DEFAULT_SYNTH_PATCH, brightness: 0, space: 0 });
  const bright = computeEffectiveParams({ ...DEFAULT_SYNTH_PATCH, brightness: 1, space: 1 });
  assert.ok(bright.cutoff > dark.cutoff * 4);
  assert.equal(dark.delayMix, 0);
  assert.ok(bright.delayMix > 0.2);
  assert.ok(bright.reverbMix > 0.3);
});

test("synth OSC decoders and describeSynthPanel + describePaneCells merge cleanly", () => {
  assert.deepEqual(
    decodeNoteOnArgs([
      { type: "int", value: 60 },
      { type: "int", value: 112 },
    ]),
    {
      midi: 60,
      velocity: 112,
    },
  );
  assert.equal(decodeMidiArg([{ type: "float", value: 64.4 }]), 64);

  const voice = decodeVoiceArgs([
    { type: "int", value: 2 },
    { type: "bool", value: true },
    { type: "float", value: 62.37 },
    { type: "float", value: 0.75 },
    { type: "float", value: 0.4 },
  ]);
  assert.deepEqual(voice, {
    voiceId: 2,
    gate: true,
    midiFloat: 62.37,
    amplitude: 0.75,
    timbre: 0.4,
  });

  const base = panelBase("synth");
  const panelNode = describeSynthPanel(base, DEFAULT_SYNTH_PATCH);
  const hostNode = describePaneCells(
    base,
    synthPanes,
    DEFAULT_SYNTH_PATCH as unknown as Record<string, unknown>,
  );
  const merged = mergeNodes(hostNode, panelNode);

  for (const m of SYNTH_MACRO_DEFS) {
    assert.ok(
      findNode(merged, `${base}/macro/${m.id}`),
      `Merged OSCQuery node missing macro/${m.id}`,
    );
  }
  assert.ok(findNode(merged, `${base}/preset`));
  assert.ok(findNode(merged, `${base}/all-notes-off`));
  assert.ok(findNode(merged, `${base}/morph`));
  assert.ok(findNode(merged, `${base}/cutoff`));
  assert.ok(findNode(merged, `${base}/lfoRate`));

  assert.deepEqual(
    parseSynthOscMessage("synth", "/exoskeleton/piano/note-on", [
      { type: "int", value: 60 },
      { type: "int", value: 100 },
    ]),
    { type: "note-on", midi: 60, velocity: 100 },
  );
  assert.deepEqual(
    parseSynthOscMessage("synth", "/exoskeleton/player/voice", [
      { type: "int", value: 0 },
      { type: "bool", value: true },
      { type: "float", value: 67.5 },
      { type: "float", value: 0.9 },
      { type: "float", value: 0.8 },
    ]),
    {
      type: "voice",
      voice: { voiceId: 0, gate: true, midiFloat: 67.5, amplitude: 0.9, timbre: 0.8 },
    },
  );
  assert.deepEqual(
    parseSynthOscMessage(
      "synth",
      `${base}/macro/brightness`,
      [{ type: "float", value: 0.88 }],
      panelNode,
    ),
    { type: "macro", name: "brightness", value: 0.88 },
  );
  assert.deepEqual(
    parseSynthOscMessage("synth", `${base}/preset`, [{ type: "string", value: "Glass Bell" }]),
    { type: "preset", presetId: "glass-bell" },
  );

  // Verify description registry merges host + panel parts under /exo/panel/synth
  const sent: string[] = [];
  const reg = createDescriptionRegistry({
    send: (addr) => {
      sent.push(addr);
    },
    subscribe: () => () => {},
  });
  reg.publishDescription("synth", "host", hostNode);
  reg.publishDescription("synth", "panel", panelNode);
  const all = reg.describeAll();
  assert.ok(all.CONTENTS?.synth?.CONTENTS?.macro?.CONTENTS?.tone);
  assert.ok(all.CONTENTS?.synth?.CONTENTS?.cutoff);
});

test("createSynthEngine handles polyphony, continuous setVoice glide, hostAudio routing, and clean dispose", async () => {
  const fakeCtx = makeFakeSynthContext();
  const bus = createHostAudioBus(() => fakeCtx);
  const releaseSynth = bus.retainSynthConsumer();
  assert.equal(bus.synthCount(), 1);

  const engine = createSynthEngine(DEFAULT_SYNTH_PATCH, {
    ensureContext: () => fakeCtx,
    getChannelInput: (ch) => bus.getChannelInput(ch),
  });

  // Trigger a note -> resumes suspended shared AudioContext and spawns voice
  engine.noteOn(69, 110);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(fakeCtx.state, "running");
  assert.equal(engine.getActiveVoiceCount(), 1);
  assert.ok(fakeCtx.createdFilters.length >= 1);
  assert.ok(fakeCtx.createdShapers.length >= 1);
  assert.ok(fakeCtx.createdDelays.length >= 1);
  assert.ok(fakeCtx.createdConvolvers.length >= 1);

  const mainInput = bus.getChannelInput("main") as GainNodeLike & { connections: AudioNodeLike[] };
  assert.ok(mainInput, "hostAudio main channel GainNode created");
  const connectedToMain = fakeCtx.createdGains.some((g) => g.connections.includes(mainInput));
  assert.equal(connectedToMain, true, "synth busSendGain must connect into hostAudio main channel");

  engine.noteOff(69);
  assert.equal(engine.getActiveVoiceCount(), 0);

  // Continuous voice expression: re-sending gate=true updates pitch/timbre without creating extra voice
  engine.setVoice(1, true, 60.0, 0.7, 0.4);
  assert.equal(engine.getActiveVoiceCount(), 1);
  const oscCountBeforeGlide = fakeCtx.createdOscs.length;
  engine.setVoice(1, true, 64.5, 0.9, 0.85);
  assert.equal(engine.getActiveVoiceCount(), 1);
  assert.equal(
    fakeCtx.createdOscs.length,
    oscCountBeforeGlide,
    "gliding setVoice must not retrigger oscillators",
  );
  engine.setVoice(1, false, 64.5, 0, 0.85);
  assert.equal(engine.getActiveVoiceCount(), 0);

  // Polyphony cap steals oldest when exceeding MAX_SYNTH_VOICES
  for (let i = 0; i < MAX_SYNTH_VOICES + 3; i++) {
    engine.noteOn(48 + i, 100);
  }
  assert.equal(engine.getActiveVoiceCount(), MAX_SYNTH_VOICES);

  engine.dispose();
  assert.equal(engine.getActiveVoiceCount(), 0);
  assert.equal(fakeCtx.closed, false, "synth dispose must NEVER close shared AudioContext");

  releaseSynth();
  assert.equal(bus.synthCount(), 0);
});
