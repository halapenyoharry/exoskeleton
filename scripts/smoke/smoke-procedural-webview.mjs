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
});

try {
  // 1. Desktop 1440x900: procedural-image flip relief switch + webview Open beside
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

  // Pre-seed a saved workspace with webview pointed at localhost:PORT so opening
  // webview NEVER requests dockview.dev off-host!
  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await page.waitForTimeout(800);

  // A. Procedural Image: verify "Relief on one-sided surfaces" shows ONLY on flip surfaces (Möbius, Klein)
  await page.locator(".dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(250);
  await page.locator(".menu-panel button", { hasText: "procedural-image" }).first().click();
  await page.waitForSelector("#pi-surface", { timeout: 10000 });
  await page.waitForTimeout(1200);

  // A0. Light & Camera pane + default greeble luminance check
  async function measureCanvasLuminance() {
    const pngBuf = await page.locator(".pi-root canvas").first().screenshot();
    const b64 = pngBuf.toString("base64");
    const stats = await page.evaluate(async (src) => {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = `data:image/png;base64,${src}`;
      });
      const tmp = document.createElement("canvas");
      tmp.width = img.width;
      tmp.height = img.height;
      const ctx = tmp.getContext("2d");
      if (!ctx) return { meanLum: 0, nonBgMeanLum: 0 };
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, tmp.width, tmp.height).data;
      let sum = 0;
      let nonBgSum = 0;
      let nonBgCount = 0;
      const px = tmp.width * tmp.height;
      for (let i = 0; i < data.length; i += 4) {
        const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        sum += l;
        if (l > 20) {
          nonBgSum += l;
          nonBgCount++;
        }
      }
      return {
        meanLum: +(sum / px).toFixed(2),
        nonBgMeanLum: nonBgCount ? +(nonBgSum / nonBgCount).toFixed(2) : 0,
      };
    }, b64);
    return { pngBuf, ...stats };
  }

  const defaultShot = await measureCanvasLuminance();
  fs.writeFileSync(path.join(OUT, "procedural-light-default.png"), defaultShot.pngBuf);
  console.log("LIGHT_DEFAULT_LUM:", defaultShot.meanLum, "NON_BG:", defaultShot.nonBgMeanLum);
  // 85% of measured dev baseline (80.81) => 68.69 (vs main baseline 49.0)
  assert(
    defaultShot.meanLum >= 68,
    `Expected default greeble mean luminance >= 68, got ${defaultShot.meanLum}`,
  );

  const elevationInput = page.locator(".pi-root #pi-light-elevation");
  if (!(await elevationInput.isVisible().catch(() => false))) {
    await page.locator('.pi-root .dv-tab[data-tab-panel-id="camera"]').first().click();
    await page.waitForTimeout(250);
  }
  await elevationInput.waitFor({ state: "visible", timeout: 8000 });
  await elevationInput.fill("15");
  await elevationInput.dispatchEvent("input");
  await elevationInput.dispatchEvent("change");
  await page.locator(".pi-root button", { hasText: /^Top$/ }).first().click();
  await page.waitForTimeout(600);
  const topShot = await measureCanvasLuminance();
  fs.writeFileSync(path.join(OUT, "procedural-light-top.png"), topShot.pngBuf);
  console.log("LIGHT_TOP_LUM:", topShot.meanLum, "NON_BG:", topShot.nonBgMeanLum);
  assert(
    !defaultShot.pngBuf.equals(topShot.pngBuf),
    "Expected canvas to change after changing light elevation and clicking Top view",
  );
  await page.locator(".pi-root button", { hasText: "Reset view" }).first().click();
  await page.waitForTimeout(250);
  await page.locator('.pi-root .dv-tab[data-tab-panel-id="surface"]').first().click();
  await page.waitForTimeout(250);

  // Find the Surface select in procedural-image
  const surfaceSelect = page.locator("#pi-surface");
  await surfaceSelect.waitFor({ state: "visible", timeout: 8000 });
  const reliefSelect = page.locator("#pi-one-sided-relief");

  // Pick torus (wrap/wrap) -> relief select MUST be hidden
  await surfaceSelect.selectOption("torus");
  await page.waitForTimeout(250);
  const torusHasRelief =
    (await reliefSelect.count()) > 0 && (await reliefSelect.first().isVisible());
  console.log("TORUS_HAS_RELIEF_SWITCH:", torusHasRelief);
  assert.equal(torusHasRelief, false, "Torus (no flip join) must not show one-sided relief switch");

  // Pick mobius (flip/open) -> relief select MUST be visible with default "both"
  await surfaceSelect.selectOption("mobius");
  await page.waitForTimeout(250);
  const mobiusVisible = await reliefSelect.isVisible();
  const mobiusVal = await reliefSelect.inputValue();
  console.log("MOBIUS_RELIEF_SWITCH:", mobiusVisible, "DEFAULT:", mobiusVal);
  assert.equal(mobiusVisible, true, "Möbius strip must show one-sided relief switch");
  assert.equal(mobiusVal, "both", "Default relief mode must be 'both'");

  // Pick klein (flip/wrap) -> relief select MUST be visible; switch to all 3 options
  await surfaceSelect.selectOption("klein");
  await page.waitForTimeout(250);
  assert.equal(
    await reliefSelect.isVisible(),
    true,
    "Klein bottle must show one-sided relief switch",
  );
  for (const mode of ["flip", "one-way", "both"]) {
    await reliefSelect.selectOption(mode);
    await page.waitForTimeout(150);
    assert.equal(await reliefSelect.inputValue(), mode);
  }
  console.log("KLEIN_RELIEF_MODES_VERIFIED: true");

  // A2. Langton's ant pattern: runs steps, renders non-uniform canvas, save screenshot
  await surfaceSelect.selectOption("plane");
  await page.waitForTimeout(250);
  const patternSelect = page.locator(".pi-root #pi-pattern");
  if (!(await patternSelect.isVisible().catch(() => false))) {
    await page.locator('.pi-root .dv-tab[data-tab-panel-id="pattern"]').first().click();
    await page.waitForTimeout(250);
  }
  await patternSelect.waitFor({ state: "visible", timeout: 8000 });
  await patternSelect.selectOption("turmite");
  await page.waitForTimeout(1800);
  const turmiteNotes = await page.locator(".pi-root .pi-note").allTextContents();
  const turmiteNote = turmiteNotes.find((t) => /step\s+\d+/.test(t)) ?? "";
  console.log("TURMITE_NOTE:", turmiteNote);
  const stepMatch = /step\s+(\d+)/.exec(turmiteNote);
  assert(stepMatch && Number(stepMatch[1]) > 0, `Expected turmite steps > 0, got "${turmiteNote}"`);

  async function countCanvasDistinctColors() {
    const pngBuf = await page.locator(".pi-root canvas").first().screenshot();
    const b64 = pngBuf.toString("base64");
    return await page.evaluate(async (src) => {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = `data:image/png;base64,${src}`;
      });
      const tmp = document.createElement("canvas");
      tmp.width = 64;
      tmp.height = 64;
      const ctx = tmp.getContext("2d");
      if (!ctx) return 0;
      ctx.drawImage(img, 0, 0, 64, 64);
      const data = ctx.getImageData(0, 0, 64, 64).data;
      const colors = new Set();
      for (let i = 0; i < data.length; i += 4) {
        colors.add(`${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`);
      }
      return colors.size;
    }, b64);
  }

  await page.screenshot({ path: path.join(OUT, "procedural-turmite-desktop.png") });
  const turmiteDistinct = await countCanvasDistinctColors();
  console.log("TURMITE_DISTINCT_COLORS:", turmiteDistinct);
  assert(
    turmiteDistinct > 1,
    `Expected Langton's ant canvas to have >1 colour, got ${turmiteDistinct}`,
  );

  // A2b. Langton's ant as height casts visible shadows onto the plane
  await page.locator(".pi-root #pi-as").selectOption("height");
  await page.locator(".pi-root #pi-grid").selectOption("64");
  const turmiteAnts = page.locator(".pi-root #pi-ants");
  await turmiteAnts.fill("4");
  await turmiteAnts.dispatchEvent("input");
  await turmiteAnts.dispatchEvent("change");
  const turmiteRate = page.locator(".pi-root #pi-rate");
  await turmiteRate.fill("2000");
  await turmiteRate.dispatchEvent("input");
  await turmiteRate.dispatchEvent("change");
  const turmiteAmount = page.locator(".pi-root #pi-amount");
  await turmiteAmount.fill("160");
  await turmiteAmount.dispatchEvent("input");
  await turmiteAmount.dispatchEvent("change");
  await page.waitForTimeout(1200);

  await page.locator('.pi-root .dv-tab[data-tab-panel-id="surface"]').first().click();
  await page.waitForTimeout(200);
  await page.locator(".pi-root #pi-running").uncheck();
  await page.waitForTimeout(800);

  await page.locator('.pi-root .dv-tab[data-tab-panel-id="camera"]').first().click();
  await page.waitForTimeout(200);
  await elevationInput.fill("25");
  await elevationInput.dispatchEvent("input");
  await elevationInput.dispatchEvent("change");
  await page.waitForTimeout(400);

  const reliefOnBuf = await page.locator(".pi-root canvas").first().screenshot();
  fs.writeFileSync(path.join(OUT, "procedural-relief-shadows-on.png"), reliefOnBuf);
  await page.locator(".pi-root #pi-light-shadows").uncheck();
  await page.waitForTimeout(400);
  const reliefOffBuf = await page.locator(".pi-root canvas").first().screenshot();
  fs.writeFileSync(path.join(OUT, "procedural-relief-shadows-off.png"), reliefOffBuf);

  const shadowDiff = await page.evaluate(
    async ([a, b]) => {
      const load = (src) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/png;base64,${src}`;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const tmp = document.createElement("canvas");
      tmp.width = ia.width;
      tmp.height = ia.height;
      const ctx = tmp.getContext("2d");
      if (!ctx) return { count: 0, px: 0, pct: 0 };
      ctx.drawImage(ia, 0, 0);
      const da = ctx.getImageData(0, 0, tmp.width, tmp.height).data;
      ctx.drawImage(ib, 0, 0);
      const db = ctx.getImageData(0, 0, tmp.width, tmp.height).data;
      let count = 0;
      const px = tmp.width * tmp.height;
      for (let i = 0; i < da.length; i += 4) {
        const la = 0.2126 * da[i] + 0.7152 * da[i + 1] + 0.0722 * da[i + 2];
        const lb = 0.2126 * db[i] + 0.7152 * db[i + 1] + 0.0722 * db[i + 2];
        if (Math.abs(la - lb) > 8) count++;
      }
      return { count, px, pct: +((count / px) * 100).toFixed(2) };
    },
    [reliefOnBuf.toString("base64"), reliefOffBuf.toString("base64")],
  );
  console.log("RELIEF_SHADOW_DIFF_PX:", JSON.stringify(shadowDiff));
  assert(
    shadowDiff.count >= shadowDiff.px * 0.005,
    `Expected >= 0.5% pixels to differ with relief shadows toggled, got ${shadowDiff.count}/${shadowDiff.px} (${shadowDiff.pct}%)`,
  );

  // Restore shadows, clock, and colour mode for subsequent checks
  await page.locator(".pi-root #pi-light-shadows").check();
  await page.locator('.pi-root .dv-tab[data-tab-panel-id="surface"]').first().click();
  await page.waitForTimeout(200);
  await page.locator(".pi-root #pi-running").check();
  await page.locator('.pi-root .dv-tab[data-tab-panel-id="pattern"]').first().click();
  await page.waitForTimeout(200);
  await page.locator(".pi-root #pi-as").selectOption("colour");
  await page.waitForTimeout(200);

  // A3. Fractals pattern: renders Mandelbrot, note shows zoom, non-uniform canvas, save screenshot
  await patternSelect.selectOption("fractals");
  await page.waitForTimeout(1200);
  const fractalNotes = await page.locator(".pi-root .pi-note").allTextContents();
  const fractalNote = fractalNotes.find((t) => /zoom/i.test(t)) ?? "";
  console.log("FRACTAL_NOTE:", fractalNote);
  assert(
    /Mandelbrot/i.test(fractalNote),
    `Expected fractal note to mention Mandelbrot, got "${fractalNote}"`,
  );
  await page.screenshot({ path: path.join(OUT, "procedural-fractals-desktop.png") });
  const fractalDistinct = await countCanvasDistinctColors();
  console.log("FRACTAL_DISTINCT_COLORS:", fractalDistinct);
  assert(
    fractalDistinct > 4,
    `Expected Fractals canvas to have >4 colours, got ${fractalDistinct}`,
  );

  // Wait for App.tsx's debounced save (400ms) to flush before editing localStorage
  // so beforeunload does not overwrite our injected webview panel on reload.
  await page.waitForTimeout(700);

  // B. Webview: seed localStorage with webview URL = localhost:PORT/ BEFORE adding it,
  // or inject a saved workspace holding webview with params.url = localhost:PORT/
  const rawState = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.includes("exoskeleton_web_state"));
    return key ? { key, val: localStorage.getItem(key) } : null;
  });
  assert(rawState?.val, "Expected saved exoskeleton web state in localStorage");

  // Add webview using the exact shape of an existing serialized panel in localStorage,
  // with url="localhost:PORT/" so the iframe never requests dockview.dev off-host.
  const injected = await page.evaluate(({ key, val }) => {
    const st = JSON.parse(val);
    const ws = st.workspaces[st.activeWorkspaceId];
    const layout = ws.layout;
    const firstLeaf = (function findLeaf(node) {
      if (!node) return null;
      if (node.type === "leaf") return node;
      if (Array.isArray(node.data)) {
        for (const c of node.data) {
          const found = findLeaf(c);
          if (found) return found;
        }
      }
      return null;
    })(layout.grid.root);
    const templateKey =
      Object.keys(layout.panels).find((k) => k === "json-graph") ?? Object.keys(layout.panels)[0];
    const template = layout.panels[templateKey];
    const nextPanel = structuredClone(template);
    nextPanel.id = "webview";
    nextPanel.title = "webview";
    nextPanel.contentComponent = "webview";
    nextPanel.params = { url: `${origin}/popout.html` };
    if (nextPanel.view && typeof nextPanel.view === "object") {
      nextPanel.view.content = { ...(nextPanel.view.content ?? {}), id: "webview" };
    }
    delete nextPanel.tabComponent;
    layout.panels.webview = nextPanel;
    firstLeaf.data.views.push("webview");
    firstLeaf.data.activeView = "webview";
    localStorage.setItem(key, JSON.stringify(st));
    return { templateKey, firstLeafViews: firstLeaf.data.views };
  }, rawState);
  console.log("INJECTED_WEBVIEW:", injected);

  // Also guard the reload against any accidental off-host iframe load
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".webview-open-beside", { timeout: 10000 });
  await page.waitForTimeout(400);

  // Confirm plain note is shown and URL bar holds localhost:PORT/
  const noteText = (await page.locator(".webview-note").textContent())?.trim();
  const urlVal = await page
    .locator(".panel-toolbar input, input.webview-url, .webview-panel input")
    .first()
    .inputValue();
  console.log("WEBVIEW_NOTE:", noteText);
  console.log("WEBVIEW_URL_INPUT:", urlVal);
  assert(noteText?.toLowerCase().includes("refuse"), "Expected framing refusal note");
  assert.equal(urlVal, `${ORIGIN}/popout.html`);

  // Click "Open beside" and capture the newly opened page via context.on("page")
  const [popup] = await Promise.all([
    ctx.waitForEvent("page", { timeout: 8000 }),
    page.locator("button.webview-open-beside", { hasText: "Open beside" }).click(),
  ]);
  await popup.waitForLoadState("domcontentloaded");
  const popupUrl = popup.url();
  console.log("OPEN_BESIDE_URL:", popupUrl);
  assert.equal(popupUrl, `${ORIGIN}/popout.html`);
  await popup.close();

  console.log("DESKTOP_EXTRA_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("DESKTOP_EXTRA_OFF_HOST:", JSON.stringify(offHost));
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

  // 2. iPhone 15 profile check (0 overflow, 0 errors, 0 off-host)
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
  await pPage.waitForTimeout(1000);
  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  console.log("PHONE_EXTRA_OVERFLOW_PX:", overflow);
  console.log("PHONE_EXTRA_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("PHONE_EXTRA_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0);
  assert.equal(pErrors.length, 0);
  assert.equal(pOffHost.length, 0);
  await phoneCtx.close();

  console.log("ALL_EXTRA_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
