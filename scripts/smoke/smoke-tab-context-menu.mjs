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
  // ── 1. Desktop 1440x900 ─────────────────────────────────────────────
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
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
  await page.waitForTimeout(1000);

  // Structural edge tab right-click: only "Copy OSC address"
  const docTab = page.locator(".exo-doc-edge .dv-tab", { hasText: "bundles" }).first();
  await docTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  const edgeMenuItems = await page
    .locator(".dv-context-menu .dv-context-menu-item")
    .allTextContents();
  console.log("EDGE_TAB_MENU_ITEMS:", edgeMenuItems);
  assert.deepEqual(
    edgeMenuItems.map((s) => s.trim()),
    ["Copy OSC address"],
  );
  await page.keyboard.press("Escape");
  await page.waitForSelector(".dv-context-menu", { state: "detached", timeout: 3000 });

  // Paste a second bundle so Switch bundle is actionable
  const secondBundleJson = JSON.stringify({
    metadata: { title: "Menu Probe" },
    nodes: [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ],
    links: [{ source: "a", target: "b", label: "links" }],
  });
  await page.locator(".bundle-drawer").evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, secondBundleJson);
  await page.waitForTimeout(350);

  // Spawn 3D-Inspect on Berry Thief
  await page
    .locator('select[aria-label="New view of Berry Thief"]')
    .selectOption("json-graph3d-inspect");
  await page.waitForTimeout(500);

  const inspectTab = page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
    )
    .first();
  const inspectGroup = page
    .locator(".dv-groupview:not(.dv-groupview-edge)")
    .filter({ has: page.locator('.dv-tab[data-tab-panel-id="json-graph3d-inspect"]') })
    .first();

  // Add a blank tab to 3D-Inspect's group (index 1) so we have multiple tabs in one group
  await inspectGroup.locator('.header-btn[aria-label^="new blank tab"]').click();
  await page.waitForTimeout(250);

  // Right-click the 3D-Inspect tab
  await inspectTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  const gridMenuItems = await page
    .locator(".dv-context-menu .dv-context-menu-item")
    .allTextContents();
  console.log("GRID_TAB_MENU_ITEMS:", gridMenuItems);
  for (const required of [
    "Close",
    "Close Others",
    "Close to the Left",
    "Close to the Right",
    "Maximize",
    "Float",
    "Open in New Window",
    "Pin tab",
    "Bundle: ✓ Berry Thief",
    "Switch bundle: Menu Probe",
    "Unplug bundle",
    "Duplicate",
    "Share This Panel",
    "Copy OSC address",
  ]) {
    assert(
      gridMenuItems.some((s) => s.trim() === required),
      `Expected context menu item "${required}", got ${JSON.stringify(gridMenuItems)}`,
    );
  }
  await page.screenshot({ path: `${OUT}/desktop-tab-context-menu-${PORT}.png` });
  await page.keyboard.press("Escape");
  await page.waitForSelector(".dv-context-menu", { state: "detached", timeout: 3000 });

  // Pin the blank tab (at index 1) -> verify it gets .dv-tab--pinned/.exo-tab--pinned and moves to index 0!
  const blankTab = inspectGroup.locator('.dv-tab[data-tab-panel-id^="blank-"]').first();
  const blankPanelId = await blankTab.getAttribute("data-tab-panel-id");
  await blankTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Pin tab" }).click();
  await page.waitForTimeout(250);

  const pinnedMovedToFirst = await inspectGroup
    .locator(".dv-tab")
    .first()
    .evaluate(
      (el, expectedId) =>
        el.getAttribute("data-tab-panel-id") === expectedId &&
        el.classList.contains("dv-tab--pinned") &&
        !!el.querySelector(".exo-tab--pinned"),
      blankPanelId,
    );
  console.log("PINNED_MOVED_TO_INDEX_0:", pinnedMovedToFirst);
  assert.equal(
    pinnedMovedToFirst,
    true,
    "Pinning index-1 tab should mark .dv-tab--pinned/.exo-tab--pinned and move to left prefix",
  );

  // From 3D-Inspect (index 1, unpinned), "Close to the Left" must be disabled because index 0 is pinned!
  await inspectTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  const closeLeftDisabled = await page
    .locator(".dv-context-menu-item", { hasText: "Close to the Left" })
    .evaluate((el) => el.classList.contains("dv-context-menu-item--disabled"));
  console.log("CLOSE_LEFT_DISABLED_WHEN_LEFT_IS_PINNED:", closeLeftDisabled);
  assert.equal(
    closeLeftDisabled,
    true,
    "Close to the Left must disable when only pinned tabs are left",
  );
  await page.keyboard.press("Escape");
  await page.waitForSelector(".dv-context-menu", { state: "detached", timeout: 3000 });

  // Unpin blank tab and close it via context menu
  await blankTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Unpin tab" }).click();
  await page.waitForTimeout(200);
  await blankTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: /^Close$/ }).click();
  await page.waitForTimeout(200);

  // Collapse the document edge so the duplicated group has full width in the grid
  await docTab.click();
  await page.waitForTimeout(250);

  // Duplicate 3D-Inspect -> spawns a new group
  const groupCountBeforeDup = await page.locator(".dv-groupview:not(.dv-groupview-edge)").count();
  await inspectTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Duplicate" }).click();
  await page.waitForTimeout(500);
  const groupCountAfterDup = await page.locator(".dv-groupview:not(.dv-groupview-edge)").count();
  console.log("GROUP_COUNT_DUP:", groupCountBeforeDup, "->", groupCountAfterDup);
  assert(groupCountAfterDup > groupCountBeforeDup, "Duplicate should spawn a new group on desktop");

  // Switch bundle & Unplug bundle on the duplicated tab
  const dupTab = page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id^="json-graph3d-inspect-"]',
    )
    .first();
  await dupTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Switch bundle: Menu Probe" }).click();
  await page.waitForTimeout(300);

  await dupTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Unplug bundle" }).click();
  await page.waitForTimeout(300);

  // Copy OSC address & Close
  await dupTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Copy OSC address" }).click();
  await page.waitForTimeout(150);

  await dupTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: /^Close$/ }).click();
  await page.waitForTimeout(250);

  console.log("DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("DESKTOP_OFF_HOST:", JSON.stringify(offHost));
  assert.equal(
    consoleErrors.length,
    0,
    `Unexpected console errors: ${JSON.stringify(consoleErrors)}`,
  );
  assert.equal(offHost.length, 0, `Unexpected off-host requests: ${JSON.stringify(offHost)}`);
  await desktopCtx.close();

  // ── 2. iPhone 15 touch long-press ───────────────────────────────────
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
  await pPage.waitForTimeout(1200);

  const phoneTab = pPage.locator(".dv-groupview:not(.dv-groupview-edge) .dv-tab").first();
  const box = await phoneTab.boundingBox();
  assert(box, "Expected a visible grid tab on iPhone 15");

  const client = await phoneCtx.newCDPSession(pPage);
  const cx = Math.round(box.x + box.width / 2);
  const cy = Math.round(box.y + box.height / 2);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: cx, y: cy, id: 1 }],
  });
  await pPage.waitForTimeout(650);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

  await pPage.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  const phoneMenuItems = await pPage
    .locator(".dv-context-menu .dv-context-menu-item")
    .allTextContents();
  console.log("PHONE_LONG_PRESS_MENU_ITEMS:", phoneMenuItems);
  assert.equal(
    phoneMenuItems.some((s) => s.trim() === "Float"),
    false,
    "Phone menu must omit Float",
  );
  assert.equal(
    phoneMenuItems.some((s) => s.trim() === "Open in New Window"),
    false,
    "Phone menu must omit Open in New Window",
  );
  assert(
    phoneMenuItems.some((s) => s.trim() === "Copy OSC address"),
    "Phone menu must include Copy OSC address",
  );

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-tab-context-menu-${PORT}.png` });
  console.log("PHONE_OVERFLOW_PX:", overflow);
  assert.equal(overflow, 0, `Expected 0px phone overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_TAB_CONTEXT_MENU_SMOKE_PASSED: true");
} finally {
  await browser.close();
}
