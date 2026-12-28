import assert from "node:assert/strict";
import { test } from "node:test";
import "../../chrome/panes/clip-sequencer.panes.ts";
import { getPanes } from "../../chrome/panes-registry.ts";
import {
  advanceClockTick,
  buildNoteOffOscMessages,
  buildNoteOnOscMessages,
  clearAllPlayback,
  computeStepGateMs,
  computeWatchdogMs,
  createSequencerRuntimeState,
  createStarterClipSequencerParams,
  formatClockStatusLabel,
  getCellVisualState,
  handleClockBeat,
  markClockStopped,
  normalizeClipSequencerParams,
  queueCellToggle,
  queueSceneLaunch,
  resizeClipSteps,
} from "./sequencer-model.ts";

test("starter clip-sequencer params seed 4 scenes and 4 multi-destination tracks", () => {
  const params = createStarterClipSequencerParams();
  assert.deepEqual(params.scenes, ["Intro", "Groove", "Lift", "Break"]);
  assert.equal(params.tracks.length, 4);
  assert.deepEqual(
    params.tracks.map((t) => t.destination),
    ["synth", "synth", "rmix-bae", "osc"],
  );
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
  assert.deepEqual(clamped.selectedCell, { trackIndex: 3, sceneIndex: 0 });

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
