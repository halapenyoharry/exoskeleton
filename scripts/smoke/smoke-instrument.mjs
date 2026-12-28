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
  // ── 1. Desktop 1440x900: instrument + rmix-bae + scope, presets, trigger, OSC, nested tabs ──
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

  // Close initial grid panels so instrument, scope, and rmix-bae sit cleanly side-by-side
  while (
    (await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").count()) > 0
  ) {
    await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").first().click();
    await page.waitForTimeout(120);
  }

  // Open Exo-skeleton menu and summon instrument, scope, and rmix-bae
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });

  await page.locator(".menu-panel button", { hasText: "instrument" }).first().click();
  await page.waitForSelector(".instrument-root", { timeout: 10000 });

  await page.locator(".menu-panel button", { hasText: "scope" }).first().click();
  await page.waitForSelector(".scope-body", { timeout: 10000 });

  await page.locator(".menu-panel button", { hasText: "rmix-bae" }).first().click();
  await page.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });

  // Collapse left edge
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(450);

  // Ensure instrument tab is active on the left while rmix-bae sits on the right
  const instrumentTab = page
    .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="instrument"]')
    .first();
  const instLoc = page.locator(".instrument-root").first();
  if (
    (await instrumentTab.count()) > 0 &&
    ((await instLoc.count()) === 0 || !(await instLoc.isVisible()))
  ) {
    await instrumentTab.click();
    await page.waitForSelector(".instrument-root", { state: "visible", timeout: 5000 });
  }

  // Place center ball in rmix-bae so membrane responds to incoming hostAudio instrument audio
  await page.evaluate(() => {
    const host = document.querySelector('.rmix-bae-host[data-panel-id="rmix-bae"]');
    host
      ?.querySelector(".brane-tile-place-center .param-visual > div")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await page.waitForTimeout(250);

  // Verify Grand Piano loads cleanly
  await page.waitForFunction(
    () => {
      const txt = document.querySelector('[data-testid="instrument-status"]')?.textContent ?? "";
      return txt.includes("Grand Piano") && txt.includes("zones");
    },
    undefined,
    { timeout: 15000 },
  );
  const grandStatus = await page.locator('[data-testid="instrument-status"]').textContent();
  console.log("GRAND_PIANO_STATUS:", grandStatus);

  // Switch preset to Warm Electric Piano and verify it loads without error
  await page.locator('[data-testid="instrument-preset-select"]').selectOption("warm-ep");
  await page.waitForFunction(
    () => {
      const txt = document.querySelector('[data-testid="instrument-status"]')?.textContent ?? "";
      return txt.includes("Warm Electric Piano") && txt.includes("zones");
    },
    undefined,
    { timeout: 15000 },
  );
  assert.equal(
    await page.locator(".instrument-root").getAttribute("data-preset-id"),
    "warm-ep",
    "Preset attribute must reflect warm-ep",
  );

  // Verify descriptor-driven macros and nested Dockview tabs on instrument
  const instStructure = await page.evaluate(() => {
    const root = document.querySelector(".instrument-root");
    const pp = root?.closest(".pp-root");
    const macroInputs = Array.from(root?.querySelectorAll(".instrument-macro-slider") ?? []).map(
      (el) => el.getAttribute("data-macro"),
    );
    const innerTabs = Array.from(pp?.querySelectorAll(".dv-default-tab-content") ?? []).map((el) =>
      el.textContent?.trim(),
    );
    const presetOptions = Array.from(
      root?.querySelectorAll('[data-testid="instrument-preset-select"] option') ?? [],
    ).map((o) => o.textContent?.trim());
    return { macroInputs, innerTabs, presetOptions };
  });
  console.log("INSTRUMENT_STRUCTURE:", instStructure);
  assert.deepEqual(instStructure.macroInputs, [
    "attack",
    "release",
    "brightness",
    "detune",
    "space",
    "volume",
  ]);
  for (const tabLabel of ["view", "Tone & Envelope", "Space & Tuning", "Routing", "Panel"]) {
    assert.ok(
      instStructure.innerTabs.includes(tabLabel),
      `Expected nested Dockview tab "${tabLabel}", got ${JSON.stringify(instStructure.innerTabs)}`,
    );
  }
  assert.equal(
    instStructure.presetOptions.length,
    6,
    "Expected 5 SF2 presets + Loaded Audio Sample",
  );

  const hasViteDevModules = await page.evaluate(async () => {
    try {
      const res = await fetch("/src/osc/index.ts", { method: "HEAD" });
      return res.ok;
    } catch {
      return false;
    }
  });

  if (hasViteDevModules) {
    await page.evaluate(async () => {
      const audioMod = await import("/src/audio/host-audio.ts");
      const ctxAudio = audioMod.hostAudio.ensureContext();
      if (ctxAudio && ctxAudio.state === "suspended") {
        await ctxAudio.resume();
      }
      // Attach channel analyser before triggering so Chromium pulls samples immediately
      audioMod.hostAudio.getChannelAnalyser("main");
    });
  }

  // Click Trigger button and verify hostAudio bus energy + rmix-bae membrane excitation
  await page.locator('[data-testid="instrument-audition-btn"]').click();
  await page.waitForTimeout(450);

  const auditionVoices = Number(
    (await page.locator(".instrument-root").getAttribute("data-active-voices")) ?? "0",
  );
  assert.ok(auditionVoices >= 3, `Expected >= 3 audition chord voices, got ${auditionVoices}`);

  if (hasViteDevModules) {
    const triggerCheck = await page.evaluate(async () => {
      const audioMod = await import("/src/audio/host-audio.ts");
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");

      const analyser = audioMod.hostAudio.getChannelAnalyser("main");
      const buf = new Float32Array(2048);
      let busPeak = 0;
      if (analyser) {
        analyser.getFloatTimeDomainData(buf);
        for (let i = 0; i < buf.length; i++) {
          const a = Math.abs(buf[i]);
          if (a > busPeak) busPeak = a;
        }
      }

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

      return {
        synthCount: audioMod.hostAudio.synthCount(),
        consumerCount: audioMod.hostAudio.consumerCount(),
        busPeak,
        maxWave,
      };
    });
    console.log("INSTRUMENT_TRIGGER_AUDIO_AND_BRANE:", triggerCheck);
    assert.ok(triggerCheck.synthCount >= 1, "hostAudio.synthCount() must be >= 1");
    assert.ok(
      triggerCheck.busPeak > 0.002,
      `Expected non-zero hostAudio bus energy from instrument Trigger, got ${triggerCheck.busPeak}`,
    );
    assert.ok(
      triggerCheck.maxWave > 0.01,
      `Expected instrument Trigger to excite rmix-bae membrane (> 0.01), got maxWave=${triggerCheck.maxWave}`,
    );
  }

  await page.screenshot({ path: `${OUT}/desktop-instrument-${PORT}.png` });

  // Release Trigger via All off
  await page.locator('[data-testid="instrument-panic-btn"]').click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator(".instrument-root").getAttribute("data-active-voices"), "0");

  if (hasViteDevModules) {
    // Test /exoskeleton/player/voice continuous glide & /exo/panel/instrument/macro/brightness
    const oscGlide = await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      await osc.sendOsc("/exoskeleton/player/voice", [
        { type: "int", value: 1 },
        { type: "bool", value: true },
        { type: "float", value: 60.25 },
        { type: "float", value: 0.85 },
        { type: "float", value: 0.5 },
      ]);
      await new Promise((r) => setTimeout(r, 80));
      const voicesStart = Number(
        document.querySelector(".instrument-root")?.getAttribute("data-active-voices") ?? "0",
      );

      await osc.sendOsc("/exoskeleton/player/voice", [
        { type: "int", value: 1 },
        { type: "bool", value: true },
        { type: "float", value: 64.75 },
        { type: "float", value: 0.9 },
        { type: "float", value: 0.8 },
      ]);
      await new Promise((r) => setTimeout(r, 80));
      const voicesGlide = Number(
        document.querySelector(".instrument-root")?.getAttribute("data-active-voices") ?? "0",
      );

      await osc.sendOsc("/exo/panel/instrument/macro/brightness", [{ type: "float", value: 0.33 }]);
      await new Promise((r) => setTimeout(r, 80));
      const brightnessVal = Number(
        document.querySelector('.instrument-macro-slider[data-macro="brightness"]')?.value ?? "0",
      );

      await osc.sendOsc("/exoskeleton/player/voice", [
        { type: "int", value: 1 },
        { type: "bool", value: false },
        { type: "float", value: 64.75 },
        { type: "float", value: 0 },
        { type: "float", value: 0.8 },
      ]);

      // Trigger a piano note for scope log & live oscilloscope verification
      await osc.sendOsc("/exoskeleton/piano/note-on", [
        { type: "int", value: 62 },
        { type: "int", value: 118 },
      ]);
      await new Promise((r) => setTimeout(r, 120));
      return { voicesStart, voicesGlide, brightnessVal };
    });
    console.log("INSTRUMENT_OSC_GLIDE_AND_MACRO:", oscGlide);
    assert.equal(
      oscGlide.voicesStart,
      1,
      "Expected 1 voice on /exoskeleton/player/voice gate=true",
    );
    assert.equal(oscGlide.voicesGlide, 1, "Continuous glide must reuse active voice");
    assert.ok(
      Math.abs(oscGlide.brightnessVal - 0.33) < 0.02,
      `Expected brightness slider updated to 0.33 via OSC, got ${oscGlide.brightnessVal}`,
    );

    // Verify scope waveform + note log (click scope tab only if not already visible)
    const scopeLoc = page.locator(".scope-canvas").first();
    if ((await scopeLoc.count()) === 0 || !(await scopeLoc.isVisible())) {
      const scopeTab = page
        .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="scope"]')
        .first();
      await scopeTab.click();
      await page.waitForSelector(".scope-canvas", { state: "visible", timeout: 5000 });
    }
    await page.waitForTimeout(300);

    const scopeCheck = await page.evaluate(() => {
      const canvas = document.querySelector(".scope-canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return { ok: false, nonZeroGreen: 0, logRows: 0 };
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d || canvas.width === 0 || canvas.height === 0) {
        return { ok: false, nonZeroGreen: 0, logRows: 0 };
      }
      const data = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
      let nonZeroGreen = 0;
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
    console.log("INSTRUMENT_SCOPE_CHECK:", scopeCheck);
    assert.equal(scopeCheck.ok, true, "Scope canvas must render");
    assert.ok(
      scopeCheck.nonZeroGreen > 10,
      `Expected non-flat scope waveform from instrument, got nonZeroGreen=${scopeCheck.nonZeroGreen}`,
    );
    assert.ok(scopeCheck.logRows >= 1, "Scope must log /exoskeleton/piano/note-on");

    await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      await osc.sendOsc("/exoskeleton/piano/note-off", [{ type: "int", value: 62 }]);
    });

    // Return to instrument tab only if it is not already active in its group
    if ((await instLoc.count()) === 0 || !(await instLoc.isVisible())) {
      await instrumentTab.click();
      await page.waitForSelector(".instrument-root", { state: "visible", timeout: 5000 });
    }
  }

  // Test active-tab click hides & restores nested Dockview panes
  const instPp = page.locator(".pp-root", { has: page.locator(".instrument-root") }).first();
  const tonePane = instPp.locator('.pp-pane[data-controls-tab="tone"]');
  await tonePane.waitFor({ state: "visible", timeout: 5000 });

  await instrumentTab.click();
  await page.waitForTimeout(250);
  assert.equal(
    await tonePane.count(),
    0,
    "Active-tab click must hide nested instrument control panes",
  );

  await instrumentTab.click();
  await page.waitForTimeout(250);
  await tonePane.waitFor({ state: "visible", timeout: 5000 });

  // Wait for debounced save, reload, and verify preset persisted
  await page.waitForTimeout(650);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".instrument-root", { timeout: 10000 });
  assert.equal(
    await page.locator(".instrument-root").getAttribute("data-preset-id"),
    "warm-ep",
    "Selected instrument preset must persist across reload",
  );

  // Regression: drop a valid .wav sample, hold Trigger chord, then hide & restore
  // nested Dockview controls via active outer tab click — sample buffer, mode,
  // status, and active held voices must survive PanelPanes remounts intact.
  await page.evaluate(() => {
    const sampleRate = 22050;
    const numSamples = 11025; // 0.5s mono PCM
    const dataSize = numSamples * 2;
    const buf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buf);
    const writeAscii = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeAscii(0, "RIFF");
    view.setUint32(4, 36 + dataSize, true);
    writeAscii(8, "WAVE");
    writeAscii(12, "fmt ");
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeAscii(36, "data");
    view.setUint32(40, dataSize, true);
    for (let i = 0; i < numSamples; i++) {
      const s = Math.sin((2 * Math.PI * 440 * i) / sampleRate);
      view.setInt16(44 + i * 2, Math.round(s * 16000), true);
    }

    const file = new File([buf], "test-tone.wav", { type: "audio/wav" });
    const dt = new DataTransfer();
    dt.items.add(file);
    const root = document.querySelector(".instrument-root");
    root?.dispatchEvent(
      new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }),
    );
    root?.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }),
    );
  });

  await page.waitForFunction(
    () => {
      const root = document.querySelector(".instrument-root");
      const status = document.querySelector('[data-testid="instrument-status"]')?.textContent ?? "";
      return (
        root?.getAttribute("data-mode") === "sample" && status.includes("Sample: test-tone.wav")
      );
    },
    undefined,
    { timeout: 10000 },
  );

  // Enable sustain loop and hold Trigger chord
  await page.locator('[data-testid="instrument-loop-toggle"]').check();
  await page.locator('[data-testid="instrument-audition-btn"]').click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator(".instrument-root").getAttribute("data-active-voices"), "3");
  assert.equal(
    (await page.locator('[data-testid="instrument-audition-btn"]').textContent())?.trim(),
    "Stop",
  );

  const outerTabAfterReload = page
    .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="instrument"]')
    .first();
  const ppAfterReload = page.locator(".pp-root", { has: page.locator(".instrument-root") }).first();
  const tonePaneAfterReload = ppAfterReload.locator('.pp-pane[data-controls-tab="tone"]');
  await tonePaneAfterReload.waitFor({ state: "visible", timeout: 5000 });

  // Hide nested controls via active outer tab click -> sample & held voices must survive
  await outerTabAfterReload.click();
  await page.waitForTimeout(250);
  assert.equal(await tonePaneAfterReload.count(), 0);
  assert.equal(await page.locator(".instrument-root").getAttribute("data-mode"), "sample");
  assert.ok(
    (await page.locator('[data-testid="instrument-status"]').textContent())?.includes(
      "Sample: test-tone.wav",
    ),
    "Dropped sample status must survive hiding controls",
  );
  assert.equal(
    await page.locator(".instrument-root").getAttribute("data-active-voices"),
    "3",
    "Held Trigger voices must survive hiding controls",
  );
  assert.equal(
    (await page.locator('[data-testid="instrument-audition-btn"]').textContent())?.trim(),
    "Stop",
  );

  // Restore nested controls via active outer tab click -> sample & held voices must still survive
  await outerTabAfterReload.click();
  await page.waitForTimeout(250);
  await tonePaneAfterReload.waitFor({ state: "visible", timeout: 5000 });
  assert.equal(await page.locator(".instrument-root").getAttribute("data-mode"), "sample");
  assert.ok(
    (await page.locator('[data-testid="instrument-status"]').textContent())?.includes(
      "Sample: test-tone.wav",
    ),
    "Dropped sample status must survive restoring controls",
  );
  assert.equal(
    await page.locator(".instrument-root").getAttribute("data-active-voices"),
    "3",
    "Held Trigger voices must survive restoring controls",
  );
  assert.equal(
    (await page.locator('[data-testid="instrument-audition-btn"]').textContent())?.trim(),
    "Stop",
  );

  // All off silences held voices immediately
  await page.locator('[data-testid="instrument-panic-btn"]').click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".instrument-root").getAttribute("data-active-voices"), "0");
  assert.equal(
    (await page.locator('[data-testid="instrument-audition-btn"]').textContent())?.trim(),
    "Trigger",
  );

  console.log("INSTRUMENT_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("INSTRUMENT_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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

  // ── 2. iPhone 15 profile: tap instrument, tap Trigger, verify 0px overflow ──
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
  await pPage.locator(".menu-panel button", { hasText: "instrument" }).first().tap();
  await pPage.waitForSelector(".instrument-root", { timeout: 10000 });
  await pPage.waitForFunction(
    () => {
      const txt = document.querySelector('[data-testid="instrument-status"]')?.textContent ?? "";
      return txt.includes("Grand Piano");
    },
    undefined,
    { timeout: 15000 },
  );

  await pPage.locator('[data-testid="instrument-audition-btn"]').tap();
  await pPage.waitForTimeout(250);
  const phoneVoices = Number(
    (await pPage.locator(".instrument-root").getAttribute("data-active-voices")) ?? "0",
  );
  assert.ok(
    phoneVoices >= 3,
    `Expected >= 3 active voices after phone Trigger tap, got ${phoneVoices}`,
  );

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-instrument-${PORT}.png` });

  console.log("INSTRUMENT_PHONE_OVERFLOW_PX:", overflow);
  console.log("INSTRUMENT_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("INSTRUMENT_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_INSTRUMENT_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
