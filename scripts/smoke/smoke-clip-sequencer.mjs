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

async function activateTabIfNeeded(page, panelId, selectorToWait) {
  const loc = page.locator(selectorToWait).first();
  if ((await loc.count()) > 0 && (await loc.isVisible())) return;
  const tab = page
    .locator(`.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="${panelId}"]`)
    .first();
  if ((await tab.count()) > 0) {
    await tab.click();
    await page.waitForSelector(selectorToWait, { state: "visible", timeout: 5000 });
  }
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  ignoreDefaultArgs: ["--use-angle"],
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});

try {
  // ── 1. Desktop 1440x900: clip-sequencer + tempo-clock + synth ──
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
  await page.waitForTimeout(450);

  // Close initial grid panels so clip-sequencer + companions open cleanly
  while (
    (await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").count()) > 0
  ) {
    await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").first().click();
    await page.waitForTimeout(100);
  }

  // Open menu and summon clip-sequencer (automatically brings tempo-clock + synth companions)
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });
  await page.locator(".menu-panel button", { hasText: "clip-sequencer" }).first().click();
  await page.waitForSelector(".clip-seq-root", { timeout: 10000 });

  // Collapse left edge
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(350);

  // Verify companions tempo-clock and synth exist as tabs in the workspace
  for (const companionId of ["tempo-clock", "synth"]) {
    const count = await page
      .locator(`.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="${companionId}"]`)
      .count();
    assert.ok(count > 0, `Expected companion tab "${companionId}" alongside clip-sequencer`);
  }

  // Verify row 4 "Instrument Keys" exists and routes to "instrument"
  const row4Title = await page
    .locator('[data-testid="track-row-4"] .clip-seq-track-title')
    .textContent();
  assert.equal(row4Title?.trim(), "Instrument Keys", "Expected track row 4 to be Instrument Keys");
  assert.equal(
    await page.locator('[data-testid="track-dest-4"]').inputValue(),
    "instrument",
    "Expected track 4 default destination to be instrument",
  );

  // Open instrument panel from Exo-skeleton menu and verify panel:instrument appears in track-dest-0
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });
  await page.locator(".menu-panel button", { hasText: "instrument" }).first().click();
  await page.waitForTimeout(250);
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(200);

  // Ensure synth and instrument panels are mounted once (lazy tabs mount on first activation)
  await activateTabIfNeeded(page, "synth", ".synth-root");
  await activateTabIfNeeded(page, "instrument", ".instrument-root");
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");

  const dest0Values = await page
    .locator('[data-testid="track-dest-0"] option')
    .evaluateAll((opts) => opts.map((o) => o.value));
  console.log("CLIP_SEQ_DEST0_OPTIONS:", dest0Values);
  assert.ok(
    dest0Values.includes("panel:instrument"),
    `Expected panel:instrument in track-dest-0 after opening instrument, got ${JSON.stringify(dest0Values)}`,
  );

  // Verify R3 Sequencer control panel exists
  const seqTabs = await page.evaluate(() => {
    const pp = document.querySelector(".clip-seq-root")?.closest(".pp-root");
    return Array.from(pp?.querySelectorAll(".dv-default-tab-content") ?? []).map((el) =>
      el.textContent?.trim(),
    );
  });
  console.log("CLIP_SEQ_R3_TABS:", seqTabs);
  assert.ok(seqTabs.includes("view"), "Expected view R3 tab");
  assert.ok(seqTabs.includes("Sequencer"), "Expected Sequencer R3 tab");
  assert.ok(seqTabs.includes("Panel"), "Expected Panel R3 tab");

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
      const osc = await import("/src/osc/index.ts");
      const audio = await import("/src/audio/host-audio.ts");
      const ctxAudio = audio.hostAudio.ensureContext();
      if (ctxAudio && ctxAudio.state === "suspended") await ctxAudio.resume();
      window.__clipOscEvents = [];
      window.__clipOscUnsub = [
        osc.subscribeOsc("/exoskeleton/piano/note-on", (address, args) => {
          window.__clipOscEvents.push({ address, args: args.map((a) => a.value) });
        }),
        osc.subscribeOsc("/exoskeleton/piano/note-off", (address, args) => {
          window.__clipOscEvents.push({ address, args: args.map((a) => a.value) });
        }),
        osc.subscribeOsc("/exo/panel/instrument/note-on", (address, args) => {
          window.__clipOscEvents.push({ address, args: args.map((a) => a.value) });
        }),
        osc.subscribeOsc("/exo/panel/instrument/note-off", (address, args) => {
          window.__clipOscEvents.push({ address, args: args.map((a) => a.value) });
        }),
      ];
    });
  }

  // 1) Toggle clip cell while clock is stopped -> verify queued state & status text
  await page.locator('[data-testid="clip-cell-0-0"] .clip-seq-cell-main').click();
  await page.waitForTimeout(80);
  assert.equal(
    await page.locator('[data-testid="clip-cell-0-0"]').getAttribute("data-state"),
    "queued",
    "Toggled cell must show queued while clock is stopped",
  );
  const queuedStatus = await page.locator('[data-testid="clip-clock-status"]').textContent();
  assert.equal(
    queuedStatus?.trim(),
    "queued · start tempo",
    `Expected "queued · start tempo", got "${queuedStatus}"`,
  );

  // 2) Verify "instrument" track isolation when only track 4 plays
  await page.locator('[data-testid="clip-stop-all"]').click();
  await page.locator('[data-testid="clip-cell-4-1"] .clip-seq-cell-main').click();
  await activateTabIfNeeded(page, "tempo-clock", ".tempo-clock-body");
  await page.locator(".tempo-clock-play").click();
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");

  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="clip-cell-4-1"]')?.getAttribute("data-state") ===
        "playing" &&
      document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "true",
    { timeout: 3000 },
  );
  await page.waitForTimeout(260);

  if (hasViteDevModules) {
    const isoEvents = await page.evaluate(() => window.__clipOscEvents.slice());
    const instOnlyOn = isoEvents.filter(
      (e) => e.address === "/exo/panel/instrument/note-on",
    ).length;
    const pianoDuringIso = isoEvents.filter(
      (e) => e.address === "/exoskeleton/piano/note-on",
    ).length;
    console.log("CLIP_SEQ_INSTRUMENT_ISOLATION:", { instOnlyOn, pianoDuringIso });
    assert.ok(instOnlyOn >= 1, `Expected instrument note-on triggers, got ${instOnlyOn}`);
    assert.equal(
      pianoDuringIso,
      0,
      `Instrument track must NOT trigger synth (/exoskeleton/piano/note-on), got ${pianoDuringIso}`,
    );
  }

  // Stop tempo-clock cleanly before full scene launch check
  await activateTabIfNeeded(page, "tempo-clock", ".tempo-clock-body");
  await page.locator(".tempo-clock-play").click();
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");
  await page.waitForFunction(
    () =>
      document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "false" &&
      document.querySelector(".clip-seq-root")?.getAttribute("data-active-voices") === "0",
    { timeout: 2500 },
  );
  await page.locator('[data-testid="clip-stop-all"]').click();

  // 3) Scene launch -> queues every non-empty clip in scene 1 ("Groove", rows 0..4)
  await page.locator('[data-testid="scene-launch-1"]').click();
  await page.waitForTimeout(80);
  for (let row = 0; row < 5; row++) {
    assert.equal(
      await page.locator(`[data-testid="clip-cell-${row}-1"]`).getAttribute("data-state"),
      "queued",
      `Scene launch must queue non-empty track ${row} in scene 1`,
    );
  }
  assert.equal(
    await page.locator('[data-testid="clip-cell-0-0"]').getAttribute("data-state"),
    "idle",
    "Scene launch keeps at most one queued/playing clip per row",
  );

  // 4) Start tempo-clock -> queued clips transition to playing and trigger BOTH synth and instrument independently
  await activateTabIfNeeded(page, "tempo-clock", ".tempo-clock-body");
  await page.locator(".tempo-clock-play").click();
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");

  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="clip-cell-0-1"]')?.getAttribute("data-state") ===
        "playing" &&
      document.querySelector('[data-testid="clip-cell-4-1"]')?.getAttribute("data-state") ===
        "playing" &&
      document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "true",
    { timeout: 3000 },
  );
  // Allow a couple more 16th-note steps so gated note-on / note-off cycle fires
  await page.waitForTimeout(350);

  if (hasViteDevModules) {
    const events = await page.evaluate(() => window.__clipOscEvents.slice());
    const synthOns = events.filter((e) => e.address === "/exoskeleton/piano/note-on").length;
    const instOns = events.filter((e) => e.address === "/exo/panel/instrument/note-on").length;
    console.log("CLIP_SEQ_SCENE_TRIGGERS:", { synthOns, instOns });
    assert.ok(synthOns >= 2, `Expected triggered synth/OSC notes, got ${synthOns}`);
    assert.ok(instOns >= 2, `Expected triggered instrument notes, got ${instOns}`);
  }

  // Capture desktop screenshot while playing
  await page.screenshot({ path: `${OUT}/desktop-clip-sequencer-${PORT}.png` });

  // 5) Stop tempo-clock -> watchdog marks clock stopped and releases active notes cleanly
  await activateTabIfNeeded(page, "tempo-clock", ".tempo-clock-body");
  await page.locator(".tempo-clock-play").click();
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");

  await page.waitForFunction(
    () =>
      document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "false" &&
      document.querySelector(".clip-seq-root")?.getAttribute("data-active-voices") === "0",
    { timeout: 2500 },
  );

  if (hasViteDevModules) {
    const counts = await page.evaluate(() => {
      const evs = window.__clipOscEvents.slice();
      const pianoOn = evs.filter((e) => e.address === "/exoskeleton/piano/note-on").length;
      const pianoOff = evs.filter((e) => e.address === "/exoskeleton/piano/note-off").length;
      const instOn = evs.filter((e) => e.address === "/exo/panel/instrument/note-on").length;
      const instOff = evs.filter((e) => e.address === "/exo/panel/instrument/note-off").length;
      return { pianoOn, pianoOff, instOn, instOff };
    });
    console.log("CLIP_SEQ_ON_OFF_AFTER_STOP:", counts);
    assert.equal(
      counts.pianoOn,
      counts.pianoOff,
      "Every triggered piano/synth note-on must release with a matching note-off after clock stop",
    );
    assert.equal(
      counts.instOn,
      counts.instOff,
      "Every triggered instrument note-on must release with a matching note-off after clock stop",
    );
  }

  // 6) Live Record: stopped step-input advance + Undo take + Clear clip
  await page.locator('[data-testid="clip-stop-all"]').click();
  await page.locator('[data-testid="clip-edit-4-3"]').click();
  await page.waitForTimeout(80);
  await page.locator('[data-testid="clip-clear-btn"]').click();
  await page.waitForTimeout(80);

  const clearedOnCount = await page.locator('[data-testid="step-strip"] [data-on="true"]').count();
  assert.equal(clearedOnCount, 0, "Clear clip button must clear all steps in the selected clip");

  // Arm Record while stopped -> step-input advances selectedStepIdx on each note
  assert.equal(await page.locator('[data-testid="clip-undo-take"]').isDisabled(), true);
  await page.locator('[data-testid="clip-record-toggle"]').click();
  assert.equal(await page.locator(".clip-seq-root").getAttribute("data-record-armed"), "true");
  assert.equal(
    await page.locator('[data-testid="clip-record-toggle"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(await page.locator('[data-testid="clip-undo-take"]').isDisabled(), false);

  // Regression: toggling the nested Dockview Sequencer pane via active outer tab click
  // triggers a PanelPanes fromJSON remount, which must preserve Record armed & Undo take enabled.
  const clipOuterTab = page
    .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="clip-sequencer"]')
    .first();
  const sequencerInnerTab = page
    .locator(".clip-seq-root")
    .locator('xpath=ancestor::*[contains(@class, "pp-root")][1]')
    .locator('.dv-tab[data-tab-panel-id="transport"]');
  assert.equal(await sequencerInnerTab.count(), 1, "Expected nested Sequencer pane before toggle");

  await clipOuterTab.click();
  await page.waitForTimeout(250);
  assert.equal(
    await sequencerInnerTab.count(),
    0,
    "Active outer tab click must hide nested Sequencer pane",
  );
  assert.equal(
    await page.locator('[data-testid="clip-record-toggle"]').getAttribute("aria-pressed"),
    "true",
    "Record armed state must survive hiding nested Sequencer pane",
  );
  assert.equal(
    await page.locator('[data-testid="clip-undo-take"]').isDisabled(),
    false,
    "Undo take enabled state must survive hiding nested Sequencer pane",
  );

  await clipOuterTab.click();
  await page.waitForTimeout(250);
  assert.equal(
    await sequencerInnerTab.count(),
    1,
    "Second active outer tab click must restore nested Sequencer pane",
  );
  assert.equal(
    await page.locator('[data-testid="clip-record-toggle"]').getAttribute("aria-pressed"),
    "true",
    "Record armed state must survive restoring nested Sequencer pane",
  );
  assert.equal(
    await page.locator('[data-testid="clip-undo-take"]').isDisabled(),
    false,
    "Undo take enabled state must survive restoring nested Sequencer pane",
  );

  await page.locator(".clip-seq-root").focus();
  await page.keyboard.press("a"); // C4 at step 0 -> advances cursor to #2
  await page.waitForTimeout(60);
  assert.equal(
    await page.locator('[data-testid="step-btn-0"]').getAttribute("data-on"),
    "true",
    "Stopped QWERTY step-input must write step 0",
  );
  const labelAfterFirst = await page.locator('[data-testid="step-pitch-label"]').textContent();
  assert.ok(
    labelAfterFirst?.startsWith("#2:"),
    `Expected cursor to advance to #2 after step 0 input, got "${labelAfterFirst}"`,
  );

  await page.keyboard.press("d"); // E4 at step 1 -> advances cursor to #3
  await page.waitForTimeout(60);
  assert.equal(
    await page.locator('[data-testid="step-btn-1"]').getAttribute("data-on"),
    "true",
    "Stopped QWERTY step-input must write step 1",
  );
  const labelAfterSecond = await page.locator('[data-testid="step-pitch-label"]').textContent();
  assert.ok(
    labelAfterSecond?.startsWith("#3:"),
    `Expected cursor to advance to #3 after step 1 input, got "${labelAfterSecond}"`,
  );

  // Undo take restores the cleared clip and disarms Record
  await page.locator('[data-testid="clip-undo-take"]').click();
  await page.waitForTimeout(80);
  assert.equal(
    await page.locator('[data-testid="step-strip"] [data-on="true"]').count(),
    0,
    "Undo take must restore clip steps to pre-arm snapshot",
  );
  assert.equal(await page.locator(".clip-seq-root").getAttribute("data-record-armed"), "false");
  assert.equal(await page.locator('[data-testid="clip-undo-take"]').isDisabled(), true);

  // 7) Live Record while clock is running (playingScene === null fallback + player/voice rising-edge glide)
  let recordedIndices = [];
  if (hasViteDevModules) {
    await activateTabIfNeeded(page, "tempo-clock", ".tempo-clock-body");
    await page.locator(".tempo-clock-play").click();
    await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");

    await page.waitForFunction(
      () => document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "true",
      { timeout: 3000 },
    );
    await page.waitForTimeout(260);

    // Track 4 has playingScene === null (all clips stopped), testing global tickCount fallback
    await page.locator('[data-testid="clip-record-toggle"]').click();
    assert.equal(await page.locator(".clip-seq-root").getAttribute("data-record-armed"), "true");

    // Continuous gate=true glide across pitches must write ONLY 1 step (rising edge only)
    await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      await osc.sendOsc("/exoskeleton/player/voice", [
        { type: "int", value: 0 },
        { type: "bool", value: true },
        { type: "float", value: 64.2 },
        { type: "float", value: 0.85 },
        { type: "float", value: 0.5 },
      ]);
    });
    await page.waitForTimeout(45);
    await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      await osc.sendOsc("/exoskeleton/player/voice", [
        { type: "int", value: 0 },
        { type: "bool", value: true },
        { type: "float", value: 67.4 },
        { type: "float", value: 0.85 },
        { type: "float", value: 0.5 },
      ]);
    });
    await page.waitForTimeout(45);
    await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      await osc.sendOsc("/exoskeleton/player/voice", [
        { type: "int", value: 0 },
        { type: "bool", value: true },
        { type: "float", value: 71.1 },
        { type: "float", value: 0.85 },
        { type: "float", value: 0.5 },
      ]);
      await osc.sendOsc("/exoskeleton/player/voice", [
        { type: "int", value: 0 },
        { type: "bool", value: false },
        { type: "float", value: 71.1 },
        { type: "float", value: 0.0 },
        { type: "float", value: 0.5 },
      ]);
    });
    await page.waitForTimeout(60);

    const afterGlideCount = await page
      .locator('[data-testid="step-strip"] [data-on="true"]')
      .count();
    console.log("CLIP_SEQ_AFTER_VOICE_GLIDE_STEPS:", afterGlideCount);
    assert.equal(
      afterGlideCount,
      1,
      `Continuous gate=true glide must write ONLY 1 step, wrote ${afterGlideCount}`,
    );

    // Wait >1 16th-note step (~220ms) and record a /exoskeleton/piano/note-on while clock runs
    await page.waitForTimeout(220);
    await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      await osc.sendOsc("/exoskeleton/piano/note-on", [
        { type: "int", value: 69 },
        { type: "int", value: 112 },
      ]);
    });
    await page.waitForTimeout(80);

    recordedIndices = await page
      .locator('[data-testid="step-strip"] button')
      .evaluateAll((btns) =>
        btns
          .filter((b) => b.getAttribute("data-on") === "true")
          .map((b) => b.getAttribute("data-testid")),
      );
    console.log("CLIP_SEQ_LIVE_RECORDED_STEPS:", recordedIndices);
    assert.equal(
      recordedIndices.length,
      2,
      `Expected 2 recorded steps (voice rising edge + piano note-on), got ${JSON.stringify(recordedIndices)}`,
    );

    // Disarm and stop tempo-clock
    await page.locator('[data-testid="clip-record-toggle"]').click();
    await activateTabIfNeeded(page, "tempo-clock", ".tempo-clock-body");
    await page.locator(".tempo-clock-play").click();
    await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");
    await page.waitForFunction(
      () =>
        document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "false",
      { timeout: 2500 },
    );
  }

  // 8) Target track 0 to panel:instrument and toggle step 1 in clip 0-0 -> verify persistence across reload
  await page.locator('[data-testid="track-dest-0"]').selectOption("panel:instrument");
  await page.locator('[data-testid="clip-edit-0-0"]').click();
  await page.waitForTimeout(80);
  const step1Before = await page.locator('[data-testid="step-btn-1"]').getAttribute("data-on");
  await page.locator('[data-testid="step-btn-1"]').click();
  await page.waitForTimeout(650);
  const step1Expected = step1Before === "true" ? "false" : "true";
  assert.equal(
    await page.locator('[data-testid="step-btn-1"]').getAttribute("data-on"),
    step1Expected,
  );

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(
    '.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="clip-sequencer"]',
    {
      timeout: 10000,
    },
  );
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");
  const step1AfterReload = await page.locator('[data-testid="step-btn-1"]').getAttribute("data-on");
  assert.equal(
    step1AfterReload,
    step1Expected,
    "Step toggle in inline editor must persist across reload",
  );
  assert.equal(
    await page.locator('[data-testid="track-dest-0"]').inputValue(),
    "panel:instrument",
    "Per-panel track target panel:instrument must persist across reload",
  );

  if (hasViteDevModules) {
    await page.locator('[data-testid="clip-edit-4-3"]').click();
    await page.waitForTimeout(80);
    const persistedRecorded = await page
      .locator('[data-testid="step-strip"] button')
      .evaluateAll((btns) =>
        btns
          .filter((b) => b.getAttribute("data-on") === "true")
          .map((b) => b.getAttribute("data-testid")),
      );
    assert.deepEqual(
      persistedRecorded,
      recordedIndices,
      "Live-recorded steps must persist across reload",
    );
  }

  console.log("CLIP_SEQ_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("CLIP_SEQ_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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

  // ── 2. iPhone 15 profile: clip-sequencer + tempo-clock + synth, 0px overflow ──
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
  await pPage.locator(".menu-panel button", { hasText: "clip-sequencer" }).first().tap();
  await pPage.waitForSelector(".clip-seq-root", { timeout: 10000 });
  await pPage.waitForTimeout(350);

  const pRow4Title = await pPage
    .locator('[data-testid="track-row-4"] .clip-seq-track-title')
    .textContent();
  assert.equal(pRow4Title?.trim(), "Instrument Keys");
  assert.equal(await pPage.locator('[data-testid="track-dest-4"]').inputValue(), "instrument");

  await pPage.locator('[data-testid="scene-launch-1"]').tap();
  await pPage.waitForTimeout(120);
  assert.equal(
    await pPage.locator('[data-testid="clip-cell-0-1"]').getAttribute("data-state"),
    "queued",
  );
  assert.equal(
    await pPage.locator('[data-testid="clip-cell-4-1"]').getAttribute("data-state"),
    "queued",
  );

  // Verify Record toggle + Clear button work cleanly on iPhone 15 with 0px overflow
  await pPage.locator('[data-testid="clip-record-toggle"]').tap();
  assert.equal(await pPage.locator(".clip-seq-root").getAttribute("data-record-armed"), "true");
  await pPage.locator('[data-testid="clip-record-toggle"]').tap();
  assert.equal(await pPage.locator(".clip-seq-root").getAttribute("data-record-armed"), "false");
  assert.equal(await pPage.locator('[data-testid="clip-clear-btn"]').count(), 1);

  await pPage.screenshot({ path: `${OUT}/iphone15-clip-sequencer-${PORT}.png` });

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  console.log("CLIP_SEQ_PHONE_OVERFLOW_PX:", overflow);
  console.log("CLIP_SEQ_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("CLIP_SEQ_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_CLIP_SEQUENCER_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
