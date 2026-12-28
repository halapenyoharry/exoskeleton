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
  if ((await page.locator(selectorToWait).count()) > 0) return;
  const tab = page
    .locator(`.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="${panelId}"]`)
    .first();
  if ((await tab.count()) > 0) {
    await tab.click();
    await page.waitForSelector(selectorToWait, { timeout: 5000 });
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

  // Ensure synth panel is mounted once (lazy tab mounts on first activation; activate and return)
  await activateTabIfNeeded(page, "synth", ".synth-root");
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");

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

  // 2) Scene launch -> queues every non-empty clip in scene 1 ("Groove")
  await page.locator('[data-testid="scene-launch-1"]').click();
  await page.waitForTimeout(80);
  for (let row = 0; row < 4; row++) {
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

  // 3) Start tempo-clock -> queued clips transition to playing on beat boundary and trigger synth notes
  await activateTabIfNeeded(page, "tempo-clock", ".tempo-clock-body");
  await page.locator(".tempo-clock-play").click();
  await activateTabIfNeeded(page, "clip-sequencer", ".clip-seq-root");

  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="clip-cell-0-1"]')?.getAttribute("data-state") ===
        "playing" &&
      document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "true",
    { timeout: 3000 },
  );
  // Allow a couple more 16th-note steps so gated note-on / note-off cycle fires
  await page.waitForTimeout(350);

  if (hasViteDevModules) {
    const events = await page.evaluate(() => window.__clipOscEvents.slice());
    const noteOns = events.filter((e) => e.address === "/exoskeleton/piano/note-on");
    console.log("CLIP_SEQ_NOTE_ON_COUNT:", noteOns.length);
    assert.ok(noteOns.length >= 2, `Expected triggered synth/OSC notes, got ${noteOns.length}`);
  }

  // Capture desktop screenshot while playing
  await page.screenshot({ path: `${OUT}/desktop-clip-sequencer-${PORT}.png` });

  // 4) Stop tempo-clock -> watchdog marks clock stopped and releases active notes cleanly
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
      const onCount = evs.filter((e) => e.address === "/exoskeleton/piano/note-on").length;
      const offCount = evs.filter((e) => e.address === "/exoskeleton/piano/note-off").length;
      return { onCount, offCount };
    });
    console.log("CLIP_SEQ_ON_OFF_AFTER_STOP:", counts);
    assert.equal(
      counts.onCount,
      counts.offCount,
      "Every triggered note-on must release with a matching note-off after clock stop",
    );
  }

  // 5) Toggle step 1 in inline step editor and verify persistence across reload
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
  await page.waitForSelector(".clip-seq-root", { timeout: 10000 });
  const step1AfterReload = await page.locator('[data-testid="step-btn-1"]').getAttribute("data-on");
  assert.equal(
    step1AfterReload,
    step1Expected,
    "Step toggle in inline editor must persist across reload",
  );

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

  await pPage.locator('[data-testid="scene-launch-1"]').tap();
  await pPage.waitForTimeout(120);
  assert.equal(
    await pPage.locator('[data-testid="clip-cell-0-1"]').getAttribute("data-state"),
    "queued",
  );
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
