// Pure OSCQuery descriptions and OSC message codecs for the instrument panel.
// Zero DOM or React imports so `node --test` can load directly.

import {
  argsToValue,
  describeDials,
  encodeSegment,
  panelBase,
  type OscNode,
} from "../../osc/describe.ts";
import type { OscArg } from "../../osc/types.ts";
import type { Dial, DialValue } from "../procedural-image/generator.ts";
import {
  getInstrumentPresetMeta,
  INSTRUMENT_MACRO_DEFS,
  INSTRUMENT_PRESETS,
  type InstrumentDescriptor,
  type InstrumentMacroName,
  type InstrumentParams,
  type InstrumentPresetId,
} from "./soundfonts.ts";

const MACRO_NAME_SET = new Set<string>(INSTRUMENT_MACRO_DEFS.map((m) => m.id));

/**
 * Build the `panel`-part OSCQuery tree for `InstrumentPanel`.
 * Merged by `described.ts` with `PanelPanes`' `host` part under `/exo/panel/<id>`.
 */
export function describeInstrumentPanel(
  base: string,
  params: InstrumentParams,
  descriptor: InstrumentDescriptor,
): OscNode {
  const cleanBase = base.replace(/\/+$/, "");
  const macroDials: Dial[] = descriptor.macros.map((m) => ({
    id: m.id,
    label: m.label,
    type: "range" as const,
    min: m.min,
    max: m.max,
    step: m.step,
    default: 0.5,
  }));

  const macroValues: Record<string, DialValue> = {};
  for (const m of descriptor.macros) {
    macroValues[m.id] = params[m.id];
  }

  const macroNode = describeDials(`${cleanBase}/macro`, macroDials, macroValues);

  return {
    FULL_PATH: cleanBase,
    CONTENTS: {
      macro: macroNode,
      preset: {
        FULL_PATH: `${cleanBase}/preset`,
        DESCRIPTION: "Built-in SoundFont instrument or loaded audio sample",
        TYPE: "s",
        RANGE: [{ VALS: INSTRUMENT_PRESETS.map((p) => p.id) }],
        EXO_LABELS: INSTRUMENT_PRESETS.map((p) => p.name),
        VALUE: [params.presetId],
        ACCESS: 3,
      },
      "all-notes-off": {
        FULL_PATH: `${cleanBase}/all-notes-off`,
        DESCRIPTION: "Silence all active instrument voices immediately",
        TYPE: "N",
        ACCESS: 2,
      },
    },
  };
}

function asNumber(arg: OscArg | undefined): number | null {
  if (!arg) return null;
  if (arg.type === "int" || arg.type === "long" || arg.type === "float" || arg.type === "double") {
    return Number.isFinite(arg.value) ? arg.value : null;
  }
  if (arg.type === "string" && arg.value.trim() !== "") {
    const n = Number(arg.value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function asBool(arg: OscArg | undefined): boolean | null {
  if (!arg) return null;
  if (arg.type === "bool") return arg.value;
  const n = asNumber(arg);
  if (n !== null) return n !== 0;
  if (arg.type === "string") {
    const low = arg.value.trim().toLowerCase();
    if (low === "true" || low === "1") return true;
    if (low === "false" || low === "0") return false;
  }
  return null;
}

export function decodeInstrumentNoteOnArgs(
  args: OscArg[],
): { midi: number; velocity: number } | null {
  const midi = asNumber(args[0]);
  if (midi === null) return null;
  const rawVel = asNumber(args[1]);
  const velocity = rawVel === null ? 100 : Math.max(1, Math.min(127, Math.round(rawVel)));
  return { midi: Math.max(0, Math.min(127, Math.round(midi))), velocity };
}

export function decodeInstrumentMidiArg(args: OscArg[]): number | null {
  const midi = asNumber(args[0]);
  if (midi === null) return null;
  return Math.max(0, Math.min(127, Math.round(midi)));
}

export interface DecodedInstrumentVoiceArgs {
  voiceId: number;
  gate: boolean;
  midiFloat: number;
  amplitude: number;
  timbre: number;
}

export function decodeInstrumentVoiceArgs(args: OscArg[]): DecodedInstrumentVoiceArgs | null {
  if (args.length < 2) return null;
  const voiceId = asNumber(args[0]);
  const gate = asBool(args[1]);
  if (voiceId === null || gate === null) return null;
  const midiRaw = asNumber(args[2]);
  const ampRaw = asNumber(args[3]);
  const timbreRaw = asNumber(args[4]);
  return {
    voiceId: Math.max(0, Math.round(voiceId)),
    gate,
    midiFloat: midiRaw === null ? 60 : Math.max(12, Math.min(120, midiRaw)),
    amplitude: ampRaw === null ? (gate ? 0.8 : 0) : Math.max(0, Math.min(1, ampRaw)),
    timbre: timbreRaw === null ? 0.5 : Math.max(0, Math.min(1, timbreRaw)),
  };
}

export type InstrumentOscCommand =
  | { type: "note-on"; midi: number; velocity: number }
  | { type: "note-off"; midi: number }
  | { type: "all-notes-off" }
  | { type: "voice"; voice: DecodedInstrumentVoiceArgs }
  | { type: "macro"; name: InstrumentMacroName; value: number }
  | { type: "preset"; presetId: InstrumentPresetId };

export function parseInstrumentOscMessage(
  panelId: string,
  address: string,
  args: OscArg[],
  panelNode?: OscNode | null,
): InstrumentOscCommand | null {
  const base = panelBase(panelId);

  if (address === "/exoskeleton/piano/note-on" || address === `${base}/note-on`) {
    const note = decodeInstrumentNoteOnArgs(args);
    return note ? { type: "note-on", ...note } : null;
  }

  if (address === "/exoskeleton/piano/note-off" || address === `${base}/note-off`) {
    const midi = decodeInstrumentMidiArg(args);
    return midi !== null ? { type: "note-off", midi } : null;
  }

  if (address === `${base}/all-notes-off`) {
    return { type: "all-notes-off" };
  }

  if (address === "/exoskeleton/player/voice" || address === `${base}/voice`) {
    const voice = decodeInstrumentVoiceArgs(args);
    return voice ? { type: "voice", voice } : null;
  }

  const macroPrefix = `${base}/macro/`;
  if (address.startsWith(macroPrefix)) {
    const seg = address.slice(macroPrefix.length);
    if (!MACRO_NAME_SET.has(seg)) return null;
    const targetNode = panelNode?.CONTENTS?.macro?.CONTENTS?.[encodeSegment(seg)];
    const val = targetNode ? argsToValue(targetNode, args) : asNumber(args[0]);
    if (typeof val !== "number" || !Number.isFinite(val)) return null;
    return {
      type: "macro",
      name: seg as InstrumentMacroName,
      value: Math.max(0, Math.min(1, val)),
    };
  }

  if (address === `${base}/preset`) {
    const raw = args[0]?.type === "string" ? args[0].value : undefined;
    if (!raw) return null;
    const preset = getInstrumentPresetMeta(raw);
    return preset ? { type: "preset", presetId: preset.id } : null;
  }

  return null;
}
