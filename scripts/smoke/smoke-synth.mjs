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
  // ── 1. Desktop 1440x900: synth + scope + rmix-bae, presets, R3 panels, OSC, audio energy ──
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

  // Close initial grid panels so synth, scope, and rmix-bae sit cleanly side-by-side
  while (
    (await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").count()) > 0
  ) {
    await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").first().click();
    await page.waitForTimeout(120);
  }

  // Collapse left edge so synth + scope + rmix-bae have ample room
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });

  // Summon synth, then scope, then rmix-bae
  await page.locator(".menu-panel button", { hasText: "synth" }).first().click();
  await page.waitForSelector(".synth-root", { timeout: 10000 });

  await page.locator(".menu-panel button", { hasText: "scope" }).first().click();
  await page.waitForSelector(".scope-body", { timeout: 10000 });

  await page.locator(".menu-panel button", { hasText: "rmix-bae" }).first().click();
  await page.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });

  // Collapse left edge
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(450);

  // Move scope and rmix-bae into separate right splits if they stacked into tabs so all 3 are visible
  const hasViteDevModules = await page.evaluate(async () => {
    try {
      const res = await fetch("/src/osc/index.ts", { method: "HEAD" });
      return res.ok;
    } catch {
      return false;
    }
  });

  // Ensure synth, scope, and rmix-bae are all visible simultaneously on screen
  const synthTab = page
    .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="synth"]')
    .first();
  const synthLoc = page.locator(".synth-root").first();
  if (
    (await synthTab.count()) > 0 &&
    ((await synthLoc.count()) === 0 || !(await synthLoc.isVisible()))
  ) {
    await synthTab.click();
    await page.waitForSelector(".synth-root", { state: "visible", timeout: 5000 });
  }

  // Place center ball in rmix-bae so membrane responds to incoming hostAudio synth signal
  await page.evaluate(() => {
    const host = document.querySelector('.rmix-bae-host[data-panel-id="rmix-bae"]');
    host
      ?.querySelector(".brane-tile-place-center .param-visual > div")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await page.waitForTimeout(250);

  // Verify up-front macros and R3 control panels on synth
  const synthStructure = await page.evaluate(() => {
    const root = document.querySelector(".synth-root");
    const pp = root?.closest(".pp-root");
    const macroInputs = Array.from(root?.querySelectorAll(".synth-macro-slider") ?? []).map((el) =>
      el.getAttribute("data-macro"),
    );
    const innerTabs = Array.from(pp?.querySelectorAll(".dv-default-tab-content") ?? []).map((el) =>
      el.textContent?.trim(),
    );
    const presetOptions = Array.from(
      root?.querySelectorAll('[data-testid="synth-preset-select"] option') ?? [],
    ).map((o) => o.textContent?.trim());
    return { macroInputs, innerTabs, presetOptions };
  });
  console.log("SYNTH_STRUCTURE:", synthStructure);
  assert.deepEqual(synthStructure.macroInputs, [
    "tone",
    "brightness",
    "motion",
    "space",
    "drive",
    "volume",
  ]);
  for (const tabLabel of ["view", "Oscillators", "Filter & Env", "Mod & FX", "Panel"]) {
    assert.ok(
      synthStructure.innerTabs.includes(tabLabel),
      `Expected R3 tab "${tabLabel}", got ${JSON.stringify(synthStructure.innerTabs)}`,
    );
  }
  assert.equal(synthStructure.presetOptions.length, 6, "Expected 6 factory presets");

  // Switch preset to Acid Bass and verify deeper R3 Filter & Env values update
  await page.locator('[data-testid="synth-preset-select"]').selectOption("acid-bass");
  await page.waitForTimeout(200);
  const presetAfterSelect = await page.locator(".synth-root").getAttribute("data-preset-id");
  assert.equal(presetAfterSelect, "acid-bass");

  // Switch to Filter & Env tab in synth's nested Dockview to verify R3 panel shows Acid Bass cutoff
  const synthPp = page.locator(".pp-root", { has: page.locator(".synth-root") }).first();
  await synthPp.locator('.dv-tab[data-tab-panel-id="filter"]').first().click();
  await page.waitForTimeout(150);
  const cutoffVal = await synthPp
    .locator('[data-controls-tab="filter"] input[aria-label="cutoff"]')
    .inputValue();
  console.log("ACID_BASS_CUTOFF_DIAL:", cutoffVal);
  assert.equal(
    Number(cutoffVal),
    320,
    "Acid Bass preset must sync cutoff=320 to Filter & Env panel",
  );

  if (hasViteDevModules) {
    // Verify /exo/describe publishes both macro controls and deeper R3 panel params
    const described = await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      return await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 1500);
        const off = osc.subscribeOsc("/exo/description", (_addr, args) => {
          clearTimeout(timer);
          off();
          const raw = args[0]?.type === "string" ? args[0].value : "";
          resolve(raw ? JSON.parse(raw) : null);
        });
        osc.sendOsc("/exo/describe", []);
      });
    });
    const synthDesc = described?.CONTENTS?.synth;
    console.log("SYNTH_OSC_DESCRIBE_KEYS:", Object.keys(synthDesc?.CONTENTS ?? {}));
    assert.ok(
      synthDesc?.CONTENTS?.macro?.CONTENTS?.brightness,
      "Expected macro/brightness in /exo/describe",
    );
    assert.ok(synthDesc?.CONTENTS?.preset, "Expected preset in /exo/describe");
    assert.ok(synthDesc?.CONTENTS?.["all-notes-off"], "Expected all-notes-off in /exo/describe");
    assert.ok(synthDesc?.CONTENTS?.morph, "Expected R3 param morph in /exo/describe");
    assert.ok(synthDesc?.CONTENTS?.cutoff, "Expected R3 param cutoff in /exo/describe");
    assert.ok(synthDesc?.CONTENTS?.lfoRate, "Expected R3 param lfoRate in /exo/describe");

    // Ensure scope tab is active or keep scope visible alongside synth/rmix-bae
    const audioTest = await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      const audioMod = await import("/src/audio/host-audio.ts");
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");

      const ctx = audioMod.hostAudio.ensureContext();
      if (ctx && ctx.state === "suspended") {
        await ctx.resume();
      }
      const analyser = audioMod.hostAudio.getChannelAnalyser("main");

      // Send piano note-on and continuous player voice into synth
      await osc.sendOsc("/exoskeleton/piano/note-on", [
        { type: "int", value: 48 },
        { type: "int", value: 120 },
      ]);
      await osc.sendOsc("/exo/panel/synth/voice", [
        { type: "int", value: 1 },
        { type: "bool", value: true },
        { type: "float", value: 60.5 },
        { type: "float", value: 0.9 },
        { type: "float", value: 0.75 },
      ]);

      for (let f = 0; f < 25; f++) {
        await new Promise((r) => requestAnimationFrame(r));
      }

      const buf = new Float32Array(2048);
      let busPeak = 0;
      if (analyser) {
        analyser.getFloatTimeDomainData(buf);
        for (let i = 0; i < buf.length; i++) {
          const a = Math.abs(buf[i]);
          if (a > busPeak) busPeak = a;
        }
      }

      const braneId = baeMod.listMountedBraneIds()[0];
      const brane = braneId ? baeMod.getMountedBrane(braneId) : undefined;
      const heights = brane?.debug.physics.getHeightMap() ?? [];
      let maxWave = 0;
      for (let i = 0; i < heights.length; i++) {
        const a = Math.abs(heights[i]);
        if (a > maxWave) maxWave = a;
      }

      const activeVoicesDuringNote = Number(
        document.querySelector(".synth-root")?.getAttribute("data-active-voices") ?? "0",
      );

      return {
        synthCount: audioMod.hostAudio.synthCount(),
        consumerCount: audioMod.hostAudio.consumerCount(),
        busPeak,
        maxWave,
        activeVoicesDuringNote,
      };
    });
    console.log("SYNTH_AUDIO_AND_BRANE:", audioTest);
    assert.ok(audioTest.synthCount >= 1, "hostAudio.synthCount() must be >= 1");
    assert.ok(audioTest.activeVoicesDuringNote >= 2, "Expected >= 2 active voices on synth");
    assert.ok(
      audioTest.busPeak > 0.002,
      `Expected non-zero hostAudio analyser peak from synth, got ${audioTest.busPeak}`,
    );
    assert.ok(
      audioTest.maxWave > 0.005,
      `Expected synth output to excite rmix-bae membrane, got maxWave=${audioTest.maxWave}`,
    );
  }

  // Activate scope tab briefly to capture non-flat oscilloscope waveform from hostAudio
  const scopeTab = page
    .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="scope"]')
    .first();
  await scopeTab.click();
  await page.waitForSelector(".scope-canvas", { timeout: 5000 });
  await page.waitForTimeout(250);

  const scopeCanvasCheck = await page.evaluate(() => {
    const canvas = document.querySelector(".scope-canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return { ok: false, nonBgPixels: 0, logRows: 0 };
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d || canvas.width === 0 || canvas.height === 0) {
      return { ok: false, nonBgPixels: 0, logRows: 0 };
    }
    const data = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
    let nonZeroGreen = 0;
    // Count green waveform pixels away from the horizontal midline (y != h/2 +/- 2)
    const midY = Math.floor(canvas.height / 2);
    for (let y = 0; y < canvas.height; y++) {
      if (Math.abs(y - midY) <= 3) continue;
      for (let x = 0; x < canvas.width; x++) {
        const idx = (y * canvas.width + x) * 4;
        if (data[idx + 1] > 100 && data[idx + 3] > 100) {
          nonZeroGreen += 1;
        }
      }
    }
    const logRows = document.querySelectorAll(".scope-log__row").length;
    return { ok: true, nonZeroGreen, logRows };
  });
  console.log("SCOPE_WAVEFORM_CHECK:", scopeCanvasCheck);
  assert.equal(scopeCanvasCheck.ok, true, "Scope canvas must render");
  if (hasViteDevModules) {
    assert.ok(
      scopeCanvasCheck.nonZeroGreen > 10,
      `Expected non-flat scope waveform from synth on hostAudio, got nonZeroGreen=${scopeCanvasCheck.nonZeroGreen}`,
    );
    assert.ok(
      scopeCanvasCheck.logRows >= 1,
      "Scope note log must still log /exoskeleton/piano/note-on",
    );
  }

  // Return to synth tab, verify audition trigger & panic stop, take screenshot
  await synthTab.click();
  await page.waitForSelector(".synth-root", { state: "visible", timeout: 5000 });
  if (hasViteDevModules) {
    await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      await osc.sendOsc("/exo/panel/synth/all-notes-off", []);
    });
    await page.waitForTimeout(150);
  }
  await page.locator('[data-testid="synth-audition-btn"]').click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/desktop-synth-${PORT}.png` });

  // Wait for debounced save, reload, and verify preset persisted
  await page.waitForTimeout(650);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".synth-root", { timeout: 10000 });
  const persistedPreset = await page.locator(".synth-root").getAttribute("data-preset-id");
  assert.equal(persistedPreset, "acid-bass", "Selected synth preset must persist across reload");

  console.log("SYNTH_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("SYNTH_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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

  // ── 2. iPhone 15 profile: summon synth, trigger audition, verify 0px overflow ──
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
  await pPage.locator(".menu-panel button", { hasText: "synth" }).first().tap();
  await pPage.waitForSelector(".synth-root", { timeout: 10000 });
  await pPage.waitForTimeout(350);

  await pPage.locator('[data-testid="synth-audition-btn"]').tap();
  await pPage.waitForTimeout(200);

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-synth-${PORT}.png` });

  console.log("SYNTH_PHONE_OVERFLOW_PX:", overflow);
  console.log("SYNTH_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("SYNTH_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_SYNTH_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
