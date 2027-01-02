import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright-core";

const PORT = process.env.PORT ?? process.argv[2] ?? "3807";
const ORIGIN = `http://localhost:${PORT}`;
const WS_ORIGIN = `ws://localhost:${PORT}`;
const URL = `${ORIGIN}/?exoShellDemo=minimal`;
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
  // ── 1. Desktop 1280x800 ─────────────────────────────────────────────
  const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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
  await page.waitForSelector('.dv-tab[data-tab-panel-id="alpha"]', { timeout: 10000 });
  await page.waitForSelector('.dv-tab[data-tab-panel-id="beta"]', { timeout: 10000 });
  await page.waitForTimeout(500);

  // Hover tooltips & custom tab chrome
  const alphaTab = page.locator('.dv-tab[data-tab-panel-id="alpha"]').first();
  const betaTab = page.locator('.dv-tab[data-tab-panel-id="beta"]').first();
  const alphaMeta = await alphaTab.evaluate((el) => ({
    title: el.getAttribute("title"),
    ariaLabel: el.getAttribute("aria-label"),
    glyph: getComputedStyle(el.querySelector(".exo-tab") ?? el).getPropertyValue("--tab-glyph"),
  }));
  assert(
    alphaMeta.ariaLabel?.includes("alpha"),
    `Expected alpha tab aria-label to mention alpha, got ${alphaMeta.ariaLabel}`,
  );
  assert.equal(alphaMeta.title, alphaMeta.ariaLabel);
  assert(alphaMeta.glyph.includes("▲"), `Expected alpha glyph ▲, got ${alphaMeta.glyph}`);

  // Send ping over OSC from alpha -> beta receives it
  await page.getByRole("button", { name: "Send ping" }).click();
  await page.waitForTimeout(200);
  assert.equal(await page.getByTestId("alpha-sent").textContent(), "1");
  assert.equal(await page.getByTestId("beta-received").textContent(), "1");
  assert.equal(await page.getByTestId("beta-last").textContent(), "1");

  // Active-tab click hides nested Dockview control panel; second click restores it
  await alphaTab.click();
  await page.waitForTimeout(250);
  const alphaRoot = page
    .locator(".dv-groupview")
    .filter({ has: page.getByTestId("alpha-sent") })
    .first();
  const controlsHiddenAfterClick = await alphaRoot
    .locator('.dv-tab:has-text("Signal")')
    .isVisible()
    .catch(() => false);
  assert.equal(controlsHiddenAfterClick, false, "Active tab click should hide nested controls");
  await alphaTab.click();
  await page.waitForTimeout(250);
  const controlsVisibleAfterSecondClick = await alphaRoot
    .locator('.dv-tab:has-text("Signal")')
    .isVisible()
    .catch(() => false);
  assert.equal(
    controlsVisibleAfterSecondClick,
    true,
    "Second active tab click should restore nested controls",
  );

  // Right-click opens tab context menu
  await betaTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  // Wait for debounced save and check storage isolation
  await page.waitForTimeout(600);
  const storageKeys = await page.evaluate(() => ({
    custom: window.localStorage.getItem("exo_shell_demo_minimal_v8"),
    main: window.localStorage.getItem("exoskeleton_web_state_v8_1"),
  }));
  assert.ok(storageKeys.custom, "Expected custom shell storageKey to be saved");
  assert.equal(storageKeys.main, null, "Expected Exoskeleton default key to stay untouched");

  await page.screenshot({ path: path.join(OUT, "shell-demo-desktop.png") });
  assert.deepEqual(consoleErrors, [], `Desktop console errors: ${consoleErrors.join("; ")}`);
  assert.deepEqual(offHost, [], `Desktop off-host requests: ${offHost.join("; ")}`);
  await desktopCtx.close();

  // ── 2. iPhone 15 (393x852) ──────────────────────────────────────────
  const phoneCtx = await browser.newContext({
    ...devices["iPhone 15"],
    viewport: { width: 393, height: 852 },
  });
  const phonePage = await phoneCtx.newPage();
  const phoneErrors = [];
  const phoneOffHost = [];

  phonePage.on("console", (msg) => {
    if (msg.type() === "error") phoneErrors.push(msg.text());
  });
  phonePage.on("pageerror", (err) => phoneErrors.push(`pageerror: ${err.message}`));
  phonePage.on("request", (req) => {
    if (!isLocalUrl(req.url())) phoneOffHost.push(req.url());
  });

  await phonePage.goto(URL, { waitUntil: "networkidle" });
  await phonePage.waitForSelector('.dv-tab[data-tab-panel-id="alpha"]', { timeout: 10000 });
  await phonePage.waitForSelector('.dv-tab[data-tab-panel-id="beta"]', { timeout: 10000 });
  await phonePage.waitForTimeout(500);

  const overflow = await phonePage.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.equal(overflow, 0, `Expected 0px horizontal overflow on iPhone 15, got ${overflow}px`);
  await phonePage.screenshot({ path: path.join(OUT, "shell-demo-phone.png") });
  assert.deepEqual(phoneErrors, [], `Phone console errors: ${phoneErrors.join("; ")}`);
  assert.deepEqual(phoneOffHost, [], `Phone off-host requests: ${phoneOffHost.join("; ")}`);
  await phoneCtx.close();

  console.log("SHELL_SMOKE_PASSED: true");
} finally {
  await browser.close();
}
