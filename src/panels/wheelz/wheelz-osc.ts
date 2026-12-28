// Pure OSCQuery-shaped description and incoming OSC dispatch helpers for the
// audio player (`component: "wheelz"`). Keeps zero DOM/React imports so
// `node --experimental-strip-types --test` imports it directly.

import { argsToValue, findNode, type OscNode } from "../../osc/describe.ts";
import type { OscArg } from "../../osc/types.ts";

export const VALID_AUDIO_CHANNELS = ["main", "aux", "voice"] as const;

export interface WheelzOscState {
  playing: boolean;
  volume: number;
  braneDrive: number;
  monitor: boolean;
  loop: boolean;
  audioChannel: string;
  trackIndex: number;
  trackCount: number;
  positionSeconds: number;
  durationSeconds: number;
}

export type WheelzOscCommand =
  | { type: "playing"; value: boolean }
  | { type: "volume"; value: number }
  | { type: "braneDrive"; value: number }
  | { type: "monitor"; value: boolean }
  | { type: "loop"; value: boolean }
  | { type: "audioChannel"; value: string }
  | { type: "next" }
  | { type: "prev" }
  | { type: "trackIndex"; value: number }
  | { type: "position"; value: number };

export function describeWheelzPanel(base: string, state: WheelzOscState): OscNode {
  const cleanBase = base.replace(/\/+$/, "");
  const maxTrack = Math.max(0, state.trackCount - 1);
  const maxDuration =
    Number.isFinite(state.durationSeconds) && state.durationSeconds > 0 ? state.durationSeconds : 1;

  return {
    FULL_PATH: cleanBase,
    CONTENTS: {
      playing: {
        FULL_PATH: `${cleanBase}/playing`,
        DESCRIPTION: "Play or pause audio output",
        TYPE: "T",
        VALUE: [Boolean(state.playing)],
        ACCESS: 3,
      },
      volume: {
        FULL_PATH: `${cleanBase}/volume`,
        DESCRIPTION: "Local monitor speaker gain (0..1)",
        TYPE: "f",
        RANGE: [{ MIN: 0, MAX: 1 }],
        EXO_STEP: 0.01,
        VALUE: [state.volume],
        ACCESS: 3,
      },
      braneDrive: {
        FULL_PATH: `${cleanBase}/braneDrive`,
        DESCRIPTION: "Audio gain sent into the shared host brane bus (0..2)",
        TYPE: "f",
        RANGE: [{ MIN: 0, MAX: 2 }],
        EXO_STEP: 0.05,
        VALUE: [state.braneDrive],
        ACCESS: 3,
      },
      monitor: {
        FULL_PATH: `${cleanBase}/monitor`,
        DESCRIPTION: "Route playback to local speakers alongside the brane bus",
        TYPE: "T",
        VALUE: [Boolean(state.monitor)],
        ACCESS: 3,
      },
      loop: {
        FULL_PATH: `${cleanBase}/loop`,
        DESCRIPTION: "Loop playback of the active track",
        TYPE: "T",
        VALUE: [Boolean(state.loop)],
        ACCESS: 3,
      },
      audioChannel: {
        FULL_PATH: `${cleanBase}/audioChannel`,
        DESCRIPTION: "Shared host audio brane bus channel name",
        TYPE: "s",
        RANGE: [{ VALS: [...VALID_AUDIO_CHANNELS] }],
        VALUE: [state.audioChannel],
        ACCESS: 3,
      },
      next: {
        FULL_PATH: `${cleanBase}/next`,
        DESCRIPTION: "Advance to next chapter or track",
        TYPE: "N",
        ACCESS: 2,
      },
      prev: {
        FULL_PATH: `${cleanBase}/prev`,
        DESCRIPTION: "Return to previous chapter or track",
        TYPE: "N",
        ACCESS: 2,
      },
      trackIndex: {
        FULL_PATH: `${cleanBase}/trackIndex`,
        DESCRIPTION: "Zero-based index of active track or item",
        TYPE: "i",
        RANGE: [{ MIN: 0, MAX: maxTrack }],
        VALUE: [Math.max(0, Math.min(maxTrack, Math.round(state.trackIndex)))],
        ACCESS: 3,
      },
      position: {
        FULL_PATH: `${cleanBase}/position`,
        DESCRIPTION: "Current playback position in seconds",
        TYPE: "f",
        RANGE: [{ MIN: 0, MAX: maxDuration }],
        VALUE: [Math.max(0, Math.min(maxDuration, state.positionSeconds))],
        ACCESS: 3,
      },
    },
  };
}

export function parseWheelzOscCommand(
  root: OscNode,
  address: string,
  args: OscArg[],
): WheelzOscCommand | null {
  const target = findNode(root, address);
  if (!target) return null;
  const cleanBase = root.FULL_PATH.replace(/\/+$/, "");
  if (!address.startsWith(`${cleanBase}/`)) return null;
  const key = address.slice(cleanBase.length + 1);

  if (key === "next") return { type: "next" };
  if (key === "prev") return { type: "prev" };

  if (key === "audioChannel") {
    const arg = args[0];
    if (!arg || (arg.type !== "string" && arg.type !== "char")) return null;
    const trimmed = arg.value.trim();
    return (VALID_AUDIO_CHANNELS as readonly string[]).includes(trimmed)
      ? { type: "audioChannel", value: trimmed }
      : null;
  }

  const value = argsToValue(target, args);
  if (value === undefined) return null;

  switch (key) {
    case "playing":
      return { type: "playing", value: Boolean(value) };
    case "volume":
      return typeof value === "number" ? { type: "volume", value } : null;
    case "braneDrive":
      return typeof value === "number" ? { type: "braneDrive", value } : null;
    case "monitor":
      return { type: "monitor", value: Boolean(value) };
    case "loop":
      return { type: "loop", value: Boolean(value) };
    case "trackIndex":
      return typeof value === "number" ? { type: "trackIndex", value: Math.round(value) } : null;
    case "position":
      return typeof value === "number" ? { type: "position", value } : null;
    default:
      return null;
  }
}
