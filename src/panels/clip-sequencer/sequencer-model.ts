// Pure clip-sequencer model, 24 PPQ clock sync, quantization, live recording, and routing helpers.
// Zero DOM or React imports so `node --test` can execute directly.

import type { SoundNodeDescriptor } from "../../audio/signal-registry.ts";
import { panelBase } from "../../osc/describe.ts";
import type { OscArg } from "../../osc/types.ts";

export type ClipDestination = "synth" | "instrument" | "rmix-bae" | "osc" | `panel:${string}`;
export type QuantizeBoundary = "beat" | "bar";

export const PPQ = 24;
export const TICKS_PER_STEP = 6; // 24 PPQ -> 6 ticks per 16th-note step
export const DEFAULT_SCENES = ["Intro", "Groove", "Lift", "Break"] as const;

export interface ClipNote {
  midi: number;
  velocity: number;
}

export interface ClipStep {
  on: boolean;
  midi: number;
  velocity: number;
  notes?: ClipNote[];
}

export interface ClipPattern {
  id: string;
  name: string;
  steps: ClipStep[];
}

export interface ClipTakeSnapshot {
  trackId: string;
  sceneIndex: number;
  clip: ClipPattern;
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
      {
        id: "instrument-keys",
        name: "Instrument Keys",
        destination: "instrument",
        channel: "main",
        stepsCount: 16,
        clips: [
          {
            id: "inst-intro",
            name: "Chords",
            steps: makeSteps(
              16,
              [
                [0, 64, 98],
                [4, 67, 94],
                [8, 72, 100],
                [12, 71, 92],
              ],
              64,
            ),
          },
          {
            id: "inst-groove",
            name: "Keys",
            steps: makeSteps(
              16,
              [
                [0, 64, 104],
                [2, 67, 92],
                [4, 71, 98],
                [6, 72, 102],
                [8, 65, 104],
                [10, 69, 94],
                [12, 72, 100],
                [14, 74, 96],
              ],
              64,
            ),
          },
          {
            id: "inst-lift",
            name: "Arp",
            steps: makeSteps(
              16,
              [
                [0, 72, 108],
                [2, 76, 98],
                [4, 79, 106],
                [6, 83, 100],
                [8, 74, 108],
                [10, 77, 98],
                [12, 81, 104],
                [14, 84, 100],
              ],
              72,
            ),
          },
          {
            id: "inst-break",
            name: "Pad",
            steps: makeSteps(
              16,
              [
                [0, 64, 90],
                [8, 69, 86],
              ],
              64,
            ),
          },
        ],
      },
    ],
  };
}

export const DEFAULT_CLIP_SEQUENCER_PARAMS: ClipSequencerParams =
  createStarterClipSequencerParams();

export function clampMidi(midi: number): number {
  return clampInt(midi, 12, 120, 60);
}

export function normalizeDestination(raw: unknown): ClipDestination {
  if (raw === "rmix-bae" || raw === "osc" || raw === "instrument" || raw === "synth") {
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (
      trimmed === "rmix-bae" ||
      trimmed === "osc" ||
      trimmed === "instrument" ||
      trimmed === "synth"
    ) {
      return trimmed;
    }
    if (trimmed.startsWith("panel:") && trimmed.slice("panel:".length).trim().length > 0) {
      return trimmed as `panel:${string}`;
    }
  }
  return "synth";
}

export function normalizeQuantize(raw: unknown): QuantizeBoundary {
  return raw === "bar" ? "bar" : "beat";
}

function normalizeStepNotes(
  rawNotes: unknown,
  primaryMidi: number,
  primaryVel: number,
): ClipNote[] | undefined {
  if (!Array.isArray(rawNotes) || rawNotes.length === 0) return undefined;
  const byMidi = new Map<number, number>();
  for (const item of rawNotes) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const midi = clampInt(rec.midi, 12, 120, primaryMidi);
    const vel = clampInt(rec.velocity, 1, 127, primaryVel);
    byMidi.set(midi, vel);
    if (byMidi.size >= 8) break;
  }
  if (byMidi.size <= 1) return undefined;
  return Array.from(byMidi.entries(), ([midi, velocity]) => ({ midi, velocity }));
}

function cloneStep(step: ClipStep): ClipStep {
  return {
    on: Boolean(step.on),
    midi: clampInt(step.midi, 12, 120, 60),
    velocity: clampInt(step.velocity, 1, 127, 100),
    ...(step.notes && step.notes.length > 1
      ? { notes: step.notes.map((n) => ({ midi: n.midi, velocity: n.velocity })) }
      : {}),
  };
}

export function cloneClipPattern(clip: ClipPattern): ClipPattern {
  return {
    id: clip.id,
    name: clip.name,
    steps: clip.steps.map(cloneStep),
  };
}

function normalizeStep(raw: unknown, fallbackMidi: number): ClipStep {
  const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const midi = clampInt(rec.midi, 12, 120, fallbackMidi);
  const velocity = clampInt(rec.velocity, 1, 127, 100);
  const notes = normalizeStepNotes(rec.notes, midi, velocity);
  return {
    on: Boolean(rec.on),
    midi,
    velocity,
    ...(notes ? { notes } : {}),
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
      const midi = clampInt(src.midi, 12, 120, fallbackMidi);
      const velocity = clampInt(src.velocity, 1, 127, 100);
      const notes = normalizeStepNotes(src.notes, midi, velocity);
      out.push({
        on: Boolean(src.on),
        midi,
        velocity,
        ...(notes ? { notes } : {}),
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

function collectTriggersForTrack(
  track: ClipTrack,
  sceneIndex: number,
  stepIndex: number,
  gateMs: number,
): ScheduledNoteDispatch[] {
  const clip = track.clips[sceneIndex];
  if (!clip || clip.steps.length === 0) return [];
  const step = clip.steps[stepIndex % clip.steps.length];
  if (!step?.on) return [];
  const noteList =
    step.notes && step.notes.length > 0
      ? step.notes
      : [{ midi: step.midi, velocity: step.velocity }];
  return noteList.map((n) => ({
    trackId: track.id,
    destination: track.destination,
    channel: track.channel,
    midi: n.midi,
    velocity: n.velocity,
    gateMs,
  }));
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
    const triggered = collectTriggersForTrack(track, tb.playingScene, nextStep, gateMs);
    for (const note of triggered) notes.push(note);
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
    const triggered = collectTriggersForTrack(track, launchScene, 0, gateMs);
    for (const note of triggered) notes.push(note);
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

export interface DestinationOption {
  value: ClipDestination;
  label: string;
}

export function buildDestinationOptions(
  soundNodes: readonly SoundNodeDescriptor[],
  currentDest?: ClipDestination,
): DestinationOption[] {
  const options: DestinationOption[] = [
    { value: "synth", label: "synth" },
    { value: "instrument", label: "instrument" },
    { value: "rmix-bae", label: "rmix" },
    { value: "osc", label: "osc" },
  ];
  const seen = new Set<string>(options.map((o) => o.value));

  for (const node of soundNodes) {
    if (node.kind !== "synth" && node.kind !== "instrument" && node.kind !== "rmix-bae") {
      continue;
    }
    const value = `panel:${node.panelId}` as ClipDestination;
    if (seen.has(value)) continue;
    seen.add(value);
    options.push({
      value,
      label: `${node.title} (${node.panelId})`,
    });
  }

  if (currentDest?.startsWith("panel:") && !seen.has(currentDest)) {
    const rawId = currentDest.slice("panel:".length);
    options.push({
      value: currentDest,
      label: `${rawId} (offline)`,
    });
  }

  return options;
}

export interface TargetDispatchPlan {
  osc: OscMessageSpec[];
  hostAudioChannel: string | null;
}

export function buildTargetOscMessages(
  destination: ClipDestination,
  event: "note-on" | "note-off",
  midi: number,
  velocity: number,
  options?: {
    synthCount?: number;
    soundNodes?: readonly SoundNodeDescriptor[];
    fallbackChannel?: string;
  },
): TargetDispatchPlan {
  const cleanMidi = Math.max(0, Math.min(127, Math.round(midi)));
  const cleanVel = Math.max(1, Math.min(127, Math.round(velocity)));
  const args: OscArg[] =
    event === "note-on"
      ? [
          { type: "int", value: cleanMidi },
          { type: "int", value: cleanVel },
        ]
      : [{ type: "int", value: cleanMidi }];
  const fallbackChannel = options?.fallbackChannel?.trim() || "main";

  if (destination.startsWith("panel:")) {
    const targetId = destination.slice("panel:".length);
    const targetNode = options?.soundNodes?.find((n) => n.panelId === targetId);
    const isBrane =
      targetNode?.kind === "rmix-bae" || targetId === "rmix-bae" || targetId.startsWith("rmix-bae");
    if (isBrane) {
      const rawCh = targetNode?.params?.audioChannel;
      const channel =
        typeof rawCh === "string" && rawCh.trim().length > 0 ? rawCh.trim() : fallbackChannel;
      return { osc: [], hostAudioChannel: channel };
    }
    return {
      osc: [{ address: `${panelBase(targetId)}/${event}`, args }],
      hostAudioChannel: null,
    };
  }

  if (destination === "rmix-bae") {
    return { osc: [], hostAudioChannel: fallbackChannel };
  }

  if (destination === "instrument") {
    const instNodes = (options?.soundNodes ?? []).filter((n) => n.kind === "instrument");
    if (instNodes.length > 0) {
      return {
        osc: instNodes.map((n) => ({
          address: `${panelBase(n.panelId)}/${event}`,
          args,
        })),
        hostAudioChannel: null,
      };
    }
    return {
      osc: [{ address: `/exo/panel/instrument/${event}`, args }],
      hostAudioChannel: null,
    };
  }

  if (destination === "synth") {
    // When synth is mounted, its retainSynthConsumer() causes RmixBaePanel's
    // /exoskeleton/piano/note-on bridge to yield, avoiding double-triggering.
    // When no synth is mounted, target /exo/panel/synth/note-on directly so we
    // never unintentionally trigger RmixBaePanel's fallback sine synthesis.
    const synthCount = options?.synthCount ?? 0;
    const address = synthCount > 0 ? `/exoskeleton/piano/${event}` : `/exo/panel/synth/${event}`;
    return { osc: [{ address, args }], hostAudioChannel: null };
  }

  if (destination === "osc") {
    return {
      osc: [{ address: `/exoskeleton/piano/${event}`, args }],
      hostAudioChannel: null,
    };
  }

  return { osc: [], hostAudioChannel: null };
}

export function buildNoteOnOscMessages(
  destination: ClipDestination,
  midi: number,
  velocity: number,
  synthCount: number,
  soundNodes?: readonly SoundNodeDescriptor[],
): OscMessageSpec[] {
  return buildTargetOscMessages(destination, "note-on", midi, velocity, {
    synthCount,
    soundNodes,
  }).osc;
}

export function buildNoteOffOscMessages(
  destination: ClipDestination,
  midi: number,
  synthCount: number,
  soundNodes?: readonly SoundNodeDescriptor[],
): OscMessageSpec[] {
  return buildTargetOscMessages(destination, "note-off", midi, 100, {
    synthCount,
    soundNodes,
  }).osc;
}

/**
 * Quantize an incoming live note to a step index.
 * - While clock is running and the armed track is actively playing, snaps to nearest step
 *   around `tb.currentStep` using tick remainder (`tickCount % 6 >= 3` rounds up).
 * - While clock is running and the armed track is idle (`playingScene === null`), falls back
 *   to global `runtime.tickCount` instead of reading `tb.currentStep` (which stays 0).
 * - While clock is stopped, uses the step-input cursor `stoppedStepIndex`.
 */
export function quantizeStepIndex(
  runtime: SequencerRuntimeState,
  trackIndex: number,
  stepsCount: number,
  stoppedStepIndex = 0,
): number {
  const safeCount = Math.max(1, stepsCount);
  if (!runtime.clockRunning) {
    return ((stoppedStepIndex % safeCount) + safeCount) % safeCount;
  }
  const tb = runtime.tracks[trackIndex];
  if (tb && tb.playingScene !== null) {
    const roundUp = runtime.tickCount % TICKS_PER_STEP >= TICKS_PER_STEP / 2 ? 1 : 0;
    return (tb.currentStep + roundUp) % safeCount;
  }
  return Math.round(runtime.tickCount / TICKS_PER_STEP) % safeCount;
}

/**
 * Overdub a note onto `stepIndex` of `clip` without erasing unrelated steps
 * or existing notes on the same step (supporting polyphonic chord overdub).
 */
export function overdubNoteIntoClip(
  clip: ClipPattern,
  stepIndex: number,
  midi: number,
  velocity = 100,
): ClipPattern {
  if (clip.steps.length === 0) return clip;
  const idx = ((stepIndex % clip.steps.length) + clip.steps.length) % clip.steps.length;
  const cleanMidi = clampMidi(midi);
  const cleanVel = clampInt(velocity, 1, 127, 100);

  return {
    ...clip,
    steps: clip.steps.map((step, i) => {
      if (i !== idx) return step;
      if (!step.on) {
        return { on: true, midi: cleanMidi, velocity: cleanVel };
      }
      const existing: ClipNote[] =
        step.notes && step.notes.length > 0
          ? step.notes.map((n) => ({ midi: n.midi, velocity: n.velocity }))
          : [{ midi: step.midi, velocity: step.velocity }];
      const found = existing.find((n) => n.midi === cleanMidi);
      if (found) {
        found.velocity = cleanVel;
      } else if (existing.length < 8) {
        existing.push({ midi: cleanMidi, velocity: cleanVel });
      }
      if (existing.length <= 1) {
        return {
          on: true,
          midi: existing[0]?.midi ?? cleanMidi,
          velocity: existing[0]?.velocity ?? cleanVel,
        };
      }
      return {
        on: true,
        midi: step.midi,
        velocity: step.velocity,
        notes: existing,
      };
    }),
  };
}

export function clearClipSteps(clip: ClipPattern): ClipPattern {
  return {
    ...clip,
    steps: clip.steps.map((st) => ({
      on: false,
      midi: st.midi,
      velocity: st.velocity,
    })),
  };
}

/** Restore a recorded take snapshot only if it matches the exact `{ trackId, sceneIndex }`. */
export function undoClipTake(
  tracks: readonly ClipTrack[],
  snapshot: ClipTakeSnapshot | null,
  trackId: string,
  sceneIndex: number,
): ClipTrack[] | null {
  if (!snapshot || snapshot.trackId !== trackId || snapshot.sceneIndex !== sceneIndex) {
    return null;
  }
  let matched = false;
  const next = tracks.map((t) => {
    if (t.id !== trackId) return t;
    if (sceneIndex < 0 || sceneIndex >= t.clips.length) return t;
    matched = true;
    return {
      ...t,
      clips: t.clips.map((c, idx) => (idx === sceneIndex ? cloneClipPattern(snapshot.clip) : c)),
    };
  });
  return matched ? next : null;
}

export function formatStepNotesLabel(step: ClipStep): string {
  if (step.notes && step.notes.length > 1) {
    return `${midiToNoteLabel(step.midi)}+${step.notes.length - 1}`;
  }
  return midiToNoteLabel(step.midi);
}

export function formatStepPitchDetail(step: ClipStep): string {
  if (step.notes && step.notes.length > 1) {
    return step.notes.map((n) => midiToNoteLabel(n.midi)).join(" ");
  }
  return midiToNoteLabel(step.midi);
}

const QWERTY_PIANO_OFFSETS: Readonly<Record<string, number>> = {
  // Lower row (C3..B3)
  z: -12,
  x: -10,
  c: -8,
  v: -7,
  b: -5,
  n: -3,
  m: -1,
  // Standard Exoskeleton piano-key map (C4..E5)
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ";": 16,
};

export function qwertyKeyToMidi(key: string, baseMidi = 60): number | null {
  const offset = QWERTY_PIANO_OFFSETS[key.toLowerCase()];
  if (offset === undefined) return null;
  return clampMidi(baseMidi + offset);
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
