// Pure pitch mapping, scale snapping, glide math, keyboard mapping, and OSC routing
// for the `expressive-player` panel. Zero DOM or React imports so `node --test` can load directly.

import type { OscArg } from "../../osc/types.ts";

export type PlayerDestination = "synth" | "rmix-bae" | "osc";
export type PlayerScale =
  | "free"
  | "chromatic"
  | "major"
  | "minor"
  | "pentatonic"
  | "dorian"
  | "blues";

export const PLAYER_DESTINATIONS: readonly { value: PlayerDestination; label: string }[] = [
  { value: "synth", label: "Synth" },
  { value: "rmix-bae", label: "rmix-BAE" },
  { value: "osc", label: "OSC" },
];

export const PLAYER_SCALES: readonly { value: PlayerScale; label: string }[] = [
  { value: "free", label: "Free" },
  { value: "chromatic", label: "Chromatic" },
  { value: "major", label: "Major" },
  { value: "minor", label: "Minor" },
  { value: "pentatonic", label: "Pentatonic" },
  { value: "dorian", label: "Dorian" },
  { value: "blues", label: "Blues" },
];

export const SCALE_INTERVALS: Record<Exclude<PlayerScale, "free">, readonly number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

export interface ExpressivePlayerParams {
  destination: PlayerDestination;
  audioChannel: string;
  scale: PlayerScale;
  snapStrength: number;
  minMidi: number;
  maxMidi: number;
  glide: number;
  monitor: boolean;
  octaveOffset: number;
}

export const DEFAULT_EXPRESSIVE_PLAYER_PARAMS: ExpressivePlayerParams = {
  destination: "synth",
  audioChannel: "main",
  scale: "free",
  snapStrength: 0.85,
  minMidi: 48,
  maxMidi: 72,
  glide: 0.08,
  monitor: true,
  octaveOffset: 0,
};

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const NATURAL_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(clampRange(midi, 0, 127));
  const octave = Math.floor(rounded / 12) - 1;
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${octave}`;
}

export function normalizePlayerDestination(value: unknown): PlayerDestination {
  return value === "synth" || value === "rmix-bae" || value === "osc"
    ? value
    : DEFAULT_EXPRESSIVE_PLAYER_PARAMS.destination;
}

export function normalizePlayerScale(value: unknown): PlayerScale {
  return value === "free" ||
    value === "chromatic" ||
    value === "major" ||
    value === "minor" ||
    value === "pentatonic" ||
    value === "dorian" ||
    value === "blues"
    ? value
    : DEFAULT_EXPRESSIVE_PLAYER_PARAMS.scale;
}

export function normalizePlayerParams(
  raw: Partial<ExpressivePlayerParams> | Record<string, unknown> | undefined,
): ExpressivePlayerParams {
  const p = (raw ?? {}) as Partial<ExpressivePlayerParams>;
  const d = DEFAULT_EXPRESSIVE_PLAYER_PARAMS;
  const rawMin =
    typeof p.minMidi === "number" && Number.isFinite(p.minMidi)
      ? Math.round(clampRange(p.minMidi, 12, 108))
      : d.minMidi;
  const rawMax =
    typeof p.maxMidi === "number" && Number.isFinite(p.maxMidi)
      ? Math.round(clampRange(p.maxMidi, 24, 120))
      : d.maxMidi;
  const minMidi = Math.min(rawMin, rawMax);
  const maxMidi = Math.max(minMidi + 1, Math.max(rawMin, rawMax));

  return {
    destination: normalizePlayerDestination(p.destination),
    audioChannel:
      typeof p.audioChannel === "string" && p.audioChannel.trim()
        ? p.audioChannel.trim()
        : d.audioChannel,
    scale: normalizePlayerScale(p.scale),
    snapStrength:
      typeof p.snapStrength === "number" && Number.isFinite(p.snapStrength)
        ? clamp01(p.snapStrength)
        : d.snapStrength,
    minMidi,
    maxMidi,
    glide:
      typeof p.glide === "number" && Number.isFinite(p.glide) ? clampRange(p.glide, 0, 1) : d.glide,
    monitor: p.monitor !== undefined ? Boolean(p.monitor) : d.monitor,
    octaveOffset:
      typeof p.octaveOffset === "number" && Number.isFinite(p.octaveOffset)
        ? Math.round(clampRange(p.octaveOffset, -3, 3))
        : d.octaveOffset,
  };
}

export function getScaleDegreeMidis(
  minMidi: number,
  maxMidi: number,
  scale: PlayerScale,
): number[] {
  const lo = Math.floor(Math.min(minMidi, maxMidi));
  const hi = Math.ceil(Math.max(minMidi, maxMidi));
  if (scale === "free") {
    const out: number[] = [];
    for (let m = lo; m <= hi; m++) {
      if (NATURAL_PCS.has(((m % 12) + 12) % 12)) out.push(m);
    }
    return out;
  }
  const intervals = SCALE_INTERVALS[scale];
  const allowed = new Set(intervals);
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) {
    if (allowed.has(((m % 12) + 12) % 12)) {
      out.push(m);
    }
  }
  return out;
}

export interface ScaleGridLine {
  midi: number;
  normX: number;
  label: string;
  isRoot: boolean;
  isNatural: boolean;
}

export function getScaleGridLines(
  minMidi: number,
  maxMidi: number,
  scale: PlayerScale,
): ScaleGridLine[] {
  const lo = Math.min(minMidi, maxMidi);
  const hi = Math.max(minMidi, maxMidi);
  const span = Math.max(1e-6, hi - lo);
  const degrees = getScaleDegreeMidis(lo, hi, scale);
  return degrees.map((midi) => {
    const pc = ((midi % 12) + 12) % 12;
    return {
      midi,
      normX: clamp01((midi - lo) / span),
      label: midiToNoteName(midi),
      isRoot: pc === 0,
      isNatural: NATURAL_PCS.has(pc),
    };
  });
}

/**
 * Map normalized horizontal coordinate [0..1] to MIDI pitch, with optional scale snapping.
 * At `scale === "free"` or `snapStrength === 0`, returns continuous pitch across [minMidi, maxMidi].
 */
export function xToMidi(
  normX: number,
  minMidi: number,
  maxMidi: number,
  scale: PlayerScale,
  snapStrength: number,
): number {
  const x = clamp01(normX);
  const lo = clampRange(Math.min(minMidi, maxMidi), 12, 120);
  const hi = clampRange(Math.max(minMidi, maxMidi), 12, 120);
  const rawMidi = lo + x * (hi - lo);
  const strength = clamp01(snapStrength);

  if (scale === "free" || strength <= 0 || hi <= lo) {
    return rawMidi;
  }

  const intervals = SCALE_INTERVALS[scale];
  const allowed = new Set(intervals);
  const searchLo = Math.floor(lo) - 12;
  const searchHi = Math.ceil(hi) + 12;

  let nearest = rawMidi;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let m = Math.max(0, searchLo); m <= Math.min(127, searchHi); m++) {
    if (!allowed.has(((m % 12) + 12) % 12)) continue;
    // Prefer degrees inside [lo, hi] when equidistant from an out-of-range note.
    const inRange = m >= lo && m <= hi;
    const dist = Math.abs(m - rawMidi) + (inRange ? 0 : 1e-4);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = m;
    }
  }

  return clampRange(rawMidi + (nearest - rawMidi) * strength, lo, hi);
}

/**
 * Map normalized vertical coordinate [0..1] (0 = bottom/soft/dark, 1 = top/loud/bright)
 * to continuous expression amplitude and timbre.
 */
export function yToExpression(normY: number): { amplitude: number; timbre: number } {
  const y = clamp01(normY);
  return {
    amplitude: 0.15 + 0.85 * y,
    timbre: y,
  };
}

/**
 * Exponential pitch glide interpolation shared across synth, rmix-bae, and osc destinations.
 */
export function stepGlideMidi(
  currentMidi: number,
  targetMidi: number,
  glideSeconds: number,
  dtSeconds: number,
): number {
  if (!Number.isFinite(targetMidi)) return currentMidi;
  if (!Number.isFinite(currentMidi) || glideSeconds <= 0.001 || dtSeconds <= 0) {
    return targetMidi;
  }
  const tau = Math.max(0.002, glideSeconds * 0.25);
  const alpha = 1 - Math.exp(-dtSeconds / tau);
  const next = currentMidi + (targetMidi - currentMidi) * alpha;
  return Math.abs(targetMidi - next) < 1e-4 ? targetMidi : next;
}

export interface OscDispatchMessage {
  address: string;
  args: OscArg[];
}

export function buildVoiceOscMessage(
  voiceId: number,
  gate: boolean,
  midiFloat: number,
  amplitude: number,
  timbre: number,
): OscDispatchMessage {
  return {
    address: "/exoskeleton/player/voice",
    args: [
      { type: "int", value: Math.max(0, Math.round(voiceId)) },
      { type: "bool", value: gate },
      { type: "float", value: clampRange(midiFloat, 12, 120) },
      { type: "float", value: gate ? clamp01(amplitude) : 0 },
      { type: "float", value: clamp01(timbre) },
    ],
  };
}

export function buildNoteOnMessage(midi: number, velocity: number): OscDispatchMessage {
  return {
    address: "/exoskeleton/piano/note-on",
    args: [
      { type: "int", value: Math.max(0, Math.min(127, Math.round(midi))) },
      { type: "int", value: Math.max(1, Math.min(127, Math.round(velocity))) },
    ],
  };
}

export function buildNoteOffMessage(midi: number): OscDispatchMessage {
  return {
    address: "/exoskeleton/piano/note-off",
    args: [{ type: "int", value: Math.max(0, Math.min(127, Math.round(midi))) }],
  };
}

export interface OscVoiceTracker {
  updateVoice(
    voiceId: number,
    gate: boolean,
    midiFloat: number,
    amplitude: number,
    timbre: number,
  ): OscDispatchMessage[];
  releaseAll(): OscDispatchMessage[];
  getActiveNotes(): Map<number, number>;
}

/**
 * State machine for `"osc"` destination mode:
 * emits `/exoskeleton/piano/note-on` + `/exoskeleton/piano/note-off` with integer-MIDI
 * deduplication (only firing note-off(prevInt) + note-on(nextInt) when nextInt !== prevInt),
 * alongside `/exoskeleton/player/voice`.
 */
export function createOscVoiceTracker(): OscVoiceTracker {
  const voiceToMidi = new Map<number, number>();
  const midiRefCount = new Map<number, number>();

  function decrementNote(midi: number, out: OscDispatchMessage[]) {
    const count = (midiRefCount.get(midi) ?? 0) - 1;
    if (count <= 0) {
      midiRefCount.delete(midi);
      out.push(buildNoteOffMessage(midi));
    } else {
      midiRefCount.set(midi, count);
    }
  }

  function incrementNote(midi: number, velocity: number, out: OscDispatchMessage[]) {
    const prevCount = midiRefCount.get(midi) ?? 0;
    midiRefCount.set(midi, prevCount + 1);
    if (prevCount === 0) {
      out.push(buildNoteOnMessage(midi, velocity));
    }
  }

  function updateVoice(
    voiceId: number,
    gate: boolean,
    midiFloat: number,
    amplitude: number,
    timbre: number,
  ): OscDispatchMessage[] {
    const out: OscDispatchMessage[] = [];
    const safeVoice = Math.max(0, Math.round(voiceId));
    const prevInt = voiceToMidi.get(safeVoice);

    if (!gate) {
      if (prevInt !== undefined) {
        voiceToMidi.delete(safeVoice);
        decrementNote(prevInt, out);
      }
      out.push(buildVoiceOscMessage(safeVoice, false, midiFloat, 0, timbre));
      return out;
    }

    const nextInt = Math.max(0, Math.min(127, Math.round(midiFloat)));
    const velocity = Math.max(1, Math.min(127, Math.round(clamp01(amplitude) * 127)));

    if (prevInt === undefined) {
      voiceToMidi.set(safeVoice, nextInt);
      incrementNote(nextInt, velocity, out);
    } else if (prevInt !== nextInt) {
      decrementNote(prevInt, out);
      voiceToMidi.set(safeVoice, nextInt);
      incrementNote(nextInt, velocity, out);
    }

    out.push(buildVoiceOscMessage(safeVoice, true, midiFloat, amplitude, timbre));
    return out;
  }

  function releaseAll(): OscDispatchMessage[] {
    const out: OscDispatchMessage[] = [];
    for (const [voiceId, midi] of [...voiceToMidi.entries()]) {
      out.push(...updateVoice(voiceId, false, midi, 0, 0.5));
    }
    return out;
  }

  return {
    updateVoice,
    releaseAll,
    getActiveNotes: () => new Map(voiceToMidi),
  };
}

// ── Computer Keyboard Mapping ─────────────────────────────────────────────

export const KEYBOARD_MIDI_OFFSETS: Readonly<Record<string, number>> = {
  a: 0, // C
  w: 1, // C#
  s: 2, // D
  e: 3, // D#
  d: 4, // E
  f: 5, // F
  t: 6, // F#
  g: 7, // G
  y: 8, // G#
  h: 9, // A
  u: 10, // A#
  j: 11, // B
  k: 12, // C+1
  o: 13, // C#+1
  l: 14, // D+1
  p: 15, // D#+1
  ";": 16, // E+1
};

export function stepOctaveOffset(current: number, delta: number): number {
  return Math.max(-3, Math.min(3, Math.round(current + delta)));
}

export function keyboardEventToMidi(
  key: string,
  octaveOffset: number,
  baseMidi = 60,
): number | null {
  const norm = key.toLowerCase();
  const offset = KEYBOARD_MIDI_OFFSETS[norm];
  if (offset === undefined) return null;
  return clampRange(baseMidi + octaveOffset * 12 + offset, 12, 120);
}

export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

export function isEditableTarget(target: EditableTargetLike | null | undefined): boolean {
  if (!target) return false;
  const tag = target.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target.isContentEditable) return true;
  if (typeof target.getAttribute === "function") {
    const ce = target.getAttribute("contenteditable");
    if (ce !== null && ce !== "false") return true;
  }
  if (typeof target.closest === "function") {
    if (target.closest("[contenteditable], .cm-editor")) return true;
  }
  return false;
}
