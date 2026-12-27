// The canonical bundle bus: every loaded src-bundle, and which pane is
// bound to which bundle. In-process only: one JS
// heap, synchronous fan-out, each subscriber in its own try/catch so one
// failing panel never stops the others.
//
// Bundles are immutable values: putBundle with a new object is the only way
// a bundle changes, so subscribers can compare by identity.

import type { LoadedBundle, PaneBinding } from "./types.ts";

type BundleHandler = (bundle: LoadedBundle | undefined) => void;

const bundles = new Map<string, LoadedBundle>();
const bundleSubs = new Set<{ id: string; fn: BundleHandler }>();
const listSubs = new Set<() => void>();

const bindings = new Map<string, PaneBinding>();
const bindingSubs = new Set<() => void>();
const paneRequestSubs = new Set<{ panelId: string; fn: (bundleId: string) => void }>();

let defaultId: string | undefined;

function safe(label: string, fn: () => void): void {
  try {
    fn();
  } catch (e) {
    console.error(`[bundle-bus] ${label} threw:`, e);
  }
}

// ── Bundles ─────────────────────────────────────────────────────────

export function getBundle(id: string): LoadedBundle | undefined {
  return bundles.get(id);
}

/** Every loaded bundle, in the order they were first put. */
export function listBundles(): LoadedBundle[] {
  return [...bundles.values()];
}

/** The bundle a pane shows when it has not chosen one: the first loaded that is still here. */
export function getDefaultBundleId(): string | undefined {
  if (defaultId !== undefined && bundles.has(defaultId)) return defaultId;
  const first = bundles.keys().next();
  return first.done ? undefined : first.value;
}

export function putBundle(bundle: LoadedBundle): void {
  bundles.set(bundle.id, bundle);
  if (defaultId === undefined || !bundles.has(defaultId)) defaultId = bundle.id;
  for (const sub of [...bundleSubs]) {
    if (sub.id === bundle.id) safe("bundle subscriber", () => sub.fn(bundle));
  }
  // The list shows titles and counts, so every put is a list change.
  emitList();
}

export function removeBundle(id: string): boolean {
  if (!bundles.delete(id)) return false;
  if (defaultId === id) defaultId = bundles.keys().next().value;
  for (const sub of [...bundleSubs]) {
    if (sub.id === id) safe("bundle subscriber", () => sub.fn(undefined));
  }
  emitList();
  return true;
}

/** Called with the new bundle on every put, and with undefined when it is removed. */
export function onBundleChange(id: string, fn: BundleHandler): () => void {
  const sub = { id, fn };
  bundleSubs.add(sub);
  return () => {
    bundleSubs.delete(sub);
  };
}

/** Called whenever a bundle is put or removed. */
export function onBundleListChange(fn: () => void): () => void {
  listSubs.add(fn);
  return () => {
    listSubs.delete(fn);
  };
}

function emitList(): void {
  for (const fn of [...listSubs]) safe("bundle list listener", fn);
}

// ── Pane bindings ───────────────────────────────────────────────────

/** A pane says which bundle it shows. Registering again replaces the binding. */
export function registerPaneBinding(binding: PaneBinding): void {
  const prev = bindings.get(binding.panelId);
  if (
    prev &&
    prev.bundleId === binding.bundleId &&
    prev.component === binding.component &&
    prev.title === binding.title &&
    prev.closedEdgeCount === binding.closedEdgeCount
  ) {
    return;
  }
  bindings.set(binding.panelId, { ...binding });
  emitBindings();
}

/**
 * Ask a pane to show another bundle (from the drawer, say). The pane's
 * onPaneBundleRequest handler decides how; its binding updates when it
 * re-registers. With no handler, the binding is updated directly.
 */
export function updatePaneBundle(panelId: string, bundleId: string): void {
  let handled = false;
  for (const sub of [...paneRequestSubs]) {
    if (sub.panelId === panelId) {
      handled = true;
      safe("pane request handler", () => sub.fn(bundleId));
    }
  }
  if (!handled) {
    const prev = bindings.get(panelId);
    if (prev && prev.bundleId !== bundleId) {
      bindings.set(panelId, {
        ...prev,
        bundleId,
        ...(prev.closedEdgeCount !== undefined ? { closedEdgeCount: 0 } : {}),
      });
      emitBindings();
    }
  }
}

export function onPaneBundleRequest(panelId: string, fn: (bundleId: string) => void): () => void {
  const sub = { panelId, fn };
  paneRequestSubs.add(sub);
  return () => {
    paneRequestSubs.delete(sub);
  };
}

export function unregisterPaneBinding(panelId: string): void {
  if (bindings.delete(panelId)) emitBindings();
}

export function listPaneBindings(): PaneBinding[] {
  return [...bindings.values()];
}

export function onPaneBindingsChange(fn: () => void): () => void {
  bindingSubs.add(fn);
  return () => {
    bindingSubs.delete(fn);
  };
}

function emitBindings(): void {
  for (const fn of [...bindingSubs]) safe("pane bindings listener", fn);
}

/** Empty the bus between tests. */
export function _resetBundleBusForTests(): void {
  bundles.clear();
  bundleSubs.clear();
  listSubs.clear();
  bindings.clear();
  bindingSubs.clear();
  paneRequestSubs.clear();
  defaultId = undefined;
}
