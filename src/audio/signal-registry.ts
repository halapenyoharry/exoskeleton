// Shared dependency-free registry for live sound-suite panel discovery and
// modulation target introspection. Zero React or DOM imports so `node --test`
// can import directly.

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
  listSoundNodes(): SoundNodeDescriptor[];
  getSoundNode(panelId: string): SoundNodeDescriptor | undefined;
  subscribeSoundNodes(fn: (nodes: SoundNodeDescriptor[]) => void): () => void;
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

export function createSignalRegistry(): SignalRegistry {
  const entries = new Map<string, { node: SoundNodeDescriptor; token: symbol }>();
  const listeners = new Set<(nodes: SoundNodeDescriptor[]) => void>();

  function snapshot(): SoundNodeDescriptor[] {
    return Array.from(entries.values(), (entry) => cloneDescriptor(entry.node));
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
    entries.set(node.panelId, { node: cloneDescriptor(node), token });
    notify();
    return () => {
      const current = entries.get(node.panelId);
      if (current && current.token === token) {
        entries.delete(node.panelId);
        notify();
      }
    };
  }

  function updateSoundNode(panelId: string, patch: Partial<SoundNodeDescriptor>) {
    const current = entries.get(panelId);
    if (!current) return;
    const merged: SoundNodeDescriptor = {
      ...current.node,
      ...patch,
      panelId,
      params: patch.params ? { ...current.node.params, ...patch.params } : current.node.params,
    };
    entries.set(panelId, { node: cloneDescriptor(merged), token: current.token });
    notify();
  }

  function unregisterSoundNode(panelId: string) {
    if (entries.delete(panelId)) {
      notify();
    }
  }

  function listSoundNodes(): SoundNodeDescriptor[] {
    return snapshot();
  }

  function getSoundNode(panelId: string): SoundNodeDescriptor | undefined {
    const entry = entries.get(panelId);
    return entry ? cloneDescriptor(entry.node) : undefined;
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
    listSoundNodes,
    getSoundNode,
    subscribeSoundNodes,
  };
}

const defaultSignalRegistry = createSignalRegistry();

export const registerSoundNode = defaultSignalRegistry.registerSoundNode;
export const updateSoundNode = defaultSignalRegistry.updateSoundNode;
export const unregisterSoundNode = defaultSignalRegistry.unregisterSoundNode;
export const listSoundNodes = defaultSignalRegistry.listSoundNodes;
export const getSoundNode = defaultSignalRegistry.getSoundNode;
export const subscribeSoundNodes = defaultSignalRegistry.subscribeSoundNodes;
