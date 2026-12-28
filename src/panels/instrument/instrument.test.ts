import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createHostAudioBus,
  type AudioNodeLike,
  type AudioParamLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../audio/host-audio.ts";
import { createSignalRegistry, type SoundNodeDescriptor } from "../../audio/signal-registry.ts";
import { instrumentPanes } from "../../chrome/panes/instrument.panes.ts";
import { describePaneCells, findNode, mergeNodes, panelBase } from "../../osc/describe.ts";
import {
  createInstrumentEngine,
  mapInstrumentMacros,
  MAX_INSTRUMENT_VOICES,
  type InstrumentAudioContextLike,
  type InstrumentBiquadFilterLike,
  type InstrumentBufferSourceLike,
  type InstrumentConvolverLike,
  type InstrumentDelayLike,
} from "./instrument-engine.ts";
import {
  decodeInstrumentMidiArg,
  decodeInstrumentNoteOnArgs,
  decodeInstrumentVoiceArgs,
  describeInstrumentPanel,
  parseInstrumentOscMessage,
} from "./instrument-osc.ts";
import {
  buildInstrumentDescriptor,
  computeSamplePlaybackRate,
  computeZoneLoopPoints,
  computeZonePlaybackRate,
  decodeBase64ToBytes,
  DEFAULT_INSTRUMENT_PARAMS,
  INSTRUMENT_MACRO_DEFS,
  INSTRUMENT_PRESETS,
  normalizeInstrumentParams,
  parseWebAudioFontPreset,
  selectZoneForMidi,
  type SoundFontPresetData,
  type SoundFontZone,
} from "./soundfonts.ts";

function makeMockAudioContext(opts: { withDecode?: boolean } = {}) {
  let state: AudioContextState = "suspended";
  let closed = false;
  const now = 1.0;

  const createdOscs: (OscillatorNodeLike & {
    started: boolean;
    stoppedAt: number | null;
    connections: AudioNodeLike[];
  })[] = [];
  const createdBufferSources: (InstrumentBufferSourceLike & {
    startedAt: number | null;
    stoppedAt: number | null;
    connections: AudioNodeLike[];
  })[] = [];
  const createdFilters: (InstrumentBiquadFilterLike & { connections: AudioNodeLike[] })[] = [];
  const createdGains: (GainNodeLike & { connections: AudioNodeLike[] })[] = [];
  const createdDelays: InstrumentDelayLike[] = [];
  const createdConvolvers: InstrumentConvolverLike[] = [];
  let decodeCalls = 0;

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
        if (!connections.includes(dest)) connections.push(dest);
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

  const ctx: InstrumentAudioContextLike & {
    close(): Promise<void>;
    readonly closed: boolean;
    readonly createdOscs: typeof createdOscs;
    readonly createdBufferSources: typeof createdBufferSources;
    readonly createdFilters: typeof createdFilters;
    readonly createdGains: typeof createdGains;
    readonly createdDelays: typeof createdDelays;
    readonly createdConvolvers: typeof createdConvolvers;
    readonly decodeCalls: number;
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
    get decodeCalls() {
      return decodeCalls;
    },
    createdOscs,
    createdBufferSources,
    createdFilters,
    createdGains,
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
          this.onended?.();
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
        Q: makeParam(1),
      };
      createdFilters.push(f);
      return f;
    },
    createDelay() {
      const d: InstrumentDelayLike = {
        ...makeNode(),
        delayTime: makeParam(0.25),
      };
      createdDelays.push(d);
      return d;
    },
    createConvolver() {
      const c: InstrumentConvolverLike = {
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
      const src: InstrumentBufferSourceLike & {
        startedAt: number | null;
        stoppedAt: number | null;
        connections: AudioNodeLike[];
      } = {
        ...makeNode(),
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: makeParam(1),
        detune: makeParam(0),
        startedAt: null,
        stoppedAt: null,
        onended: null,
        start(when = 0) {
          this.startedAt = when;
        },
        stop(when = 0) {
          this.stoppedAt = when;
          this.onended?.();
        },
      };
      createdBufferSources.push(src);
      return src;
    },
  };

  if (opts.withDecode) {
    ctx.decodeAudioData = async (buf: ArrayBuffer) => {
      decodeCalls += 1;
      const samples = Math.max(256, buf.byteLength);
      const data = Array.from({ length: 2 }, () => new Float32Array(samples));
      return {
        numberOfChannels: 2,
        length: samples,
        sampleRate: 44100,
        duration: samples / 44100,
        getChannelData: (ch: number) => data[ch],
      } as unknown as AudioBuffer;
    };
  }

  return ctx;
}

test("signal-registry registers, updates, notifies, and guards stale cleanup tokens", () => {
  const reg = createSignalRegistry();
  const events: SoundNodeDescriptor[][] = [];
  const unsub = reg.subscribeSoundNodes((nodes) => {
    events.push(nodes);
  });

  const nodeA: SoundNodeDescriptor = {
    panelId: "instrument",
    kind: "instrument",
    title: "instrument",
    params: { presetId: "grand-piano", volume: 0.8 },
    updateParams: () => {},
    modulatableParams: [
      { address: "/exo/panel/instrument/macro/volume", label: "Volume", min: 0, max: 1 },
    ],
  };

  const cleanupA = reg.registerSoundNode(nodeA);
  assert.equal(reg.listSoundNodes().length, 1);
  assert.equal(reg.getSoundNode("instrument")?.params.presetId, "grand-piano");
  assert.equal(events.length, 1);

  // Returned descriptors are cloned so external mutation does not corrupt registry state
  const fetched = reg.getSoundNode("instrument");
  assert.ok(fetched);
  fetched.params.presetId = "mutated";
  assert.equal(reg.getSoundNode("instrument")?.params.presetId, "grand-piano");

  reg.updateSoundNode("instrument", { params: { volume: 0.45 } });
  assert.equal(reg.getSoundNode("instrument")?.params.volume, 0.45);
  assert.equal(reg.getSoundNode("instrument")?.params.presetId, "grand-piano");
  assert.equal(events.length, 2);

  // Token safety: re-registering same panelId supersedes old cleanup token
  const cleanupB = reg.registerSoundNode({
    ...nodeA,
    params: { presetId: "warm-ep", volume: 0.6 },
  });
  assert.equal(reg.getSoundNode("instrument")?.params.presetId, "warm-ep");
  cleanupA(); // stale cleanup from first mount must NOT delete newer entry
  assert.equal(reg.listSoundNodes().length, 1);
  assert.equal(reg.getSoundNode("instrument")?.params.presetId, "warm-ep");

  cleanupB();
  assert.equal(reg.listSoundNodes().length, 0);

  // Explicit unregisterSoundNode removes and notifies, no-op when already absent
  reg.registerSoundNode(nodeA);
  const countBefore = events.length;
  reg.unregisterSoundNode("instrument");
  assert.equal(reg.listSoundNodes().length, 0);
  assert.equal(events.length, countBefore + 1);
  reg.unregisterSoundNode("instrument");
  assert.equal(events.length, countBefore + 1);

  unsub();
  reg.registerSoundNode(nodeA);
  assert.equal(events.length, countBefore + 1);
});

test("soundfonts.ts parses WebAudioFont JS, decodes base64, and computes zone pitch & loop math", () => {
  assert.equal(INSTRUMENT_PRESETS.length, 6);

  const bytes = decodeBase64ToBytes("AQIDBA==");
  assert.deepEqual([...bytes], [1, 2, 3, 4]);

  const validJs = `
    var _tone_0000_Test_sf2_file = {
      zones: [
        {
          midi: 48,
          originalPitch: 4800,
          keyRangeLow: 36,
          keyRangeHigh: 59,
          loopStart: 0,
          loopEnd: 0,
          coarseTune: 0,
          fineTune: 0,
          sampleRate: 44100,
          ahdsr: true,
          delay: 0,
          file: "AQIDBA=="
        },
        {
          midi: 60,
          originalPitch: 6000,
          keyRangeLow: 55,
          keyRangeHigh: 72,
          loopStart: 22050,
          loopEnd: 44100,
          coarseTune: 0,
          fineTune: 0,
          sampleRate: 44100,
          ahdsr: true,
          delay: 0.1,
          file: "AQIDBA=="
        },
        {
          midi: 72,
          originalPitch: 7200,
          keyRangeLow: 73,
          keyRangeHigh: 96,
          loopStart: 100,
          loopEnd: 500,
          coarseTune: 2,
          fineTune: 50,
          sampleRate: 22050,
          ahdsr: false,
          delay: 0,
          file: ""
        }
      ]
    };
  `;

  const parsed = parseWebAudioFontPreset(validJs, "_tone_0000_Test_sf2_file");
  // Zone 3 has empty file string so it is skipped
  assert.equal(parsed.zones.length, 2);
  assert.equal(parsed.zones[1].loopStart, 22050);

  assert.throws(
    () => parseWebAudioFontPreset(validJs, "badVarName"),
    /Invalid WebAudioFont global variable name/,
  );
  assert.throws(
    () => parseWebAudioFontPreset("var _tone_empty = { zones: [] };", "_tone_empty"),
    /zero playable zones/,
  );
  assert.throws(
    () => parseWebAudioFontPreset("var _tone_other = {};", "_tone_missing"),
    /did not yield a valid zones array/,
  );
  assert.throws(() => parseWebAudioFontPreset("function broken( {", "_tone_broken"));

  // Zone selection: overlapping range (55..59) breaks tie by nearest originalPitch
  assert.equal(selectZoneForMidi(parsed.zones, 58)?.originalPitch, 6000);
  assert.equal(selectZoneForMidi(parsed.zones, 48)?.originalPitch, 4800);
  // Out-of-range fallback selects nearest boundary
  assert.equal(selectZoneForMidi(parsed.zones, 20)?.originalPitch, 4800);
  assert.equal(selectZoneForMidi(parsed.zones, 110)?.originalPitch, 6000);
  assert.equal(selectZoneForMidi([], 60), undefined);

  // Playback rate math: originalPitch cents, coarseTune semitones, fineTune cents
  const baseZone: SoundFontZone = {
    midi: 60,
    originalPitch: 6000,
    keyRangeLow: 0,
    keyRangeHigh: 127,
    loopStart: 0,
    loopEnd: 0,
    coarseTune: 0,
    fineTune: 0,
    sampleRate: 44100,
    ahdsr: false,
    delay: 0,
    file: "AA==",
  };
  assert.ok(Math.abs(computeZonePlaybackRate(baseZone, 60) - 1) < 1e-6);
  assert.ok(Math.abs(computeZonePlaybackRate(baseZone, 72) - 2) < 1e-6);
  assert.ok(
    Math.abs(computeZonePlaybackRate({ ...baseZone, originalPitch: 7200 }, 60) - 0.5) < 1e-6,
  );
  assert.ok(
    Math.abs(computeZonePlaybackRate({ ...baseZone, coarseTune: 12, fineTune: 0 }, 60) - 2) < 1e-6,
  );
  assert.ok(
    Math.abs(computeZonePlaybackRate({ ...baseZone, fineTune: 100 }, 60) - 2 ** (100 / 1200)) <
      1e-6,
  );

  // Sample rootMidi pitch math
  assert.ok(Math.abs(computeSamplePlaybackRate(60, 60) - 1) < 1e-6);
  assert.ok(Math.abs(computeSamplePlaybackRate(60, 72) - 2) < 1e-6);
  assert.ok(Math.abs(computeSamplePlaybackRate(60, 48) - 0.5) < 1e-6);

  // Loop boundary conversion
  assert.deepEqual(computeZoneLoopPoints(parsed.zones[0]), {
    loop: false,
    loopStart: 0,
    loopEnd: 0,
  });
  const loopPts = computeZoneLoopPoints(parsed.zones[1]);
  assert.equal(loopPts.loop, true);
  assert.ok(Math.abs(loopPts.loopStart - 0.6) < 1e-6);
  assert.ok(Math.abs(loopPts.loopEnd - 1.1) < 1e-6);

  // Param normalization & descriptor generation
  const normalized = normalizeInstrumentParams({
    presetId: "not-a-preset" as unknown as "grand-piano",
    rootMidi: 99,
    attack: -2,
    brightness: 5,
    audioChannel: "   ",
    sampleName: "x".repeat(200),
  });
  assert.equal(normalized.presetId, "grand-piano");
  assert.equal(normalized.rootMidi, 84);
  assert.equal(normalized.attack, 0);
  assert.equal(normalized.brightness, 1);
  assert.equal(normalized.audioChannel, "main");
  assert.equal(normalized.sampleName.length, 120);

  const sfDesc = buildInstrumentDescriptor(DEFAULT_INSTRUMENT_PARAMS, 14);
  assert.equal(sfDesc.mode, "soundfont");
  assert.equal(sfDesc.supportsRootNote, false);
  assert.equal(sfDesc.supportsLoop, false);
  assert.equal(sfDesc.zoneCount, 14);
  assert.equal(sfDesc.macros.length, 6);

  const emptySampleDesc = buildInstrumentDescriptor(
    normalizeInstrumentParams({ presetId: "custom-sample", sampleName: "" }),
  );
  assert.equal(emptySampleDesc.mode, "sample");
  assert.equal(emptySampleDesc.supportsRootNote, true);
  assert.equal(emptySampleDesc.supportsLoop, true);
  assert.equal(emptySampleDesc.zoneCount, 0);
  assert.equal(emptySampleDesc.name, "Loaded Audio Sample");

  const loadedSampleDesc = buildInstrumentDescriptor(
    normalizeInstrumentParams({ presetId: "custom-sample", sampleName: "rhodes.wav" }),
  );
  assert.equal(loadedSampleDesc.zoneCount, 1);
  assert.equal(loadedSampleDesc.name, "rhodes.wav");
});

test("instrument-osc builds merged OSCQuery tree and decodes all command types", () => {
  assert.deepEqual(
    decodeInstrumentNoteOnArgs([
      { type: "int", value: 64 },
      { type: "int", value: 115 },
    ]),
    { midi: 64, velocity: 115 },
  );
  assert.deepEqual(decodeInstrumentNoteOnArgs([{ type: "float", value: 140 }]), {
    midi: 127,
    velocity: 100,
  });
  assert.equal(decodeInstrumentNoteOnArgs([]), null);
  assert.equal(decodeInstrumentMidiArg([{ type: "int", value: 60 }]), 60);

  assert.deepEqual(
    decodeInstrumentVoiceArgs([
      { type: "int", value: 3 },
      { type: "bool", value: true },
      { type: "float", value: 67.25 },
      { type: "float", value: 0.8 },
      { type: "float", value: 0.65 },
    ]),
    {
      voiceId: 3,
      gate: true,
      midiFloat: 67.25,
      amplitude: 0.8,
      timbre: 0.65,
    },
  );
  assert.equal(decodeInstrumentVoiceArgs([{ type: "int", value: 0 }]), null);

  const base = panelBase("instrument");
  const descriptor = buildInstrumentDescriptor(DEFAULT_INSTRUMENT_PARAMS, 8);
  const panelNode = describeInstrumentPanel(base, DEFAULT_INSTRUMENT_PARAMS, descriptor);
  const hostNode = describePaneCells(
    base,
    instrumentPanes,
    DEFAULT_INSTRUMENT_PARAMS as unknown as Record<string, unknown>,
  );
  const merged = mergeNodes(hostNode, panelNode);

  for (const macro of INSTRUMENT_MACRO_DEFS) {
    assert.ok(
      findNode(merged, `${base}/macro/${macro.id}`),
      `Missing OSCQuery node ${base}/macro/${macro.id}`,
    );
  }
  assert.ok(findNode(merged, `${base}/preset`));
  assert.ok(findNode(merged, `${base}/all-notes-off`));
  assert.ok(findNode(merged, `${base}/audioChannel`));
  assert.ok(findNode(merged, `${base}/rootMidi`));

  assert.deepEqual(
    parseInstrumentOscMessage("instrument", `${base}/note-on`, [
      { type: "int", value: 60 },
      { type: "int", value: 96 },
    ]),
    { type: "note-on", midi: 60, velocity: 96 },
  );
  assert.deepEqual(
    parseInstrumentOscMessage("instrument", "/exoskeleton/piano/note-off", [
      { type: "int", value: 60 },
    ]),
    { type: "note-off", midi: 60 },
  );
  assert.deepEqual(parseInstrumentOscMessage("instrument", `${base}/all-notes-off`, []), {
    type: "all-notes-off",
  });
  assert.deepEqual(
    parseInstrumentOscMessage("instrument", "/exoskeleton/player/voice", [
      { type: "int", value: 1 },
      { type: "bool", value: true },
      { type: "float", value: 62.5 },
      { type: "float", value: 0.7 },
      { type: "float", value: 0.9 },
    ]),
    {
      type: "voice",
      voice: { voiceId: 1, gate: true, midiFloat: 62.5, amplitude: 0.7, timbre: 0.9 },
    },
  );
  assert.deepEqual(
    parseInstrumentOscMessage(
      "instrument",
      `${base}/macro/brightness`,
      [{ type: "float", value: 0.42 }],
      panelNode,
    ),
    { type: "macro", name: "brightness", value: 0.42 },
  );
  assert.equal(
    parseInstrumentOscMessage(
      "instrument",
      `${base}/macro/unknown`,
      [{ type: "float", value: 0.5 }],
      panelNode,
    ),
    null,
  );
  assert.deepEqual(
    parseInstrumentOscMessage("instrument", `${base}/preset`, [
      { type: "string", value: "Warm Electric Piano" },
    ]),
    { type: "preset", presetId: "warm-ep" },
  );
});

test("instrument-engine falls back to oscillators when decodeAudioData is absent, glides setVoice, routes channels, and retains synthConsumer", async () => {
  const fakeCtx = makeMockAudioContext({ withDecode: false });
  const bus = createHostAudioBus(() => fakeCtx);
  const releaseConsumer = bus.retainSynthConsumer();
  assert.equal(bus.synthCount(), 1);

  const mockPreset: SoundFontPresetData = {
    id: "grand-piano",
    name: "Grand Piano",
    zones: [
      {
        midi: 60,
        originalPitch: 6000,
        keyRangeLow: 0,
        keyRangeHigh: 127,
        loopStart: 0,
        loopEnd: 0,
        coarseTune: 0,
        fineTune: 0,
        sampleRate: 44100,
        ahdsr: true,
        delay: 0,
        file: "AQIDBA==",
      },
    ],
  };

  const engine = createInstrumentEngine(DEFAULT_INSTRUMENT_PARAMS, {
    ensureContext: () => fakeCtx,
    getChannelInput: (ch) => bus.getChannelInput(ch),
    loadPreset: async () => mockPreset,
  });

  await engine.ensurePresetLoaded("grand-piano");

  engine.noteOn(60, 110);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(fakeCtx.state, "running");
  assert.equal(engine.getActiveVoiceCount(), 1);
  assert.equal(fakeCtx.createdBufferSources.length, 0);
  assert.equal(fakeCtx.createdOscs.length, 2, "fallback mode spawns dual oscillators per voice");

  const mainBus = bus.getChannelInput("main") as GainNodeLike & { connections: AudioNodeLike[] };
  assert.ok(mainBus);
  const routedToMain = fakeCtx.createdGains.some((g) => g.connections.includes(mainBus));
  assert.equal(routedToMain, true);

  // Switch bus channel to aux and mute monitor
  const auxBus = bus.getChannelInput("aux") as GainNodeLike & { connections: AudioNodeLike[] };
  engine.updateParams({ audioChannel: "aux", monitor: false });
  const routedToAux = fakeCtx.createdGains.some((g) => g.connections.includes(auxBus));
  assert.equal(routedToAux, true);
  const stillRoutedToMain = fakeCtx.createdGains.some((g) => g.connections.includes(mainBus));
  assert.equal(stillRoutedToMain, false);

  const monitorNode = fakeCtx.createdGains.find((g) => g.connections.includes(fakeCtx.destination));
  assert.ok(monitorNode);
  assert.equal(monitorNode.gain.value, 0);

  engine.noteOff(60);
  assert.equal(engine.getActiveVoiceCount(), 0);

  // Continuous voice expression glides without retriggering oscillators
  engine.setVoice(1, true, 60, 0.7, 0.4);
  assert.equal(engine.getActiveVoiceCount(), 1);
  const oscCountBeforeGlide = fakeCtx.createdOscs.length;
  engine.setVoice(1, true, 65.5, 0.9, 0.85);
  assert.equal(engine.getActiveVoiceCount(), 1);
  assert.equal(fakeCtx.createdOscs.length, oscCountBeforeGlide);
  engine.setVoice(1, false, 65.5, 0, 0.85);
  assert.equal(engine.getActiveVoiceCount(), 0);

  // Polyphony cap steals oldest when exceeding MAX_INSTRUMENT_VOICES
  for (let i = 0; i < MAX_INSTRUMENT_VOICES + 2; i++) {
    engine.noteOn(48 + i, 100);
  }
  assert.equal(engine.getActiveVoiceCount(), MAX_INSTRUMENT_VOICES);

  engine.allNotesOff(true);
  assert.equal(engine.getActiveVoiceCount(), 0);

  engine.dispose();
  assert.equal(fakeCtx.closed, false, "dispose must never close shared AudioContext");
  releaseConsumer();
  assert.equal(bus.synthCount(), 0);

  // Sanity check macro curve helper
  const mappedLow = mapInstrumentMacros({ ...DEFAULT_INSTRUMENT_PARAMS, detune: 0, volume: 0 });
  const mappedHigh = mapInstrumentMacros({ ...DEFAULT_INSTRUMENT_PARAMS, detune: 1, volume: 1 });
  assert.equal(mappedLow.detuneCents, -50);
  assert.equal(mappedHigh.detuneCents, 50);
  assert.equal(mappedLow.masterGain, 0);
  assert.ok(mappedHigh.masterGain > 0.5);
});

test("instrument-engine decodes SF2 zones and pitches custom samples with sustain loop when decodeAudioData is present", async () => {
  const fakeCtx = makeMockAudioContext({ withDecode: true });
  await fakeCtx.resume();
  const bus = createHostAudioBus(() => fakeCtx);

  const mockPreset: SoundFontPresetData = {
    id: "warm-ep",
    name: "Warm Electric Piano",
    zones: [
      {
        midi: 60,
        originalPitch: 6000,
        keyRangeLow: 36,
        keyRangeHigh: 84,
        loopStart: 4410,
        loopEnd: 22050,
        coarseTune: 0,
        fineTune: 0,
        sampleRate: 44100,
        ahdsr: true,
        delay: 0.02,
        file: "AQIDBAUGBwg=",
      },
    ],
  };

  const engine = createInstrumentEngine(
    { ...DEFAULT_INSTRUMENT_PARAMS, presetId: "warm-ep" },
    {
      ensureContext: () => fakeCtx,
      getChannelInput: (ch) => bus.getChannelInput(ch),
      loadPreset: async () => mockPreset,
    },
  );

  await engine.ensurePresetLoaded("warm-ep");
  // Allow background zone decode microtasks to settle
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(fakeCtx.decodeCalls >= 1);
  assert.equal(engine.getStatus().state, "ready");
  assert.equal(engine.getStatus().decodedZones, 1);

  engine.noteOn(72, 110);
  assert.equal(engine.getActiveVoiceCount(), 1);
  assert.equal(fakeCtx.createdBufferSources.length, 1);
  const zoneSrc = fakeCtx.createdBufferSources[0];
  assert.equal(zoneSrc.loop, true);
  assert.ok(Math.abs((zoneSrc.loopStart ?? 0) - 0.12) < 1e-6);
  assert.ok(Math.abs((zoneSrc.loopEnd ?? 0) - 0.52) < 1e-6);
  assert.ok(Math.abs(zoneSrc.playbackRate.value - 2) < 1e-6);

  engine.allNotesOff(true);

  // Switch to custom-sample via loadSampleFileBytes + rootMidi/sampleLoop pitching
  const loaded = await engine.loadSampleFileBytes(new Uint8Array([1, 2, 3, 4]).buffer, "pad.wav");
  assert.equal(loaded, true);
  assert.equal(engine.getParams().presetId, "custom-sample");
  assert.equal(engine.getParams().sampleName, "pad.wav");
  assert.equal(engine.getStatus().state, "sample-ready");

  engine.updateParams({ rootMidi: 60, sampleLoop: true });
  engine.noteOn(48, 100);
  assert.equal(fakeCtx.createdBufferSources.length, 2);
  const sampleSrc = fakeCtx.createdBufferSources[1];
  assert.equal(sampleSrc.loop, true);
  assert.ok(Math.abs(sampleSrc.playbackRate.value - 0.5) < 1e-6);

  // Updating sampleLoop & rootMidi live updates active sample voice
  engine.updateParams({ rootMidi: 48, sampleLoop: false });
  assert.equal(sampleSrc.loop, false);
  assert.ok(Math.abs(sampleSrc.playbackRate.value - 1) < 1e-6);

  engine.dispose();
});

test("instrument-engine allNotesOff(true) tears down in-flight releasing voices immediately", async () => {
  const base = makeMockAudioContext({ withDecode: false });
  await base.resume();
  const deferredOscs: { stopCalls: number[]; connections: AudioNodeLike[] }[] = [];

  const asyncCtx: InstrumentAudioContextLike = {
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
    createBiquadFilter: () => base.createBiquadFilter?.() as InstrumentBiquadFilterLike,
    createDelay: () => base.createDelay?.() as InstrumentDelayLike,
    createConvolver: () => base.createConvolver?.() as InstrumentConvolverLike,
    createBuffer: (c, l, s) => base.createBuffer?.(c, l, s) as AudioBuffer,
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
        stop(when = 0) {
          rec.stopCalls.push(when);
        },
      };
    },
  };

  const bus = createHostAudioBus(() => asyncCtx);
  const engine = createInstrumentEngine(
    { ...DEFAULT_INSTRUMENT_PARAMS, release: 0.9 },
    {
      ensureContext: () => asyncCtx,
      getChannelInput: (ch) => bus.getChannelInput(ch),
      loadPreset: async () => null,
    },
  );

  engine.noteOn(60, 100);
  assert.equal(engine.getActiveVoiceCount(), 1);
  engine.noteOff(60);
  assert.equal(engine.getActiveVoiceCount(), 0);
  assert.ok(
    deferredOscs.every((o) => o.connections.length > 0),
    "releasing oscillators remain connected until release timer or immediate panic",
  );

  engine.allNotesOff(true);
  assert.ok(
    deferredOscs.every((o) => o.connections.length === 0 && o.stopCalls.length >= 2),
    "allNotesOff(true) must stop and disconnect in-flight releasing voices immediately",
  );

  engine.dispose();
});

test("spawnPanelInstance propagates renderer: 'always' for canonical and cloned instrument panels", async () => {
  const { panelRegistry, spawnPanelInstance } = await import("../../persistence/default-layout.ts");
  const entry = panelRegistry.find((e) => e.id === "instrument");
  assert.equal(entry?.renderer, "always");

  const panels = new Map<string, any>();
  const addedOptions: any[] = [];
  let activeId: string | undefined;

  const fakeApi: any = {
    get panels() {
      return [...panels.values()];
    },
    get activePanel() {
      return activeId ? panels.get(activeId) : undefined;
    },
    getPanel: (id: string) => panels.get(id),
    addPanel: (opts: any) => {
      addedOptions.push(opts);
      const panel = {
        id: opts.id,
        title: opts.title ?? opts.id,
        params: opts.params ? { ...opts.params } : undefined,
        view: { contentComponent: opts.component },
        api: {
          location: { type: "grid" },
          setActive: () => {
            activeId = opts.id;
          },
        },
      };
      panels.set(opts.id, panel);
      activeId = opts.id;
      return panel;
    },
  };

  const first = spawnPanelInstance(fakeApi, "instrument");
  const clone = spawnPanelInstance(fakeApi, "instrument");
  assert.equal(first?.id, "instrument");
  assert.ok(clone && clone.id.startsWith("instrument-"));
  assert.equal(addedOptions.length, 2);
  assert.equal(addedOptions[0].renderer, "always");
  assert.equal(addedOptions[1].renderer, "always");
});
