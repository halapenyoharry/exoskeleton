// The current node of each bundle: the node a pane's Controls act on.
//
// It is the last node clicked or tapped in any pane on that bundle (the OSC
// focus channel, src/osc/channels/bundle.ts), or the container a fold moved
// it to. Focus is not retained on OSC and hover selection clears when the
// pointer leaves a node, so this keeps the last one per bundle. In-process
// only, same style as src/chrome/runtime-options.ts.

type Listener = (nodeId: string | null) => void;

const current = new Map<string, string>();
const listeners = new Map<string, Set<Listener>>();

export function getCurrentNode(bundleId: string): string | null {
  return current.get(bundleId) ?? null;
}

export function setCurrentNode(bundleId: string, nodeId: string | null): void {
  if ((current.get(bundleId) ?? null) === nodeId) return;
  if (nodeId === null) current.delete(bundleId);
  else current.set(bundleId, nodeId);
  for (const cb of [...(listeners.get(bundleId) ?? [])]) cb(nodeId);
}

export function onCurrentNode(bundleId: string, cb: Listener): () => void {
  let set = listeners.get(bundleId);
  if (!set) {
    set = new Set();
    listeners.set(bundleId, set);
  }
  set.add(cb);
  return () => {
    set.delete(cb);
    if (set.size === 0) listeners.delete(bundleId);
  };
}

/** Test-support: forget every bundle's current node and listener. */
export function resetCurrentNodes(): void {
  current.clear();
  listeners.clear();
}
