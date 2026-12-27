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
  // ── 1. Desktop 1440x900: rmix-BAE component mount, multi-instance, OSC, pause-on-hide, unmount ──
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
  await page.waitForTimeout(600);

  // Open Exo-skeleton menu and add first rmix-bae panel
  await page.locator(".dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(250);
  await page.locator(".menu-panel button", { hasText: "rmix-bae" }).first().click();
  await page.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });
  await page.waitForTimeout(500);

  // Verify 35 floating tiles, WebGL canvas dimensions, and interactive ball + demo sine excitation
  const firstBraneDom = await page.evaluate(() => {
    const host = document.querySelector('.rmix-bae-host[data-panel-id="rmix-bae"]');
    const canvas = host?.querySelector(".brane-root canvas");
    const tiles = host?.querySelectorAll(".brane-controls .control-tile") ?? [];
    return {
      mounted: Boolean(host && canvas),
      canvasW: canvas instanceof HTMLCanvasElement ? canvas.width : 0,
      canvasH: canvas instanceof HTMLCanvasElement ? canvas.height : 0,
      tileCount: tiles.length,
    };
  });
  console.log("FIRST_BRANE_DOM:", firstBraneDom);
  assert.equal(firstBraneDom.mounted, true, "rmix-bae must mount .brane-root canvas");
  assert.ok(
    firstBraneDom.canvasW > 100 && firstBraneDom.canvasH > 100,
    "WebGL canvas must size to panel",
  );
  assert.equal(firstBraneDom.tileCount, 35, "Expected all 35 floating rmix-BAE control tiles");

  // Click Center Ball and Demo Sine tiles inside the first brane
  await page.evaluate(() => {
    const host = document.querySelector('.rmix-bae-host[data-panel-id="rmix-bae"]');
    host
      ?.querySelector(".brane-tile-place-center .param-visual > div")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    host
      ?.querySelector(".brane-tile-demo-sine .param-visual > div")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await page.waitForTimeout(350);

  // Spawn a SECOND independent rmix-bae panel instance in a sibling main-grid group via "+" picker
  const siblingGroup = page
    .locator('.dv-groupview:not(.exo-doc-edge):not(:has(.rmix-bae-host)):has(button:has-text("+"))')
    .first();
  await siblingGroup.locator('button:has-text("+")').first().click();
  await page.waitForSelector(".blank-panel", { state: "visible", timeout: 5000 });
  await page.locator(".blank-panel button", { hasText: "rmix-bae" }).first().click();
  await page.waitForFunction(
    () => document.querySelectorAll(".rmix-bae-host .brane-root").length === 2,
    { timeout: 10000 },
  );
  await page.waitForTimeout(450);

  const twoBranesInfo = await page.evaluate(() => {
    const hosts = Array.from(document.querySelectorAll(".rmix-bae-host"));
    return hosts
      .map((h) => ({
        panelId: h.getAttribute("data-panel-id"),
        hasCanvas: Boolean(h.querySelector(".brane-root canvas")),
        miniDots: h.querySelectorAll(".brane-tile-mini-membrane circle").length,
      }))
      .sort((a, b) => Number(b.panelId === "rmix-bae") - Number(a.panelId === "rmix-bae"));
  });
  console.log("TWO_BRANE_INSTANCES:", twoBranesInfo);
  assert.equal(twoBranesInfo.length, 2, "Expected 2 mounted rmix-bae instances");
  assert.equal(twoBranesInfo[0].panelId, "rmix-bae");
  assert.ok(twoBranesInfo[1].panelId?.startsWith("rmix-bae-"));
  assert.equal(twoBranesInfo[0].miniDots, 1, "First brane has 1 center ball");
  assert.equal(twoBranesInfo[1].miniDots, 0, "Second brane starts isolated with 0 balls");

  // When running against Vite dev server (/src/... modules available), verify OSCQuery /exo/describe,
  // per-panel OSC writes, /exoskeleton/piano/note-on shared AudioContext excitation, hidden-tab pause, and dispose!
  const hasViteDevModules = await page.evaluate(async () => {
    try {
      const res = await fetch("/src/osc/index.ts", { method: "HEAD" });
      return res.ok;
    } catch {
      return false;
    }
  });

  if (hasViteDevModules) {
    const secondId = twoBranesInfo[1].panelId;
    const oscAndLifecycle = await page.evaluate(async (cloneId) => {
      const osc = await import("/src/osc/index.ts");
      const described = await import("/src/osc/described.ts");
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");

      const allDesc = described.describeAll();
      const hasFirstDesc = Boolean(allDesc.CONTENTS?.["rmix-bae"]?.CONTENTS?.waveSpeed);
      const hasSecondDesc = Boolean(allDesc.CONTENTS?.[cloneId]?.CONTENTS?.synth?.CONTENTS?.cutoff);

      // Drive only the second brane's palette and center ball over OSC, then send a piano note-on!
      await osc.sendOsc(`/exo/panel/${cloneId}/palette`, [{ type: "string", value: "viridis" }]);
      await osc.sendOsc(`/exo/panel/${cloneId}/placeCenterBall`, []);

      const b1 = baeMod.getMountedBrane("rmix-bae");
      const b2 = baeMod.getMountedBrane(cloneId);
      const palette1 = b1?.get("palette");
      const palette2 = b2?.get("palette");

      // Send /exoskeleton/piano/note-on -> shared hostAudio oscillator excites b2's membrane!
      await osc.sendOsc("/exoskeleton/piano/note-on", [
        { type: "int", value: 60 },
        { type: "int", value: 120 },
      ]);
      for (let f = 0; f < 20; f++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      const heights2 = b2?.debug.physics.getHeightMap() ?? [];
      let maxWave2 = 0;
      for (let i = 0; i < heights2.length; i++) {
        const a = Math.abs(heights2[i]);
        if (a > maxWave2) maxWave2 = a;
      }
      await osc.sendOsc("/exoskeleton/piano/note-off", [{ type: "int", value: 60 }]);

      return {
        hasFirstDesc,
        hasSecondDesc,
        palette1,
        palette2,
        maxWave2,
        b1RunningWhenVisible: b1?.isRunning() ?? false,
      };
    }, secondId);
    console.log("DEV_OSC_AND_AUDIO_CHECK:", oscAndLifecycle);
    assert.equal(oscAndLifecycle.hasFirstDesc, true, "First brane published to /exo/describe");
    assert.equal(
      oscAndLifecycle.hasSecondDesc,
      true,
      "Second brane published nested synth/* to /exo/describe",
    );
    assert.equal(oscAndLifecycle.palette1, "spectrum", "First brane palette untouched");
    assert.equal(oscAndLifecycle.palette2, "viridis", "Second brane palette updated via OSC");
    assert.ok(
      oscAndLifecycle.maxWave2 > 0.01,
      `Expected /exoskeleton/piano/note-on over shared AudioContext to excite second brane, got ${oscAndLifecycle.maxWave2}`,
    );
    assert.equal(oscAndLifecycle.b1RunningWhenVisible, true);

    // Hide the second brane's tab by activating its sibling bundle tab ("berry-thief").
    // Mark the group first because Dockview unmounts hidden tab DOM (so :has(.rmix-bae-host) clears).
    await page.evaluate((cloneId) => {
      const host = document.querySelector(`.rmix-bae-host[data-panel-id="${cloneId}"]`);
      host?.closest(".dv-groupview")?.setAttribute("data-smoke-clone-group", "1");
    }, secondId);
    const cloneGroup = page.locator('.dv-groupview[data-smoke-clone-group="1"]');
    await cloneGroup.locator(".dv-tab", { hasText: "berry-thief" }).first().click();
    await page.waitForTimeout(250);

    const pausedWhileHidden = await page.evaluate(async (cloneId) => {
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");
      return baeMod.getMountedBrane(cloneId)?.isRunning();
    }, secondId);
    console.log("SECOND_BRANE_RUNNING_WHILE_HIDDEN:", pausedWhileHidden);
    assert.equal(pausedWhileHidden, false, "Hidden rmix-BAE tab must pause via setRunning(false)");

    // Switch back to rmix-BAE tab -> resumes running!
    await cloneGroup.locator(".dv-tab", { hasText: "rmix-BAE" }).first().click();
    await page.waitForTimeout(250);
    const resumedWhenVisible = await page.evaluate(async (cloneId) => {
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");
      return baeMod.getMountedBrane(cloneId)?.isRunning();
    }, secondId);
    assert.equal(resumedWhenVisible, true, "Re-activating rmix-BAE tab must resume frames");
  }

  await page.screenshot({ path: `${OUT}/desktop-rmix-bae-${PORT}.png` });

  // Wait for debounced save, reload page, and verify both rmix-bae panels and center ball persisted!
  await page.waitForTimeout(650);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(
    () => document.querySelectorAll(".rmix-bae-host .brane-root").length === 2,
    { timeout: 10000 },
  );
  await page.waitForTimeout(400);

  const persistedDots = await page.evaluate(() => {
    const first = document.querySelector('.rmix-bae-host[data-panel-id="rmix-bae"]');
    return first?.querySelectorAll(".brane-tile-mini-membrane circle").length ?? 0;
  });
  console.log("PERSISTED_FIRST_BRANE_BALLS_AFTER_RELOAD:", persistedDots);
  assert.equal(persistedDots, 1, "Placed center actuator ball must persist across reload");

  // Close the cloned second rmix-bae panel tab -> verifies clean WebGL dispose without harming first brane!
  const cloneGroupAfterReload = page
    .locator(".dv-groupview:not(.exo-doc-edge)")
    .filter({ has: page.locator(`.rmix-bae-host[data-panel-id="${twoBranesInfo[1].panelId}"]`) })
    .first();
  await cloneGroupAfterReload
    .locator(".dv-tab", { hasText: "rmix-BAE" })
    .locator(".dv-default-tab-action")
    .first()
    .click();
  await page.waitForFunction(
    () => document.querySelectorAll(".rmix-bae-host .brane-root").length === 1,
    { timeout: 8000 },
  );
  await page.waitForTimeout(250);

  if (hasViteDevModules) {
    const afterClose = await page.evaluate(async (cloneId) => {
      const described = await import("/src/osc/described.ts");
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");
      const allDesc = described.describeAll();
      return {
        mountedIds: baeMod.listMountedBraneIds(),
        cloneStillDescribed: Boolean(allDesc.CONTENTS?.[cloneId]),
        firstStillRunning: baeMod.getMountedBrane("rmix-bae")?.isRunning() ?? false,
      };
    }, twoBranesInfo[1].panelId);
    console.log("AFTER_SECOND_BRANE_UNMOUNT:", afterClose);
    assert.deepEqual(afterClose.mountedIds, ["rmix-bae"]);
    assert.equal(
      afterClose.cloneStillDescribed,
      false,
      "Unmounted brane must withdraw OSC description",
    );
    assert.equal(
      afterClose.firstStillRunning,
      true,
      "First brane stays alive after second disposes",
    );
  }

  console.log("RMIX_BAE_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("RMIX_BAE_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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

  // ── 2. iPhone 15 profile: summon rmix-bae, verify WebGL canvas, 0px overflow, 0 errors, 0 off-host ──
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
  await pPage.locator(".menu-panel button", { hasText: "rmix-bae" }).first().tap();
  await pPage.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });
  await pPage.waitForTimeout(500);

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-rmix-bae-${PORT}.png` });

  console.log("RMIX_BAE_PHONE_OVERFLOW_PX:", overflow);
  console.log("RMIX_BAE_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("RMIX_BAE_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_RMIX_BAE_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
