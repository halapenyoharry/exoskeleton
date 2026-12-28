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
  const createdBufferSources: (SynthBufferSourceLike & { connections: AudioNodeLike[] })[] = [];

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
    readonly createdBufferSources: typeof createdBufferSources;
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
    createdBufferSources,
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
      const src: SynthBufferSourceLike & { connections: AudioNodeLike[] } = {
        ...makeNode(),
        buffer: null,
        loop: false,
        start() {},
        stop() {},
      };
      createdBufferSources.push(src);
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

test("regression 1: destroyVoiceNodes disconnects incoming noiseSource and lfoOsc edges", async () => {
  const fakeCtx = makeFakeSynthContext();
  await fakeCtx.resume();
  const bus = createHostAudioBus(() => fakeCtx);
  const engine = createSynthEngine(DEFAULT_SYNTH_PATCH, {
    ensureContext: () => fakeCtx,
    getChannelInput: (ch) => bus.getChannelInput(ch),
  });

  engine.noteOn(60, 100);
  const lfoOsc = fakeCtx.createdOscs[0];
  const noiseSrc = fakeCtx.createdBufferSources[0];
  assert.ok(lfoOsc.connections.length >= 2, "LFO must connect to voice pitch & filter gains");
  assert.equal(noiseSrc.connections.length, 1, "noiseSource must connect to voice noiseGain");

  engine.noteOff(60);
  assert.equal(lfoOsc.connections.length, 0, "LFO edges must disconnect when voice is destroyed");
  assert.equal(
    noiseSrc.connections.length,
    0,
    "noiseSource edge must disconnect when voice is destroyed",
  );

  engine.dispose();
});

test("regression 2: dispose tears down in-flight releasing voices immediately", async () => {
  const base = makeFakeSynthContext();
  await base.resume();
  const deferredOscs: { stopCalls: number[]; connections: AudioNodeLike[] }[] = [];
  const asyncCtx: SynthAudioContextLike = {
    get state() {
      return base.state;
    },
    get currentTime() {
      return base.currentTime;
    },
    sampleRate: base.sampleRate,
    destination: base.destination,
    resume: () => base.resume(),
    createGain: () => base.createGain(),
    createBiquadFilter: () => base.createBiquadFilter?.() as SynthBiquadFilterLike,
    createWaveShaper: () => base.createWaveShaper?.() as SynthWaveShaperLike,
    createDelay: () => base.createDelay?.() as SynthDelayLike,
    createConvolver: () => base.createConvolver?.() as SynthConvolverLike,
    createBuffer: (c, l, s) => base.createBuffer?.(c, l, s) as AudioBuffer,
    createBufferSource: () => base.createBufferSource?.() as SynthBufferSourceLike,
    createOscillator() {
      const osc = base.createOscillator();
      const rec = { stopCalls: [] as number[], connections: [] as AudioNodeLike[] };
      deferredOscs.push(rec);
      return {
        ...osc,
        connect(dest: AudioNodeLike) {
          rec.connections.push(dest);
          return osc.connect(dest);
        },
        disconnect(dest?: AudioNodeLike) {
          if (!dest) rec.connections.length = 0;
          else {
            const idx = rec.connections.indexOf(dest);
            if (idx >= 0) rec.connections.splice(idx, 1);
          }
          osc.disconnect(dest);
        },
        // Do NOT invoke onended synchronously when scheduled in future
        stop(when = 0) {
          rec.stopCalls.push(when);
        },
      };
    },
  };

  const bus = createHostAudioBus(() => asyncCtx);
  const engine = createSynthEngine(
    { ...DEFAULT_SYNTH_PATCH, ampRelease: 2.0, filterRelease: 2.0 },
    {
      ensureContext: () => asyncCtx,
      getChannelInput: (ch) => bus.getChannelInput(ch),
    },
  );

  engine.noteOn(64, 100);
  assert.equal(engine.getActiveVoiceCount(), 1);

  // Release enters releasingVoices with a long release timer (onended hasn't fired yet)
  engine.noteOff(64);
  assert.equal(engine.getActiveVoiceCount(), 0);
  const voiceOsc = deferredOscs[1]; // index 0 is global LFO
  assert.ok(voiceOsc.connections.length > 0, "releasing voice still connected until timer/onended");

  // dispose() must cancel the timer and tear down the releasing voice immediately
  engine.dispose();
  assert.equal(
    voiceOsc.connections.length,
    0,
    "dispose must disconnect releasing voice immediately",
  );
  assert.ok(voiceOsc.stopCalls.length >= 2, "dispose must issue immediate stop on releasing voice");
});

test("regression 3: suspended AudioContext cancels released/reset/disposed voices and coalesces setVoice", async () => {
  const base = makeFakeSynthContext();
  const pendingResumes: (() => void)[] = [];
  let resumeCalls = 0;
  const suspendedCtx: SynthAudioContextLike = {
    get state() {
      return base.state;
    },
    get currentTime() {
      return base.currentTime;
    },
    sampleRate: base.sampleRate,
    destination: base.destination,
    resume() {
      resumeCalls += 1;
      return new Promise<void>((resolve) => {
        pendingResumes.push(() => {
          void base.resume().then(resolve);
        });
      });
    },
    createGain: () => base.createGain(),
    createOscillator: () => base.createOscillator(),
    createBiquadFilter: () => base.createBiquadFilter?.() as SynthBiquadFilterLike,
    createWaveShaper: () => base.createWaveShaper?.() as SynthWaveShaperLike,
    createDelay: () => base.createDelay?.() as SynthDelayLike,
    createConvolver: () => base.createConvolver?.() as SynthConvolverLike,
    createBuffer: (c, l, s) => base.createBuffer?.(c, l, s) as AudioBuffer,
    createBufferSource: () => base.createBufferSource?.() as SynthBufferSourceLike,
  };

  const bus = createHostAudioBus(() => suspendedCtx);
  const engine = createSynthEngine(DEFAULT_SYNTH_PATCH, {
    ensureContext: () => suspendedCtx,
    getChannelInput: (ch) => bus.getChannelInput(ch),
  });

  // Case A: noteOn + noteOff before resume() resolves -> 0 voices launched
  engine.noteOn(60, 100);
  engine.noteOff(60);

  // Case B: multiple setVoice(1, true, ...) while suspended coalesce to latest params
  engine.setVoice(1, true, 60, 0.4, 0.2);
  engine.setVoice(1, true, 69, 0.95, 0.85);

  // Case C: setVoice(2, true, ...) then setVoice(2, false, ...) before resume() -> cancelled
  engine.setVoice(2, true, 62, 0.8, 0.5);
  engine.setVoice(2, false, 62, 0, 0.5);

  assert.equal(base.createdOscs.length, 1, "only global LFO osc created while suspended");
  for (const fn of pendingResumes) fn();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(
    resumeCalls,
    3,
    "second setVoice(1) coalesced so only 3 resume() calls were scheduled",
  );
  assert.equal(engine.getActiveVoiceCount(), 1, "only coalesced voice 1 should launch");
  // LFO (0) + voice 1 (osc1, osc1b, osc2) = 4 total oscillators
  assert.equal(base.createdOscs.length, 4);
  assert.ok(
    Math.abs(base.createdOscs[1].frequency.value - 440) < 1e-3,
    "coalesced midi=69 (440 Hz)",
  );
  engine.dispose();

  // Case D: allNotesOff and dispose while suspended abort pending launches
  const base2 = makeFakeSynthContext();
  const pendingResumes2: (() => void)[] = [];
  const suspendedCtx2: SynthAudioContextLike = {
    get state() {
      return base2.state;
    },
    get currentTime() {
      return base2.currentTime;
    },
    sampleRate: base2.sampleRate,
    destination: base2.destination,
    resume: () =>
      new Promise<void>((resolve) => {
        pendingResumes2.push(() => {
          void base2.resume().then(resolve);
        });
      }),
    createGain: () => base2.createGain(),
    createOscillator: () => base2.createOscillator(),
  };
  const bus2 = createHostAudioBus(() => suspendedCtx2);
  const engine2 = createSynthEngine(DEFAULT_SYNTH_PATCH, {
    ensureContext: () => suspendedCtx2,
    getChannelInput: (ch) => bus2.getChannelInput(ch),
  });
  engine2.noteOn(65, 100);
  engine2.allNotesOff();
  engine2.noteOn(67, 100);
  engine2.dispose();
  for (const fn of pendingResumes2) fn();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(engine2.getActiveVoiceCount(), 0);
  assert.equal(
    base2.createdOscs.length,
    1,
    "no voice oscillators should launch after allNotesOff/dispose",
  );
});

test("regression 4: non-finite (NaN / Infinity) inputs are ignored or safely clamped", async () => {
  const fakeCtx = makeFakeSynthContext();
  await fakeCtx.resume();
  const scheduledValues: number[] = [];
  const origCreateGain = fakeCtx.createGain.bind(fakeCtx);
  fakeCtx.createGain = () => {
    const g = origCreateGain();
    const origSet = g.gain.setValueAtTime.bind(g.gain);
    const origLin = g.gain.linearRampToValueAtTime.bind(g.gain);
    g.gain.setValueAtTime = (v: number, t: number) => {
      scheduledValues.push(v);
      origSet(v, t);
    };
    g.gain.linearRampToValueAtTime = (v: number, t: number) => {
      scheduledValues.push(v);
      origLin(v, t);
    };
    return g;
  };

  const bus = createHostAudioBus(() => fakeCtx);
  const engine = createSynthEngine(DEFAULT_SYNTH_PATCH, {
    ensureContext: () => fakeCtx,
    getChannelInput: (ch) => bus.getChannelInput(ch),
  });

  engine.noteOn(Number.NaN, Number.NaN);
  engine.noteOn(Number.POSITIVE_INFINITY, 100);
  engine.noteOff(Number.NaN);
  engine.setVoice(Number.NaN, true, 60, 0.8, 0.5);
  engine.setVoice(0, true, Number.NaN, 0.8, 0.5);
  engine.setVoice(0, true, Number.POSITIVE_INFINITY, 0.8, 0.5);
  assert.equal(engine.getActiveVoiceCount(), 0);

  // Finite note/voice with NaN velocity/amplitude/timbre falls back cleanly with zero NaNs scheduled
  engine.noteOn(60, Number.NaN);
  engine.setVoice(1, true, 64, Number.NaN, Number.POSITIVE_INFINITY);
  assert.equal(engine.getActiveVoiceCount(), 2);
  assert.equal(
    scheduledValues.every((v) => Number.isFinite(v)),
    true,
    "AudioParam methods must never receive NaN or Infinity",
  );

  engine.dispose();
});

test("regression 5: ensureGraph initializes masterGain and monitorGain synchronously with zero transient", async () => {
  const fakeCtx = makeFakeSynthContext();
  await fakeCtx.resume();
  const initialValuesAtConnect: { value: number; connectedToDest: boolean }[] = [];
  const origCreateGain = fakeCtx.createGain.bind(fakeCtx);
  fakeCtx.createGain = () => {
    const g = origCreateGain();
    const origConnect = g.connect.bind(g);
    g.connect = (dest: AudioNodeLike) => {
      initialValuesAtConnect.push({
        value: g.gain.value,
        connectedToDest: dest === fakeCtx.destination,
      });
      return origConnect(dest);
    };
    return g;
  };

  const bus = createHostAudioBus(() => fakeCtx);
  const engine = createSynthEngine(
    { ...DEFAULT_SYNTH_PATCH, volume: 0, monitor: false },
    {
      ensureContext: () => fakeCtx,
      getChannelInput: (ch) => bus.getChannelInput(ch),
    },
  );

  engine.noteOn(60, 127);

  // monitorGain connected directly to destination must already have value === 0 at connect time
  const destMonitors = initialValuesAtConnect.filter((e) => e.connectedToDest);
  assert.equal(destMonitors.length, 1);
  assert.equal(destMonitors[0].value, 0, "monitorGain must be 0 before connecting to destination");

  // masterGain (connected before outputMix / delay / reverb) must also have value === 0 at connect time
  // Gain order in ensureGraph: [0]=voiceSumGain(0.85), [1]=masterGain(0), ...
  assert.equal(initialValuesAtConnect[1]?.value, 0, "masterGain must be 0 before connecting");

  engine.dispose();
});
