import assert from "node:assert/strict";
import { chromium, devices } from "playwright-core";

const PORT = process.env.PORT ?? process.argv[2] ?? "3807";
const ORIGIN = `http://localhost:${PORT}`;
const WS_ORIGIN = `ws://localhost:${PORT}`;
const URL = `${ORIGIN}/`;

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
  await page.waitForTimeout(600);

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
    layout.panels["webview"] = nextPanel;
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
  assert(noteText && noteText.toLowerCase().includes("refuse"), "Expected framing refusal note");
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
