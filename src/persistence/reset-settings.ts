import type { Storage } from "./storage.ts";

export interface ResetAllSettingsDeps {
  cancelSave: () => void;
  clearLiveState: () => void;
  clearChromeSettings: () => void;
  storage: Pick<Storage, "clear">;
  reload?: () => void;
}

/**
 * Cancel any pending debounced layout save, drop the live in-memory state ref
 * so a subsequent `beforeunload` `save.flush()` cannot re-write stale data,
 * clear chrome settings and persisted storage, then reload when provided.
 */
export async function performResetAllSettings(deps: ResetAllSettingsDeps): Promise<void> {
  deps.cancelSave();
  deps.clearLiveState();
  deps.clearChromeSettings();
  await deps.storage.clear();
  deps.reload?.();
}
