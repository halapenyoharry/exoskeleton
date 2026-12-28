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

const SOUND_SUITE_PANELS = [
  "tempo-clock",
  "clip-sequencer",
  "expressive-player",
  "synth",
  "instrument",
  "rmix-bae",
  "scope",
  "signal-patchbay",
];

function isLocalUrl(u) {
  return (
    u.startsWith(ORIGIN) ||
    u.startsWith(WS_ORIGIN) ||
    u.startsWith("data:") ||
    u.startsWith("blob:")
  );
}

async function clearGridToWatermark(page, isTouch = false) {
  while (
    (await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").count()) > 0
  ) {
    const btn = page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").first();
    if (isTouch) await btn.tap();
    else await btn.click();
    await page.waitForTimeout(100);
  }
  await page.waitForSelector(".watermark", { state: "visible", timeout: 8000 });
}

async function ensureBundlesDrawerOpen(page, isTouch = false) {
  const modeBtn = page.locator('[data-testid="bundle-drawer-mode-bundles"]');
  if (await modeBtn.isVisible().catch(() => false)) return;
  const tab = page.locator(".exo-doc-edge .dv-tab", { hasText: "bundles" }).first();
  if (isTouch) await tab.tap();
  else await tab.click();
  await modeBtn.waitFor({ state: "visible", timeout: 5000 });
}

async function ensureEdgeCollapsed(page, isTouch = false) {
  const collapsed = await page.evaluate(() => {
    const edge = document.querySelector(".exo-doc-edge");
    return (
      !edge ||
      edge.classList.contains("dv-edge-collapsed") ||
      edge.getBoundingClientRect().width <= 44
    );
  });
  if (collapsed) return;
  const activeEdgeTab = page.locator(".exo-doc-edge .dv-tab.dv-active-tab").first();
  if ((await activeEdgeTab.count()) > 0) {
    if (isTouch) await activeEdgeTab.tap();
    else await activeEdgeTab.click();
    await page.waitForTimeout(250);
  }
}

async function activateGridTab(page, panelId, selectorToWait, isTouch = false) {
  const tab = page
    .locator(`.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="${panelId}"]`)
    .first();
  assert.ok((await tab.count()) > 0, `Expected tab "${panelId}" in main grid`);
  const isActive = await tab.evaluate((el) => el.classList.contains("dv-active-tab"));
  if (!isActive) {
    if (isTouch) await tab.tap();
    else await tab.click();
  }
  if (selectorToWait) {
    await page.waitForSelector(selectorToWait, { state: "visible", timeout: 8000 });
  }
}

async function assertNoHiddenTabActionBleed(page, label) {
  const result = await page.evaluate(() => {
    const actions = Array.from(
      document.querySelectorAll('.panel-pad[data-panel-visible="false"] .dv-default-tab-action'),
    );
    const visibleActions = actions.filter((el) => getComputedStyle(el).visibility === "visible");
    return {
      hiddenPanels: document.querySelectorAll('.panel-pad[data-panel-visible="false"]').length,
      totalActions: actions.length,
      visibleCount: visibleActions.length,
    };
  });
  console.log(`HIDDEN_TAB_ACTION_BLEED_${label}:`, result);
  assert.ok(result.hiddenPanels > 0, `Expected background renderer=always panels (${label})`);
  assert.equal(
    result.visibleCount,
    0,
    `Expected 0 visible .dv-default-tab-action inside hidden panels (${label}), got ${JSON.stringify(result)}`,
  );
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  ignoreDefaultArgs: ["--use-angle"],
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});

try {
  // ── 1. Desktop 1440x900: Sound Suite preset, grid layout, patchbay wiring, persistence, live activity ──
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

  // Close initial grid panels to reveal Watermark, then click "Sound Suite" preset
  await clearGridToWatermark(page, false);
  const soundSuiteBtn = page.locator(".watermark-preset-btn", { hasText: "Sound Suite" });
  await soundSuiteBtn.waitFor({ state: "visible", timeout: 5000 });
  await soundSuiteBtn.click();

  // Wait for all 8 Sound Suite tabs to appear and core visible panels to mount
  await page.waitForFunction(
    (expectedIds) =>
      expectedIds.every(
        (id) =>
          document.querySelectorAll(
            `.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="${id}"]`,
          ).length > 0,
      ),
    SOUND_SUITE_PANELS,
    { timeout: 12000 },
  );
  await page.waitForSelector(".signal-patchbay-panel [data-testid='signal-patchbay-view']", {
    timeout: 10000,
  });
  await page.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });
  await page.waitForTimeout(500);

  // Verify balanced non-overlapping outer grid boxes on desktop (6 outer groups across 3 balanced columns)
  const gridBoxes = await page.evaluate(() => {
    const groups = Array.from(
      document.querySelectorAll(".dv-groupview:not(.exo-doc-edge):not(.dv-groupview-edge)"),
    ).filter((g) => !g.closest(".pp-root"));
    return groups
      .map((g) => {
        const r = g.getBoundingClientRect();
        const tabs = Array.from(g.querySelectorAll(".dv-tab")).map((t) =>
          t.getAttribute("data-tab-panel-id"),
        );
        return {
          tabs,
          left: Math.round(r.left),
          top: Math.round(r.top),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      })
      .filter((b) => b.tabs.length > 0 && !b.tabs.includes("status-bar"));
  });
  console.log("SOUND_SUITE_DESKTOP_BOXES:", gridBoxes);
  assert.equal(
    gridBoxes.length,
    6,
    `Expected 6 outer grid groups for Sound Suite, got ${gridBoxes.length}`,
  );
  for (const box of gridBoxes) {
    assert.ok(
      box.width >= 200 && box.height >= 150,
      `Expected balanced grid box (>=200x150), got ${JSON.stringify(box)}`,
    );
  }
  for (let i = 0; i < gridBoxes.length; i++) {
    for (let j = i + 1; j < gridBoxes.length; j++) {
      const a = gridBoxes[i];
      const b = gridBoxes[j];
      const separated =
        a.right <= b.left + 2 ||
        b.right <= a.left + 2 ||
        a.bottom <= b.top + 2 ||
        b.bottom <= a.top + 2;
      assert.ok(separated, `Grid boxes overlapped: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }

  // Activate clip-sequencer tab and verify track-dest-0 discovers panel:synth, panel:instrument, panel:rmix-bae
  await activateGridTab(page, "clip-sequencer", ".clip-seq-root", false);
  const dest0Options = await page
    .locator('[data-testid="track-dest-0"] option')
    .evaluateAll((opts) => opts.map((o) => o.value));
  console.log("SOUND_SUITE_CLIP_DEST0:", dest0Options);
  for (const expectedTarget of ["panel:synth", "panel:instrument", "panel:rmix-bae"]) {
    assert.ok(
      dest0Options.includes(expectedTarget),
      `Expected clip-sequencer track-dest-0 to discover "${expectedTarget}", got ${JSON.stringify(dest0Options)}`,
    );
  }

  // Verify BundleDrawerPanel defaults to "bundles", then switch to "Signals" and check all 4 sections
  await ensureBundlesDrawerOpen(page, false);
  assert.equal(
    await page.locator('[data-testid="bundle-drawer-mode-bundles"]').getAttribute("aria-selected"),
    "true",
    "BundleDrawerPanel must default to bundles mode",
  );
  assert.equal(
    await page.locator('[data-testid="bundle-drawer-mode-signals"]').getAttribute("aria-selected"),
    "false",
  );
  await page.locator('[data-testid="bundle-drawer-mode-signals"]').click();

  const drawerPatchbay = page.locator('.bundle-drawer [data-testid="signal-patchbay-view"]');
  await drawerPatchbay.waitFor({ state: "visible", timeout: 5000 });
  for (const [sectionId, expectedHeading] of [
    ["patchbay-section-players", "Players & Clocks"],
    ["patchbay-section-makers", "Sound Makers"],
    ["patchbay-section-buses", "Audio Buses & Nodes"],
    ["patchbay-section-modulations", "Brane Modulations"],
  ]) {
    const sec = drawerPatchbay.locator(`[data-testid="${sectionId}"]`);
    assert.equal(await sec.count(), 1, `Expected ${sectionId} inside SignalPatchbayView`);
    const heading = (await sec.locator(".signal-patchbay__heading").textContent())?.trim();
    assert.equal(heading, expectedHeading);
  }

  // Rewire inside SignalPatchbayView:
  // 1) synth audioChannel: main -> aux
  await drawerPatchbay.locator('[data-testid="patchbay-maker-channel-synth"]').selectOption("aux");
  // 2) rmix-bae audioChannel: main -> aux
  await drawerPatchbay
    .locator('[data-testid="patchbay-listener-channel-rmix-bae"]')
    .selectOption("aux");
  // 3) clip-sequencer track 0 target -> panel:synth
  await drawerPatchbay
    .locator('[data-testid="patchbay-track-dest-clip-sequencer-0"]')
    .selectOption("panel:synth");
  // 4) + Add modulation route on rmix-bae targeting /exo/panel/synth/macro/brightness
  await drawerPatchbay.locator('[data-testid="patchbay-add-mod-rmix-bae"]').click();
  const modTargetSelect = drawerPatchbay
    .locator('[data-testid^="patchbay-mod-target-rmix-bae-"]')
    .first();
  await modTargetSelect.waitFor({ state: "visible", timeout: 4000 });
  await modTargetSelect.selectOption("/exo/panel/synth/macro/brightness");
  await page.waitForTimeout(200);

  // Also confirm dedicated signal-patchbay panel reflects the same rewired state immediately
  const panelPatchbay = page.locator('.signal-patchbay-panel [data-testid="signal-patchbay-view"]');
  assert.equal(
    await panelPatchbay.locator('[data-testid="patchbay-maker-channel-synth"]').inputValue(),
    "aux",
  );
  assert.equal(
    await panelPatchbay.locator('[data-testid="patchbay-listener-channel-rmix-bae"]').inputValue(),
    "aux",
  );
  assert.equal(
    await panelPatchbay
      .locator('[data-testid="patchbay-track-dest-clip-sequencer-0"]')
      .inputValue(),
    "panel:synth",
  );
  assert.equal(
    await panelPatchbay
      .locator('[data-testid^="patchbay-mod-target-rmix-bae-"]')
      .first()
      .inputValue(),
    "/exo/panel/synth/macro/brightness",
  );

  // Wait for debounced workspace save, reload page, and assert Sound Suite + all rewired params persisted
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('.signal-patchbay-panel [data-testid="signal-patchbay-view"]', {
    timeout: 10000,
  });
  await page.waitForSelector(".rmix-bae-host .brane-root canvas", { timeout: 10000 });
  await page.waitForTimeout(450);

  for (const id of SOUND_SUITE_PANELS) {
    assert.ok(
      (await page
        .locator(`.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="${id}"]`)
        .count()) > 0,
      `Expected Sound Suite panel "${id}" to persist across reload`,
    );
  }

  assert.equal(
    await panelPatchbay.locator('[data-testid="patchbay-maker-channel-synth"]').inputValue(),
    "aux",
    "synth audioChannel=aux must persist across reload",
  );
  assert.equal(
    await panelPatchbay.locator('[data-testid="patchbay-listener-channel-rmix-bae"]').inputValue(),
    "aux",
    "rmix-bae audioChannel=aux must persist across reload",
  );
  assert.equal(
    await panelPatchbay
      .locator('[data-testid="patchbay-track-dest-clip-sequencer-0"]')
      .inputValue(),
    "panel:synth",
    "clip-sequencer track 0 target=panel:synth must persist across reload",
  );
  assert.equal(
    await panelPatchbay
      .locator('[data-testid^="patchbay-mod-target-rmix-bae-"]')
      .first()
      .inputValue(),
    "/exo/panel/synth/macro/brightness",
    "rmix-bae modRoutes target=/exo/panel/synth/macro/brightness must persist across reload",
  );

  await activateGridTab(page, "clip-sequencer", ".clip-seq-root", false);
  assert.equal(
    await page.locator('[data-testid="track-dest-0"]').inputValue(),
    "panel:synth",
    "clip-sequencer UI track-dest-0 must reflect persisted panel:synth target",
  );

  // Place a center actuator ball on rmix-bae so audio on the aux bus excites the membrane
  await page.evaluate(() => {
    const host = document.querySelector('.rmix-bae-host[data-panel-id="rmix-bae"]');
    host
      ?.querySelector(".brane-tile-place-center .param-visual > div")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await page.waitForTimeout(150);

  // Start tempo-clock + clip-sequencer scene launch and verify live signal activity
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
      window.__ssEvents = { synthNoteOn: 0, maxBraneEnergy: 0, maxBrightnessMod: 0 };
      window.__ssUnsubs = [
        osc.subscribeOsc("/exo/panel/synth/note-on", () => {
          window.__ssEvents.synthNoteOn += 1;
        }),
        osc.subscribeOsc("/exo/panel/rmix-bae/out/energy", (_addr, args) => {
          const v = typeof args[0]?.value === "number" ? args[0].value : 0;
          if (v > window.__ssEvents.maxBraneEnergy) window.__ssEvents.maxBraneEnergy = v;
        }),
        osc.subscribeOsc("/exo/panel/synth/macro/brightness", (_addr, args) => {
          const v = typeof args[0]?.value === "number" ? args[0].value : 0;
          if (v > window.__ssEvents.maxBrightnessMod) window.__ssEvents.maxBrightnessMod = v;
        }),
      ];
    });
  }

  await page.locator('[data-testid="scene-launch-1"]').click();
  await page.locator(".tempo-clock-play").click();

  await page.waitForFunction(
    () =>
      document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "true" &&
      document.querySelector('[data-testid="clip-cell-0-1"]')?.getAttribute("data-state") ===
        "playing",
    { timeout: 3500 },
  );
  await page.waitForTimeout(700);

  if (hasViteDevModules) {
    const liveActivity = await page.evaluate(async () => {
      const baeMod = await import("/src/panels/rmix-bae/RmixBaePanel.tsx");
      const heights = baeMod.getMountedBrane("rmix-bae")?.debug?.physics?.getHeightMap?.() ?? [];
      let maxWave = 0;
      for (let i = 0; i < heights.length; i++) {
        const a = Math.abs(heights[i]);
        if (a > maxWave) maxWave = a;
      }
      return {
        ...window.__ssEvents,
        maxWave,
      };
    });
    console.log("SOUND_SUITE_LIVE_ACTIVITY:", liveActivity);
    assert.ok(
      liveActivity.synthNoteOn >= 1,
      `Expected live clip-sequencer notes to /exo/panel/synth/note-on, got ${liveActivity.synthNoteOn}`,
    );
    assert.ok(
      liveActivity.maxBraneEnergy > 0 && liveActivity.maxWave > 0.005,
      `Expected live rmix-bae membrane energy/wave on aux bus, got ${JSON.stringify(liveActivity)}`,
    );
    assert.ok(
      liveActivity.maxBrightnessMod > 0.25,
      `Expected brane modulation to push synth brightness above base 0.25, got ${liveActivity.maxBrightnessMod}`,
    );
  }

  await ensureEdgeCollapsed(page, false);
  await assertNoHiddenTabActionBleed(page, "DESKTOP");
  await page.screenshot({ path: `${OUT}/desktop-sound-suite-${PORT}.png` });

  // Stop tempo-clock cleanly
  await page.locator(".tempo-clock-play").click();
  await page.waitForFunction(
    () => document.querySelector(".clip-seq-root")?.getAttribute("data-clock-running") === "false",
    { timeout: 3000 },
  );

  console.log("SOUND_SUITE_DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("SOUND_SUITE_DESKTOP_OFF_HOST:", JSON.stringify(offHost));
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

  // ── 2. iPhone 15 (390x844): Sound Suite "tabs" layout, drawer Signals & tab 0px overflow ──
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
  await pPage.waitForTimeout(800);

  await clearGridToWatermark(pPage, true);
  await pPage.locator(".watermark-preset-btn", { hasText: "Sound Suite" }).tap();

  await pPage.waitForFunction(
    (expectedIds) =>
      expectedIds.every(
        (id) =>
          document.querySelectorAll(
            `.dv-groupview:not(.exo-doc-edge) .dv-tab[data-tab-panel-id="${id}"]`,
          ).length > 0,
      ),
    SOUND_SUITE_PANELS,
    { timeout: 12000 },
  );
  await pPage.waitForTimeout(400);

  // Verify "tabs" layout: all 8 panels live in a single outer main grid group
  const phoneGridGroupCount = await pPage.evaluate(() => {
    return Array.from(
      document.querySelectorAll(".dv-groupview:not(.exo-doc-edge):not(.dv-groupview-edge)"),
    ).filter((g) => !g.closest(".pp-root") && !g.querySelector(".status-bar-root")).length;
  });
  console.log("SOUND_SUITE_PHONE_GRID_GROUPS:", phoneGridGroupCount);
  assert.equal(
    phoneGridGroupCount,
    1,
    `Expected single "tabs" group on iPhone 15, got ${phoneGridGroupCount}`,
  );

  // Switch to signal-patchbay tab -> verify 0px overflow
  await activateGridTab(
    pPage,
    "signal-patchbay",
    '.signal-patchbay-panel [data-testid="signal-patchbay-view"]',
    true,
  );
  await pPage.waitForTimeout(250);
  const tabOverflow = await pPage.evaluate(() => ({
    docOverflow: document.documentElement.scrollWidth - window.innerWidth,
    panelOverflow:
      (document.querySelector(".signal-patchbay-panel [data-testid='signal-patchbay-view']")
        ?.scrollWidth ?? 0) - (document.querySelector(".signal-patchbay-panel")?.clientWidth ?? 0),
  }));
  console.log("SOUND_SUITE_PHONE_TAB_OVERFLOW:", tabOverflow);
  assert.equal(tabOverflow.docOverflow, 0, `Expected 0px phone overflow on signal-patchbay tab`);
  assert.ok(
    tabOverflow.panelOverflow <= 1,
    `Expected <=1px inner scroll overflow in signal-patchbay tab, got ${tabOverflow.panelOverflow}`,
  );
  await assertNoHiddenTabActionBleed(pPage, "IPHONE15");
  await pPage.screenshot({ path: `${OUT}/iphone15-sound-suite-panel-${PORT}.png` });

  // Open bundles drawer -> switch to Signals mode -> verify 4 sections + 0px overflow
  await ensureBundlesDrawerOpen(pPage, true);
  await pPage.locator('[data-testid="bundle-drawer-mode-signals"]').tap();
  const pDrawerPatchbay = pPage.locator('.bundle-drawer [data-testid="signal-patchbay-view"]');
  await pDrawerPatchbay.waitFor({ state: "visible", timeout: 5000 });
  for (const sec of [
    "patchbay-section-players",
    "patchbay-section-makers",
    "patchbay-section-buses",
    "patchbay-section-modulations",
  ]) {
    assert.equal(await pDrawerPatchbay.locator(`[data-testid="${sec}"]`).count(), 1);
  }
  await pPage.waitForTimeout(250);
  const drawerOverflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  console.log("SOUND_SUITE_PHONE_DRAWER_OVERFLOW_PX:", drawerOverflow);
  assert.equal(
    drawerOverflow,
    0,
    `Expected 0px phone overflow with SignalPatchbayView open in drawer, got ${drawerOverflow}`,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-sound-suite-drawer-${PORT}.png` });

  console.log("SOUND_SUITE_PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("SOUND_SUITE_PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_SOUND_SUITE_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
