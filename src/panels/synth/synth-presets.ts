// Pure patch schema, macro definitions, and factory presets for the synth panel.
// Zero DOM or Web Audio imports so `node --test` can load directly.

export type SynthFilterType = "lowpass" | "bandpass" | "highpass" | "notch";
export type SynthLfoTarget = "pitch" | "filter" | "morph";
export type SynthMacroName = "tone" | "brightness" | "motion" | "space" | "drive" | "volume";

export interface SynthPatch {
  presetId: string;
  // 6 up-front macro sliders (0..1)
  tone: number;
  brightness: number;
  motion: number;
  space: number;
  drive: number;
  volume: number;

  // Oscillators & pitch
  morph: number;
  osc2Semi: number;
  osc2Detune: number;
  unison: number;
  oscMix: number;
  fmAmount: number;
  ringAmount: number;
  noise: number;
  glide: number;

  // Filter & envelopes
  filterType: SynthFilterType;
  cutoff: number;
  resonance: number;
  filterEnvAmount: number;
  filterAttack: number;
  filterDecay: number;
  filterSustain: number;
  filterRelease: number;
  ampAttack: number;
  ampDecay: number;
  ampSustain: number;
  ampRelease: number;

  // LFO, FX & routing
  lfoTarget: SynthLfoTarget;
  lfoRate: number;
  lfoDepth: number;
  delayMix: number;
  delayTime: number;
  delayFeedback: number;
  reverbMix: number;
  reverbDecay: number;
  audioChannel: string;
  monitor: boolean;
}

export interface SynthMacroDef {
  id: SynthMacroName;
  label: string;
  min: number;
  max: number;
  step: number;
  tooltip: string;
}

export const SYNTH_MACRO_DEFS: readonly SynthMacroDef[] = [
  {
    id: "tone",
    label: "Tone",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Shape harmonic character across sine, triangle, sawtooth, and square",
  },
  {
    id: "brightness",
    label: "Brightness",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Open or tame the resonant multimode filter cutoff",
  },
  {
    id: "motion",
    label: "Motion",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Dial in LFO movement and stereo unison detune",
  },
  {
    id: "space",
    label: "Space",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Blend stereo echo delay and synthetic hall reverb",
  },
  {
    id: "drive",
    label: "Drive",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Warm soft saturation before output",
  },
  {
    id: "volume",
    label: "Volume",
    min: 0,
    max: 1,
    step: 0.01,
    tooltip: "Master synth output level",
  },
];

export interface SynthPreset {
  id: string;
  name: string;
  patch: Omit<SynthPatch, "presetId" | "audioChannel" | "monitor">;
}

export const SYNTH_PRESETS: readonly SynthPreset[] = [
  {
    id: "warm-brass",
    name: "Warm Brass",
    patch: {
      tone: 0.52,
      brightness: 0.55,
      motion: 0.35,
      space: 0.3,
      drive: 0.18,
      volume: 0.78,
      morph: 0.66,
      osc2Semi: 0,
      osc2Detune: 7,
      unison: 0.32,
      oscMix: 0.45,
      fmAmount: 0.04,
      ringAmount: 0,
      noise: 0.03,
      glide: 0.03,
      filterType: "lowpass",
      cutoff: 1400,
      resonance: 2.2,
      filterEnvAmount: 0.55,
      filterAttack: 0.06,
      filterDecay: 0.38,
      filterSustain: 0.42,
      filterRelease: 0.28,
      ampAttack: 0.045,
      ampDecay: 0.25,
      ampSustain: 0.78,
      ampRelease: 0.26,
      lfoTarget: "pitch",
      lfoRate: 4.5,
      lfoDepth: 0.08,
      delayMix: 0.16,
      delayTime: 0.26,
      delayFeedback: 0.28,
      reverbMix: 0.24,
      reverbDecay: 1.8,
    },
  },
  {
    id: "glass-bell",
    name: "Glass Bell",
    patch: {
      tone: 0.45,
      brightness: 0.62,
      motion: 0.3,
      space: 0.52,
      drive: 0.05,
      volume: 0.76,
      morph: 0.08,
      osc2Semi: 19,
      osc2Detune: 3,
      unison: 0.2,
      oscMix: 0.42,
      fmAmount: 0.55,
      ringAmount: 0.24,
      noise: 0.04,
      glide: 0,
      filterType: "lowpass",
      cutoff: 6400,
      resonance: 1.4,
      filterEnvAmount: 0.35,
      filterAttack: 0.004,
      filterDecay: 0.9,
      filterSustain: 0.15,
      filterRelease: 1.1,
      ampAttack: 0.004,
      ampDecay: 1.35,
      ampSustain: 0.12,
      ampRelease: 1.45,
      lfoTarget: "morph",
      lfoRate: 2.2,
      lfoDepth: 0.15,
      delayMix: 0.28,
      delayTime: 0.34,
      delayFeedback: 0.42,
      reverbMix: 0.42,
      reverbDecay: 2.6,
    },
  },
  {
    id: "acid-bass",
    name: "Acid Bass",
    patch: {
      tone: 0.6,
      brightness: 0.48,
      motion: 0.25,
      space: 0.14,
      drive: 0.48,
      volume: 0.82,
      morph: 0.82,
      osc2Semi: -12,
      osc2Detune: -6,
      unison: 0.18,
      oscMix: 0.38,
      fmAmount: 0.08,
      ringAmount: 0,
      noise: 0.02,
      glide: 0.075,
      filterType: "lowpass",
      cutoff: 320,
      resonance: 11.5,
      filterEnvAmount: 0.86,
      filterAttack: 0.005,
      filterDecay: 0.22,
      filterSustain: 0.12,
      filterRelease: 0.16,
      ampAttack: 0.005,
      ampDecay: 0.28,
      ampSustain: 0.48,
      ampRelease: 0.12,
      lfoTarget: "filter",
      lfoRate: 1.4,
      lfoDepth: 0.12,
      delayMix: 0.1,
      delayTime: 0.19,
      delayFeedback: 0.22,
      reverbMix: 0.08,
      reverbDecay: 0.9,
    },
  },
  {
    id: "sub-pad",
    name: "Sub Pad",
    patch: {
      tone: 0.46,
      brightness: 0.46,
      motion: 0.58,
      space: 0.62,
      drive: 0.1,
      volume: 0.74,
      morph: 0.36,
      osc2Semi: -12,
      osc2Detune: -9,
      unison: 0.68,
      oscMix: 0.48,
      fmAmount: 0.05,
      ringAmount: 0.06,
      noise: 0.05,
      glide: 0.15,
      filterType: "lowpass",
      cutoff: 920,
      resonance: 2.8,
      filterEnvAmount: 0.28,
      filterAttack: 0.55,
      filterDecay: 1.1,
      filterSustain: 0.65,
      filterRelease: 1.4,
      ampAttack: 0.42,
      ampDecay: 0.85,
      ampSustain: 0.82,
      ampRelease: 1.5,
      lfoTarget: "filter",
      lfoRate: 0.32,
      lfoDepth: 0.38,
      delayMix: 0.25,
      delayTime: 0.42,
      delayFeedback: 0.45,
      reverbMix: 0.48,
      reverbDecay: 3.4,
    },
  },
  {
    id: "ring-pluck",
    name: "Ring Pluck",
    patch: {
      tone: 0.54,
      brightness: 0.56,
      motion: 0.32,
      space: 0.42,
      drive: 0.22,
      volume: 0.78,
      morph: 0.46,
      osc2Semi: 7,
      osc2Detune: 4,
      unison: 0.24,
      oscMix: 0.45,
      fmAmount: 0.18,
      ringAmount: 0.56,
      noise: 0.1,
      glide: 0,
      filterType: "bandpass",
      cutoff: 1650,
      resonance: 3.4,
      filterEnvAmount: 0.62,
      filterAttack: 0.003,
      filterDecay: 0.26,
      filterSustain: 0.08,
      filterRelease: 0.22,
      ampAttack: 0.003,
      ampDecay: 0.34,
      ampSustain: 0.06,
      ampRelease: 0.25,
      lfoTarget: "morph",
      lfoRate: 3.1,
      lfoDepth: 0.18,
      delayMix: 0.32,
      delayTime: 0.28,
      delayFeedback: 0.44,
      reverbMix: 0.26,
      reverbDecay: 1.9,
    },
  },
  {
    id: "trombone-lead",
    name: "Trombone Lead",
    patch: {
      tone: 0.52,
      brightness: 0.54,
      motion: 0.38,
      space: 0.32,
      drive: 0.24,
      volume: 0.8,
      morph: 0.62,
      osc2Semi: 0,
      osc2Detune: 5,
      unison: 0.28,
      oscMix: 0.42,
      fmAmount: 0.06,
      ringAmount: 0,
      noise: 0.04,
      glide: 0.12,
      filterType: "lowpass",
      cutoff: 1750,
      resonance: 2.6,
      filterEnvAmount: 0.46,
      filterAttack: 0.035,
      filterDecay: 0.24,
      filterSustain: 0.58,
      filterRelease: 0.22,
      ampAttack: 0.03,
      ampDecay: 0.18,
      ampSustain: 0.84,
      ampRelease: 0.2,
      lfoTarget: "pitch",
      lfoRate: 5.2,
      lfoDepth: 0.14,
      delayMix: 0.18,
      delayTime: 0.29,
      delayFeedback: 0.26,
      reverbMix: 0.26,
      reverbDecay: 1.7,
    },
  },
];

const DEFAULT_PRESET = SYNTH_PRESETS[0];

export const DEFAULT_SYNTH_PATCH: SynthPatch = {
  presetId: DEFAULT_PRESET.id,
  ...DEFAULT_PRESET.patch,
  audioChannel: "main",
  monitor: true,
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function asFilterType(v: unknown, fallback: SynthFilterType): SynthFilterType {
  return v === "lowpass" || v === "bandpass" || v === "highpass" || v === "notch" ? v : fallback;
}

function asLfoTarget(v: unknown, fallback: SynthLfoTarget): SynthLfoTarget {
  return v === "pitch" || v === "filter" || v === "morph" ? v : fallback;
}

export function getSynthPreset(idOrName: string): SynthPreset | undefined {
  const needle = idOrName.trim().toLowerCase();
  if (!needle) return undefined;
  return SYNTH_PRESETS.find(
    (p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle,
  );
}

export function normalizeSynthPatch(
  raw: Partial<SynthPatch> | Record<string, unknown> | undefined,
): SynthPatch {
  const p = (raw ?? {}) as Partial<SynthPatch>;
  const d = DEFAULT_SYNTH_PATCH;
  const preset = typeof p.presetId === "string" ? getSynthPreset(p.presetId) : undefined;
  const channel =
    typeof p.audioChannel === "string" && p.audioChannel.trim()
      ? p.audioChannel.trim()
      : d.audioChannel;

  return {
    presetId: preset?.id ?? d.presetId,
    tone: clampNum(p.tone, 0, 1, d.tone),
    brightness: clampNum(p.brightness, 0, 1, d.brightness),
    motion: clampNum(p.motion, 0, 1, d.motion),
    space: clampNum(p.space, 0, 1, d.space),
    drive: clampNum(p.drive, 0, 1, d.drive),
    volume: clampNum(p.volume, 0, 1, d.volume),

    morph: clampNum(p.morph, 0, 1, d.morph),
    osc2Semi: Math.round(clampNum(p.osc2Semi, -24, 24, d.osc2Semi)),
    osc2Detune: clampNum(p.osc2Detune, -100, 100, d.osc2Detune),
    unison: clampNum(p.unison, 0, 1, d.unison),
    oscMix: clampNum(p.oscMix, 0, 1, d.oscMix),
    fmAmount: clampNum(p.fmAmount, 0, 1, d.fmAmount),
    ringAmount: clampNum(p.ringAmount, 0, 1, d.ringAmount),
    noise: clampNum(p.noise, 0, 1, d.noise),
    glide: clampNum(p.glide, 0, 1, d.glide),

    filterType: asFilterType(p.filterType, d.filterType),
    cutoff: clampNum(p.cutoff, 40, 18000, d.cutoff),
    resonance: clampNum(p.resonance, 0.5, 20, d.resonance),
    filterEnvAmount: clampNum(p.filterEnvAmount, -1, 1, d.filterEnvAmount),
    filterAttack: clampNum(p.filterAttack, 0.002, 2, d.filterAttack),
    filterDecay: clampNum(p.filterDecay, 0.01, 3, d.filterDecay),
    filterSustain: clampNum(p.filterSustain, 0, 1, d.filterSustain),
    filterRelease: clampNum(p.filterRelease, 0.01, 4, d.filterRelease),
    ampAttack: clampNum(p.ampAttack, 0.002, 2, d.ampAttack),
    ampDecay: clampNum(p.ampDecay, 0.01, 3, d.ampDecay),
    ampSustain: clampNum(p.ampSustain, 0, 1, d.ampSustain),
    ampRelease: clampNum(p.ampRelease, 0.01, 4, d.ampRelease),

    lfoTarget: asLfoTarget(p.lfoTarget, d.lfoTarget),
    lfoRate: clampNum(p.lfoRate, 0.05, 20, d.lfoRate),
    lfoDepth: clampNum(p.lfoDepth, 0, 1, d.lfoDepth),
    delayMix: clampNum(p.delayMix, 0, 1, d.delayMix),
    delayTime: clampNum(p.delayTime, 0.03, 0.9, d.delayTime),
    delayFeedback: clampNum(p.delayFeedback, 0, 0.85, d.delayFeedback),
    reverbMix: clampNum(p.reverbMix, 0, 1, d.reverbMix),
    reverbDecay: clampNum(p.reverbDecay, 0.2, 4.5, d.reverbDecay),
    audioChannel: channel,
    monitor: p.monitor !== undefined ? Boolean(p.monitor) : d.monitor,
  };
}

export function applyPresetToPatch(current: SynthPatch, presetId: string): SynthPatch | undefined {
  const preset = getSynthPreset(presetId);
  if (!preset) return undefined;
  return normalizeSynthPatch({
    ...preset.patch,
    presetId: preset.id,
    audioChannel: current.audioChannel,
    monitor: current.monitor,
  });
}
