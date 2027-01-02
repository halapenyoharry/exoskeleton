// Shared dependency-free registry for live sound-suite panel discovery and
// modulation target introspection. Zero React or DOM imports so `node --test`
// can import directly.

import { encodeSegment, panelBase } from "../osc/describe.ts";

export type SoundNodeKind =
  | "tempo-clock"
  | "piano"
  | "expressive-player"
  | "clip-sequencer"
  | "synth"
  | "instrument"
  | "wheelz"
  | "rmix-bae"
  | "scope";

export const SOUND_NODE_KINDS: readonly SoundNodeKind[] = [
  "tempo-clock",
  "piano",
  "expressive-player",
  "clip-sequencer",
  "synth",
  "instrument",
  "wheelz",
  "rmix-bae",
  "scope",
];

const SOUND_NODE_KIND_SET = new Set<string>(SOUND_NODE_KINDS);

export function isSoundNodeKind(value: string | undefined): value is SoundNodeKind {
  return typeof value === "string" && SOUND_NODE_KIND_SET.has(value);
}

const DEFAULT_TITLES: Record<SoundNodeKind, string> = {
  "tempo-clock": "tempo",
  piano: "piano",
  "expressive-player": "player",
  "clip-sequencer": "clips",
  synth: "synth",
  instrument: "instrument",
  wheelz: "audio player",
  "rmix-bae": "rmix-BAE",
  scope: "scope",
};

export function defaultSoundNodeTitle(kind: SoundNodeKind): string {
  return DEFAULT_TITLES[kind];
}

const SYNTH_MACRO_SPECS: readonly { id: string; label: string }[] = [
  { id: "tone", label: "Tone" },
  { id: "brightness", label: "Brightness" },
  { id: "motion", label: "Motion" },
  { id: "space", label: "Space" },
  { id: "drive", label: "Drive" },
  { id: "volume", label: "Volume" },
];

const INSTRUMENT_MACRO_SPECS: readonly { id: string; label: string }[] = [
  { id: "attack", label: "Attack" },
  { id: "release", label: "Release" },
  { id: "brightness", label: "Brightness" },
  { id: "detune", label: "Detune" },
  { id: "space", label: "Space" },
  { id: "volume", label: "Volume" },
];

export function defaultOutputsForKind(
  kind: SoundNodeKind,
): readonly ("energy" | "peak")[] | undefined {
  return kind === "rmix-bae" ? ["energy", "peak"] : undefined;
}

export function defaultModulatableParamsForKind(
  panelId: string,
  kind: SoundNodeKind,
): readonly ModulatableParamSpec[] | undefined {
  const base = panelBase(panelId);
  if (kind === "synth") {
    return SYNTH_MACRO_SPECS.map((m) => ({
      address: `${base}/macro/${encodeSegment(m.id)}`,
      label: m.label,
      min: 0,
      max: 1,
    }));
  }
  if (kind === "instrument") {
    return INSTRUMENT_MACRO_SPECS.map((m) => ({
      address: `${base}/macro/${encodeSegment(m.id)}`,
      label: m.label,
      min: 0,
      max: 1,
    }));
  }
  return undefined;
}

export interface ModulatableParamSpec {
  address: string;
  label: string;
  min: number;
  max: number;
}

export interface SoundNodeDescriptor {
  panelId: string;
  kind: SoundNodeKind;
  title: string;
  params: Record<string, unknown>;
  updateParams: (patch: Record<string, unknown>) => void;
  outputs?: readonly ("energy" | "peak")[];
  modulatableParams?: readonly ModulatableParamSpec[];
}

export interface SignalRegistry {
  registerSoundNode(node: SoundNodeDescriptor): () => void;
  updateSoundNode(panelId: string, patch: Partial<SoundNodeDescriptor>): void;
  unregisterSoundNode(panelId: string): void;
  registerDockviewSoundNode(node: SoundNodeDescriptor): void;
  removeDockviewSoundNode(panelId: string): void;
  syncDockviewSoundNodes(nodes: readonly SoundNodeDescriptor[]): void;
  listSoundNodes(): SoundNodeDescriptor[];
  getSoundNode(panelId: string): SoundNodeDescriptor | undefined;
  subscribeSoundNodes(fn: (nodes: SoundNodeDescriptor[]) => void): () => void;
}

interface RegistryEntry {
  dockview?: SoundNodeDescriptor;
  react?: { token: symbol; node: SoundNodeDescriptor };
}

function cloneDescriptor(node: SoundNodeDescriptor): SoundNodeDescriptor {
  return {
    ...node,
    params: { ...node.params },
    ...(node.outputs ? { outputs: [...node.outputs] } : {}),
    ...(node.modulatableParams
      ? { modulatableParams: node.modulatableParams.map((m) => ({ ...m })) }
      : {}),
  };
}

function materializeEntry(entry: RegistryEntry): SoundNodeDescriptor | undefined {
  const dockview = entry.dockview;
  const react = entry.react?.node;
  const primary = react ?? dockview;
  if (!primary) return undefined;

  const panelId = primary.panelId;
  const kind = primary.kind;
  const outputs = react?.outputs ?? dockview?.outputs ?? defaultOutputsForKind(kind);
  const modulatableParams =
    react?.modulatableParams ??
    dockview?.modulatableParams ??
    defaultModulatableParamsForKind(panelId, kind);

  return cloneDescriptor({
    panelId,
    kind,
    title: primary.title,
    params: {
      ...(dockview?.params ?? {}),
      ...(react?.params ?? {}),
    },
    updateParams: primary.updateParams,
    ...(outputs ? { outputs } : {}),
    ...(modulatableParams ? { modulatableParams } : {}),
  });
}

export function createSignalRegistry(): SignalRegistry {
  const entries = new Map<string, RegistryEntry>();
  const listeners = new Set<(nodes: SoundNodeDescriptor[]) => void>();

  function snapshot(): SoundNodeDescriptor[] {
    const out: SoundNodeDescriptor[] = [];
    for (const entry of entries.values()) {
      const node = materializeEntry(entry);
      if (node) out.push(node);
    }
    return out;
  }

  function notify() {
    if (listeners.size === 0) return;
    const list = snapshot();
    for (const listener of [...listeners]) {
      listener(list);
    }
  }

  function registerSoundNode(node: SoundNodeDescriptor): () => void {
    const token = Symbol(node.panelId);
    const existing = entries.get(node.panelId) ?? {};
    existing.react = { token, node: cloneDescriptor(node) };
    entries.set(node.panelId, existing);
    notify();
    return () => {
      const current = entries.get(node.panelId);
      if (!current?.react || current.react.token !== token) return;
      current.react = undefined;
      if (!current.dockview) {
        entries.delete(node.panelId);
      }
      notify();
    };
  }

  function updateSoundNode(panelId: string, patch: Partial<SoundNodeDescriptor>) {
    const current = entries.get(panelId);
    if (!current) return;
    if (current.react) {
      const prev = current.react.node;
      const merged: SoundNodeDescriptor = {
        ...prev,
        ...patch,
        panelId,
        params: patch.params ? { ...prev.params, ...patch.params } : prev.params,
      };
      current.react = { token: current.react.token, node: cloneDescriptor(merged) };
      notify();
      return;
    }
    if (current.dockview) {
      const prev = current.dockview;
      current.dockview = cloneDescriptor({
        ...prev,
        ...patch,
        panelId,
        params: patch.params ? { ...prev.params, ...patch.params } : prev.params,
      });
      notify();
    }
  }

  function unregisterSoundNode(panelId: string) {
    const current = entries.get(panelId);
    if (!current) return;
    if (!current.dockview) {
      if (entries.delete(panelId)) {
        notify();
      }
      return;
    }
    if (current.react) {
      current.react = undefined;
      notify();
    }
  }

  function upsertDockviewEntry(node: SoundNodeDescriptor) {
    const existing = entries.get(node.panelId) ?? {};
    const cloned = cloneDescriptor(node);
    existing.dockview = cloned;
    // Keep React's cached params aligned when Dockview parameters change externally
    // (for example, Patchbay editing a panel before React finishes re-rendering).
    if (existing.react) {
      existing.react = {
        token: existing.react.token,
        node: cloneDescriptor({
          ...existing.react.node,
          params: { ...existing.react.node.params, ...cloned.params },
        }),
      };
    }
    entries.set(node.panelId, existing);
  }

  function registerDockviewSoundNode(node: SoundNodeDescriptor) {
    upsertDockviewEntry(node);
    notify();
  }

  function removeDockviewSoundNode(panelId: string) {
    const current = entries.get(panelId);
    if (!current?.dockview) return;
    current.dockview = undefined;
    if (!current.react) {
      entries.delete(panelId);
    }
    notify();
  }

  function syncDockviewSoundNodes(nodes: readonly SoundNodeDescriptor[]) {
    const incomingIds = new Set<string>();
    for (const node of nodes) {
      incomingIds.add(node.panelId);
      upsertDockviewEntry(node);
    }
    for (const [panelId, entry] of [...entries.entries()]) {
      if (entry.dockview && !incomingIds.has(panelId)) {
        entry.dockview = undefined;
        if (!entry.react) {
          entries.delete(panelId);
        }
      }
    }
    notify();
  }

  function listSoundNodes(): SoundNodeDescriptor[] {
    return snapshot();
  }

  function getSoundNode(panelId: string): SoundNodeDescriptor | undefined {
    const entry = entries.get(panelId);
    return entry ? materializeEntry(entry) : undefined;
  }

  function subscribeSoundNodes(fn: (nodes: SoundNodeDescriptor[]) => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  return {
    registerSoundNode,
    updateSoundNode,
    unregisterSoundNode,
    registerDockviewSoundNode,
    removeDockviewSoundNode,
    syncDockviewSoundNodes,
    listSoundNodes,
    getSoundNode,
    subscribeSoundNodes,
  };
}

const defaultSignalRegistry = createSignalRegistry();

export const registerSoundNode = defaultSignalRegistry.registerSoundNode;
export const updateSoundNode = defaultSignalRegistry.updateSoundNode;
export const unregisterSoundNode = defaultSignalRegistry.unregisterSoundNode;
export const registerDockviewSoundNode = defaultSignalRegistry.registerDockviewSoundNode;
export const removeDockviewSoundNode = defaultSignalRegistry.removeDockviewSoundNode;
export const syncDockviewSoundNodes = defaultSignalRegistry.syncDockviewSoundNodes;
export const listSoundNodes = defaultSignalRegistry.listSoundNodes;
export const getSoundNode = defaultSignalRegistry.getSoundNode;
export const subscribeSoundNodes = defaultSignalRegistry.subscribeSoundNodes;
