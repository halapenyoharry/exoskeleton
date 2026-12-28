import assert from "node:assert/strict";
import { test } from "node:test";
import "../../chrome/panes/clip-sequencer.panes.ts";
import { getPanes } from "../../chrome/panes-registry.ts";
import {
  advanceClockTick,
  buildDestinationOptions,
  buildNoteOffOscMessages,
  buildNoteOnOscMessages,
  buildTargetOscMessages,
  clearAllPlayback,
  clearClipSteps,
  computeStepGateMs,
  computeWatchdogMs,
  createSequencerRuntimeState,
  createStarterClipSequencerParams,
  formatClockStatusLabel,
  getCellVisualState,
  handleClockBeat,
  markClockStopped,
  normalizeClipSequencerParams,
  normalizeDestination,
  overdubNoteIntoClip,
  quantizeStepIndex,
  queueCellToggle,
  queueSceneLaunch,
  qwertyKeyToMidi,
  resizeClipSteps,
  undoClipTake,
  type ClipStep,
  type ClipTakeSnapshot,
} from "./sequencer-model.ts";
import type { SoundNodeDescriptor } from "../../audio/signal-registry.ts";

test("starter clip-sequencer params seed 4 scenes and 5 multi-destination tracks", () => {
  const params = createStarterClipSequencerParams();
  assert.deepEqual(params.scenes, ["Intro", "Groove", "Lift", "Break"]);
  assert.equal(params.tracks.length, 5);
  assert.deepEqual(
    params.tracks.map((t) => t.destination),
    ["synth", "synth", "rmix-bae", "osc", "instrument"],
  );
  assert.equal(params.tracks[4]?.id, "instrument-keys");
  assert.equal(params.tracks[4]?.name, "Instrument Keys");
  assert.equal(params.quantize, "beat");
  assert.equal(params.stepsPerBar, 16);
  assert.equal(params.followClock, true);
});

test("24 PPQ ticks advance active clips one 16th-note step every 6 ticks", () => {
  const params = createStarterClipSequencerParams();
  // Seed track 0 scene 0 with every step active so we can verify every step trigger
  params.tracks[0].clips[0].steps = params.tracks[0].clips[0].steps.map((s, i) => ({
    ...s,
    on: true,
    midi: 60 + i,
  }));

  let rt = createSequencerRuntimeState(params.tracks.length);
  rt = queueCellToggle(rt, 0, 0);
  assert.equal(getCellVisualState(rt.tracks[0], 0), "queued");
  assert.equal(formatClockStatusLabel(rt), "queued · start tempo");

  // Beat 1 launches queued clip on step 0
  const beat1 = handleClockBeat(rt, params, 1, 1000);
  rt = beat1.nextState;
  assert.equal(rt.tracks[0].playingScene, 0);
  assert.equal(rt.tracks[0].currentStep, 0);
  assert.equal(getCellVisualState(rt.tracks[0], 0), "playing");
  assert.equal(beat1.notes.length, 1);
  assert.equal(beat1.notes[0]?.midi, 60);

  // Send 24 ticks (20.83ms apart = 120 BPM) -> should step 4 times (ticks 6, 12, 18, 24)
  const triggeredSteps: number[] = [];
  for (let t = 1; t <= 24; t++) {
    const res = advanceClockTick(rt, params, 1000 + t * 20.8333);
    rt = res.nextState;
    for (const n of res.notes) triggeredSteps.push(n.midi - 60);
  }
  assert.deepEqual(triggeredSteps, [1, 2, 3, 4]);
  assert.equal(rt.tracks[0].currentStep, 4);

  // Wrap around 16 steps cleanly back to step 0 after 12 more * 6 = 72 ticks
  for (let t = 25; t <= 96; t++) {
    const res = advanceClockTick(rt, params, 1000 + t * 20.8333);
    rt = res.nextState;
  }
  assert.equal(rt.tracks[0].currentStep, 0);
});

test("beat vs bar quantization queues and launches on the exact boundary", () => {
  const params = createStarterClipSequencerParams();
  params.quantize = "bar";
  params.stepsPerBar = 16; // 4 beats per bar -> beats 1, 5, 9...

  let rt = createSequencerRuntimeState(params.tracks.length);
  // Launch track 0 scene 0 at beat 1 (bar 1 downbeat)
  rt = queueCellToggle(rt, 0, 0);
  rt = handleClockBeat(rt, params, 1, 1000).nextState;
  assert.equal(rt.tracks[0].playingScene, 0);

  // Queue scene 1 during beat 1 -> beats 2, 3, 4 must NOT launch yet
  rt = queueCellToggle(rt, 0, 1);
  assert.equal(getCellVisualState(rt.tracks[0], 1), "queued");
  for (const beat of [2, 3, 4]) {
    rt = handleClockBeat(rt, params, beat, 1000 + beat * 500).nextState;
    assert.equal(rt.tracks[0].playingScene, 0, `beat ${beat} must stay on scene 0`);
    assert.equal(getCellVisualState(rt.tracks[0], 1), "queued");
  }

  // Beat 5 (bar 2 downbeat) switches scene 0 -> scene 1
  rt = handleClockBeat(rt, params, 5, 3500).nextState;
  assert.equal(rt.tracks[0].playingScene, 1);
  assert.equal(getCellVisualState(rt.tracks[0], 1), "playing");
  assert.equal(getCellVisualState(rt.tracks[0], 0), "idle");

  // Clicking playing cell queues quantized stop
  rt = queueCellToggle(rt, 0, 1);
  assert.equal(getCellVisualState(rt.tracks[0], 1), "queued-stop");
  rt = handleClockBeat(rt, params, 9, 5500).nextState;
  assert.equal(rt.tracks[0].playingScene, null);
  assert.equal(getCellVisualState(rt.tracks[0], 1), "idle");
});

test("scene launch queues non-empty clips exclusively per row and stops empty tracks", () => {
  const params = createStarterClipSequencerParams();
  let rt = createSequencerRuntimeState(params.tracks.length);

  // Launch scene 1 ("Groove": all 4 tracks non-empty)
  rt = queueSceneLaunch(rt, params.tracks, 1);
  for (let i = 0; i < 4; i++) {
    assert.equal(rt.tracks[i]?.queuedScene, 1);
    assert.equal(rt.tracks[i]?.queuedAction, "launch");
  }
  rt = handleClockBeat(rt, params, 1, 1000).nextState;
  for (let i = 0; i < 4; i++) {
    assert.equal(rt.tracks[i]?.playingScene, 1);
  }

  // Launch scene 3 ("Break": track 3 "OSC Arp" is "Rest" / empty)
  rt = queueSceneLaunch(rt, params.tracks, 3);
  assert.equal(rt.tracks[0]?.queuedAction, "launch");
  assert.equal(rt.tracks[0]?.queuedScene, 3);
  assert.equal(rt.tracks[3]?.queuedAction, "stop");

  rt = handleClockBeat(rt, params, 2, 1500).nextState;
  assert.equal(rt.tracks[0]?.playingScene, 3);
  assert.equal(rt.tracks[1]?.playingScene, 3);
  assert.equal(rt.tracks[2]?.playingScene, 3);
  assert.equal(rt.tracks[3]?.playingScene, null);
});

test("watchdog and gate timings prevent stuck notes when tempo-clock stops", () => {
  assert.equal(computeWatchdogMs(20.83), 500);
  assert.equal(computeWatchdogMs(220), 660);
  assert.equal(computeStepGateMs(20.83), 100); // ~80% of 125ms 16th-note step
  assert.ok(computeStepGateMs(5) >= 30);

  const params = createStarterClipSequencerParams();
  let rt = createSequencerRuntimeState(params.tracks.length);
  rt = queueCellToggle(rt, 0, 0);
  rt = advanceClockTick(rt, params, 1000).nextState;
  rt = handleClockBeat(rt, params, 1, 1500).nextState;
  assert.equal(rt.clockRunning, true);

  rt = markClockStopped(rt);
  assert.equal(rt.clockRunning, false);
  assert.equal(rt.tickCount, 0);
  assert.equal(rt.beatCount, 0);

  rt = clearAllPlayback(rt);
  assert.equal(rt.tracks[0]?.playingScene, null);
});

test("destination routing prevents double-triggering across synth, rmix-bae, and osc", () => {
  // synth with mounted synth panel -> /exoskeleton/piano/* (where RmixBaePanel yields)
  assert.deepEqual(buildNoteOnOscMessages("synth", 60, 100, 1), [
    {
      address: "/exoskeleton/piano/note-on",
      args: [
        { type: "int", value: 60 },
        { type: "int", value: 100 },
      ],
    },
  ]);
  assert.deepEqual(buildNoteOffOscMessages("synth", 60, 1), [
    { address: "/exoskeleton/piano/note-off", args: [{ type: "int", value: 60 }] },
  ]);

  // synth with NO mounted synth panel -> /exo/panel/synth/* (never wakes rmix-bae fallback sine)
  assert.deepEqual(buildNoteOnOscMessages("synth", 60, 100, 0), [
    {
      address: "/exo/panel/synth/note-on",
      args: [
        { type: "int", value: 60 },
        { type: "int", value: 100 },
      ],
    },
  ]);
  assert.deepEqual(buildNoteOffOscMessages("synth", 60, 0), [
    { address: "/exo/panel/synth/note-off", args: [{ type: "int", value: 60 }] },
  ]);

  // rmix-bae -> handled via hostAudio.noteOn/Off directly, zero OSC piano broadcasts
  assert.deepEqual(buildNoteOnOscMessages("rmix-bae", 48, 110, 1), []);
  assert.deepEqual(buildNoteOffOscMessages("rmix-bae", 48, 1), []);

  // osc -> /exoskeleton/piano/*
  assert.deepEqual(buildNoteOnOscMessages("osc", 64, 96, 0), [
    {
      address: "/exoskeleton/piano/note-on",
      args: [
        { type: "int", value: 64 },
        { type: "int", value: 96 },
      ],
    },
  ]);
});

test("params normalization and step resizing round-trip cleanly", () => {
  const starter = createStarterClipSequencerParams();
  starter.quantize = "bar";
  starter.stepsPerBar = 12;
  starter.followClock = false;
  starter.selectedCell = { trackIndex: 2, sceneIndex: 1 };
  starter.tracks[0].clips[0].steps[1] = { on: true, midi: 74, velocity: 111 };

  const roundTrip = normalizeClipSequencerParams(JSON.parse(JSON.stringify(starter)));
  assert.equal(roundTrip.quantize, "bar");
  assert.equal(roundTrip.stepsPerBar, 12);
  assert.equal(roundTrip.followClock, false);
  assert.deepEqual(roundTrip.selectedCell, { trackIndex: 2, sceneIndex: 1 });
  assert.deepEqual(roundTrip.tracks[0]?.clips[0]?.steps[1], {
    on: true,
    midi: 74,
    velocity: 111,
  });

  // Out-of-bounds clamping
  const clamped = normalizeClipSequencerParams({
    quantize: "invalid" as unknown as "beat",
    stepsPerBar: 999,
    selectedCell: { trackIndex: 99, sceneIndex: -3 },
  });
  assert.equal(clamped.quantize, "beat");
  assert.equal(clamped.stepsPerBar, 32);
  assert.deepEqual(clamped.selectedCell, { trackIndex: 4, sceneIndex: 0 });

  const resized = resizeClipSteps(starter.tracks[2].clips[0].steps, 16, 48);
  assert.equal(resized.length, 16);
  assert.equal(resized[0]?.on, true);
  assert.equal(resized[15]?.on, false);
});

test("clip-sequencer registers R3 transport control panel", () => {
  const panes = getPanes("clip-sequencer");
  assert.ok(panes && panes.length === 1);
  assert.equal(panes[0]?.id, "transport");
  const params = panes[0]?.body?.cells.map((c) => c.param);
  assert.deepEqual(params, ["quantize", "stepsPerBar", "followClock"]);
});

function makeNode(
  panelId: string,
  kind: SoundNodeDescriptor["kind"],
  title: string = kind,
  params: Record<string, unknown> = {},
): SoundNodeDescriptor {
  return {
    panelId,
    kind,
    title,
    params,
    updateParams: () => {},
  };
}

test("normalizeDestination preserves instrument and panel:<id> verbatim even when unmounted", () => {
  assert.equal(normalizeDestination("instrument"), "instrument");
  assert.equal(normalizeDestination("  instrument  "), "instrument");
  assert.equal(normalizeDestination("synth"), "synth");
  assert.equal(normalizeDestination("rmix-bae"), "rmix-bae");
  assert.equal(normalizeDestination("osc"), "osc");
  assert.equal(normalizeDestination("panel:instrument"), "panel:instrument");
  assert.equal(normalizeDestination("panel:synth-a1b2"), "panel:synth-a1b2");
  assert.equal(normalizeDestination("  panel:rmix-bae-2  "), "panel:rmix-bae-2");
  // Empty panel id or unknown destination falls back cleanly
  assert.equal(normalizeDestination("panel:"), "synth");
  assert.equal(normalizeDestination("panel:   "), "synth");
  assert.equal(normalizeDestination("unknown"), "synth");
  assert.equal(normalizeDestination(null), "synth");
});

test("buildDestinationOptions discovers mounted sound makers and retains unmounted panel:<id>", () => {
  const nodes: SoundNodeDescriptor[] = [
    makeNode("tempo-clock", "tempo-clock", "tempo"),
    makeNode("clip-sequencer", "clip-sequencer", "clips"),
    makeNode("synth", "synth", "synth"),
    makeNode("synth-2", "synth", "synth"),
    makeNode("instrument", "instrument", "instrument"),
    makeNode("rmix-bae", "rmix-bae", "rmix-BAE", { audioChannel: "aux" }),
    makeNode("scope", "scope", "scope"),
  ];

  const opts = buildDestinationOptions(nodes, "panel:ghost-inst");
  assert.deepEqual(
    opts.map((o) => o.value),
    [
      "synth",
      "instrument",
      "rmix-bae",
      "osc",
      "panel:synth",
      "panel:synth-2",
      "panel:instrument",
      "panel:rmix-bae",
      "panel:ghost-inst",
    ],
  );
  assert.equal(opts.find((o) => o.value === "panel:ghost-inst")?.label, "ghost-inst (offline)");
  assert.equal(opts.find((o) => o.value === "panel:instrument")?.label, "instrument (instrument)");

  // Duplicate panel:<id> already in mounted nodes should not produce a duplicate offline option
  const deduped = buildDestinationOptions(nodes, "panel:instrument");
  assert.equal(deduped.filter((o) => o.value === "panel:instrument").length, 1);
});

test("buildTargetOscMessages routes panel:<id>, isolates instrument from synth, and dispatches polyphonic notes", () => {
  const nodes: SoundNodeDescriptor[] = [
    makeNode("synth-a", "synth", "synth"),
    makeNode("inst-1", "instrument", "instrument"),
    makeNode("inst-2", "instrument", "instrument"),
    makeNode("brane-custom", "rmix-bae", "rmix-BAE", { audioChannel: "aux" }),
  ];

  // Non-brane panel:<id>
  const panelSynthOn = buildTargetOscMessages("panel:synth-a", "note-on", 62, 108, {
    synthCount: 2,
    soundNodes: nodes,
  });
  assert.equal(panelSynthOn.hostAudioChannel, null);
  assert.deepEqual(panelSynthOn.osc, [
    {
      address: "/exo/panel/synth-a/note-on",
      args: [
        { type: "int", value: 62 },
        { type: "int", value: 108 },
      ],
    },
  ]);

  // Brane panel:<id> routes via hostAudioChannel (respecting node.params.audioChannel) with zero OSC
  const braneByKind = buildTargetOscMessages("panel:brane-custom", "note-on", 48, 115, {
    soundNodes: nodes,
    fallbackChannel: "main",
  });
  assert.equal(braneByKind.hostAudioChannel, "aux");
  assert.deepEqual(braneByKind.osc, []);

  // Brane panel:<id> by ID prefix when unmounted falls back to track channel
  const braneByPrefix = buildTargetOscMessages("panel:rmix-bae-3", "note-on", 48, 115, {
    soundNodes: [],
    fallbackChannel: "voice",
  });
  assert.equal(braneByPrefix.hostAudioChannel, "voice");
  assert.deepEqual(braneByPrefix.osc, []);

  // "instrument" isolation: targets mounted instrument nodes ONLY, never /exoskeleton/piano/* or synth
  const instMulti = buildTargetOscMessages("instrument", "note-on", 64, 98, {
    synthCount: 1,
    soundNodes: nodes,
  });
  assert.equal(instMulti.hostAudioChannel, null);
  assert.deepEqual(
    instMulti.osc.map((m) => m.address),
    ["/exo/panel/inst-1/note-on", "/exo/panel/inst-2/note-on"],
  );

  // "instrument" fallback when unmounted still avoids /exoskeleton/piano/*
  const instFallback = buildTargetOscMessages("instrument", "note-off", 64, 98, {
    synthCount: 1,
    soundNodes: [],
  });
  assert.deepEqual(instFallback.osc, [
    { address: "/exo/panel/instrument/note-off", args: [{ type: "int", value: 64 }] },
  ]);

  // Polyphonic ClipStep.notes dispatches every chord note on beat launch and clock tick
  const params = createStarterClipSequencerParams();
  const chordStep: ClipStep = {
    on: true,
    midi: 60,
    velocity: 100,
    notes: [
      { midi: 60, velocity: 100 },
      { midi: 64, velocity: 92 },
      { midi: 67, velocity: 88 },
    ],
  };
  params.tracks[4].clips[0].steps[0] = chordStep;
  params.tracks[4].clips[0].steps[1] = chordStep;

  let rt = createSequencerRuntimeState(params.tracks.length);
  rt = queueCellToggle(rt, 4, 0);
  const beatRes = handleClockBeat(rt, params, 1, 1000);
  assert.deepEqual(
    beatRes.notes.map((n) => [n.destination, n.midi, n.velocity]),
    [
      ["instrument", 60, 100],
      ["instrument", 64, 92],
      ["instrument", 67, 88],
    ],
  );

  rt = beatRes.nextState;
  let tickNotes: number[] = [];
  for (let t = 1; t <= 6; t++) {
    const res = advanceClockTick(rt, params, 1000 + t * 20);
    rt = res.nextState;
    tickNotes = tickNotes.concat(res.notes.map((n) => n.midi));
  }
  assert.deepEqual(tickNotes, [60, 64, 67]);
});

test("quantizeStepIndex handles playing scene rounding, playingScene === null fallback, and stopped step-input", () => {
  const rt = createSequencerRuntimeState(5);

  // Stopped -> returns wrapped stoppedStepIndex
  assert.equal(quantizeStepIndex(rt, 0, 16, 3), 3);
  assert.equal(quantizeStepIndex(rt, 0, 16, 17), 1);
  assert.equal(quantizeStepIndex(rt, 0, 8, -1), 7);

  // Running + active playingScene -> tickCount % 6 < 3 stays on currentStep; >= 3 rounds up
  const activeRt = {
    ...rt,
    clockRunning: true,
    tickCount: 26, // 26 % 6 === 2 -> stay on currentStep (4)
    tracks: rt.tracks.map((slot, idx) =>
      idx === 0 ? { ...slot, playingScene: 1, currentStep: 4 } : slot,
    ),
  };
  assert.equal(quantizeStepIndex(activeRt, 0, 16, 0), 4);

  const roundUpRt = {
    ...activeRt,
    tickCount: 27, // 27 % 6 === 3 -> round up to (15 + 1) % 16 === 0
    tracks: activeRt.tracks.map((slot, idx) =>
      idx === 0 ? { ...slot, playingScene: 1, currentStep: 15 } : slot,
    ),
  };
  assert.equal(quantizeStepIndex(roundUpRt, 0, 16, 0), 0);

  // Running + playingScene === null -> falls back to Math.round(tickCount / 6) % stepsCount, ignoring currentStep
  const idleTrackRt = {
    ...rt,
    clockRunning: true,
    tickCount: 21, // Math.round(21 / 6) === Math.round(3.5) === 4
    tracks: rt.tracks.map((slot, idx) =>
      idx === 2 ? { ...slot, playingScene: null, currentStep: 0 } : slot,
    ),
  };
  assert.equal(quantizeStepIndex(idleTrackRt, 2, 8, 0), 4);
  assert.equal(quantizeStepIndex({ ...idleTrackRt, tickCount: 51 }, 2, 8, 0), 1); // round(8.5)=9 -> 9%8=1
});

test("overdubNoteIntoClip, clearClipSteps, undoClipTake, and qwertyKeyToMidi", () => {
  const params = createStarterClipSequencerParams();
  const baseClip = params.tracks[0].clips[3]; // Space: steps 0 & 8 active, step 2 inactive
  assert.equal(baseClip.steps[0]?.on, true);
  assert.equal(baseClip.steps[2]?.on, false);

  // First note on empty step 2 leaves other steps untouched
  const step2Single = overdubNoteIntoClip(baseClip, 2, 64, 105);
  assert.equal(step2Single.steps[2]?.on, true);
  assert.equal(step2Single.steps[2]?.midi, 64);
  assert.equal(step2Single.steps[2]?.notes, undefined);
  assert.equal(step2Single.steps[0]?.on, true);
  assert.equal(step2Single.steps[0]?.midi, 60);

  // Second distinct MIDI on step 2 accumulates polyphonic chord without erasing step 0
  const step2Chord = overdubNoteIntoClip(step2Single, 2, 67, 99);
  assert.equal(step2Chord.steps[2]?.on, true);
  assert.deepEqual(step2Chord.steps[2]?.notes, [
    { midi: 64, velocity: 105 },
    { midi: 67, velocity: 99 },
  ]);
  assert.equal(step2Chord.steps[8]?.on, true);

  // Duplicate MIDI updates velocity in-place rather than duplicating entry
  const step2Updated = overdubNoteIntoClip(step2Chord, 2, 67, 118);
  assert.deepEqual(step2Updated.steps[2]?.notes, [
    { midi: 64, velocity: 105 },
    { midi: 67, velocity: 118 },
  ]);

  // clearClipSteps turns every step off while preserving pitch metadata
  const cleared = clearClipSteps(step2Updated);
  assert.ok(cleared.steps.every((s) => s.on === false));
  assert.equal(cleared.steps[2]?.midi, 64);

  // undoClipTake is strictly scoped to { trackId, sceneIndex }
  const snapshot: ClipTakeSnapshot = {
    trackId: params.tracks[0].id,
    sceneIndex: 3,
    clip: baseClip,
  };
  const modifiedTracks = params.tracks.map((t, idx) =>
    idx === 0 ? { ...t, clips: t.clips.map((c, si) => (si === 3 ? step2Updated : c)) } : t,
  );
  assert.equal(undoClipTake(modifiedTracks, null, "synth-lead", 3), null);
  assert.equal(undoClipTake(modifiedTracks, snapshot, "synth-bass", 3), null);
  assert.equal(undoClipTake(modifiedTracks, snapshot, "synth-lead", 2), null);

  const restored = undoClipTake(modifiedTracks, snapshot, "synth-lead", 3);
  assert.ok(restored !== null);
  assert.equal(restored[0]?.clips[3]?.steps[2]?.on, false);
  assert.equal(restored[0]?.clips[3]?.steps[2]?.notes, undefined);
  assert.equal(restored[0]?.clips[3]?.steps[0]?.on, true);

  // qwertyKeyToMidi
  assert.equal(qwertyKeyToMidi("a"), 60);
  assert.equal(qwertyKeyToMidi("A"), 60);
  assert.equal(qwertyKeyToMidi("w"), 61);
  assert.equal(qwertyKeyToMidi("z"), 48);
  assert.equal(qwertyKeyToMidi(";"), 76);
  assert.equal(qwertyKeyToMidi("a", 120), 120); // clamped
  assert.equal(qwertyKeyToMidi("q"), null);
  assert.equal(qwertyKeyToMidi(" "), null);
});
