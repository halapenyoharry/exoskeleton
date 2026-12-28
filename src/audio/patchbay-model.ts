// Pure Signal Patch Bay view-model and routing mutation helpers.
// Zero React or DOM imports so `node --test` and eager BundleDrawerPanel stay lightweight.

import {
  isAllowedModTarget,
  normalizeModRoutes,
  type BraneModRoute,
  type BraneModSource,
} from "../panels/rmix-bae/brane-osc.ts";
import {
  defaultModulatableParamsForKind,
  type SoundNodeDescriptor,
  type SoundNodeKind,
} from "./signal-registry.ts";

export const BUS_CHANNELS = ["main", "aux", "voice"] as const;

export interface DestinationChoice {
  value: string;
  label: string;
}

export const EXPRESSIVE_DESTINATION_CHOICES: readonly DestinationChoice[] = [
  { value: "synth", label: "Synth" },
  { value: "rmix-bae", label: "rmix-BAE" },
  { value: "osc", label: "OSC" },
];

export interface PatchbayTrackSummary {
  trackIndex: number;
  trackId: string;
  name: string;
  destination: string;
  channel: string;
}

export interface PlayerOrClockItem {
  panelId: string;
  kind: "tempo-clock" | "piano" | "expressive-player" | "clip-sequencer";
  title: string;
  bpm?: number;
  playing?: boolean;
  destination?: string;
  audioChannel?: string;
  tracks?: PatchbayTrackSummary[];
  node: SoundNodeDescriptor;
}

export interface SoundMakerItem {
  panelId: string;
  kind: "synth" | "instrument" | "wheelz";
  title: string;
  audioChannel: string;
  monitor: boolean;
  detail?: string;
  node: SoundNodeDescriptor;
}

export interface AudioBusNodeItem {
  panelId: string;
  kind: "rmix-bae" | "scope";
  title: string;
  audioChannel: string;
  node: SoundNodeDescriptor;
}

export interface AudioBusGroup {
  channel: string;
  sources: SoundMakerItem[];
  listeners: AudioBusNodeItem[];
}

export interface BraneModulationGroup {
  panelId: string;
  title: string;
  outputs: readonly ("energy" | "peak")[];
  routes: BraneModRoute[];
  node: SoundNodeDescriptor;
}

export interface ModTargetOption {
  panelId: string;
  panelTitle: string;
  kind: "synth" | "instrument";
  address: string;
  label: string;
  min: number;
  max: number;
}

export interface PatchbayModel {
  playersAndClocks: PlayerOrClockItem[];
  soundMakers: SoundMakerItem[];
  buses: AudioBusGroup[];
  busListeners: AudioBusNodeItem[];
  braneModulations: BraneModulationGroup[];
  modTargets: ModTargetOption[];
  trackDestinations: DestinationChoice[];
  expressiveDestinations: readonly DestinationChoice[];
}

function readChannel(params: Record<string, unknown>, fallback = "main"): string {
  const raw = params.audioChannel;
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }
  return fallback;
}

function readBool(params: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const raw = params[key];
  return typeof raw === "boolean" ? raw : fallback;
}

function readTracks(params: Record<string, unknown>): PatchbayTrackSummary[] {
  const rawTracks = params.tracks;
  if (!Array.isArray(rawTracks)) return [];
  const out: PatchbayTrackSummary[] = [];
  for (let i = 0; i < rawTracks.length; i++) {
    const rec = rawTracks[i];
    if (!rec || typeof rec !== "object") continue;
    const obj = rec as Record<string, unknown>;
    const trackId = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `track-${i + 1}`;
    const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : trackId;
    const destination =
      typeof obj.destination === "string" && obj.destination.trim()
        ? obj.destination.trim()
        : "synth";
    const channel =
      typeof obj.channel === "string" && obj.channel.trim() ? obj.channel.trim() : "main";
    out.push({
      trackIndex: i,
      trackId,
      name,
      destination,
      channel,
    });
  }
  return out;
}

export function buildTrackDestinationChoices(
  nodes: readonly SoundNodeDescriptor[],
  extraDestination?: string,
): DestinationChoice[] {
  const choices: DestinationChoice[] = [
    { value: "synth", label: "synth" },
    { value: "instrument", label: "instrument" },
    { value: "rmix-bae", label: "rmix" },
    { value: "osc", label: "osc" },
  ];
  const seen = new Set<string>(choices.map((c) => c.value));

  for (const node of nodes) {
    if (node.kind !== "synth" && node.kind !== "instrument" && node.kind !== "rmix-bae") {
      continue;
    }
    const value = `panel:${node.panelId}`;
    if (seen.has(value)) continue;
    seen.add(value);
    choices.push({ value, label: `${node.title} (${node.panelId})` });
  }

  if (extraDestination?.startsWith("panel:") && !seen.has(extraDestination)) {
    const id = extraDestination.slice("panel:".length);
    choices.push({ value: extraDestination, label: `${id} (offline)` });
  }

  return choices;
}

export function buildPatchbayModel(nodes: readonly SoundNodeDescriptor[]): PatchbayModel {
  const playersAndClocks: PlayerOrClockItem[] = [];
  const soundMakers: SoundMakerItem[] = [];
  const busListeners: AudioBusNodeItem[] = [];
  const braneModulations: BraneModulationGroup[] = [];
  const modTargets: ModTargetOption[] = [];

  for (const node of nodes) {
    switch (node.kind) {
      case "tempo-clock": {
        const rawBpm = node.params.bpm;
        const bpm = typeof rawBpm === "number" && Number.isFinite(rawBpm) ? rawBpm : 120;
        const playing = readBool(node.params, "playing", false);
        playersAndClocks.push({
          panelId: node.panelId,
          kind: "tempo-clock",
          title: node.title || "tempo",
          bpm,
          playing,
          node,
        });
        break;
      }
      case "piano": {
        playersAndClocks.push({
          panelId: node.panelId,
          kind: "piano",
          title: node.title || "piano",
          node,
        });
        break;
      }
      case "expressive-player": {
        const rawDest = node.params.destination;
        const destination =
          rawDest === "synth" || rawDest === "rmix-bae" || rawDest === "osc" ? rawDest : "synth";
        playersAndClocks.push({
          panelId: node.panelId,
          kind: "expressive-player",
          title: node.title || "player",
          destination,
          audioChannel: readChannel(node.params, "main"),
          node,
        });
        break;
      }
      case "clip-sequencer": {
        playersAndClocks.push({
          panelId: node.panelId,
          kind: "clip-sequencer",
          title: node.title || "clips",
          tracks: readTracks(node.params),
          node,
        });
        break;
      }
      case "synth":
      case "instrument": {
        const presetId =
          typeof node.params.presetId === "string" && node.params.presetId.trim()
            ? node.params.presetId.trim()
            : undefined;
        soundMakers.push({
          panelId: node.panelId,
          kind: node.kind,
          title: node.title || node.kind,
          audioChannel: readChannel(node.params, "main"),
          monitor: readBool(node.params, "monitor", true),
          ...(presetId ? { detail: presetId } : {}),
          node,
        });
        const specs =
          node.modulatableParams && node.modulatableParams.length > 0
            ? node.modulatableParams
            : (defaultModulatableParamsForKind(node.panelId, node.kind) ?? []);
        for (const spec of specs) {
          modTargets.push({
            panelId: node.panelId,
            panelTitle: node.title || node.kind,
            kind: node.kind,
            address: spec.address,
            label: spec.label,
            min: spec.min,
            max: spec.max,
          });
        }
        break;
      }
      case "wheelz": {
        soundMakers.push({
          panelId: node.panelId,
          kind: "wheelz",
          title: node.title || "audio player",
          audioChannel: readChannel(node.params, "main"),
          monitor: readBool(node.params, "monitor", true),
          node,
        });
        break;
      }
      case "rmix-bae": {
        const audioChannel = readChannel(node.params, "main");
        busListeners.push({
          panelId: node.panelId,
          kind: "rmix-bae",
          title: node.title || "rmix-BAE",
          audioChannel,
          node,
        });
        const routes = normalizeModRoutes(node.params.modRoutes, node.panelId);
        braneModulations.push({
          panelId: node.panelId,
          title: node.title || "rmix-BAE",
          outputs: node.outputs && node.outputs.length > 0 ? node.outputs : ["energy", "peak"],
          routes,
          node,
        });
        break;
      }
      case "scope": {
        busListeners.push({
          panelId: node.panelId,
          kind: "scope",
          title: node.title || "scope",
          audioChannel: readChannel(node.params, "main"),
          node,
        });
        break;
      }
    }
  }

  const busChannels: string[] = [...BUS_CHANNELS];
  const busSeen = new Set<string>(busChannels);
  for (const maker of soundMakers) {
    if (!busSeen.has(maker.audioChannel)) {
      busSeen.add(maker.audioChannel);
      busChannels.push(maker.audioChannel);
    }
  }
  for (const listener of busListeners) {
    if (!busSeen.has(listener.audioChannel)) {
      busSeen.add(listener.audioChannel);
      busChannels.push(listener.audioChannel);
    }
  }

  const buses: AudioBusGroup[] = busChannels.map((channel) => ({
    channel,
    sources: soundMakers.filter((m) => m.audioChannel === channel),
    listeners: busListeners.filter((l) => l.audioChannel === channel),
  }));

  return {
    playersAndClocks,
    soundMakers,
    buses,
    busListeners,
    braneModulations,
    modTargets,
    trackDestinations: buildTrackDestinationChoices(nodes),
    expressiveDestinations: EXPRESSIVE_DESTINATION_CHOICES,
  };
}

export function rewireNodeAudioChannel(node: SoundNodeDescriptor, audioChannel: string): void {
  const clean = audioChannel.trim() || "main";
  node.updateParams({ audioChannel: clean });
}

export function toggleNodeMonitor(node: SoundNodeDescriptor, monitor: boolean): void {
  node.updateParams({ monitor: Boolean(monitor) });
}

export function rewireExpressiveDestination(node: SoundNodeDescriptor, destination: string): void {
  const valid =
    destination === "synth" || destination === "rmix-bae" || destination === "osc"
      ? destination
      : "synth";
  node.updateParams({ destination: valid });
}

export function rewireClipTrackDestination(
  node: SoundNodeDescriptor,
  trackIndex: number,
  destination: string,
): void {
  const rawTracks = node.params.tracks;
  if (!Array.isArray(rawTracks) || trackIndex < 0 || trackIndex >= rawTracks.length) return;
  const clean = destination.trim() || "synth";
  const nextTracks = rawTracks.map((t, idx) => {
    if (idx !== trackIndex || !t || typeof t !== "object") return t;
    return { ...(t as Record<string, unknown>), destination: clean };
  });
  node.updateParams({ tracks: nextTracks });
}

export function createDefaultModRoute(
  branePanelId: string,
  existingRoutes: readonly BraneModRoute[],
  targets: readonly ModTargetOption[],
  partial?: Partial<BraneModRoute>,
): BraneModRoute | null {
  const fallbackTarget = targets.find((t) => isAllowedModTarget(branePanelId, t.address));
  const candidateAddress = partial?.targetAddress ?? fallbackTarget?.address ?? "";
  if (!isAllowedModTarget(branePanelId, candidateAddress)) return null;

  const existingIds = new Set(existingRoutes.map((r) => r.id));
  let idx = existingRoutes.length + 1;
  let id = partial?.id?.trim() || `route-${idx}`;
  while (existingIds.has(id)) {
    idx += 1;
    id = `route-${idx}`;
  }

  const source: BraneModSource = partial?.source === "peak" ? "peak" : "energy";
  const amount =
    typeof partial?.amount === "number" && Number.isFinite(partial.amount)
      ? Math.max(-1, Math.min(1, partial.amount))
      : 0.5;
  const base =
    typeof partial?.base === "number" && Number.isFinite(partial.base)
      ? Math.max(0, Math.min(1, partial.base))
      : 0.25;
  const enabled = partial?.enabled !== undefined ? Boolean(partial.enabled) : true;

  return {
    id,
    source,
    targetAddress: candidateAddress,
    amount,
    base,
    enabled,
  };
}

export function addBraneModRoute(
  braneNode: SoundNodeDescriptor,
  targets: readonly ModTargetOption[],
  partial?: Partial<BraneModRoute>,
): BraneModRoute | null {
  const current = normalizeModRoutes(braneNode.params.modRoutes, braneNode.panelId);
  const created = createDefaultModRoute(braneNode.panelId, current, targets, partial);
  if (!created) return null;
  const next = normalizeModRoutes([...current, created], braneNode.panelId);
  braneNode.updateParams({ modRoutes: next });
  return next.find((r) => r.id === created.id) ?? created;
}

export function updateBraneModRoute(
  braneNode: SoundNodeDescriptor,
  routeId: string,
  patch: Partial<BraneModRoute>,
): void {
  const current = normalizeModRoutes(braneNode.params.modRoutes, braneNode.panelId);
  const updated = current.map((route) => {
    if (route.id !== routeId) return route;
    const candidate = { ...route, ...patch, id: route.id };
    if (!isAllowedModTarget(braneNode.panelId, candidate.targetAddress)) {
      return route;
    }
    return candidate;
  });
  const normalized = normalizeModRoutes(updated, braneNode.panelId);
  braneNode.updateParams({ modRoutes: normalized });
}

export function removeBraneModRoute(braneNode: SoundNodeDescriptor, routeId: string): void {
  const current = normalizeModRoutes(braneNode.params.modRoutes, braneNode.panelId);
  const next = current.filter((route) => route.id !== routeId);
  braneNode.updateParams({ modRoutes: next });
}

export function formatModTargetLabel(opt: ModTargetOption): string {
  return `${opt.panelTitle} (${opt.panelId}) · ${opt.label}`;
}

export function describeSoundKind(kind: SoundNodeKind): string {
  switch (kind) {
    case "tempo-clock":
      return "Clock";
    case "piano":
      return "Keyboard";
    case "expressive-player":
      return "Surface";
    case "clip-sequencer":
      return "Sequencer";
    case "synth":
      return "Synth";
    case "instrument":
      return "Instrument";
    case "wheelz":
      return "Audio Player";
    case "rmix-bae":
      return "Brane";
    case "scope":
      return "Scope";
  }
}
