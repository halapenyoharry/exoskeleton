// WebAudioFont SoundFont catalog, safe JS preset parser, zone pitch/loop math,
// and lazy ?raw loader with per-AudioContext decoded AudioBuffer caching.
// Zero React or DOM imports so `node --test` can import directly.

export type BuiltInPresetId =
  | "grand-piano"
  | "warm-ep"
  | "stage-ep"
  | "steel-guitar"
  | "concert-flute";

export type InstrumentPresetId = BuiltInPresetId | "custom-sample";

export type InstrumentMacroName =
  | "attack"
  | "release"
  | "brightness"
  | "detune"
  | "space"
  | "volume";

export interface MacroDescriptor {
  id: InstrumentMacroName;
  label: string;
  min: number;
  max: number;
  step: number;
  tooltip: string;
}

export interface InstrumentDescriptor {
  presetId: InstrumentPresetId;
  name: string;
  mode: "soundfont" | "sample";
  supportsRootNote: boolean;
  supportsLoop: boolean;
  zoneCount: number;
  sampleName: string;
  macros: readonly MacroDescriptor[];
}

export interface InstrumentParams {
  presetId: InstrumentPresetId;
  sampleName: string;
  rootMidi: number;
  sampleLoop: boolean;
  attack: number;
  release: number;
  brightness: number;
  detune: number;
  space: number;
  volume: number;
  audioChannel: string;
  monitor: boolean;
}

export interface SoundFontZone {
  midi: number;
  originalPitch: number;
  keyRangeLow: number;
  keyRangeHigh: number;
  loopStart: number;
  loopEnd: number;
  coarseTune: number;
  fineTune: number;
  sampleRate: number;
  ahdsr: boolean;
  delay: number;
  file: string;
}

export interface SoundFontPresetData {
  id: BuiltInPresetId;
  name: string;
  zones: SoundFontZone[];
}

export interface InstrumentPresetMeta {
  id: InstrumentPresetId;
  name: string;
  mode: "soundfont" | "sample";
  globalVar?: string;
  loadRaw?: () => Promise<{ default: string }>;
}

export const INSTRUMENT_MACRO_DEFS: readonly MacroDescriptor[] = [
  {
    id: "attack",
    label: "Attack",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Fade-in time at note onset (0 = instant transient, 1 = slow swell)",
  },
  {
    id: "release",
    label: "Release",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Tail decay time after releasing a note",
  },
  {
    id: "brightness",
    label: "Brightness",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Tone low-pass filter cutoff from warm/dark to full brilliance",
  },
  {
    id: "detune",
    label: "Detune",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Fine pitch offset (-50 to +50 cents, 0.50 = concert pitch)",
  },
  {
    id: "space",
    label: "Space",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Blend stereo echo delay and hall ambience",
  },
  {
    id: "volume",
    label: "Volume",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Master instrument output level",
  },
];

export const INSTRUMENT_PRESETS: readonly InstrumentPresetMeta[] = [
  {
    id: "grand-piano",
    name: "Grand Piano",
    mode: "soundfont",
    globalVar: "_tone_0000_JCLive_sf2_file",
    loadRaw: () =>
      import(
        "../../../node_modules/rmix-brane-audio-environment/soundfonts/0000_JCLive_sf2_file.js?raw"
      ),
  },
  {
    id: "warm-ep",
    name: "Warm Electric Piano",
    mode: "soundfont",
    globalVar: "_tone_0040_Aspirin_sf2_file",
    loadRaw: () =>
      import(
        "../../../node_modules/rmix-brane-audio-environment/soundfonts/0040_Aspirin_sf2_file.js?raw"
      ),
  },
  {
    id: "stage-ep",
    name: "Stage Electric Piano",
    mode: "soundfont",
    globalVar: "_tone_0040_JCLive_sf2_file",
    loadRaw: () =>
      import(
        "../../../node_modules/rmix-brane-audio-environment/soundfonts/0040_JCLive_sf2_file.js?raw"
      ),
  },
  {
    id: "steel-guitar",
    name: "Acoustic Steel Guitar",
    mode: "soundfont",
    globalVar: "_tone_0250_JCLive_sf2_file",
    loadRaw: () =>
      import(
        "../../../node_modules/rmix-brane-audio-environment/soundfonts/0250_JCLive_sf2_file.js?raw"
      ),
  },
  {
    id: "concert-flute",
    name: "Concert Flute",
    mode: "soundfont",
    globalVar: "_tone_0730_JCLive_sf2_file",
    loadRaw: () =>
      import(
        "../../../node_modules/rmix-brane-audio-environment/soundfonts/0730_JCLive_sf2_file.js?raw"
      ),
  },
  {
    id: "custom-sample",
    name: "Loaded Audio Sample",
    mode: "sample",
  },
];

export const DEFAULT_INSTRUMENT_PARAMS: InstrumentParams = {
  presetId: "grand-piano",
  sampleName: "",
  rootMidi: 60,
  sampleLoop: false,
  attack: 0.05,
  release: 0.3,
  brightness: 0.78,
  detune: 0.5,
  space: 0.25,
  volume: 0.8,
  audioChannel: "main",
  monitor: true,
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export function midiToNoteLabel(midi: number): string {
  const m = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(m / 12) - 1;
  return `${NOTE_NAMES[m % 12]}${octave}`;
}

export const ROOT_NOTE_OPTIONS: readonly { midi: number; label: string }[] = Array.from(
  { length: 49 },
  (_, idx) => {
    const midi = 36 + idx;
    return { midi, label: midiToNoteLabel(midi) };
  },
);

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

export function getInstrumentPresetMeta(idOrName: string): InstrumentPresetMeta | undefined {
  const needle = idOrName.trim().toLowerCase();
  if (!needle) return undefined;
  return INSTRUMENT_PRESETS.find(
    (p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle,
  );
}

export function normalizeInstrumentParams(
  raw: Partial<InstrumentParams> | Record<string, unknown> | undefined,
): InstrumentParams {
  const p = (raw ?? {}) as Partial<InstrumentParams>;
  const d = DEFAULT_INSTRUMENT_PARAMS;
  const preset = typeof p.presetId === "string" ? getInstrumentPresetMeta(p.presetId) : undefined;
  const channel =
    typeof p.audioChannel === "string" && p.audioChannel.trim()
      ? p.audioChannel.trim()
      : d.audioChannel;

  return {
    presetId: preset?.id ?? d.presetId,
    sampleName: typeof p.sampleName === "string" ? p.sampleName.slice(0, 120) : d.sampleName,
    rootMidi: Math.round(clampNum(p.rootMidi, 36, 84, d.rootMidi)),
    sampleLoop: p.sampleLoop !== undefined ? Boolean(p.sampleLoop) : d.sampleLoop,
    attack: clampNum(p.attack, 0, 1, d.attack),
    release: clampNum(p.release, 0, 1, d.release),
    brightness: clampNum(p.brightness, 0, 1, d.brightness),
    detune: clampNum(p.detune, 0, 1, d.detune),
    space: clampNum(p.space, 0, 1, d.space),
    volume: clampNum(p.volume, 0, 1, d.volume),
    audioChannel: channel,
    monitor: p.monitor !== undefined ? Boolean(p.monitor) : d.monitor,
  };
}

export function buildInstrumentDescriptor(
  params: InstrumentParams,
  zoneCount = 0,
): InstrumentDescriptor {
  const meta = getInstrumentPresetMeta(params.presetId) ?? INSTRUMENT_PRESETS[0];
  const isSample = meta.mode === "sample";
  return {
    presetId: meta.id,
    name: isSample && params.sampleName ? params.sampleName : meta.name,
    mode: meta.mode,
    supportsRootNote: isSample,
    supportsLoop: isSample,
    zoneCount: isSample ? (params.sampleName ? 1 : 0) : zoneCount,
    sampleName: params.sampleName,
    macros: INSTRUMENT_MACRO_DEFS,
  };
}

function asFiniteNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/**
 * Parse a WebAudioFont `.js` file safely without leaking any global variables.
 */
export function parseWebAudioFontPreset(
  rawText: string,
  globalVarName: string,
): { zones: SoundFontZone[] } {
  if (!/^_tone_[A-Za-z0-9_]+$/.test(globalVarName)) {
    throw new Error(`Invalid WebAudioFont global variable name: ${globalVarName}`);
  }
  const silentConsole = {
    log() {},
    warn() {},
    error() {},
    info() {},
    debug() {},
  };
  const fn = new Function(
    "console",
    `${rawText}\nreturn typeof ${globalVarName} !== "undefined" ? ${globalVarName} : null;`,
  ) as (c: typeof silentConsole) => unknown;

  const parsed = fn(silentConsole);
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as { zones?: unknown }).zones)
  ) {
    throw new Error(`WebAudioFont preset ${globalVarName} did not yield a valid zones array`);
  }

  const rawZones = (parsed as { zones: unknown[] }).zones;
  const zones: SoundFontZone[] = [];
  for (const item of rawZones) {
    if (!item || typeof item !== "object") continue;
    const z = item as Record<string, unknown>;
    if (typeof z.file !== "string" || z.file.length === 0) continue;
    zones.push({
      midi: asFiniteNumber(z.midi, 0),
      originalPitch: asFiniteNumber(z.originalPitch, 6000),
      keyRangeLow: asFiniteNumber(z.keyRangeLow, 0),
      keyRangeHigh: asFiniteNumber(z.keyRangeHigh, 127),
      loopStart: asFiniteNumber(z.loopStart, 0),
      loopEnd: asFiniteNumber(z.loopEnd, 0),
      coarseTune: asFiniteNumber(z.coarseTune, 0),
      fineTune: asFiniteNumber(z.fineTune, 0),
      sampleRate: Math.max(8000, asFiniteNumber(z.sampleRate, 44100)),
      ahdsr: Boolean(z.ahdsr),
      delay: asFiniteNumber(z.delay, 0),
      file: z.file,
    });
  }

  if (zones.length === 0) {
    throw new Error(`WebAudioFont preset ${globalVarName} contains zero playable zones`);
  }
  return { zones };
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * Pick the SoundFont zone matching `midi` (`keyRangeLow <= midi <= keyRangeHigh`),
 * breaking ties or out-of-range notes by nearest zone range / original pitch.
 */
export function selectZoneForMidi(
  zones: readonly SoundFontZone[],
  midi: number,
): SoundFontZone | undefined {
  if (zones.length === 0) return undefined;
  const clampedMidi = Math.max(0, Math.min(127, midi));

  let bestMatch: SoundFontZone | undefined;
  let bestMatchDist = Number.POSITIVE_INFINITY;

  let nearestFallback: SoundFontZone | undefined;
  let nearestFallbackDist = Number.POSITIVE_INFINITY;

  for (const zone of zones) {
    const low = Math.min(zone.keyRangeLow, zone.keyRangeHigh);
    const high = Math.max(zone.keyRangeLow, zone.keyRangeHigh);
    const origMidi = zone.originalPitch / 100;

    if (clampedMidi >= low && clampedMidi <= high) {
      const dist = Math.abs(clampedMidi - origMidi);
      if (dist < bestMatchDist) {
        bestMatchDist = dist;
        bestMatch = zone;
      }
    } else {
      const rangeDist = clampedMidi < low ? low - clampedMidi : clampedMidi - high;
      if (rangeDist < nearestFallbackDist) {
        nearestFallbackDist = rangeDist;
        nearestFallback = zone;
      }
    }
  }

  return bestMatch ?? nearestFallback ?? zones[0];
}

/**
 * WebAudioFont SF2 pitch math:
 * `originalPitch` is in cents (6000 = C4), `coarseTune` in semitones, `fineTune` in cents.
 */
export function computeZonePlaybackRate(zone: SoundFontZone, targetMidi: number): number {
  const baseDetune = zone.originalPitch - 100 * zone.coarseTune - zone.fineTune;
  return 2 ** ((100 * targetMidi - baseDetune) / 1200);
}

/**
 * Chromatic pitch ratio for a user-loaded audio sample anchored at `rootMidi`.
 */
export function computeSamplePlaybackRate(rootMidi: number, targetMidi: number): number {
  return 2 ** ((targetMidi - rootMidi) / 12);
}

/**
 * Convert SF2 sample-indexed loop boundaries into seconds.
 */
export function computeZoneLoopPoints(zone: SoundFontZone): {
  loop: boolean;
  loopStart: number;
  loopEnd: number;
} {
  const sr = zone.sampleRate > 0 ? zone.sampleRate : 44100;
  const hasLoop = zone.loopStart >= 1 && zone.loopEnd > zone.loopStart;
  if (!hasLoop) {
    return { loop: false, loopStart: 0, loopEnd: 0 };
  }
  const delay = Math.max(zone.delay, 0);
  return {
    loop: true,
    loopStart: zone.loopStart / sr + delay,
    loopEnd: zone.loopEnd / sr + delay,
  };
}

const presetDataCache = new Map<BuiltInPresetId, Promise<SoundFontPresetData | null>>();

export function loadSoundFontPreset(presetId: string): Promise<SoundFontPresetData | null> {
  const meta = getInstrumentPresetMeta(presetId);
  if (meta?.mode !== "soundfont" || !meta.loadRaw || !meta.globalVar) {
    return Promise.resolve(null);
  }
  const id = meta.id as BuiltInPresetId;
  const cached = presetDataCache.get(id);
  if (cached) return cached;

  const globalVar = meta.globalVar;
  const loadRaw = meta.loadRaw;
  const promise = loadRaw()
    .then((mod) => {
      const { zones } = parseWebAudioFontPreset(mod.default, globalVar);
      return { id, name: meta.name, zones } satisfies SoundFontPresetData;
    })
    .catch((err) => {
      presetDataCache.delete(id);
      throw err;
    });

  presetDataCache.set(id, promise);
  return promise;
}

export interface AudioDecoderLike {
  decodeAudioData?(
    audioData: ArrayBuffer,
    successCallback?: (decodedData: AudioBuffer) => void,
    errorCallback?: (error: unknown) => void,
  ): Promise<AudioBuffer> | undefined;
}

export function decodeAudioBytes(
  ctx: AudioDecoderLike,
  buffer: ArrayBuffer,
): Promise<AudioBuffer | null> {
  if (typeof ctx.decodeAudioData !== "function") {
    return Promise.resolve(null);
  }
  // Always slice because decodeAudioData detaches the passed ArrayBuffer.
  const copy = buffer.slice(0);
  return new Promise<AudioBuffer | null>((resolve) => {
    let settled = false;
    const finish = (buf: AudioBuffer | null) => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };
    try {
      const maybePromise = ctx.decodeAudioData?.(
        copy,
        (decoded) => finish(decoded),
        () => finish(null),
      );
      if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === "function") {
        (maybePromise as Promise<AudioBuffer>).then(
          (decoded) => finish(decoded),
          () => finish(null),
        );
      }
    } catch {
      finish(null);
    }
  });
}

const zoneByteCache = new Map<string, Uint8Array>();
const ctxBufferCache = new WeakMap<object, Map<string, Promise<AudioBuffer | null>>>();

export function getDecodedZoneBuffer(
  ctx: AudioDecoderLike,
  presetId: string,
  zoneIndex: number,
  zone: SoundFontZone,
): Promise<AudioBuffer | null> {
  if (typeof ctx.decodeAudioData !== "function") {
    return Promise.resolve(null);
  }
  const cacheKey = `${presetId}:${zoneIndex}`;
  let perCtx = ctxBufferCache.get(ctx);
  if (!perCtx) {
    perCtx = new Map();
    ctxBufferCache.set(ctx, perCtx);
  }
  const existing = perCtx.get(cacheKey);
  if (existing) return existing;

  let bytes = zoneByteCache.get(cacheKey);
  if (!bytes) {
    bytes = decodeBase64ToBytes(zone.file);
    zoneByteCache.set(cacheKey, bytes);
  }

  const slice = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const promise = decodeAudioBytes(ctx, slice as ArrayBuffer).then((decoded) => {
    if (!decoded) {
      perCtx?.delete(cacheKey);
    }
    return decoded;
  });

  perCtx.set(cacheKey, promise);
  return promise;
}
