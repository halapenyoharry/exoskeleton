import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright-core";

const PORT = process.env.PORT ?? process.argv[2] ?? "3807";
const ORIGIN = `http://localhost:${PORT}`;
const WS_ORIGIN = `ws://localhost:${PORT}`;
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
  // Capture a minimal valid workspace layout from a fresh visit first.
  const seedCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const seedPage = await seedCtx.newPage();
  await seedPage.goto(`${ORIGIN}/`, { waitUntil: "networkidle" });
  await seedPage.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await seedPage.waitForTimeout(700);
  const seedState = await seedPage.evaluate(() =>
    JSON.parse(window.localStorage.getItem("exoskeleton_web_state_v8_1") || "null"),
  );
  await seedCtx.close();

  assert.ok(seedState?.workspaces?.[seedState.activeWorkspaceId], "Expected seed workspace state");
  const baseWs = seedState.workspaces[seedState.activeWorkspaceId];
  const fixtureDoc = JSON.stringify({
    type: "exoskeleton-workspace",
    version: 8,
    workspace: {
      id: "smoke-import",
      name: "smoke import",
      layout: baseWs.layout,
      updatedAt: Date.now(),
    },
  });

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

  await page.route(
    (url) => url.pathname === "/__smoke/import.exo.json",
    (route) => {
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: fixtureDoc,
      });
    },
  );

  await page.goto(`${ORIGIN}/?importWorkspace=/__smoke/import.exo.json`, {
    waitUntil: "networkidle",
  });
  await page.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await page.waitForTimeout(600);

  const afterDesktop = await page.evaluate(() => ({
    href: window.location.href,
    state: JSON.parse(window.localStorage.getItem("exoskeleton_web_state_v8_1") || "null"),
  }));
  assert.equal(
    afterDesktop.href.includes("importWorkspace"),
    false,
    `Expected importWorkspace query param stripped, got ${afterDesktop.href}`,
  );
  assert.equal(afterDesktop.state?.activeWorkspaceId, "smoke-import");
  assert.equal(afterDesktop.state?.workspaces?.["smoke-import"]?.name, "smoke import");

  // Open the Exo-skeleton menu tab and confirm "smoke import" is listed.
  await page.locator('.dv-tab[data-tab-panel-id="menu"]').first().click();
  await page.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });
  const menuText = await page.locator(".menu-panel").textContent();
  assert.ok(menuText?.includes("smoke import"), "Expected menu to list 'smoke import'");

  await page.screenshot({ path: path.join(OUT, "import-workspace-desktop.png") });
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

  await phonePage.route(
    (url) => url.pathname === "/__smoke/import.exo.json",
    (route) => {
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: fixtureDoc,
      });
    },
  );

  await phonePage.goto(`${ORIGIN}/?importWorkspace=/__smoke/import.exo.json`, {
    waitUntil: "networkidle",
  });
  await phonePage.waitForSelector(".dv-groupview", { timeout: 10000 });
  await phonePage.waitForTimeout(600);

  const afterPhone = await phonePage.evaluate(() => ({
    href: window.location.href,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    state: JSON.parse(window.localStorage.getItem("exoskeleton_web_state_v8_1") || "null"),
  }));
  assert.equal(afterPhone.href.includes("importWorkspace"), false);
  assert.equal(afterPhone.state?.activeWorkspaceId, "smoke-import");
  assert.equal(afterPhone.overflow, 0, `Expected 0px phone overflow, got ${afterPhone.overflow}px`);

  await phonePage.screenshot({ path: path.join(OUT, "import-workspace-phone.png") });
  assert.deepEqual(phoneErrors, [], `Phone console errors: ${phoneErrors.join("; ")}`);
  assert.deepEqual(phoneOffHost, [], `Phone off-host requests: ${phoneOffHost.join("; ")}`);
  await phoneCtx.close();

  console.log("IMPORT_WORKSPACE_SMOKE_PASSED: true");
} finally {
  await browser.close();
}
