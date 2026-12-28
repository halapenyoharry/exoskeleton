// Pure clip-sequencer model, 24 PPQ clock sync, quantization, and routing helpers.
// Zero DOM or React imports so `node --test` can execute directly.

import type { OscArg } from "../../osc/types.ts";

export type ClipDestination = "synth" | "rmix-bae" | "osc";
export type QuantizeBoundary = "beat" | "bar";

export const PPQ = 24;
export const TICKS_PER_STEP = 6; // 24 PPQ -> 6 ticks per 16th-note step
export const DEFAULT_SCENES = ["Intro", "Groove", "Lift", "Break"] as const;

export interface ClipStep {
  on: boolean;
  midi: number;
  velocity: number;
}

export interface ClipPattern {
  id: string;
  name: string;
  steps: ClipStep[];
}

export interface ClipTrack {
  id: string;
  name: string;
  destination: ClipDestination;
  channel: string;
  stepsCount: 8 | 16;
  clips: ClipPattern[];
}

export interface SelectedClipCell {
  trackIndex: number;
  sceneIndex: number;
}

export interface ClipSequencerParams {
  quantize: QuantizeBoundary;
  stepsPerBar: number;
  followClock: boolean;
  tracks: ClipTrack[];
  scenes: string[];
  selectedCell: SelectedClipCell;
}

export interface SequencerTrackPlayback {
  playingScene: number | null;
  queuedScene: number | null;
  queuedAction: "launch" | "stop" | null;
  currentStep: number;
}

export interface SequencerRuntimeState {
  clockRunning: boolean;
  tickCount: number;
  beatCount: number;
  lastTickAtMs: number | null;
  lastTickIntervalMs: number;
  steppedAtTick: number;
  tracks: SequencerTrackPlayback[];
}

export interface ScheduledNoteDispatch {
  trackId: string;
  destination: ClipDestination;
  channel: string;
  midi: number;
  velocity: number;
  gateMs: number;
}

export interface OscMessageSpec {
  address: string;
  args: OscArg[];
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function makeSteps(
  length: 8 | 16,
  spec: Array<[index: number, midi: number, velocity?: number]>,
  defaultMidi: number,
): ClipStep[] {
  const map = new Map<number, { midi: number; velocity: number }>();
  for (const [idx, midi, vel] of spec) {
    map.set(idx, { midi, velocity: vel ?? 100 });
  }
  const steps: ClipStep[] = [];
  for (let i = 0; i < length; i++) {
    const hit = map.get(i);
    steps.push({
      on: Boolean(hit),
      midi: hit ? hit.midi : defaultMidi,
      velocity: hit ? hit.velocity : 96,
    });
  }
  return steps;
}

export function createStarterClipSequencerParams(): ClipSequencerParams {
  return {
    quantize: "beat",
    stepsPerBar: 16,
    followClock: true,
    scenes: [...DEFAULT_SCENES],
    selectedCell: { trackIndex: 0, sceneIndex: 0 },
    tracks: [
      {
        id: "synth-lead",
        name: "Synth Lead",
        destination: "synth",
        channel: "main",
        stepsCount: 16,
        clips: [
          {
            id: "lead-intro",
            name: "Pulse",
            steps: makeSteps(
              16,
              [
                [0, 60, 108],
                [4, 67, 96],
                [8, 63, 102],
                [12, 70, 94],
              ],
              60,
            ),
          },
          {
            id: "lead-groove",
            name: "Bounce",
            steps: makeSteps(
              16,
              [
                [0, 60, 112],
                [3, 67, 94],
                [6, 72, 104],
                [8, 65, 108],
                [10, 67, 96],
                [14, 70, 100],
              ],
              60,
            ),
          },
          {
            id: "lead-lift",
            name: "Soar",
            steps: makeSteps(
              16,
              [
                [0, 72, 114],
                [2, 74, 98],
                [4, 75, 108],
                [7, 79, 102],
                [8, 74, 110],
                [11, 72, 96],
                [12, 70, 104],
                [15, 67, 92],
              ],
              72,
            ),
          },
          {
            id: "lead-break",
            name: "Space",
            steps: makeSteps(
              16,
              [
                [0, 60, 96],
                [8, 67, 88],
              ],
              60,
            ),
          },
        ],
      },
      {
        id: "synth-bass",
        name: "Synth Bass",
        destination: "synth",
        channel: "main",
        stepsCount: 16,
        clips: [
          {
            id: "bass-intro",
            name: "Root",
            steps: makeSteps(
              16,
              [
                [0, 36, 116],
                [8, 36, 106],
              ],
              36,
            ),
          },
          {
            id: "bass-groove",
            name: "Drive",
            steps: makeSteps(
              16,
              [
                [0, 36, 118],
                [3, 36, 98],
                [6, 43, 108],
                [8, 36, 116],
                [11, 39, 102],
                [14, 41, 104],
              ],
              36,
            ),
          },
          {
            id: "bass-lift",
            name: "Octave",
            steps: makeSteps(
              16,
              [
                [0, 36, 118],
                [2, 48, 96],
                [4, 36, 112],
                [6, 48, 98],
                [8, 41, 114],
                [10, 53, 96],
                [12, 43, 116],
                [14, 55, 100],
              ],
              36,
            ),
          },
          {
            id: "bass-break",
            name: "Sub",
            steps: makeSteps(16, [[0, 36, 108]], 36),
          },
        ],
      },
      {
        id: "brane-rhythm",
        name: "Brane Rhythm",
        destination: "rmix-bae",
        channel: "main",
        stepsCount: 8,
        clips: [
          {
            id: "brane-intro",
            name: "Tap",
            steps: makeSteps(
              8,
              [
                [0, 48, 112],
                [4, 55, 96],
              ],
              48,
            ),
          },
          {
            id: "brane-groove",
            name: "Membrane",
            steps: makeSteps(
              8,
              [
                [0, 48, 118],
                [2, 55, 96],
                [3, 60, 92],
                [4, 48, 114],
                [6, 58, 102],
              ],
              48,
            ),
          },
          {
            id: "brane-lift",
            name: "Surge",
            steps: makeSteps(
              8,
              [
                [0, 48, 120],
                [1, 55, 94],
                [2, 60, 104],
                [4, 50, 116],
                [5, 57, 98],
                [6, 62, 108],
                [7, 67, 96],
              ],
              48,
            ),
          },
          {
            id: "brane-break",
            name: "Echo",
            steps: makeSteps(8, [[0, 48, 100]], 48),
          },
        ],
      },
      {
        id: "osc-arp",
        name: "OSC Arp",
        destination: "osc",
        channel: "main",
        stepsCount: 16,
        clips: [
          {
            id: "osc-intro",
            name: "Spark",
            steps: makeSteps(
              16,
              [
                [0, 60, 94],
                [4, 64, 90],
                [8, 67, 94],
                [12, 72, 92],
              ],
              60,
            ),
          },
          {
            id: "osc-groove",
            name: "Weave",
            steps: makeSteps(
              16,
              [
                [0, 60, 100],
                [2, 67, 90],
                [4, 63, 98],
                [6, 70, 92],
                [8, 65, 100],
                [10, 72, 94],
                [12, 67, 98],
                [14, 75, 96],
              ],
              60,
            ),
          },
          {
            id: "osc-lift",
            name: "Spiral",
            steps: makeSteps(
              16,
              [
                [0, 67, 104],
                [2, 72, 96],
                [4, 75, 102],
                [6, 79, 98],
                [8, 72, 104],
                [10, 75, 96],
                [12, 79, 106],
                [14, 84, 100],
              ],
              67,
            ),
          },
          {
            id: "osc-break",
            name: "Rest",
            steps: makeSteps(16, [], 60),
          },
        ],
      },
    ],
  };
}

export const DEFAULT_CLIP_SEQUENCER_PARAMS: ClipSequencerParams =
  createStarterClipSequencerParams();

export function normalizeDestination(raw: unknown): ClipDestination {
  if (raw === "rmix-bae" || raw === "osc") return raw;
  return "synth";
}

export function normalizeQuantize(raw: unknown): QuantizeBoundary {
  return raw === "bar" ? "bar" : "beat";
}

function normalizeStep(raw: unknown, fallbackMidi: number): ClipStep {
  const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    on: Boolean(rec.on),
    midi: clampInt(rec.midi, 12, 120, fallbackMidi),
    velocity: clampInt(rec.velocity, 1, 127, 100),
  };
}

export function resizeClipSteps(
  steps: readonly ClipStep[],
  nextCount: 8 | 16,
  fallbackMidi = 60,
): ClipStep[] {
  const out: ClipStep[] = [];
  for (let i = 0; i < nextCount; i++) {
    const src = steps[i];
    if (src) {
      out.push({
        on: Boolean(src.on),
        midi: clampInt(src.midi, 12, 120, fallbackMidi),
        velocity: clampInt(src.velocity, 1, 127, 100),
      });
    } else {
      out.push({ on: false, midi: fallbackMidi, velocity: 96 });
    }
  }
  return out;
}

export function normalizeClipSequencerParams(
  raw?: Partial<ClipSequencerParams> | Record<string, unknown> | null,
): ClipSequencerParams {
  const defaults = createStarterClipSequencerParams();
  if (!raw || typeof raw !== "object") return defaults;
  const r = raw as Record<string, unknown>;

  const scenesRaw = Array.isArray(r.scenes)
    ? r.scenes.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : [];
  const scenes = scenesRaw.length >= 2 ? scenesRaw.slice(0, 8) : defaults.scenes;
  const sceneCount = scenes.length;

  let tracks: ClipTrack[] = defaults.tracks;
  if (Array.isArray(r.tracks) && r.tracks.length > 0) {
    tracks = r.tracks.slice(0, 12).map((item, tIdx) => {
      const fallbackTrack = defaults.tracks[tIdx % defaults.tracks.length];
      const rec = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const stepsCount: 8 | 16 = rec.stepsCount === 8 ? 8 : 16;
      const clipsRaw = Array.isArray(rec.clips) ? rec.clips : [];
      const clips: ClipPattern[] = [];
      for (let sIdx = 0; sIdx < sceneCount; sIdx++) {
        const clipRec = (
          clipsRaw[sIdx] && typeof clipsRaw[sIdx] === "object" ? clipsRaw[sIdx] : {}
        ) as Record<string, unknown>;
        const fallbackClip = fallbackTrack.clips[sIdx % fallbackTrack.clips.length];
        const fallbackMidi = fallbackClip?.steps[0]?.midi ?? 60;
        const stepsIn = Array.isArray(clipRec.steps)
          ? clipRec.steps.map((st) => normalizeStep(st, fallbackMidi))
          : fallbackClip.steps;
        clips.push({
          id:
            typeof clipRec.id === "string" && clipRec.id.trim()
              ? clipRec.id
              : `${fallbackTrack.id}-s${sIdx}`,
          name:
            typeof clipRec.name === "string" && clipRec.name.trim()
              ? clipRec.name.trim()
              : scenes[sIdx],
          steps: resizeClipSteps(stepsIn, stepsCount, fallbackMidi),
        });
      }
      return {
        id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `track-${tIdx + 1}`,
        name:
          typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : fallbackTrack.name,
        destination: normalizeDestination(rec.destination),
        channel:
          typeof rec.channel === "string" && rec.channel.trim() ? rec.channel.trim() : "main",
        stepsCount,
        clips,
      };
    });
  }

  const selRaw =
    r.selectedCell && typeof r.selectedCell === "object"
      ? (r.selectedCell as Record<string, unknown>)
      : {};
  const trackIndex = clampInt(selRaw.trackIndex, 0, Math.max(0, tracks.length - 1), 0);
  const sceneIndex = clampInt(selRaw.sceneIndex, 0, Math.max(0, sceneCount - 1), 0);

  return {
    quantize: normalizeQuantize(r.quantize),
    stepsPerBar: clampInt(r.stepsPerBar, 4, 32, defaults.stepsPerBar),
    followClock: r.followClock !== false,
    scenes,
    tracks,
    selectedCell: { trackIndex, sceneIndex },
  };
}

export function isClipEmpty(clip: ClipPattern | undefined): boolean {
  if (!clip) return true;
  return !clip.steps.some((s) => s.on);
}

export function createSequencerRuntimeState(trackCount: number): SequencerRuntimeState {
  const tracks: SequencerTrackPlayback[] = [];
  for (let i = 0; i < trackCount; i++) {
    tracks.push({
      playingScene: null,
      queuedScene: null,
      queuedAction: null,
      currentStep: 0,
    });
  }
  return {
    clockRunning: false,
    tickCount: 0,
    beatCount: 0,
    lastTickAtMs: null,
    lastTickIntervalMs: 60000 / (120 * PPQ),
    steppedAtTick: -1,
    tracks,
  };
}

export function ensureRuntimeTracks(
  state: SequencerRuntimeState,
  trackCount: number,
): SequencerRuntimeState {
  if (state.tracks.length === trackCount) return state;
  const tracks: SequencerTrackPlayback[] = [];
  for (let i = 0; i < trackCount; i++) {
    tracks.push(
      state.tracks[i] ?? {
        playingScene: null,
        queuedScene: null,
        queuedAction: null,
        currentStep: 0,
      },
    );
  }
  return { ...state, tracks };
}

/** Queue a cell launch or stop at the next quantization boundary. */
export function queueCellToggle(
  state: SequencerRuntimeState,
  trackIndex: number,
  sceneIndex: number,
): SequencerRuntimeState {
  const cur = state.tracks[trackIndex];
  if (!cur) return state;
  const nextTracks = state.tracks.map((t, idx) => {
    if (idx !== trackIndex) return t;
    // Clicking the already-queued cell cancels the queue
    if (t.queuedScene === sceneIndex && t.queuedAction !== null) {
      return { ...t, queuedScene: null, queuedAction: null };
    }
    // Clicking the currently playing cell queues a quantized stop
    if (t.playingScene === sceneIndex) {
      return { ...t, queuedScene: sceneIndex, queuedAction: "stop" as const };
    }
    return { ...t, queuedScene: sceneIndex, queuedAction: "launch" as const };
  });
  return { ...state, tracks: nextTracks };
}

/**
 * Queue every non-empty clip in `sceneIndex` to launch at the next quantization boundary
 * (maintaining one active clip per row), and queue any track whose clip in `sceneIndex` is
 * empty to stop if that track is currently playing.
 */
export function queueSceneLaunch(
  state: SequencerRuntimeState,
  tracks: readonly ClipTrack[],
  sceneIndex: number,
): SequencerRuntimeState {
  const synced = ensureRuntimeTracks(state, tracks.length);
  const nextTracks = synced.tracks.map((t, idx) => {
    const clip = tracks[idx]?.clips[sceneIndex];
    if (!isClipEmpty(clip)) {
      if (t.playingScene === sceneIndex && t.queuedAction === null) {
        return t;
      }
      return { ...t, queuedScene: sceneIndex, queuedAction: "launch" as const };
    }
    if (t.playingScene !== null) {
      return { ...t, queuedScene: t.playingScene, queuedAction: "stop" as const };
    }
    return { ...t, queuedScene: null, queuedAction: null };
  });
  return { ...synced, tracks: nextTracks };
}

export function clearAllPlayback(state: SequencerRuntimeState): SequencerRuntimeState {
  return {
    ...state,
    tracks: state.tracks.map((t) => ({
      ...t,
      playingScene: null,
      queuedScene: null,
      queuedAction: null,
      currentStep: 0,
    })),
  };
}

export function hasQueuedCells(state: SequencerRuntimeState): boolean {
  return state.tracks.some((t) => t.queuedAction !== null);
}

export function hasPlayingCells(state: SequencerRuntimeState): boolean {
  return state.tracks.some((t) => t.playingScene !== null);
}

export function computeWatchdogMs(lastTickIntervalMs: number): number {
  const safeInterval = Number.isFinite(lastTickIntervalMs)
    ? Math.max(5, Math.min(500, lastTickIntervalMs))
    : 21;
  return Math.max(500, Math.round(3 * safeInterval));
}

export function computeStepGateMs(lastTickIntervalMs: number): number {
  const safeInterval = Number.isFinite(lastTickIntervalMs)
    ? Math.max(8, Math.min(300, lastTickIntervalMs))
    : 60000 / (120 * PPQ);
  const stepMs = safeInterval * TICKS_PER_STEP;
  return Math.max(30, Math.round(stepMs * 0.8));
}

export function isQuantizeBoundary(
  quantize: QuantizeBoundary,
  beatNumber: number,
  stepsPerBar: number,
): boolean {
  if (quantize === "beat") return true;
  const beatsPerBar = Math.max(1, Math.round(stepsPerBar / 4));
  if (beatsPerBar <= 1) return true;
  if (beatNumber <= 0) return true;
  return (beatNumber - 1) % beatsPerBar === 0;
}

function collectTriggerForTrack(
  track: ClipTrack,
  sceneIndex: number,
  stepIndex: number,
  gateMs: number,
): ScheduledNoteDispatch | null {
  const clip = track.clips[sceneIndex];
  if (!clip || clip.steps.length === 0) return null;
  const step = clip.steps[stepIndex % clip.steps.length];
  if (!step?.on) return null;
  return {
    trackId: track.id,
    destination: track.destination,
    channel: track.channel,
    midi: step.midi,
    velocity: step.velocity,
    gateMs,
  };
}

/**
 * Advance on an incoming `/exoskeleton/clock/tick` (24 PPQ).
 * Every 6 ticks (`tickCount % 6 === 0`) advances active playing clips by one 16th-note step.
 */
export function advanceClockTick(
  state: SequencerRuntimeState,
  params: ClipSequencerParams,
  nowMs: number,
): { nextState: SequencerRuntimeState; notes: ScheduledNoteDispatch[] } {
  const synced = ensureRuntimeTracks(state, params.tracks.length);
  if (!params.followClock) {
    return { nextState: synced, notes: [] };
  }

  let nextInterval = synced.lastTickIntervalMs;
  if (synced.lastTickAtMs !== null) {
    const delta = nowMs - synced.lastTickAtMs;
    if (delta >= 4 && delta <= 400) {
      nextInterval = synced.lastTickIntervalMs * 0.7 + delta * 0.3;
    }
  }

  const nextTickCount = synced.tickCount + 1;
  const gateMs = computeStepGateMs(nextInterval);
  const shouldStep = nextTickCount % TICKS_PER_STEP === 0;
  const notes: ScheduledNoteDispatch[] = [];

  const nextTracks = synced.tracks.map((tb, idx) => {
    if (!shouldStep || tb.playingScene === null) return tb;
    const track = params.tracks[idx];
    if (!track) return tb;
    const nextStep = (tb.currentStep + 1) % track.stepsCount;
    const note = collectTriggerForTrack(track, tb.playingScene, nextStep, gateMs);
    if (note) notes.push(note);
    return { ...tb, currentStep: nextStep };
  });

  return {
    nextState: {
      ...synced,
      clockRunning: true,
      tickCount: nextTickCount,
      lastTickAtMs: nowMs,
      lastTickIntervalMs: nextInterval,
      steppedAtTick: shouldStep ? nextTickCount : synced.steppedAtTick,
      tracks: nextTracks,
    },
    notes,
  };
}

/**
 * Handle `/exoskeleton/clock/beat` quantization boundary:
 * promotes queued launches/stops when `quantize` matches ("beat" or "bar")
 * and triggers step 0 immediately for newly launched clips.
 */
export function handleClockBeat(
  state: SequencerRuntimeState,
  params: ClipSequencerParams,
  beatNumber: number,
  nowMs: number,
): { nextState: SequencerRuntimeState; notes: ScheduledNoteDispatch[] } {
  const synced = ensureRuntimeTracks(state, params.tracks.length);
  if (!params.followClock) {
    return { nextState: synced, notes: [] };
  }

  const atBoundary = isQuantizeBoundary(params.quantize, beatNumber, params.stepsPerBar);
  const gateMs = computeStepGateMs(synced.lastTickIntervalMs);
  const notes: ScheduledNoteDispatch[] = [];

  const nextTracks = synced.tracks.map((tb, idx) => {
    if (!atBoundary || tb.queuedAction === null) return tb;
    const track = params.tracks[idx];
    if (!track) return tb;

    if (tb.queuedAction === "stop") {
      return {
        ...tb,
        playingScene: null,
        queuedScene: null,
        queuedAction: null,
        currentStep: 0,
      };
    }

    const launchScene = tb.queuedScene;
    if (launchScene === null || !track.clips[launchScene]) {
      return { ...tb, queuedScene: null, queuedAction: null };
    }

    // Newly launched clip begins cleanly on step 0 at the beat/bar boundary
    const note = collectTriggerForTrack(track, launchScene, 0, gateMs);
    if (note) notes.push(note);
    return {
      playingScene: launchScene,
      queuedScene: null,
      queuedAction: null,
      currentStep: 0,
    };
  });

  return {
    nextState: {
      ...synced,
      clockRunning: true,
      beatCount: beatNumber,
      lastTickAtMs: synced.lastTickAtMs ?? nowMs,
      tracks: nextTracks,
    },
    notes,
  };
}

/** Handle clock-stop watchdog expiration: clock is no longer running. */
export function markClockStopped(state: SequencerRuntimeState): SequencerRuntimeState {
  if (!state.clockRunning) return state;
  return {
    ...state,
    clockRunning: false,
    tickCount: 0,
    beatCount: 0,
    lastTickAtMs: null,
    steppedAtTick: -1,
  };
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export function midiToNoteLabel(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${NOTE_NAMES[clamped % 12]}${octave}`;
}

export type CellVisualState = "idle" | "queued" | "playing" | "queued-stop";

export function getCellVisualState(
  tb: SequencerTrackPlayback | undefined,
  sceneIndex: number,
): CellVisualState {
  if (!tb) return "idle";
  if (
    tb.playingScene === sceneIndex &&
    tb.queuedAction === "stop" &&
    tb.queuedScene === sceneIndex
  ) {
    return "queued-stop";
  }
  if (tb.queuedAction === "launch" && tb.queuedScene === sceneIndex) {
    return "queued";
  }
  if (tb.playingScene === sceneIndex) {
    return "playing";
  }
  return "idle";
}

export function buildNoteOnOscMessages(
  destination: ClipDestination,
  midi: number,
  velocity: number,
  synthCount: number,
): OscMessageSpec[] {
  const args: OscArg[] = [
    { type: "int", value: midi },
    { type: "int", value: velocity },
  ];
  if (destination === "synth") {
    // When synth is mounted, its retainSynthConsumer() causes RmixBaePanel's
    // /exoskeleton/piano/note-on bridge to yield, avoiding double-triggering.
    // When no synth is mounted, target /exo/panel/synth/note-on directly so we
    // never unintentionally trigger RmixBaePanel's fallback sine synthesis.
    const address = synthCount > 0 ? "/exoskeleton/piano/note-on" : "/exo/panel/synth/note-on";
    return [{ address, args }];
  }
  if (destination === "osc") {
    return [{ address: "/exoskeleton/piano/note-on", args }];
  }
  // "rmix-bae" uses hostAudio.noteOn directly, never /exoskeleton/piano/note-on
  return [];
}

export function buildNoteOffOscMessages(
  destination: ClipDestination,
  midi: number,
  synthCount: number,
): OscMessageSpec[] {
  const args: OscArg[] = [{ type: "int", value: midi }];
  if (destination === "synth") {
    const address = synthCount > 0 ? "/exoskeleton/piano/note-off" : "/exo/panel/synth/note-off";
    return [{ address, args }];
  }
  if (destination === "osc") {
    return [{ address: "/exoskeleton/piano/note-off", args }];
  }
  return [];
}

export function formatClockStatusLabel(state: SequencerRuntimeState): string {
  const queued = hasQueuedCells(state);
  if (!state.clockRunning) {
    return queued ? "queued · start tempo" : "idle · start tempo";
  }
  const activeTrack = state.tracks.find((t) => t.playingScene !== null);
  const stepLabel = activeTrack ? ` · step ${activeTrack.currentStep + 1}` : "";
  const queuedLabel = queued ? " · queued" : "";
  return `beat ${Math.max(1, state.beatCount)}${stepLabel}${queuedLabel}`;
}
