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
  // ── 1. Desktop 1440x900: expressive-player + synth, slide, live scope, OSC dedup, keyboard, blur/visibility ──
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

  // Close initial grid panels so synth & expressive-player have clear space
  while (
    (await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").count()) > 0
  ) {
    await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").first().click();
    await page.waitForTimeout(100);
  }

  // Open menu and summon synth + expressive-player
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });

  await page.locator(".menu-panel button", { hasText: "synth" }).first().click();
  await page.waitForSelector(".synth-root", { timeout: 10000 });

  await page.locator(".menu-panel button", { hasText: "expressive-player" }).first().click();
  await page.waitForSelector(".exo-player-root", { timeout: 10000 });

  // Collapse left edge
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(350);

  const hasViteDevModules = await page.evaluate(async () => {
    try {
      const res = await fetch("/src/osc/index.ts", { method: "HEAD" });
      return res.ok;
    } catch {
      return false;
    }
  });

  // Verify R3 control panels on expressive-player
  const playerTabs = await page.evaluate(() => {
    const pp = document.querySelector(".exo-player-root")?.closest(".pp-root");
    return Array.from(pp?.querySelectorAll(".dv-default-tab-content") ?? []).map((el) =>
      el.textContent?.trim(),
    );
  });
  console.log("PLAYER_R3_TABS:", playerTabs);
  for (const label of ["view", "Routing", "Surface", "Panel"]) {
    assert.ok(
      playerTabs.includes(label),
      `Expected R3 tab "${label}", got ${JSON.stringify(playerTabs)}`,
    );
  }

  // Ensure AudioContext is resumed and start capturing OSC events when dev modules are available
  if (hasViteDevModules) {
    await page.evaluate(async () => {
      const osc = await import("/src/osc/index.ts");
      const audio = await import("/src/audio/host-audio.ts");
      const ctxAudio = audio.hostAudio.ensureContext();
      if (ctxAudio && ctxAudio.state === "suspended") await ctxAudio.resume();
      window.__playerOscEvents = [];
      window.__playerOscUnsub = [
        osc.subscribeOsc("/exoskeleton/player/voice", (address, args) => {
          window.__playerOscEvents.push({
            address,
            args: args.map((a) => a.value),
          });
        }),
        osc.subscribeOsc("/exoskeleton/piano/note-on", (address, args) => {
          window.__playerOscEvents.push({
            address,
            args: args.map((a) => a.value),
          });
        }),
        osc.subscribeOsc("/exoskeleton/piano/note-off", (address, args) => {
          window.__playerOscEvents.push({
            address,
            args: args.map((a) => a.value),
          });
        }),
      ];
    });
  }

  const stage = page.locator('[data-testid="player-stage"]');
  const stageBox = await stage.boundingBox();
  assert.ok(
    stageBox && stageBox.width > 120 && stageBox.height > 100,
    "Stage must have non-zero rect",
  );

  // 1) Drag across surface in "synth" mode -> /exoskeleton/player/voice emitted, synth plays, scope waveform non-flat
  const startX = stageBox.x + stageBox.width * 0.25;
  const startY = stageBox.y + stageBox.height * 0.3;
  const endX = stageBox.x + stageBox.width * 0.72;
  const endY = stageBox.y + stageBox.height * 0.22;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 10 });
  await page.waitForTimeout(260);

  const duringDrag = await page.evaluate(() => {
    const root = document.querySelector(".exo-player-root");
    const canvas = document.querySelector('[data-testid="player-scope-canvas"]');
    let nonMidPixels = 0;
    if (canvas instanceof HTMLCanvasElement && canvas.width > 0 && canvas.height > 0) {
      const ctx2d = canvas.getContext("2d");
      if (ctx2d) {
        const data = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
        const midY = Math.floor(canvas.height / 2);
        for (let y = 0; y < canvas.height; y++) {
          if (Math.abs(y - midY) <= 4) continue;
          for (let x = 0; x < canvas.width; x++) {
            const idx = (y * canvas.width + x) * 4;
            if (data[idx] > 140 && data[idx + 3] > 80) {
              nonMidPixels += 1;
            }
          }
        }
      }
    }
    return {
      activeVoices: Number(root?.getAttribute("data-active-voices") ?? "0"),
      readout: document.querySelector('[data-testid="player-readout"]')?.textContent ?? "",
      nonMidPixels,
    };
  });
  console.log("PLAYER_DURING_SYNTH_DRAG:", duringDrag);
  assert.equal(duringDrag.activeVoices, 1, "Pointer drag must track 1 active voice");
  assert.ok(
    duringDrag.readout.includes("Hz"),
    `Expected live Hz readout, got "${duringDrag.readout}"`,
  );

  // Capture desktop screenshot while actively sliding + displaying live oscilloscope
  await page.screenshot({ path: `${OUT}/desktop-expressive-player-${PORT}.png` });

  if (hasViteDevModules) {
    assert.ok(
      duringDrag.nonMidPixels > 10,
      `Expected live oscilloscope waveform pixels from synth output, got ${duringDrag.nonMidPixels}`,
    );
  }

  await page.mouse.up();
  await page.waitForTimeout(160);

  if (hasViteDevModules) {
    const synthEvents = await page.evaluate(() => {
      const evs = window.__playerOscEvents.slice();
      window.__playerOscEvents.length = 0;
      return evs;
    });
    const voiceMsgs = synthEvents.filter((e) => e.address === "/exoskeleton/player/voice");
    const pianoMsgs = synthEvents.filter((e) => e.address.startsWith("/exoskeleton/piano/"));
    console.log("SYNTH_MODE_OSC_COUNTS:", { voice: voiceMsgs.length, piano: pianoMsgs.length });
    assert.ok(
      voiceMsgs.length >= 3,
      "Expected multiple /exoskeleton/player/voice events during drag",
    );
    assert.equal(voiceMsgs[voiceMsgs.length - 1].args[1], false, "Pointer up must emit gate=false");
    assert.equal(
      pianoMsgs.length,
      0,
      "Synth destination must NOT emit /exoskeleton/piano/* (prevents rmix-BAE double-trigger)",
    );
  }

  // 2) Switch destination to "osc" and verify integer-MIDI deduplication
  await page.locator('[data-testid="player-dest-select"]').selectOption("osc");
  await page.waitForTimeout(150);

  // Set glide to 0 and scale to free so pointer X maps immediately for precise dedup check
  if (hasViteDevModules) {
    await page.evaluate(() => {
      window.__playerOscEvents.length = 0;
    });
  }
  const midY = stageBox.y + stageBox.height * 0.4;
  // Move within a tiny horizontal span (< 1% of width -> well inside 1 semitone of 24-semitone range)
  const tinyStartX = stageBox.x + stageBox.width * 0.5;
  await page.mouse.move(tinyStartX, midY);
  await page.mouse.down();
  await page.mouse.move(tinyStartX + 3, midY, { steps: 3 });
  await page.waitForTimeout(80);
  // Now slide across multiple semitones
  await page.mouse.move(stageBox.x + stageBox.width * 0.75, midY, { steps: 8 });
  await page.waitForTimeout(220);
  await page.mouse.up();
  await page.waitForTimeout(100);

  if (hasViteDevModules) {
    const oscEvents = await page.evaluate(() => {
      const evs = window.__playerOscEvents.slice();
      window.__playerOscEvents.length = 0;
      return evs;
    });
    const noteOns = oscEvents.filter((e) => e.address === "/exoskeleton/piano/note-on");
    const noteOffs = oscEvents.filter((e) => e.address === "/exoskeleton/piano/note-off");
    const voices = oscEvents.filter((e) => e.address === "/exoskeleton/player/voice");
    console.log("OSC_MODE_DEDUP_COUNTS:", {
      noteOns: noteOns.length,
      noteOffs: noteOffs.length,
      voices: voices.length,
    });
    assert.ok(noteOns.length >= 2, "Expected note-on steps while sliding across semitones");
    assert.equal(noteOns.length, noteOffs.length, "Every note-on must pair cleanly with note-off");
    assert.ok(
      voices.length > noteOns.length,
      "Continuous voice messages should exceed deduplicated integer note-on count",
    );
    // Verify no two consecutive note-on messages repeated the same MIDI note without note-off
    const active = new Set();
    for (const ev of oscEvents) {
      if (ev.address === "/exoskeleton/piano/note-on") {
        const m = ev.args[0];
        assert.equal(active.has(m), false, `Duplicate note-on for MIDI ${m} without note-off`);
        active.add(m);
      } else if (ev.address === "/exoskeleton/piano/note-off") {
        active.delete(ev.args[0]);
      }
    }
    assert.equal(active.size, 0, "All OSC notes must be released at end of drag");
  }

  // 3) Computer keyboard play + octave shift + blur release
  await page.locator('[data-testid="player-dest-select"]').selectOption("synth");
  await stage.focus();
  await page.keyboard.down("a");
  await page.waitForTimeout(80);
  const keyC4Readout = await page.locator('[data-testid="player-readout"]').textContent();
  assert.ok(keyC4Readout?.includes("C4"), `Expected C4 on 'a' key, got "${keyC4Readout}"`);
  assert.equal(await page.locator(".exo-player-root").getAttribute("data-active-voices"), "1");
  await page.keyboard.up("a");
  await page.waitForTimeout(60);
  assert.equal(await page.locator(".exo-player-root").getAttribute("data-active-voices"), "0");

  // Octave up ('x') then 'a' -> C5
  await page.keyboard.press("x");
  await page.keyboard.down("a");
  await page.waitForTimeout(80);
  const keyC5Readout = await page.locator('[data-testid="player-readout"]').textContent();
  assert.ok(keyC5Readout?.includes("C5"), `Expected C5 after octave up, got "${keyC5Readout}"`);

  // Blur release while key is held
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForTimeout(80);
  assert.equal(
    await page.locator(".exo-player-root").getAttribute("data-active-voices"),
    "0",
    "window blur must release held keyboard voices",
  );
  await page.keyboard.up("a");

  // 4) Visibility change release: hold key, switch to synth tab, verify voices release
  await stage.focus();
  await page.keyboard.down("d");
  await page.waitForTimeout(60);
  assert.equal(await page.locator(".exo-player-root").getAttribute("data-active-voices"), "1");

  const synthTab = page
    .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="synth"]')
    .first();
  if ((await synthTab.count()) > 0) {
    await synthTab.click();
    await page.waitForTimeout(160);
    const playerTab = page
      .locator('.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="expressive-player"]')
      .first();
    await playerTab.click();
    await page.waitForTimeout(120);
    assert.equal(
      await page.locator(".exo-player-root").getAttribute("data-active-voices"),
      "0",
      "Hiding tab must release all active voices",
    );
  }
  await page.keyboard.up("d");

  // 5) Persistence: change scale to pentatonic, wait for save, reload, verify scale persisted
  await page.locator('[data-testid="player-scale-select"]').selectOption("pentatonic");
  await page.waitForTimeout(650);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".exo-player-root", { timeout: 10000 });
  const persistedScale = await page.locator(".exo-player-root").getAttribute("data-scale");
  assert.equal(persistedScale, "pentatonic", "Scale parameter must persist across reload");

  console.log("PLAYER_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("PLAYER_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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

  // ── 2. iPhone 15 profile: summon expressive-player + synth, slide surface, 0px overflow ──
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

  await pPage.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).tap();
  await pPage.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });
  await pPage.locator(".menu-panel button", { hasText: "expressive-player" }).first().tap();
  await pPage.waitForSelector(".exo-player-root", { timeout: 10000 });
  await pPage.waitForTimeout(350);

  const pStageBox = await pPage.locator('[data-testid="player-stage"]').boundingBox();
  assert.ok(
    pStageBox && pStageBox.width > 120 && pStageBox.height >= 70,
    `Phone stage must have usable rect, got ${JSON.stringify(pStageBox)}`,
  );
  await pPage.mouse.move(pStageBox.x + pStageBox.width * 0.3, pStageBox.y + pStageBox.height * 0.5);
  await pPage.mouse.down();
  await pPage.mouse.move(
    pStageBox.x + pStageBox.width * 0.7,
    pStageBox.y + pStageBox.height * 0.3,
    {
      steps: 6,
    },
  );
  await pPage.waitForTimeout(180);
  const pActiveVoices = await pPage.locator(".exo-player-root").getAttribute("data-active-voices");
  assert.equal(pActiveVoices, "1", "Phone pointer drag must activate 1 voice");
  await pPage.screenshot({ path: `${OUT}/iphone15-expressive-player-${PORT}.png` });
  await pPage.mouse.up();
  await pPage.waitForTimeout(120);

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );

  console.log("PLAYER_PHONE_OVERFLOW_PX:", overflow);
  console.log("PLAYER_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("PLAYER_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_EXPRESSIVE_PLAYER_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
