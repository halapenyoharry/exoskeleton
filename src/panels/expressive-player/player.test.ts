import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createHostAudioBus,
  type AudioNodeLike,
  type AudioParamLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from "../../audio/host-audio.ts";
import { expressivePlayerPanes } from "../../chrome/panes/expressive-player.panes.ts";
import { describePaneCells, findNode, panelBase } from "../../osc/describe.ts";
import {
  createDirectBusAudio,
  type DirectAudioContextLike,
  type DirectFilterLike,
} from "./player-audio.ts";
import {
  DEFAULT_EXPRESSIVE_PLAYER_PARAMS,
  KEYBOARD_MIDI_OFFSETS,
  buildNoteOffMessage,
  buildNoteOnMessage,
  buildVoiceOscMessage,
  createOscVoiceTracker,
  getScaleGridLines,
  isEditableTarget,
  keyboardEventToMidi,
  normalizePlayerParams,
  stepGlideMidi,
  stepOctaveOffset,
  xToMidi,
  yToExpression,
} from "./player-surface.ts";

function makeFakeDirectContext() {
  let state: AudioContextState = "suspended";
  let closed = false;
  const now = 1.0;

  const createdOscs: (OscillatorNodeLike & {
    started: boolean;
    stoppedAt: number | null;
    connections: AudioNodeLike[];
  })[] = [];
  const createdGains: (GainNodeLike & { connections: AudioNodeLike[] })[] = [];
  const createdFilters: (DirectFilterLike & { connections: AudioNodeLike[] })[] = [];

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
  const ctx: DirectAudioContextLike & {
    close(): Promise<void>;
    readonly closed: boolean;
    readonly createdOscs: typeof createdOscs;
    readonly createdGains: typeof createdGains;
    readonly createdFilters: typeof createdFilters;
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
    createdOscs,
    createdGains,
    createdFilters,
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
        Q: makeParam(1),
      };
      createdFilters.push(f);
      return f;
    },
  };

  return ctx;
}

test("xToMidi maps continuous pitch in free mode and snaps cleanly across musical scales", () => {
  assert.equal(xToMidi(0, 48, 72, "free", 1), 48);
  assert.equal(xToMidi(1, 48, 72, "free", 1), 72);
  assert.ok(Math.abs(xToMidi(0.25, 48, 72, "free", 1) - 54) < 1e-6);
  // Continuous midpoint (not snapped in free mode)
  assert.ok(Math.abs(xToMidi(0.02, 48, 72, "free", 1) - 48.48) < 1e-6);

  // Chromatic snap at strength = 1 rounds to nearest semitone
  assert.equal(xToMidi(0.02, 48, 72, "chromatic", 1), 48);
  assert.equal(xToMidi(0.03, 48, 72, "chromatic", 1), 49);

  // Major scale (C major: 0, 2, 4, 5, 7, 9, 11) skips C# (49)
  const nearCSharp = xToMidi(1.1 / 24, 48, 72, "major", 1);
  assert.ok([48, 50].includes(nearCSharp), `Expected C or D in major scale, got ${nearCSharp}`);

  // Pentatonic (0, 2, 4, 7, 9) skips F (53) -> snaps to E (52) or G (55)
  const nearF = xToMidi(5 / 24, 48, 72, "pentatonic", 1);
  assert.equal(nearF, 52);

  // Dorian (0, 2, 3, 5, 7, 9, 10) includes Eb (51) and Bb (58)
  assert.equal(xToMidi(3 / 24, 48, 72, "dorian", 1), 51);
  assert.equal(xToMidi(10 / 24, 48, 72, "dorian", 1), 58);

  // Blues (0, 3, 5, 6, 7, 10) includes F# (54)
  assert.equal(xToMidi(6 / 24, 48, 72, "blues", 1), 54);

  // Minor (0, 2, 3, 5, 7, 8, 10) includes Ab (56)
  assert.equal(xToMidi(8 / 24, 48, 72, "minor", 1), 56);

  // Partial snapStrength blends halfway between continuous raw and snapped note
  const halfSnap = xToMidi(1.4 / 24, 48, 72, "chromatic", 0.5);
  assert.ok(halfSnap > 49 && halfSnap < 49.4, `Expected blended value, got ${halfSnap}`);

  // Grid lines include root C markers
  const grid = getScaleGridLines(48, 72, "major");
  assert.ok(grid.some((g) => g.midi === 60 && g.label === "C4" && g.isRoot));
});

test("yToExpression maps normalized vertical axis monotonically to amplitude and timbre", () => {
  const low = yToExpression(0);
  const mid = yToExpression(0.5);
  const high = yToExpression(1);

  assert.equal(low.amplitude, 0.15);
  assert.equal(low.timbre, 0);
  assert.ok(mid.amplitude > low.amplitude && mid.amplitude < high.amplitude);
  assert.equal(mid.timbre, 0.5);
  assert.equal(high.amplitude, 1);
  assert.equal(high.timbre, 1);

  // Clamping out-of-range inputs
  assert.deepEqual(yToExpression(-5), low);
  assert.deepEqual(yToExpression(5), high);
});

test("stepGlideMidi interpolates pitch smoothly across destinations and snaps when glide=0", () => {
  assert.equal(stepGlideMidi(60, 72, 0, 1 / 60), 72);
  assert.equal(stepGlideMidi(Number.NaN, 64, 0.2, 1 / 60), 64);

  let cur = 60;
  const target = 72;
  for (let i = 0; i < 10; i++) {
    const next = stepGlideMidi(cur, target, 0.25, 1 / 60);
    assert.ok(next > cur && next < target, `Step ${i} should approach target smoothly: ${next}`);
    cur = next;
  }
  for (let i = 0; i < 80; i++) {
    cur = stepGlideMidi(cur, target, 0.25, 1 / 60);
  }
  assert.equal(cur, target, "Glide should converge cleanly to target");
});

test("createOscVoiceTracker deduplicates integer MIDI note-on/note-off transitions in OSC mode", () => {
  const tracker = createOscVoiceTracker();

  // Touch down at 60.1 -> note-on(60) + voice(true, 60.1)
  const m1 = tracker.updateVoice(0, true, 60.1, 0.8, 0.5);
  assert.deepEqual(m1, [
    buildNoteOnMessage(60, Math.round(0.8 * 127)),
    buildVoiceOscMessage(0, true, 60.1, 0.8, 0.5),
  ]);

  // Slide within integer 60 (60.1 -> 60.4) -> ONLY /exoskeleton/player/voice, NO note-on/off!
  const m2 = tracker.updateVoice(0, true, 60.4, 0.85, 0.6);
  assert.deepEqual(m2, [buildVoiceOscMessage(0, true, 60.4, 0.85, 0.6)]);

  // Cross semitone boundary (60.4 -> 60.6, rounds to 61) -> note-off(60), note-on(61), voice
  const m3 = tracker.updateVoice(0, true, 60.6, 0.9, 0.7);
  assert.deepEqual(m3, [
    buildNoteOffMessage(60),
    buildNoteOnMessage(61, Math.round(0.9 * 127)),
    buildVoiceOscMessage(0, true, 60.6, 0.9, 0.7),
  ]);

  // Multi-touch: second voice also lands on 61 -> refcounted, no duplicate note-on(61)
  const m4 = tracker.updateVoice(1, true, 61.2, 0.7, 0.4);
  assert.deepEqual(m4, [buildVoiceOscMessage(1, true, 61.2, 0.7, 0.4)]);

  // Release voice 0 while voice 1 still holds 61 -> no premature note-off(61)
  const m5 = tracker.updateVoice(0, false, 60.6, 0, 0.7);
  assert.deepEqual(m5, [buildVoiceOscMessage(0, false, 60.6, 0, 0.7)]);

  // Release remaining voice 1 -> emits note-off(61) + voice(false)
  const m6 = tracker.releaseAll();
  assert.deepEqual(m6, [buildNoteOffMessage(61), buildVoiceOscMessage(1, false, 61, 0, 0.5)]);
  assert.equal(tracker.getActiveNotes().size, 0);
});

test("keyboard mapping, octave shifting, and editable-target guard work cleanly", () => {
  assert.equal(Object.keys(KEYBOARD_MIDI_OFFSETS).length, 17);
  assert.equal(keyboardEventToMidi("a", 0), 60);
  assert.equal(keyboardEventToMidi("W", 0), 61);
  assert.equal(keyboardEventToMidi("k", 0), 72);
  assert.equal(keyboardEventToMidi(";", 0), 76);
  assert.equal(keyboardEventToMidi("a", 1), 72);
  assert.equal(keyboardEventToMidi("a", -1), 48);
  assert.equal(keyboardEventToMidi("z", 0), null);

  assert.equal(stepOctaveOffset(3, 1), 3);
  assert.equal(stepOctaveOffset(-3, -1), -3);
  assert.equal(stepOctaveOffset(0, 1), 1);

  assert.equal(isEditableTarget({ tagName: "INPUT" }), true);
  assert.equal(isEditableTarget({ tagName: "textarea" }), true);
  assert.equal(isEditableTarget({ tagName: "SELECT" }), true);
  assert.equal(isEditableTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(
    isEditableTarget({
      tagName: "DIV",
      closest: (sel: string) => (sel.includes(".cm-editor") ? {} : null),
    }),
    true,
  );
  assert.equal(
    isEditableTarget({
      tagName: "DIV",
      closest: () => null,
    }),
    false,
  );
});

test("normalizePlayerParams and R3 expressivePlayerPanes OSCQuery descriptions stay valid", () => {
  const norm = normalizePlayerParams({
    destination: "invalid" as unknown as "synth",
    scale: "bogus" as unknown as "free",
    snapStrength: 5,
    minMidi: 90,
    maxMidi: 40,
    glide: 2,
    audioChannel: "   ",
  });
  assert.equal(norm.destination, "synth");
  assert.equal(norm.scale, "free");
  assert.equal(norm.snapStrength, 1);
  assert.equal(norm.minMidi, 40);
  assert.equal(norm.maxMidi, 90);
  assert.equal(norm.glide, 1);
  assert.equal(norm.audioChannel, "main");

  const base = panelBase("expressive-player");
  const node = describePaneCells(
    base,
    expressivePlayerPanes,
    DEFAULT_EXPRESSIVE_PLAYER_PARAMS as unknown as Record<string, unknown>,
  );
  for (const param of [
    "destination",
    "audioChannel",
    "monitor",
    "scale",
    "snapStrength",
    "glide",
    "minMidi",
    "maxMidi",
  ]) {
    assert.ok(findNode(node, `${base}/${param}`), `Expected OSCQuery node for ${param}`);
  }
});

test("createDirectBusAudio drives hostAudio channel cleanly and never closes shared AudioContext", async () => {
  const fakeCtx = makeFakeDirectContext();
  const bus = createHostAudioBus(() => fakeCtx);
  const direct = createDirectBusAudio(
    { audioChannel: "main", monitor: true },
    {
      ensureContext: () => fakeCtx,
      getChannelInput: (ch) => bus.getChannelInput(ch),
    },
  );

  // Start and release while suspended -> cancels pending launch cleanly
  direct.setVoice(0, true, 60, 0.8, 0.5);
  direct.setVoice(0, false, 60, 0, 0.5);
  await fakeCtx.resume();
  await Promise.resolve();
  assert.equal(direct.getActiveVoiceCount(), 0);

  // Active voice glides smoothly without recreating oscillators
  direct.setVoice(1, true, 60.0, 0.7, 0.4);
  assert.equal(direct.getActiveVoiceCount(), 1);
  const oscsAfterDown = fakeCtx.createdOscs.length;
  direct.setVoice(1, true, 64.5, 0.9, 0.85);
  assert.equal(fakeCtx.createdOscs.length, oscsAfterDown);

  const mainInput = bus.getChannelInput("main") as GainNodeLike & { connections: AudioNodeLike[] };
  assert.equal(
    fakeCtx.createdGains.some((g) => g.connections.includes(mainInput)),
    true,
    "Direct audio must connect into hostAudio main channel",
  );

  direct.dispose();
  assert.equal(direct.getActiveVoiceCount(), 0);
  assert.equal(fakeCtx.closed, false, "dispose must NEVER close shared AudioContext");
});
