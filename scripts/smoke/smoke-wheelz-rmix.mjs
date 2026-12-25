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
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});

try {
  // ── 1. Desktop 1440x900: open wheelz -> visible rmix-bae companion, full <-> compact, audio -> brane, OSC ──
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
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
  await page.waitForTimeout(500);

  // Check /__wheelz/__status cleanly returns HTTP 200 JSON (whether :2002 is online or offline)
  const hasViteDevModules = await page.evaluate(async () => {
    try {
      const res = await fetch("/src/osc/index.ts", { method: "HEAD" });
      return res.ok;
    } catch {
      return false;
    }
  });

  if (hasViteDevModules) {
    const statusProbe = await page.evaluate(async () => {
      const res = await fetch("/__wheelz/__status");
      const ct = res.headers.get("content-type") ?? "";
      const body = await res.json();
      return { status: res.status, ct, body };
    });
    console.log("WHEELZ_STATUS_PROBE:", statusProbe);
    assert.equal(statusProbe.status, 200, "/__wheelz/__status must always return HTTP 200");
    assert.ok(statusProbe.ct.includes("application/json"), "status must return JSON");
    assert.equal(typeof statusProbe.body.online, "boolean");
  }

  // Open Exo-skeleton menu and add wheelz
  await page.locator(".dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(250);
  await page.locator(".menu-panel button", { hasText: "wheelz" }).first().click();

  await page.waitForSelector('.wheelz-panel[data-view="full"]', { timeout: 10000 });
  await page.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });
  await page.waitForTimeout(600);

  // Verify side-by-side visibility (both wheelz and rmix-bae visible simultaneously!)
  const layoutBoxes = await page.evaluate(() => {
    const wz = document.querySelector(".wheelz-panel");
    const brane = document.querySelector(".rmix-bae-host .brane-root canvas");
    const wzRect = wz?.getBoundingClientRect();
    const brRect = brane?.getBoundingClientRect();
    return {
      wheelzId: wz?.getAttribute("data-panel-id"),
      wzRect: wzRect
        ? { left: wzRect.left, right: wzRect.right, width: wzRect.width, height: wzRect.height }
        : null,
      brRect: brRect
        ? { left: brRect.left, right: brRect.right, width: brRect.width, height: brRect.height }
        : null,
      canvasW: brane instanceof HTMLCanvasElement ? brane.width : 0,
      canvasH: brane instanceof HTMLCanvasElement ? brane.height : 0,
    };
  });
  console.log("DESKTOP_SIDE_BY_SIDE:", layoutBoxes);
  assert.ok(layoutBoxes.wzRect && layoutBoxes.wzRect.width >= 150, "wheelz must be visible");
  assert.ok(layoutBoxes.brRect && layoutBoxes.brRect.width >= 150, "rmix-bae must be visible");
  assert.ok(
    layoutBoxes.wzRect.right <= layoutBoxes.brRect.left + 8,
    "wheelz and rmix-bae companion must render side-by-side (not tabbed behind each other)",
  );
  assert.ok(layoutBoxes.canvasW >= 150 && layoutBoxes.canvasH >= 150, "brane canvas non-blank");

  // Select Built-in Harmonic Chime (C) via Library tab and play it into rmix-BAE
  await page.locator(".wheelz-panel button[role='tab']", { hasText: /Library/ }).click();
  await page.waitForTimeout(200);
  await page.locator(".wheelz-list-row", { hasText: "Harmonic Chime (C)" }).first().click();
  await page.waitForTimeout(450);

  await page.screenshot({ path: `${OUT}/desktop-wheelz-full-${PORT}.png` });

  if (hasViteDevModules) {
    const driveResult = await page.evaluate(async (wheelzId) => {
      const audioMod = await import("/src/audio/host-audio.ts");
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");
      const osc = await import("/src/osc/index.ts");

      for (let f = 0; f < 25; f++) {
        await new Promise((r) => requestAnimationFrame(r));
      }

      const braneId = baeMod.listMountedBraneIds()[0];
      const brane = braneId ? baeMod.getMountedBrane(braneId) : undefined;
      const heights = brane?.debug.physics.getHeightMap() ?? [];
      let maxWave = 0;
      for (let i = 0; i < heights.length; i++) {
        const a = Math.abs(heights[i]);
        if (a > maxWave) maxWave = a;
      }

      // Toggle playing via OSC -> false, then true
      await osc.sendOsc(`/exo/panel/${wheelzId}/playing`, [{ type: "bool", value: false }]);
      await new Promise((r) => setTimeout(r, 80));
      const pausedPlayBtn = document
        .querySelector(".wheelz-outer-btn.btn-play")
        ?.getAttribute("aria-label");

      await osc.sendOsc(`/exo/panel/${wheelzId}/playing`, [{ type: "bool", value: true }]);
      await new Promise((r) => setTimeout(r, 80));
      const playingBtn = document
        .querySelector(".wheelz-outer-btn.btn-play")
        ?.getAttribute("aria-label");

      return {
        consumers: audioMod.hostAudio.consumerCount(),
        braneRunning: brane?.isRunning() ?? false,
        maxWave,
        pausedPlayBtn,
        playingBtn,
      };
    }, layoutBoxes.wheelzId);
    console.log("DESKTOP_BRANE_EXCITATION:", driveResult);
    assert.ok(driveResult.consumers >= 1, "hostAudio must have >= 1 active brane consumer");
    assert.equal(driveResult.braneRunning, true, "companion rmix-bae must be actively running");
    assert.ok(
      driveResult.maxWave > 0.01,
      `Expected wheelz built-in audio to excite rmix-bae membrane, got maxWave=${driveResult.maxWave}`,
    );
    assert.equal(driveResult.pausedPlayBtn, "Play", "OSC playing=false paused wheelz");
    assert.equal(driveResult.playingBtn, "Pause", "OSC playing=true resumed wheelz");
  }

  // Toggle full -> compact view and verify compact strip beside rmix-bae
  await page.locator('[data-testid="wheelz-view-toggle"]').click();
  await page.waitForSelector('.wheelz-panel[data-view="compact"]', { timeout: 5000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/desktop-wheelz-compact-${PORT}.png` });

  // Toggle compact -> full view
  await page.locator('[data-testid="wheelz-view-toggle"]').click();
  await page.waitForSelector('.wheelz-panel[data-view="full"]', { timeout: 5000 });

  console.log("WHEELZ_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("WHEELZ_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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
  await ctx.close();

  // ── 2. iPhone 15 profile: summon wheelz -> rmix-bae mounts, compact toggle, play, 0px overflow ──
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
  await pPage.waitForTimeout(900);

  await pPage.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).tap();
  await pPage.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });
  await pPage.locator(".menu-panel button", { hasText: "wheelz" }).first().tap();
  await pPage.waitForSelector('.wheelz-panel[data-view="full"]', { timeout: 10000 });
  await pPage.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });
  await pPage.waitForTimeout(450);

  await pPage.locator('[data-testid="wheelz-view-toggle"]').tap();
  await pPage.waitForSelector('.wheelz-panel[data-view="compact"]', { timeout: 5000 });
  await pPage.locator('.wheelz-compact button[aria-label="Play"]').tap();
  await pPage.waitForTimeout(400);

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-wheelz-rmix-${PORT}.png` });

  console.log("WHEELZ_PHONE_OVERFLOW_PX:", overflow);
  console.log("WHEELZ_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("WHEELZ_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_WHEELZ_RMIX_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
