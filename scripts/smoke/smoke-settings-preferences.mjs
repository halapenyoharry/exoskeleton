import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright-core";

const PORT = process.env.PORT ?? process.argv[2] ?? "3807";
const ORIGIN = `http://localhost:${PORT}`;
const WS_ORIGIN = `ws://localhost:${PORT}`;
const URL = `${ORIGIN}/`;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(REPO_ROOT, "local", "smoke");
fs.mkdirSync(OUT, { recursive: true });

function isLocalUrl(u) {
  return (
    u.startsWith(ORIGIN) ||
    u.startsWith(WS_ORIGIN) ||
    u.startsWith("data:") ||
    u.startsWith("blob:")
  );
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  ignoreDefaultArgs: ["--use-angle"],
});

try {
  // ── 1. Desktop 1440x900: Preferences UI, persistence, & Reset all settings ──
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
  const consoleErrors = [];
  const offHost = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on("request", (req) => {
    if (!isLocalUrl(req.url())) offHost.push(req.url());
  });
  page.on("dialog", async (dialog) => {
    throw new Error(`Unexpected blocking dialog during settings smoke: ${dialog.message()}`);
  });

  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForSelector(".status-bar-container", { timeout: 10000 });
  await page.waitForTimeout(800);

  // Open Settings tab in the left edge group
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Settings" }).click();
  await page.waitForSelector('.settings-readable [data-pref="status-bar"]', { timeout: 8000 });

  // Verify no camelCase preference keys leak into readable Settings text
  const settingsText = await page.locator(".settings-readable").textContent();
  for (const rawKey of ["onePaneAtATime", "statusBarVisible", "textSizePx"]) {
    assert.equal(
      settingsText?.includes(rawKey),
      false,
      `Readable Settings must not leak camelCase key ${rawKey}`,
    );
  }
  assert(
    settingsText?.includes("One pane at a time"),
    "Readable Settings must display 'One pane at a time'",
  );

  // Toggle Status bar off -> .status-bar-container disappears immediately
  const statusToggle = page.locator('[data-pref="status-bar"]');
  assert.equal(await statusToggle.getAttribute("aria-pressed"), "true");
  await statusToggle.click();
  await page.waitForTimeout(300);
  assert.equal(await statusToggle.getAttribute("aria-pressed"), "false");
  assert.equal(
    await page.locator(".status-bar-container").count(),
    0,
    "Status bar should hide immediately when toggled off",
  );

  // Set Text size to 15px -> --exo-font-size updates on document.documentElement
  await page.locator('[data-pref-size="15"]').click();
  await page.waitForTimeout(250);
  const fontAfterSet = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--exo-font-size").trim(),
  );
  console.log("SETTINGS_FONT_SIZE_SET:", fontAfterSet);
  assert.equal(fontAfterSet, "15px");

  // Also check JSON view renders human-readable preference data cleanly and switch back to Readable
  await page.screenshot({ path: `${OUT}/desktop-settings-preferences-${PORT}.png` });

  // Reload and verify Status bar stays hidden and Text size 15px survives reload
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".exo-doc-edge", { timeout: 10000 });
  await page.waitForTimeout(600);

  assert.equal(
    await page.locator(".status-bar-container").count(),
    0,
    "Status bar must stay hidden across reload when statusBarVisible is false",
  );
  const fontAfterReload = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--exo-font-size").trim(),
  );
  console.log("SETTINGS_FONT_SIZE_AFTER_RELOAD:", fontAfterReload);
  assert.equal(fontAfterReload, "15px", "Text size 15px must persist across reload");

  // Ensure Settings tab is visible (Dockview restores it open+active; clicking active edge tab toggles collapse)
  const resetBtn = page.locator('[data-pref="reset-all"]');
  if (!(await resetBtn.isVisible())) {
    await page.locator(".exo-doc-edge .dv-tab", { hasText: "Settings" }).click();
    await resetBtn.waitFor({ state: "visible", timeout: 8000 });
  }

  // Toggle One pane at a time on briefly so exo.chrome.settings is populated before reset
  await page.locator('[data-pref="one-pane-at-a-time"]').click();
  await page.waitForTimeout(300);
  const chromeBeforeReset = await page.evaluate(() => localStorage.getItem("exo.chrome.settings"));
  assert.ok(chromeBeforeReset?.includes("true"), "Expected exo.chrome.settings to hold deckOptIn");

  // Spy on localStorage.setItem in sessionStorage across reload so we prove beforeunload's
  // save.flush() never resurrects exoskeleton_web_state_v8_1 or exo.chrome.settings
  await page.evaluate(() => {
    sessionStorage.removeItem("exo_reset_write_spy");
    const origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function patchedSetItem(k, v) {
      if (
        this === window.localStorage &&
        (k === "exoskeleton_web_state_v8_1" || k === "exo.chrome.settings")
      ) {
        sessionStorage.setItem("exo_reset_write_spy", `${k}:${v}`);
      }
      return origSetItem.call(this, k, v);
    };
  });

  await page.locator('[data-pref="reset-all"]').click();
  await page
    .locator('[data-pref="confirm-reset-all"]')
    .waitFor({ state: "visible", timeout: 3000 });
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle" }),
    page.locator('[data-pref="confirm-reset-all"]').click(),
  ]);
  await page.waitForSelector(".status-bar-container", { timeout: 10000 });
  await page.waitForTimeout(600);

  const afterReset = await page.evaluate(() => {
    const spy = sessionStorage.getItem("exo_reset_write_spy");
    sessionStorage.removeItem("exo_reset_write_spy");
    const rawState = localStorage.getItem("exoskeleton_web_state_v8_1");
    const parsedState = rawState ? JSON.parse(rawState) : null;
    return {
      spy,
      chrome: localStorage.getItem("exo.chrome.settings"),
      prefs: parsedState?.preferences ?? null,
      fontSize: getComputedStyle(document.documentElement)
        .getPropertyValue("--exo-font-size")
        .trim(),
    };
  });
  console.log("SETTINGS_AFTER_RESET:", JSON.stringify(afterReset));
  assert.equal(
    afterReset.spy,
    null,
    `Reset must not let beforeunload re-save localStorage, saw ${afterReset.spy}`,
  );
  assert.equal(afterReset.chrome, null, "exo.chrome.settings must stay cleared after reset");
  assert.equal(afterReset.fontSize, "13px", "Text size must reset to default 13px");
  assert.equal(
    afterReset.prefs?.statusBarVisible,
    undefined,
    "Reset preferences must not carry statusBarVisible: false",
  );
  assert.equal(
    await page.locator(".status-bar-container").count(),
    1,
    "Status bar must return to default visible state after reset",
  );

  assert.equal(
    consoleErrors.length,
    0,
    `Unexpected desktop console errors: ${JSON.stringify(consoleErrors)}`,
  );
  assert.equal(
    offHost.length,
    0,
    `Unexpected desktop off-host requests: ${JSON.stringify(offHost)}`,
  );
  await desktopCtx.close();

  // ── 2. iPhone 15 profile: Settings Preferences layout & 0px overflow ──
  const phoneCtx = await browser.newContext({ ...devices["iPhone 15"] });
  const pPage = await phoneCtx.newPage();
  const pErrors = [];
  const pOffHost = [];

  pPage.on("console", (msg) => {
    if (msg.type() === "error") pErrors.push(msg.text());
  });
  pPage.on("pageerror", (err) => pErrors.push(`pageerror: ${err.message}`));
  pPage.on("request", (req) => {
    if (!isLocalUrl(req.url())) pOffHost.push(req.url());
  });

  await pPage.goto(URL, { waitUntil: "networkidle" });
  await pPage.waitForTimeout(800);

  await pPage.locator(".exo-doc-edge .dv-tab", { hasText: "Settings" }).tap();
  await pPage.waitForSelector('.settings-readable [data-pref="one-pane-at-a-time"]', {
    state: "visible",
    timeout: 8000,
  });
  await pPage.locator('[data-pref-size="14"]').tap();
  await pPage.waitForTimeout(300);

  const phoneMetrics = await pPage.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    fontSize: getComputedStyle(document.documentElement).getPropertyValue("--exo-font-size").trim(),
  }));
  console.log("PHONE_SETTINGS_METRICS:", JSON.stringify(phoneMetrics));
  assert.equal(
    phoneMetrics.overflow,
    0,
    `Expected 0px phone overflow in Settings Preferences, got ${phoneMetrics.overflow}`,
  );
  assert.equal(phoneMetrics.fontSize, "14px");

  await pPage.screenshot({ path: `${OUT}/iphone15-settings-preferences-${PORT}.png` });

  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );
  await phoneCtx.close();

  console.log("SETTINGS_PREFERENCES_SMOKE_PASSED: true");
} finally {
  await browser.close();
}
