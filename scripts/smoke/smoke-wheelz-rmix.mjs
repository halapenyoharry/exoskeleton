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
  // ── 1. Desktop 1440x900: honest audio player -> visible rmix-bae companion, visualizer, loop, active-tab controls, OSC ──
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
    console.log("AUDIO_SERVER_STATUS_PROBE:", statusProbe);
    assert.equal(statusProbe.status, 200, "/__wheelz/__status must always return HTTP 200");
    assert.ok(statusProbe.ct.includes("application/json"), "status must return JSON");
    assert.equal(typeof statusProbe.body.online, "boolean");
  }

  // Close initial grid groups so audio player and rmix-bae sit cleanly side-by-side
  while (
    (await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").count()) > 0
  ) {
    await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").first().click();
    await page.waitForTimeout(120);
  }

  // Open Exo-skeleton menu and add panel id "wheelz" (tab title: "audio player")
  await page.locator(".dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(250);
  await page.locator(".menu-panel button", { hasText: "wheelz" }).first().click();

  await page.waitForSelector(".audio-player", { timeout: 10000 });
  await page.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });

  // Collapse the left edge so audio player + rmix-bae get generous desktop width
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(600);

  // Assert the outer Dockview tab displays the honest "audio player" title
  const tabTitleText =
    (await page
      .locator('.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="wheelz"]')
      .first()
      .textContent()) ?? "";
  assert.ok(
    tabTitleText.toLowerCase().includes("audio player"),
    `Expected outer Dockview tab title to include "audio player", got "${tabTitleText}"`,
  );

  // Assert zero click-wheel / iPod chassis DOM
  const legacyChassisCount = await page
    .locator('.wheelz-wheel, .wheelz-ring, [data-testid="wheelz-view-toggle"]')
    .count();
  assert.equal(legacyChassisCount, 0, "Zero click-wheel / iPod chassis DOM may remain");

  // Assert honest status pill, scrubbable seek slider, visualizer canvas, and Loop toggle
  const statusText =
    (await page.locator('[data-testid="audio-player-server-status"]').textContent()) ?? "";
  assert.ok(
    statusText.includes("Local audio server :2002"),
    `Expected honest :2002 status pill, got "${statusText}"`,
  );
  await page.locator('input[aria-label="Seek"]').waitFor({ state: "visible", timeout: 5000 });
  await page
    .locator('canvas[data-testid="audio-player-visualizer"]')
    .waitFor({ state: "visible", timeout: 5000 });
  const loopBtn = page.locator('button[aria-label="Loop"]');
  await loopBtn.waitFor({ state: "visible", timeout: 5000 });

  // Verify side-by-side visibility (both .audio-player and rmix-bae visible simultaneously!)
  const layoutBoxes = await page.evaluate(() => {
    const ap = document.querySelector(".audio-player");
    const brane = document.querySelector(".rmix-bae-host .brane-root canvas");
    const apRect = ap?.getBoundingClientRect();
    const brRect = brane?.getBoundingClientRect();
    return {
      panelId: ap?.getAttribute("data-panel-id"),
      apRect: apRect
        ? { left: apRect.left, right: apRect.right, width: apRect.width, height: apRect.height }
        : null,
      brRect: brRect
        ? { left: brRect.left, right: brRect.right, width: brRect.width, height: brRect.height }
        : null,
      canvasW: brane instanceof HTMLCanvasElement ? brane.width : 0,
      canvasH: brane instanceof HTMLCanvasElement ? brane.height : 0,
    };
  });
  console.log("DESKTOP_SIDE_BY_SIDE:", layoutBoxes);
  assert.ok(layoutBoxes.apRect && layoutBoxes.apRect.width >= 150, ".audio-player must be visible");
  assert.ok(layoutBoxes.brRect && layoutBoxes.brRect.width >= 150, "rmix-bae must be visible");
  assert.ok(
    layoutBoxes.apRect.right <= layoutBoxes.brRect.left + 8,
    "audio player and rmix-bae companion must render side-by-side (not tabbed behind each other)",
  );
  assert.ok(layoutBoxes.canvasW >= 150 && layoutBoxes.canvasH >= 150, "brane canvas non-blank");

  // Play "Harmonic Chime (C)" from the track list and excite rmix-BAE
  await page
    .locator('[role="listbox"][aria-label="Tracks"] .audio-player__row', {
      hasText: "Harmonic Chime (C)",
    })
    .first()
    .click();
  await page.waitForTimeout(450);
  await page.evaluate(() => {
    const scroller = document.querySelector(".audio-player__scroll");
    if (scroller) scroller.scrollTop = 0;
  });
  await page.waitForTimeout(150);

  await page.screenshot({ path: `${OUT}/desktop-audio-player-${PORT}.png` });

  if (hasViteDevModules) {
    const driveResult = await page.evaluate(async (panelId) => {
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
      await osc.sendOsc(`/exo/panel/${panelId}/playing`, [{ type: "bool", value: false }]);
      await new Promise((r) => setTimeout(r, 80));
      const pausedPlayBtn = Boolean(
        document.querySelector('.audio-player button[aria-label="Play"]'),
      );

      await osc.sendOsc(`/exo/panel/${panelId}/playing`, [{ type: "bool", value: true }]);
      await new Promise((r) => setTimeout(r, 80));
      const playingBtn = Boolean(
        document.querySelector('.audio-player button[aria-label="Pause"]'),
      );

      return {
        consumers: audioMod.hostAudio.consumerCount(),
        braneRunning: brane?.isRunning() ?? false,
        maxWave,
        pausedPlayBtn,
        playingBtn,
      };
    }, layoutBoxes.panelId);
    console.log("DESKTOP_BRANE_EXCITATION:", driveResult);
    assert.ok(driveResult.consumers >= 1, "hostAudio must have >= 1 active brane consumer");
    assert.equal(driveResult.braneRunning, true, "companion rmix-bae must be actively running");
    assert.ok(
      driveResult.maxWave > 0.01,
      `Expected audio player built-in audio to excite rmix-bae membrane, got maxWave=${driveResult.maxWave}`,
    );
    assert.equal(driveResult.pausedPlayBtn, true, "OSC playing=false paused audio player");
    assert.equal(driveResult.playingBtn, true, "OSC playing=true resumed audio player");
  }

  // Test Loop toggle (aria-pressed)
  const loopBefore = await loopBtn.getAttribute("aria-pressed");
  await loopBtn.click();
  await page.waitForTimeout(150);
  const loopAfter = await loopBtn.getAttribute("aria-pressed");
  assert.notEqual(loopBefore, loopAfter, "Loop toggle must flip aria-pressed");

  // Test active-tab click hides & restores nested Dockview controls (.pp-pane[data-controls-tab="player"])
  // while active playback ("Harmonic Chime (C)") continues uninterrupted.
  const outerTab = page
    .locator(
      `.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="${layoutBoxes.panelId}"]`,
    )
    .first();
  const audioPlayerEl = page.locator(".audio-player").first();
  assert.equal(
    await audioPlayerEl.getAttribute("data-playing"),
    "true",
    "Harmonic Chime (C) must be playing before hiding controls",
  );
  const controlsPane = page.locator('.pp-pane[data-controls-tab="player"]');
  await controlsPane.waitFor({ state: "visible", timeout: 5000 });
  await outerTab.click();
  await page.waitForTimeout(250);
  assert.equal(
    await controlsPane.count(),
    0,
    "Active-tab click must hide nested player controls pane",
  );
  assert.equal(
    await audioPlayerEl.getAttribute("data-playing"),
    "true",
    "Playback must survive hiding nested controls via active-tab click",
  );
  await outerTab.click();
  await page.waitForTimeout(250);
  await controlsPane.waitFor({ state: "visible", timeout: 5000 });
  assert.equal(
    await audioPlayerEl.getAttribute("data-playing"),
    "true",
    "Playback must survive restoring nested controls via active-tab click",
  );

  console.log("AUDIO_PLAYER_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("AUDIO_PLAYER_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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

  // ── 2. iPhone 15 profile: summon audio player -> rmix-bae mounts, play, 0px overflow ──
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
  await pPage.waitForSelector(".audio-player", { timeout: 10000 });
  await pPage.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });
  await pPage.waitForTimeout(450);

  const phoneLegacyChassis = await pPage
    .locator('.wheelz-wheel, .wheelz-ring, [data-testid="wheelz-view-toggle"]')
    .count();
  assert.equal(phoneLegacyChassis, 0, "Zero click-wheel DOM on phone");

  await pPage.locator('.audio-player button[aria-label="Play"]').tap();
  await pPage.waitForSelector('.audio-player button[aria-label="Pause"]', { timeout: 5000 });
  await pPage.waitForTimeout(400);

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-audio-player-${PORT}.png` });

  console.log("AUDIO_PLAYER_PHONE_OVERFLOW_PX:", overflow);
  console.log("AUDIO_PLAYER_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("AUDIO_PLAYER_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_AUDIO_PLAYER_RMIX_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
