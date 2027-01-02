// Per-panel pre-share flush registry. Panels with debounced param writes or
// live snapshot state (camera orbit, step-by-step replay counters, typed URL)
// register a preparer so Share This Panel / Share This Workspace captures what
// is actually on screen right before encoding.

type SharePreparer = () => void;
type ShareCompactor = (params: Record<string, unknown>) => Record<string, unknown>;

const preparers = new Map<string, SharePreparer>();
const compactors = new Map<string, ShareCompactor>();

export function registerSharePreparer(panelId: string, fn: SharePreparer): () => void {
  preparers.set(panelId, fn);
  return () => {
    if (preparers.get(panelId) === fn) preparers.delete(panelId);
  };
}

export function registerShareCompactor(componentKey: string, fn: ShareCompactor): void {
  compactors.set(componentKey, fn);
}

export function compactWithRegisteredCompactor(
  componentKey: string,
  params: Record<string, unknown>,
): Record<string, unknown> {
  const fn = compactors.get(componentKey);
  return fn ? fn(params) : params;
}

/** Flush one panel's preparer (or every mounted panel when `panelId` is omitted). */
export function flushSharePreparers(panelId?: string): void {
  if (panelId !== undefined) {
    try {
      preparers.get(panelId)?.();
    } catch (err) {
      console.warn(`[exoskeleton] share flush failed for ${panelId}:`, err);
    }
    return;
  }
  for (const [id, fn] of [...preparers.entries()]) {
    try {
      fn();
    } catch (err) {
      console.warn(`[exoskeleton] share flush failed for ${id}:`, err);
    }
  }
}
