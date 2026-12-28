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
  // ── 1. Desktop 1440x900 ─────────────────────────────────────────────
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

  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await page.waitForTimeout(1000);

  // Spawn 3D-Inspect on Berry Thief
  await page
    .locator('select[aria-label="New view of Berry Thief"]')
    .selectOption("json-graph3d-inspect");
  await page.waitForTimeout(600);

  const inspectTab = page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
    )
    .first();
  const inspectGroup = page
    .locator(".dv-groupview:not(.dv-groupview-edge)")
    .filter({ has: page.locator('.dv-tab[data-tab-panel-id="json-graph3d-inspect"]') })
    .first();

  const boundInfo = await inspectTab.evaluate((el) => ({
    visibleText: el.querySelector(".dv-default-tab-content")?.textContent?.trim(),
    tabTitle: el.getAttribute("title"),
    tabAriaLabel: el.getAttribute("aria-label"),
    innerTitle: el.querySelector(".dv-default-tab")?.getAttribute("title"),
  }));
  console.log("INSPECT_BOUND_TAB:", boundInfo);
  assert.equal(boundInfo.visibleText, "berry-thief");
  assert(
    boundInfo.tabAriaLabel?.startsWith("3D-Inspect showing Berry Thief — "),
    `Expected aria-label to start with "3D-Inspect showing Berry Thief — ", got ${boundInfo.tabAriaLabel}`,
  );
  assert.equal(boundInfo.tabTitle, boundInfo.tabAriaLabel);
  assert.equal(boundInfo.innerTitle, boundInfo.tabAriaLabel);

  // Unplug bundle via context menu -> aria-label & title update to "3D-Inspect — ..."
  await inspectTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Unplug bundle" }).click();
  await page.waitForTimeout(350);

  const unboundInfo = await inspectTab.evaluate((el) => ({
    visibleText: el.querySelector(".dv-default-tab-content")?.textContent?.trim(),
    tabTitle: el.getAttribute("title"),
    tabAriaLabel: el.getAttribute("aria-label"),
    innerTitle: el.querySelector(".dv-default-tab")?.getAttribute("title"),
  }));
  console.log("INSPECT_UNBOUND_TAB:", unboundInfo);
  assert.equal(unboundInfo.visibleText, "3D-Inspect");
  assert(
    unboundInfo.tabAriaLabel?.startsWith("3D-Inspect — "),
    `Expected unbound aria-label to start with "3D-Inspect — ", got ${unboundInfo.tabAriaLabel}`,
  );
  assert.equal(unboundInfo.tabTitle, unboundInfo.tabAriaLabel);
  assert.equal(unboundInfo.innerTitle, unboundInfo.tabAriaLabel);

  // Re-bind 3D-Inspect to Berry Thief, add a sibling bundle viewer (json-dyadic)
  // in the same group via "+", then focus 3D-Inspect so json-dyadic is inactive
  // and unmounted across reload.
  await inspectTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Switch bundle: Berry Thief" }).click();
  await page.waitForTimeout(300);

  await inspectGroup.locator('.header-btn[aria-label^="new blank tab"]').click();
  await page.waitForTimeout(300);
  await page.locator(".panel-picker-btn", { hasText: "json-dyadic" }).first().click();
  await page.waitForTimeout(500);

  // Focus 3D-Inspect so the sibling bundle tab is inactive before reload.
  await inspectTab.click();
  await page.waitForTimeout(900);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await page.waitForTimeout(1000);

  const inactiveBundleTab = await page
    .locator(".dv-groupview:not(.dv-groupview-edge) .dv-tab.dv-inactive-tab:has(.exo-tab)")
    .evaluateAll((els) =>
      els
        .map((el) => ({
          panelId: el.getAttribute("data-tab-panel-id"),
          visibleText: el.querySelector(".dv-default-tab-content")?.textContent?.trim(),
          tabTitle: el.getAttribute("title"),
          tabAriaLabel: el.getAttribute("aria-label"),
          innerTitle: el.querySelector(".dv-default-tab")?.getAttribute("title"),
        }))
        .filter((t) => t.panelId && t.panelId !== "editor" && t.panelId !== "blank"),
    );
  console.log("INACTIVE_TABS_AFTER_RELOAD:", inactiveBundleTab);
  const lazyDyadic = inactiveBundleTab.find((t) => t.panelId?.startsWith("json-dyadic"));
  assert(
    lazyDyadic,
    `Expected an inactive unmounted json-dyadic tab after reload, got ${JSON.stringify(inactiveBundleTab)}`,
  );
  assert(
    lazyDyadic.tabAriaLabel?.startsWith("dyadic showing Berry Thief — "),
    `Expected inactive unmounted tab to show "dyadic showing Berry Thief — ", got ${lazyDyadic.tabAriaLabel}`,
  );
  assert.equal(lazyDyadic.tabTitle, lazyDyadic.tabAriaLabel);
  assert.equal(lazyDyadic.innerTitle, lazyDyadic.tabAriaLabel);

  await page.screenshot({ path: `${OUT}/desktop-tab-hover-${PORT}.png` });

  console.log("DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("DESKTOP_OFF_HOST:", JSON.stringify(offHost));
  assert.equal(
    consoleErrors.length,
    0,
    `Unexpected console errors: ${JSON.stringify(consoleErrors)}`,
  );
  assert.equal(offHost.length, 0, `Unexpected off-host requests: ${JSON.stringify(offHost)}`);
  await desktopCtx.close();

  // ── 2. iPhone 15 ────────────────────────────────────────────────────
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
  await pPage.waitForTimeout(1200);

  const phoneTabs = await pPage
    .locator(".dv-groupview:not(.dv-groupview-edge) .dv-tab:has(.exo-tab)")
    .evaluateAll((els) =>
      els.map((el) => ({
        panelId: el.getAttribute("data-tab-panel-id"),
        tabTitle: el.getAttribute("title"),
        tabAriaLabel: el.getAttribute("aria-label"),
      })),
    );
  console.log("PHONE_TABS:", phoneTabs);
  const phoneBundleTab = phoneTabs.find(
    (t) => t.panelId && (t.panelId.startsWith("json-") || t.panelId === "text-viewer"),
  );
  assert(phoneBundleTab, `Expected a bundle tab on iPhone 15, got ${JSON.stringify(phoneTabs)}`);
  assert(
    phoneBundleTab.tabAriaLabel?.includes(" showing Berry Thief — "),
    `Expected phone bundle tab to include " showing Berry Thief — ", got ${phoneBundleTab.tabAriaLabel}`,
  );
  assert.equal(phoneBundleTab.tabTitle, phoneBundleTab.tabAriaLabel);

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-tab-hover-${PORT}.png` });
  console.log("PHONE_OVERFLOW_PX:", overflow);
  assert.equal(overflow, 0, `Expected 0px phone overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_TAB_HOVER_SMOKE_PASSED: true");
} finally {
  await browser.close();
}
