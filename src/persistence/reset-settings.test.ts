import { test } from "node:test";
import assert from "node:assert";
import { createDebounce } from "../utils/debounce.ts";
import { performResetAllSettings } from "./reset-settings.ts";

test("performResetAllSettings cancels pending debounced save so beforeunload flush does not resurrect cleared state", async () => {
  const store = new Map<string, string>([
    ["exoskeleton_web_state_v8_1", '{"version":8,"preferences":{"statusBarVisible":false}}'],
    ["exo.chrome.settings", '{"deckOptIn":true}'],
  ]);
  let liveState: { preferences: { statusBarVisible: boolean } } | null = {
    preferences: { statusBarVisible: false },
  };

  const debouncedSave = createDebounce(() => {
    if (!liveState) return;
    store.set("exoskeleton_web_state_v8_1", JSON.stringify(liveState));
  }, 400);

  // Queue a pending save right before reset, mimicking a layout/preference change
  debouncedSave();

  let reloaded = false;
  await performResetAllSettings({
    cancelSave: () => debouncedSave.cancel(),
    clearLiveState: () => {
      liveState = null;
    },
    clearChromeSettings: () => {
      store.delete("exo.chrome.settings");
    },
    storage: {
      async clear() {
        store.delete("exoskeleton_web_state_v8_1");
      },
    },
    reload: () => {
      // Simulate window beforeunload firing save.flush() during reload
      debouncedSave.flush();
      reloaded = true;
    },
  });

  assert.strictEqual(reloaded, true);
  assert.strictEqual(liveState, null);
  assert.strictEqual(store.has("exoskeleton_web_state_v8_1"), false);
  assert.strictEqual(store.has("exo.chrome.settings"), false);
});
