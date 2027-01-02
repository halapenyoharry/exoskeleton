import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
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

function encodeShareNode(workspace, kind = "panel") {
  const doc = { type: "exoskeleton-workspace", version: 8, workspace };
  const compressed = zlib.deflateRawSync(Buffer.from(JSON.stringify(doc), "utf8"), { level: 9 });
  const prefix = kind === "panel" ? "v1p:" : "v1:";
  return `#${prefix}${compressed.toString("base64url")}`;
}

function singlePanelWorkspace(id, contentComponent, title, params = {}) {
  return {
    id: `share-smoke-${id}`,
    name: title,
    updatedAt: Date.now(),
    layout: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { views: [id], activeView: id, id: "shared-group" }, size: 100 },
          ],
          size: 100,
        },
        width: 1200,
        height: 800,
        orientation: "HORIZONTAL",
      },
      panels: {
        [id]: { id, contentComponent, title, params },
      },
      activeGroup: "shared-group",
    },
  };
}

function attachGuards(page) {
  const errors = [];
  const offHost = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("request", (req) => {
    if (!isLocalUrl(req.url())) offHost.push(req.url());
  });
  return { errors, offHost };
}

async function copyCaptureInit(page) {
  await page.addInitScript(() => {
    window.__lastCopied = "";
    const fakeClipboard = {
      writeText: async (text) => {
        window.__lastCopied = String(text);
      },
      readText: async () => window.__lastCopied,
    };
    try {
      Object.defineProperty(navigator, "clipboard", { value: fakeClipboard, configurable: true });
    } catch {
      // ignore if non-configurable
    }
    try {
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    } catch {
      // force clipboard fallback in headless verification
    }
  });
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  ignoreDefaultArgs: ["--use-angle"],
});

try {
  // 1. Live procedural-image Langton's ant on a Möbius strip -> Share This Panel -> open in clean desktop + iPhone
  const authorCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const author = await authorCtx.newPage();
  await copyCaptureInit(author);
  const authorGuards = attachGuards(author);

  await author.goto(`${ORIGIN}/`, { waitUntil: "networkidle" });
  await author.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await author.waitForTimeout(500);

  await author.locator(".dv-tab", { hasText: "Exo-skeleton" }).click();
  await author.waitForTimeout(200);
  await author.locator(".menu-panel button", { hasText: "procedural-image" }).first().click();
  await author.waitForSelector("#pi-surface", { timeout: 10000 });
  await author.waitForTimeout(400);

  // Configure Möbius strip + Langton's ant (RLR, 2 walkers, grid 64, wool palette) as height + low lamp
  await author.locator("#pi-surface").selectOption("mobius");
  await author.locator("#pi-one-sided-relief").selectOption("both");
  await author.locator('.pi-root .dv-tab[data-tab-panel-id="pattern"]').first().click();
  await author.waitForTimeout(200);
  await author.locator(".pi-root #pi-pattern").selectOption("turmite");
  await author.waitForTimeout(200);
  await author.locator(".pi-root #pi-as").selectOption("height");
  await author.locator(".pi-root #pi-preset").selectOption("RLR");
  await author.locator(".pi-root #pi-grid").selectOption("64");
  for (const [sel, val] of [
    [".pi-root #pi-ants", "2"],
    [".pi-root #pi-rate", "1800"],
    [".pi-root #pi-amount", "150"],
  ]) {
    const loc = author.locator(sel);
    await loc.fill(val);
    await loc.dispatchEvent("input");
    await loc.dispatchEvent("change");
  }
  await author.waitForTimeout(1000);

  // Pause clock so step count is exact when comparing original vs shared copy
  await author.locator('.pi-root .dv-tab[data-tab-panel-id="surface"]').first().click();
  await author.waitForTimeout(200);
  await author.locator(".pi-root #pi-running").uncheck();
  await author.waitForTimeout(300);

  await author.locator('.pi-root .dv-tab[data-tab-panel-id="camera"]').first().click();
  await author.waitForTimeout(200);
  const el = author.locator(".pi-root #pi-light-elevation");
  await el.fill("28");
  await el.dispatchEvent("input");
  await el.dispatchEvent("change");
  const az = author.locator(".pi-root #pi-light-azimuth");
  await az.fill("-55");
  await az.dispatchEvent("input");
  await az.dispatchEvent("change");
  await author.waitForTimeout(350);

  // Read step note from pattern tab
  await author.locator('.pi-root .dv-tab[data-tab-panel-id="pattern"]').first().click();
  await author.waitForTimeout(400);
  const authorNote = (await author.locator(".pi-root .pi-note").allTextContents()).find((t) =>
    /step\s+\d+/.test(t),
  );
  console.log("AUTHOR_TURMITE_NOTE:", authorNote);
  assert(authorNote, "Expected author turmite step note");
  const authorSteps = Number(/step\s+(\d+)/.exec(authorNote)[1]);
  assert(authorSteps > 0, `Expected author steps > 0, got ${authorSteps}`);

  // Right-click procedural-image tab -> Share This Panel
  const piOuterTab = author
    .locator('.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="procedural-image"]')
    .first();
  await piOuterTab.click({ button: "right" });
  await author.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await author
    .locator(".dv-context-menu .dv-context-menu-item", { hasText: /^Share This Panel$/ })
    .click();
  await author.waitForSelector(".exo-share-notice", { timeout: 5000 });
  const shareNoticeText = (await author.locator(".exo-share-notice").textContent()) ?? "";
  console.log("SHARE_PANEL_NOTICE:", shareNoticeText.trim());
  assert(/Copied share link \(\d/.test(shareNoticeText), "Expected share link length notice");

  const panelShareUrl = await author.evaluate(() => window.__lastCopied);
  assert(panelShareUrl.includes("#v1p:"), `Expected #v1p: link, got ${panelShareUrl.slice(0, 60)}`);
  console.log("SHARED_PANEL_URL_LEN:", panelShareUrl.length);
  assert(
    panelShareUrl.length < 2500,
    `Expected compact Möbius turmite link, got ${panelShareUrl.length}`,
  );
  const panelFragment = panelShareUrl.slice(panelShareUrl.indexOf("#"));

  // Re-enable the clock so the links we save and hand out animate live when opened.
  await author.locator('.pi-root .dv-tab[data-tab-panel-id="surface"]').first().click();
  await author.waitForTimeout(200);
  await author.locator(".pi-root #pi-running").check();
  await author.waitForTimeout(600);

  await piOuterTab.click({ button: "right" });
  await author.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await author
    .locator(".dv-context-menu .dv-context-menu-item", { hasText: /^Share This Panel$/ })
    .click();
  await author.waitForTimeout(300);
  const livePanelShareUrl = await author.evaluate(() => window.__lastCopied);
  assert(
    livePanelShareUrl.includes("#v1p:"),
    `Expected live #v1p: link, got ${livePanelShareUrl.slice(0, 60)}`,
  );
  const liveFragment = livePanelShareUrl.slice(livePanelShareUrl.indexOf("#"));
  console.log("LIVE_SHARED_PANEL_URL_LEN:", livePanelShareUrl.length);

  // Also test Share This Workspace via Exo-skeleton menu (with the clock running)
  const shareWsBtn = author.locator(".menu-panel button", { hasText: "Share This Workspace" });
  if (!(await shareWsBtn.isVisible().catch(() => false))) {
    await author.locator(".dv-tab", { hasText: "Exo-skeleton" }).click();
    await author.waitForTimeout(250);
  }
  await shareWsBtn.waitFor({ state: "visible", timeout: 5000 });
  await shareWsBtn.click();
  await author.waitForTimeout(300);
  const wsShareUrl = await author.evaluate(() => window.__lastCopied);
  assert(wsShareUrl.includes("#v1:"), "Expected #v1: workspace link");
  console.log("SHARED_WORKSPACE_URL_LEN:", wsShareUrl.length);
  const wsFragment = wsShareUrl.slice(wsShareUrl.indexOf("#"));

  assert.equal(authorGuards.errors.length, 0, JSON.stringify(authorGuards.errors));
  assert.equal(authorGuards.offHost.length, 0, JSON.stringify(authorGuards.offHost));
  await authorCtx.close();

  // Save the two dev links with the clock running (using lothal.local:3807 as requested)
  fs.writeFileSync(
    path.join(OUT, "dev-share-links.json"),
    JSON.stringify(
      {
        turmiteMobiusPanel: `http://lothal.local:${PORT}/${liveFragment}`,
        turmiteMobiusPanelLen: `http://lothal.local:${PORT}/${liveFragment}`.length,
        workspace: `http://lothal.local:${PORT}/${wsFragment}`,
        workspaceLen: `http://lothal.local:${PORT}/${wsFragment}`.length,
        authorSteps,
      },
      null,
      2,
    ),
  );

  // 2a. Verify the running-clock link keeps animating in a clean desktop browser
  const liveCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const livePage = await liveCtx.newPage();
  const liveGuards = attachGuards(livePage);
  await livePage.goto(`${ORIGIN}/${liveFragment}`, { waitUntil: "networkidle" });
  await livePage.waitForSelector(".exo-shared-panel .pi-root canvas", { timeout: 10000 });
  await livePage.locator(".exo-shared-panel-btn", { hasText: /^Controls$/ }).click();
  await livePage.waitForTimeout(300);
  if (
    !(await livePage
      .locator(".pi-root #pi-running")
      .isVisible()
      .catch(() => false))
  ) {
    await livePage.locator('.pi-root .dv-tab[data-tab-panel-id="surface"]').first().click();
    await livePage.waitForTimeout(250);
  }
  assert.equal(
    await livePage.locator(".pi-root #pi-running").isChecked(),
    true,
    "Running-clock share link must open with Clock running checked",
  );
  if (
    !(await livePage
      .locator(".pi-root #pi-pattern")
      .isVisible()
      .catch(() => false))
  ) {
    await livePage.locator('.pi-root .dv-tab[data-tab-panel-id="pattern"]').first().click();
    await livePage.waitForTimeout(300);
  }
  const readSteps = async () => {
    const note = (await livePage.locator(".pi-root .pi-note").allTextContents()).find((t) =>
      /step\s+\d+/.test(t),
    );
    return note ? Number(/step\s+(\d+)/.exec(note)[1]) : -1;
  };
  const liveSteps1 = await readSteps();
  await livePage.waitForTimeout(1500);
  const liveSteps2 = await readSteps();
  console.log("LIVE_LINK_STEPS:", liveSteps1, "->", liveSteps2);
  assert(
    liveSteps1 >= 0 && liveSteps2 > liveSteps1,
    `Expected live link steps to advance, got ${liveSteps1} -> ${liveSteps2}`,
  );
  assert.equal(liveGuards.errors.length, 0, JSON.stringify(liveGuards.errors));
  assert.equal(liveGuards.offHost.length, 0, JSON.stringify(liveGuards.offHost));
  await liveCtx.close();

  // 2. Open single-panel Möbius Langton's ant link (paused) in a clean desktop browser with ZERO saved data
  const cleanCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const clean = await cleanCtx.newPage();
  const cleanGuards = attachGuards(clean);
  await clean.goto(`${ORIGIN}/${panelFragment}`, { waitUntil: "networkidle" });
  await clean.waitForSelector(".exo-shared-panel .pi-root canvas", { timeout: 10000 });
  await clean.waitForTimeout(1000);

  // Full screen, NO workspace chrome, controls closed (only view pane!)
  assert.equal(
    await clean.locator(".bundle-drawer").count(),
    0,
    "No workspace drawer in panel share",
  );
  assert.equal(
    await clean.locator(".exo-shared-panel .pi-root .dv-tab").count(),
    1,
    "Controls start closed",
  );
  assert(await clean.locator("button", { hasText: "Open in Exoskeleton" }).isVisible());
  await clean.screenshot({ path: path.join(OUT, "share-turmite-mobius-desktop.png") });

  // Open controls and verify exact replayed step count & surface
  await clean.locator(".exo-shared-panel-btn", { hasText: /^Controls$/ }).click();
  await clean.waitForTimeout(400);
  if (
    !(await clean
      .locator("#pi-surface")
      .isVisible()
      .catch(() => false))
  ) {
    await clean.locator('.pi-root .dv-tab[data-tab-panel-id="surface"]').first().click();
    await clean.waitForTimeout(300);
  }
  assert.equal(await clean.locator("#pi-surface").inputValue(), "mobius");
  if (
    !(await clean
      .locator(".pi-root #pi-pattern")
      .isVisible()
      .catch(() => false))
  ) {
    await clean.locator('.pi-root .dv-tab[data-tab-panel-id="pattern"]').first().click();
    await clean.waitForTimeout(600);
  }
  const replayedNote = (await clean.locator(".pi-root .pi-note").allTextContents()).find((t) =>
    /step\s+\d+/.test(t),
  );
  console.log("REPLAYED_TURMITE_NOTE:", replayedNote);
  assert(replayedNote, "Expected replayed turmite note");
  const replayedSteps = Number(/step\s+(\d+)/.exec(replayedNote)[1]);
  assert.equal(replayedSteps, authorSteps, "Replayed step count must match shared step count");

  // Click Open in Exoskeleton -> full workspace with new id
  await clean.locator("button", { hasText: "Open in Exoskeleton" }).click();
  await clean.waitForSelector(".exo-doc-edge", { timeout: 10000 });
  await clean.waitForTimeout(400);
  assert.equal(
    await clean.evaluate(() => location.hash),
    "",
    "Hash cleared on Open in Exoskeleton",
  );
  assert.equal(cleanGuards.errors.length, 0, JSON.stringify(cleanGuards.errors));
  assert.equal(cleanGuards.offHost.length, 0, JSON.stringify(cleanGuards.offHost));
  await cleanCtx.close();

  // 3. Open single-panel Möbius Langton's ant link on iPhone 15
  const phoneCtx = await browser.newContext({ ...devices["iPhone 15"] });
  const phone = await phoneCtx.newPage();
  const phoneGuards = attachGuards(phone);
  await phone.goto(`${ORIGIN}/${panelFragment}`, { waitUntil: "networkidle" });
  await phone.waitForSelector(".exo-shared-panel .pi-root canvas", { timeout: 10000 });
  await phone.waitForTimeout(900);
  const phoneOverflow = await phone.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.equal(phoneOverflow, 0, `Expected 0 phone overflow, got ${phoneOverflow}`);
  await phone.screenshot({ path: path.join(OUT, "share-turmite-mobius-phone.png") });
  assert.equal(phoneGuards.errors.length, 0, JSON.stringify(phoneGuards.errors));
  assert.equal(phoneGuards.offHost.length, 0, JSON.stringify(phoneGuards.offHost));
  await phoneCtx.close();

  // 4. Webview click-to-load consent check (zero iframe mounted until tap!)
  const wvFrag = encodeShareNode(
    singlePanelWorkspace("webview", "webview", "webview", { url: `${ORIGIN}/popout.html` }),
    "panel",
  );
  const wvCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const wv = await wvCtx.newPage();
  const wvGuards = attachGuards(wv);
  await wv.goto(`${ORIGIN}/${wvFrag}`, { waitUntil: "networkidle" });
  await wv.waitForSelector(".webview-consent", { timeout: 10000 });
  assert.equal(
    await wv.locator("iframe.webview-frame").count(),
    0,
    "Iframe must not load before tap",
  );
  const wvUrlText = (await wv.locator(".webview-consent__url").textContent())?.trim();
  assert.equal(wvUrlText, `${ORIGIN}/popout.html`);
  await wv.locator("button.webview-consent__load").click();
  await wv.waitForSelector("iframe.webview-frame", { timeout: 5000 });
  assert.equal(wvGuards.errors.length, 0, JSON.stringify(wvGuards.errors));
  assert.equal(wvGuards.offHost.length, 0, JSON.stringify(wvGuards.offHost));
  await wvCtx.close();
  console.log("WEBVIEW_CONSENT_VERIFIED: true");

  // 5. Shared workspace never overwrites existing workspace with same id + broken link leaves saved state untouched
  const safeCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const safe = await safeCtx.newPage();
  const safeGuards = attachGuards(safe);
  await safe.goto(`${ORIGIN}/`, { waitUntil: "networkidle" });
  await safe.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await safe.waitForTimeout(500);
  const beforeWorkspaces = await safe.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.includes("exoskeleton_web_state"));
    const st = key ? JSON.parse(localStorage.getItem(key)) : null;
    return st
      ? {
          key,
          ids: Object.keys(st.workspaces),
          names: Object.values(st.workspaces).map((w) => w.name),
        }
      : null;
  });
  assert(beforeWorkspaces, "Expected saved workspace in localStorage");

  // Open broken link -> plain error message, saved workspaces untouched
  await safe.goto(`${ORIGIN}/#v1:broken!!!truncated`, { waitUntil: "networkidle" });
  await safe.waitForSelector(".exo-share-notice--error", { timeout: 8000 });
  const errMsg = (await safe.locator(".exo-share-notice--error").textContent()) ?? "";
  assert(/left untouched/i.test(errMsg), `Expected untouched message, got: ${errMsg}`);
  const afterBroken = await safe.evaluate(
    (k) => Object.keys(JSON.parse(localStorage.getItem(k)).workspaces),
    beforeWorkspaces.key,
  );
  assert.deepEqual(
    afterBroken,
    beforeWorkspaces.ids,
    "Broken link must not alter saved workspaces",
  );
  console.log("BROKEN_LINK_SAFE: true");

  // Open valid workspace link carrying same id "default" -> creates NEW workspace id, preserves original
  await safe.goto(`${ORIGIN}/${wsFragment}`, { waitUntil: "networkidle" });
  await safe.waitForSelector(".exo-doc-edge", { timeout: 10000 });
  await safe.waitForTimeout(500);
  const afterImport = await safe.evaluate((k) => {
    const st = JSON.parse(localStorage.getItem(k));
    return { activeId: st.activeWorkspaceId, ids: Object.keys(st.workspaces) };
  }, beforeWorkspaces.key);
  assert.equal(
    afterImport.ids.length,
    beforeWorkspaces.ids.length + 1,
    `Expected shared workspace to add a new id, got ${JSON.stringify(afterImport)} vs ${JSON.stringify(beforeWorkspaces)}`,
  );
  for (const oldId of beforeWorkspaces.ids) {
    assert(afterImport.ids.includes(oldId), `Original workspace ${oldId} must remain intact`);
  }
  assert.equal(safeGuards.errors.length, 0, JSON.stringify(safeGuards.errors));
  assert.equal(safeGuards.offHost.length, 0, JSON.stringify(safeGuards.offHost));
  await safeCtx.close();
  console.log("WORKSPACE_NO_OVERWRITE_VERIFIED: true");

  // 6. Sweep EVERY active web panel type as a single-panel share link on desktop & iPhone 15
  const panelChecks = [
    ["editor", { viewMode: "reading" }],
    ["tempo-clock", { bpm: 137, playing: false }],
    ["piano", {}],
    ["scope", { logVisible: false }],
    ["json-tree", {}],
    ["json-circles", {}],
    ["json-mass", {}],
    ["json-cytoscape", {}],
    ["json-graph", {}],
    ["json-graph3d", {}],
    ["json-graph3d-inspect", {}],
    ["json-dyadic", {}],
    ["text-viewer", {}],
    ["topology-extract", { provider: "openrouter", model: "google/gemini-2.5-flash" }],
    ["json-attention", {}],
    ["json-cosmos", {}],
    ["json-containment", {}],
    ["textual-graph", { edgeLabels: false }],
    ["pipeline-graph", { flow: "wrapped", edgeLabels: true }],
    ["rmix-bae", {}],
    ["wheelz", {}],
    ["synth", { presetId: "warm-pad" }],
    ["instrument", {}],
    ["expressive-player", { octaveOffset: 1 }],
    ["clip-sequencer", {}],
    ["signal-patchbay", {}],
  ];

  const deskSweepCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const deskSweep = await deskSweepCtx.newPage();
  const deskSweepGuards = attachGuards(deskSweep);
  let currentSweepPanel = "";
  const unexpectedDeskErrors = [];
  deskSweep.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    // Pre-existing React duplicate-key warning inside json-containment on Berry Thief (off-limits per Harold's rule).
    if (
      text.includes("Encountered two children with the same key") &&
      /\b(apartment|zayne-rooms|pots)\b/.test(text)
    ) {
      return;
    }
    unexpectedDeskErrors.push(`${currentSweepPanel}: ${text}`);
  });
  for (const [comp, params] of panelChecks) {
    currentSweepPanel = comp;
    const frag = encodeShareNode(singlePanelWorkspace(comp, comp, comp, params), "panel");
    await deskSweep.goto(`${ORIGIN}/${frag}`, { waitUntil: "domcontentloaded" });
    await deskSweep.waitForSelector(".exo-shared-panel", { timeout: 10000 });
    await deskSweep.waitForTimeout(350);
    // Quick setting check on representative stateful panels
    if (comp === "tempo-clock") {
      const bpm = await deskSweep.locator("input.tempo-clock-bpm").inputValue();
      assert.equal(bpm, "137", "tempo-clock bpm must restore from share link");
    }
    if (comp === "expressive-player") {
      const txt = (await deskSweep.locator(".exo-shared-panel").textContent()) ?? "";
      assert(
        txt.includes("Oct +1"),
        `expressive-player octaveOffset must restore, got: ${txt.slice(0, 120)}`,
      );
    }
    if (comp === "scope") {
      assert.equal(
        await deskSweep.locator(".scope-log").count(),
        0,
        "scope logVisible=false must restore",
      );
    }
  }
  assert.equal(
    unexpectedDeskErrors.length,
    0,
    `Desktop sweep errors: ${JSON.stringify(unexpectedDeskErrors)}`,
  );
  assert.equal(
    deskSweepGuards.offHost.length,
    0,
    `Desktop sweep off-host: ${JSON.stringify(deskSweepGuards.offHost)}`,
  );
  await deskSweepCtx.close();
  console.log(`ALL_PANEL_TYPES_DESKTOP_OK: ${panelChecks.length}`);

  const phoneSweepCtx = await browser.newContext({ ...devices["iPhone 15"] });
  const phoneSweep = await phoneSweepCtx.newPage();
  const phoneSweepGuards = attachGuards(phoneSweep);
  let currentPhonePanel = "";
  const unexpectedPhoneErrors = [];
  phoneSweep.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (
      text.includes("Encountered two children with the same key") &&
      /\b(apartment|zayne-rooms|pots)\b/.test(text)
    ) {
      return;
    }
    unexpectedPhoneErrors.push(`${currentPhonePanel}: ${text}`);
  });
  for (const [comp, params] of panelChecks) {
    currentPhonePanel = comp;
    const frag = encodeShareNode(singlePanelWorkspace(comp, comp, comp, params), "panel");
    await phoneSweep.goto(`${ORIGIN}/${frag}`, { waitUntil: "domcontentloaded" });
    await phoneSweep.waitForSelector(".exo-shared-panel", { timeout: 10000 });
    await phoneSweep.waitForTimeout(250);
    const ov = await phoneSweep.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    assert.equal(ov, 0, `Phone overflow on ${comp}: ${ov}px`);
  }
  assert.equal(
    unexpectedPhoneErrors.length,
    0,
    `Phone sweep errors: ${JSON.stringify(unexpectedPhoneErrors)}`,
  );
  assert.equal(
    phoneSweepGuards.offHost.length,
    0,
    `Phone sweep off-host: ${JSON.stringify(phoneSweepGuards.offHost)}`,
  );
  await phoneSweepCtx.close();
  console.log(`ALL_PANEL_TYPES_PHONE_OK: ${panelChecks.length}`);

  console.log("ALL_SHARE_LINK_SMOKE_PASSED: true");
} finally {
  await browser.close();
}
