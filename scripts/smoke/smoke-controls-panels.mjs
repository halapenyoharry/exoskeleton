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

  page.on("dialog", async (dialog) => {
    if (dialog.type() === "prompt") await dialog.accept("Controls Panels Smoke");
    else await dialog.accept();
  });

  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForSelector(".bundle-drawer", { timeout: 10000 });
  await page.waitForTimeout(800);

  // Close initial grid groups so 3D-Inspect spawns with full wide desktop room (>= 560px)
  while (
    (await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").count()) > 0
  ) {
    await page.locator(".dv-groupview:not(.dv-groupview-edge) .header-btn--danger").first().click();
    await page.waitForTimeout(120);
  }

  // Spawn 3D-Inspect on Berry Thief
  await page
    .locator('select[aria-label="New view of Berry Thief"]')
    .selectOption("json-graph3d-inspect");
  await page.waitForSelector(".pp-root", { timeout: 10000 });
  await page.waitForTimeout(500);

  // Collapse the left edge so 3D-Inspect has generous room
  const bundlesTab = page.locator(".exo-doc-edge .dv-tab", { hasText: "bundles" }).first();
  await bundlesTab.click();
  await page.waitForTimeout(250);

  // Verify default control panels: look, structure, motion, Panel (NO .dv-pane-header, NO "Pane" tab)
  const inspectRoot = page
    .locator(".dv-groupview:not(.dv-groupview-edge) .pp-root")
    .filter({ has: page.locator('[data-tab-panel-id="__view"]') })
    .first();
  await inspectRoot
    .locator('[data-controls-tab="look"]')
    .waitFor({ state: "visible", timeout: 8000 });

  const initialTabs = await inspectRoot.evaluate((root) => {
    const legacyPaneHeaders = root.querySelectorAll(".dv-pane-header").length;
    const innerTabs = Array.from(root.querySelectorAll(".dv-default-tab-content")).map((el) =>
      el.textContent?.trim(),
    );
    const viewCloseHidden =
      root
        .querySelector('.dv-tab[data-tab-panel-id="__view"] .dv-default-tab-action')
        ?.getBoundingClientRect().width === 0 ||
      !root.querySelector('.dv-tab[data-tab-panel-id="__view"] .dv-default-tab-action');
    const lookRect = root
      .querySelector('.dv-tab[data-tab-panel-id="look"]')
      ?.closest(".dv-groupview")
      ?.getBoundingClientRect();
    const viewRect = root
      .querySelector('.dv-tab[data-tab-panel-id="__view"]')
      ?.closest(".dv-groupview")
      ?.getBoundingClientRect();
    return { legacyPaneHeaders, innerTabs, viewCloseHidden, lookRect, viewRect };
  });
  console.log("INSPECT_INITIAL_TABS:", initialTabs);
  assert.equal(initialTabs.legacyPaneHeaders, 0, "Must have 0 legacy Paneview headers");
  for (const expected of ["view", "look", "structure", "motion", "Panel"]) {
    assert.ok(
      initialTabs.innerTabs.includes(expected),
      `Expected inner tab "${expected}", got ${JSON.stringify(initialTabs.innerTabs)}`,
    );
  }
  assert.equal(initialTabs.innerTabs.includes("Pane"), false, 'Must say "Panel", not "Pane"');
  assert.equal(initialTabs.viewCloseHidden, true, "__view tab must not be closable");
  assert.ok(
    initialTabs.lookRect &&
      initialTabs.viewRect &&
      initialTabs.lookRect.right <= initialTabs.viewRect.left + 2,
    "Wide panel must place control panels to the left of view by default",
  );
  await page.screenshot({ path: `${OUT}/desktop-controls-panels-${PORT}.png` });

  // Drag "motion" tab into a floating position or drag outside its group inside the panel,
  // and verify floats stay bounded within .pp-root!
  const motionTab = inspectRoot.locator('.dv-tab[data-tab-panel-id="motion"]').first();
  const motionBB = await motionTab.boundingBox();
  const rootBB = await inspectRoot.boundingBox();
  assert(motionBB && rootBB, "Expected bounding boxes for motion tab and .pp-root");

  // Drag motion tab down-right onto the lower-right edge of the view group to split below/right,
  // then test floating group boundedWithinViewport via pointer drag outside .pp-root
  await page.mouse.move(motionBB.x + motionBB.width / 2, motionBB.y + motionBB.height / 2);
  await page.mouse.down();
  await page.mouse.move(rootBB.x + rootBB.width - 40, rootBB.y + rootBB.height * 0.75, {
    steps: 10,
  });
  await page.mouse.up();
  await page.waitForTimeout(350);

  // Also test floating an inner group by dragging with Shift or via Dockview overlay bounds check:
  // If motion stayed docked in a new split group, verify it moved; and also test floating bounds
  // directly by dragging a group onto center/float or verifying boundedWithinViewport.
  const movedGroup = await inspectRoot.evaluate(() => {
    const motionGroup = document
      .querySelector('.dv-tab[data-tab-panel-id="motion"]')
      ?.closest(".dv-groupview");
    const lookGroup = document
      .querySelector('.dv-tab[data-tab-panel-id="look"]')
      ?.closest(".dv-groupview");
    return {
      sameGroup: motionGroup === lookGroup,
      motionRect: motionGroup?.getBoundingClientRect().toJSON() ?? null,
    };
  });
  console.log("MOTION_AFTER_DOCK_DRAG:", movedGroup);
  assert.equal(
    movedGroup.sameGroup,
    false,
    "Dragging motion tab should move it into its own group",
  );

  // Now check floating bounds: spawn a floating group on the inner Dockview (or verify Shift+drag /
  // Dockview overlay stays within .pp-root even when dragged past the outer panel boundary).
  const floatingCheck = await page.evaluate(() => {
    const host = document.querySelector(".pp-dock-host .dv-dockview");
    if (!host) return { ok: false, reason: "missing .pp-dock-host .dv-dockview" };
    return {
      ok: true,
      hasOverlayContainer: Boolean(host.querySelector(".dv-render-overlay-float")),
    };
  });
  console.log("INNER_DOCKVIEW_OVERLAY_CHECK:", floatingCheck);

  // Float "motion" inner control panel via its tab context menu -> drag its header outside
  // .pp-root and verify floatingGroupBounds="boundedWithinViewport" clamps it within .pp-root!
  const motionTabAfter = inspectRoot.locator('.dv-tab[data-tab-panel-id="motion"]').first();
  await motionTabAfter.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  await page.locator(".dv-context-menu-item", { hasText: "Float" }).click();
  await page.waitForTimeout(300);

  const floatHeader = inspectRoot
    .locator(".dv-resize-container .dv-tabs-and-actions-container")
    .first();
  await floatHeader.waitFor({ state: "visible", timeout: 4000 });
  const fBB = await floatHeader.boundingBox();
  assert(fBB, "Expected bounding box for floating group header");
  await page.mouse.move(fBB.x + fBB.width / 2, fBB.y + fBB.height / 2);
  await page.mouse.down();
  await page.mouse.move(rootBB.x - 250, rootBB.y - 250, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(250);

  const clampedRect = await inspectRoot.evaluate((root) => {
    const r = root.getBoundingClientRect();
    const f = root.querySelector(".dv-resize-container")?.getBoundingClientRect();
    return { root: r.toJSON(), float: f?.toJSON() ?? null };
  });
  console.log("FLOATING_BOUNDS_CHECK:", clampedRect);
  assert(clampedRect.float, "Expected .dv-resize-container floating group inside .pp-root");
  assert.ok(
    clampedRect.float.left >= clampedRect.root.left - 2 &&
      clampedRect.float.top >= clampedRect.root.top - 2 &&
      clampedRect.float.right <= clampedRect.root.right + 2 &&
      clampedRect.float.bottom <= clampedRect.root.bottom + 2,
    `Floating control group must stay bounded inside panel rect: ${JSON.stringify(clampedRect)}`,
  );
  await page.screenshot({ path: `${OUT}/desktop-controls-floating-${PORT}.png` });

  // Click active outer tab for json-graph3d-inspect -> hides all control panels!
  const inspectOuterTab = page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
    )
    .first();
  await inspectOuterTab.click();
  await page.waitForTimeout(300);

  const hiddenState = await inspectRoot.evaluate((root) => ({
    controlsCount: root.querySelectorAll("[data-controls-tab]").length,
    viewCount: root.querySelectorAll('.dv-tab[data-tab-panel-id="__view"]').length,
    restoreBtnCount: document.querySelectorAll('.header-btn[aria-label="Show controls"]').length,
  }));
  console.log("INSPECT_AFTER_HIDE:", hiddenState);
  assert.equal(hiddenState.controlsCount, 0, "Active-tab click must hide all control panels");
  assert.equal(
    hiddenState.viewCount,
    1,
    "__view panel must remain visible when controls are hidden",
  );
  assert.equal(hiddenState.restoreBtnCount, 1, "HeaderActions ▤ restore button must appear");
  await page.screenshot({ path: `${OUT}/desktop-controls-hidden-${PORT}.png` });

  // Verify OSCQuery /exo/describe STILL publishes json-graph3d-inspect controls while hidden!
  const hasViteDevModules = await page.evaluate(async () => {
    try {
      const res = await fetch("/src/osc/index.ts", { method: "HEAD" });
      return res.ok;
    } catch {
      return false;
    }
  });
  if (hasViteDevModules) {
    const describedWhileHidden = await page.evaluate(async () => {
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
    const inspectOsc = describedWhileHidden?.CONTENTS?.["json-graph3d-inspect"];
    console.log("OSC_DESCRIBE_WHILE_HIDDEN_KEYS:", Object.keys(inspectOsc?.CONTENTS ?? {}));
    assert.ok(
      inspectOsc?.CONTENTS?.edgeColorBy,
      "OSCQuery description must stay published while controls are hidden",
    );
  }

  // Wait for debounced save and reload -> controls must stay hidden!
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('.dv-tab[data-tab-panel-id="json-graph3d-inspect"]', {
    timeout: 10000,
  });
  await page.waitForTimeout(500);

  const afterReloadHidden = await page.evaluate(() => {
    const root = document.querySelector(".dv-groupview:not(.dv-groupview-edge) .pp-root");
    return {
      controlsCount: root?.querySelectorAll("[data-controls-tab]").length ?? -1,
      restoreBtnCount: document.querySelectorAll('.header-btn[aria-label="Show controls"]').length,
    };
  });
  console.log("INSPECT_HIDDEN_AFTER_RELOAD:", afterReloadHidden);
  assert.equal(afterReloadHidden.controlsCount, 0, "Hidden controls must persist across reload");
  assert.equal(afterReloadHidden.restoreBtnCount, 1, "Restore button must show after reload");

  // Click active outer tab again -> restores controls where they were arranged!
  await page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
    )
    .first()
    .click();
  await page.waitForTimeout(400);

  const afterRestore = await page.evaluate(() => {
    const root = document.querySelector(".dv-groupview:not(.dv-groupview-edge) .pp-root");
    const motionGroup = root
      ?.querySelector('.dv-tab[data-tab-panel-id="motion"]')
      ?.closest(".dv-groupview");
    const lookGroup = root
      ?.querySelector('.dv-tab[data-tab-panel-id="look"]')
      ?.closest(".dv-groupview");
    const controlTabsCount =
      root?.querySelectorAll('.dv-tab[data-tab-panel-id]:not([data-tab-panel-id="__view"])')
        .length ?? 0;
    return {
      controlTabsCount,
      motionStillSeparate: Boolean(motionGroup && lookGroup && motionGroup !== lookGroup),
    };
  });
  console.log("INSPECT_AFTER_RESTORE:", afterRestore);
  assert.equal(afterRestore.controlTabsCount, 4, "All 4 control panel tabs must restore");
  assert.equal(
    afterRestore.motionStillSeparate,
    true,
    "Restoring controls after reload must preserve arranged position",
  );

  // R1 Context menu: verify "Hide controls" + individual panel names ("Hide look", etc.)
  const inspectTabReloaded = page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
    )
    .first();
  await inspectTabReloaded.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  const r1Items = await page.locator(".dv-context-menu .dv-context-menu-item").allTextContents();
  console.log("R1_CONTROLS_MENU_ITEMS:", r1Items);
  for (const label of [
    "Hide controls",
    "Hide look",
    "Hide structure",
    "Hide motion",
    "Hide Panel",
  ]) {
    assert.ok(
      r1Items.some((s) => s.trim() === label),
      `Expected R1 menu item "${label}", got ${JSON.stringify(r1Items)}`,
    );
  }
  await page.keyboard.press("Escape");
  await page.waitForSelector(".dv-context-menu", { state: "detached", timeout: 3000 });

  // Close individual control panels until the last one -> snapshot preserved, restores via active tab!
  for (const name of ["look", "structure", "motion", "Panel"]) {
    await inspectTabReloaded.click({ button: "right" });
    await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
    await page.locator(".dv-context-menu-item", { hasText: `Hide ${name}` }).click();
    await page.waitForTimeout(150);
  }
  const countAfterLastIndividualHide = await page
    .locator(".dv-groupview:not(.dv-groupview-edge) .pp-root [data-controls-tab]")
    .count();
  assert.equal(countAfterLastIndividualHide, 0, "Closing last individual panel hides controls");
  // Toggle back on via active tab -> must restore the last panel (not empty!)
  await inspectTabReloaded.click();
  await page.waitForTimeout(300);
  const countAfterRestoreFromLast = await page
    .locator(".dv-groupview:not(.dv-groupview-edge) .pp-root [data-controls-tab]")
    .count();
  assert.ok(
    countAfterRestoreFromLast >= 1,
    `Toggling back on after closing last panel must restore controls, got ${countAfterRestoreFromLast}`,
  );

  // Procedural Image: test active-tab hide + reload + restore + R1 menu individual panels
  await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(250);
  await page.locator(".menu-panel button", { hasText: "procedural-image" }).first().click();
  await page.waitForSelector(".pi-root", { timeout: 10000 });
  await page.waitForTimeout(600);

  const piTabsBefore = await page.locator(".pi-root .dv-tab").count();
  assert.equal(
    piTabsBefore,
    5,
    "procedural-image starts with view, surface, pattern, camera, save",
  );

  const piOuterTab = page
    .locator('.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="procedural-image"]')
    .first();
  await piOuterTab.click();
  await page.waitForTimeout(300);
  assert.equal(
    await page.locator(".pi-root .dv-tab").count(),
    1,
    "Clicking active procedural-image tab must leave only view panel",
  );

  // Check R1 menu shows Show controls + Show surface/pattern/camera/save
  await piOuterTab.click({ button: "right" });
  await page.waitForSelector(".dv-context-menu", { state: "visible", timeout: 4000 });
  const piMenuItems = await page
    .locator(".dv-context-menu .dv-context-menu-item")
    .allTextContents();
  console.log("PI_R1_MENU_ITEMS:", piMenuItems);
  for (const label of [
    "Show controls",
    "Show surface",
    "Show pattern",
    "Show camera",
    "Show save",
  ]) {
    assert.ok(
      piMenuItems.some((s) => s.trim() === label),
      `Expected "${label}" in PI R1 menu`,
    );
  }
  await page.keyboard.press("Escape");
  await page.waitForSelector(".dv-context-menu", { state: "detached", timeout: 3000 });

  // Reload with procedural-image hidden -> stays hidden -> click active tab -> restores all 4!
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".pi-root", { timeout: 10000 });
  await page.waitForTimeout(500);
  assert.equal(
    await page.locator(".pi-root .dv-tab").count(),
    1,
    "procedural-image hidden controls must persist across reload",
  );
  await page
    .locator('.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="procedural-image"]')
    .first()
    .click();
  await page.waitForTimeout(400);
  assert.equal(
    await page.locator(".pi-root .dv-tab").count(),
    5,
    "Clicking active procedural-image tab after reload must restore all 4 control panels",
  );

  // Verify PanelMenuButton (≡) remains reachable in editor header while controls are hidden
  const editorMenuBtn = page.locator(".menu-panel button", { hasText: "editor" }).first();
  if (!(await editorMenuBtn.isVisible())) {
    await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
    await editorMenuBtn.waitFor({ state: "visible", timeout: 5000 });
  }
  await editorMenuBtn.click();
  await page.waitForSelector('.dv-tab[data-tab-panel-id="editor"]', { timeout: 10000 });
  await page.waitForTimeout(400);
  if (await editorMenuBtn.isVisible()) {
    await page.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).click();
    await page.waitForTimeout(200);
  }

  const editorTab = page
    .locator('.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="editor"]')
    .first();
  await editorTab.click();
  await page.waitForTimeout(300);

  const editorMenuState = await page.evaluate(() => {
    const tab = document.querySelector(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="editor"]',
    );
    const grp = tab?.closest(".dv-groupview");
    return {
      controlsCount: grp?.querySelectorAll(".pp-root [data-controls-tab]").length ?? -1,
      menuBtnVisible: Boolean(grp?.querySelector(".header-actions--left .exo-menu-btn")),
      restoreBtnVisible: Boolean(grp?.querySelector('.header-btn[aria-label="Show controls"]')),
    };
  });
  console.log("EDITOR_HIDDEN_MENU_STATE:", editorMenuState);
  assert.equal(editorMenuState.controlsCount, 0, "editor controls should be hidden");
  assert.equal(
    editorMenuState.menuBtnVisible,
    true,
    "PanelMenuButton (≡) must stay reachable on editor while controls are hidden",
  );
  assert.equal(editorMenuState.restoreBtnVisible, true, "Restore ▤ button must show on editor");
  await page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge):has(.dv-tab[data-tab-panel-id="editor"]) .header-actions--left .exo-menu-btn',
    )
    .first()
    .click();
  await page.waitForSelector(".exo-menu", { state: "visible", timeout: 3000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  console.log("DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("DESKTOP_OFF_HOST:", JSON.stringify(offHost));
  assert.equal(consoleErrors.length, 0, `Console errors: ${JSON.stringify(consoleErrors)}`);
  assert.equal(offHost.length, 0, `Off-host requests: ${JSON.stringify(offHost)}`);
  await desktopCtx.close();

  // ── 2. iPhone 15 profile: narrow below placement, tap toggle, 0px overflow ──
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
  await pPage.waitForSelector('.dv-tab[data-tab-panel-id="json-graph3d-inspect"]', {
    timeout: 10000,
  });
  await pPage.waitForTimeout(800);

  // Verify narrow placement places controls BELOW view and 0px horizontal overflow
  const phoneLayout = await pPage.evaluate(() => {
    const root = document
      .querySelector('.dv-groupview:not(.dv-groupview-edge) .pp-root [data-controls-tab="look"]')
      ?.closest(".pp-root");
    const viewGroup = root
      ?.querySelector('.dv-tab[data-tab-panel-id="__view"]')
      ?.closest(".dv-groupview")
      ?.getBoundingClientRect();
    const ctrlGroup = root
      ?.querySelector('.dv-tab[data-tab-panel-id="look"]')
      ?.closest(".dv-groupview")
      ?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      viewBottom: viewGroup?.bottom ?? 0,
      ctrlTop: ctrlGroup?.top ?? 0,
    };
  });
  console.log("PHONE_CONTROLS_LAYOUT:", phoneLayout);
  assert.equal(phoneLayout.overflow, 0, "Phone must have 0px overflow with controls shown");
  assert.ok(
    phoneLayout.ctrlTop >= phoneLayout.viewBottom - 4,
    `Narrow phone layout must place controls below view: ${JSON.stringify(phoneLayout)}`,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-controls-shown-${PORT}.png` });

  // Tap active outer tab -> hides controls (does NOT maximize!)
  const phoneOuterTab = pPage
    .locator(
      '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
    )
    .first();
  await phoneOuterTab.tap();
  await pPage.waitForTimeout(300);
  const phoneHidden = await pPage.evaluate(() => {
    const inspectGroup = document
      .querySelector(
        '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
      )
      ?.closest(".dv-groupview");
    const inspectRoot = inspectGroup?.querySelector(".pp-root");
    return {
      controlsCount: inspectRoot?.querySelectorAll("[data-controls-tab]").length ?? -1,
      controlTabsCount:
        inspectRoot?.querySelectorAll(
          '.dv-tab[data-tab-panel-id]:not([data-tab-panel-id="__view"])',
        ).length ?? -1,
      allControlsOnPage: Array.from(document.querySelectorAll("[data-controls-tab]")).map((el) =>
        el.getAttribute("data-controls-tab"),
      ),
      maxRestoreCount: document.querySelectorAll(".header-btn--all").length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  console.log("PHONE_CONTROLS_HIDDEN:", phoneHidden);
  assert.equal(phoneHidden.controlsCount, 0, "Phone tap on active tab must hide controls");
  assert.equal(phoneHidden.controlTabsCount, 0, "Phone tap on active tab must remove control tabs");
  assert.equal(phoneHidden.maxRestoreCount, 0, "Phone tap on active tab must NOT maximize");
  assert.equal(phoneHidden.overflow, 0, "Phone must have 0px overflow with controls hidden");
  await pPage.screenshot({ path: `${OUT}/iphone15-controls-hidden-${PORT}.png` });

  // Tap active outer tab again -> restores controls!
  await phoneOuterTab.tap();
  await pPage.waitForTimeout(300);
  const phoneRestoredCount = await pPage.evaluate(() => {
    const inspectGroup = document
      .querySelector(
        '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
      )
      ?.closest(".dv-groupview");
    return (
      inspectGroup
        ?.querySelector(".pp-root")
        ?.querySelectorAll('.dv-tab[data-tab-panel-id]:not([data-tab-panel-id="__view"])').length ??
      0
    );
  });
  assert.equal(phoneRestoredCount, 4, "Second phone tap on active tab must restore controls");

  // Regression: touch long-press on mid-viewport tab (json-graph3d-inspect) must keep
  // .dv-context-menu open on finger release (NOT ghost-click "Hide controls"), and
  // tapping "Maximize" inside that menu must maximize cleanly with 0px overflow.
  const tabBox = await phoneOuterTab.boundingBox();
  assert(tabBox, "Expected bounding box for json-graph3d-inspect tab on iPhone 15");
  const cdp = await phoneCtx.newCDPSession(pPage);
  const tx = Math.round(tabBox.x + tabBox.width / 2);
  const ty = Math.round(tabBox.y + tabBox.height / 2);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: tx, y: ty, id: 1 }],
  });
  await pPage.waitForTimeout(700);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await pPage.waitForTimeout(250);

  const afterLongPressRelease = await pPage.evaluate(() => {
    const menuVisible = Boolean(document.querySelector(".dv-context-menu"));
    const inspectGroup = document
      .querySelector(
        '.dv-groupview:not(.dv-groupview-edge) .dv-tab[data-tab-panel-id="json-graph3d-inspect"]',
      )
      ?.closest(".dv-groupview");
    const lookVisible = Boolean(
      inspectGroup?.querySelector('.pp-root .dv-tab[data-tab-panel-id="look"]'),
    );
    return { menuVisible, lookVisible };
  });
  console.log("PHONE_LONG_PRESS_AFTER_RELEASE:", afterLongPressRelease);
  assert.equal(
    afterLongPressRelease.menuVisible,
    true,
    "R1 context menu must remain open after finger release on mid-viewport tab",
  );
  assert.equal(
    afterLongPressRelease.lookVisible,
    true,
    "Finger release after long-press must NOT ghost-click 'Hide controls'",
  );

  // Now tap "Maximize" inside the open menu -> group maximizes cleanly!
  await pPage.locator(".dv-context-menu-item", { hasText: /^Maximize$/ }).tap();
  await pPage.waitForTimeout(300);
  const afterMax = await pPage.evaluate(() => ({
    maxRestoreCount: document.querySelectorAll(".header-btn--all").length,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }));
  console.log("PHONE_LONG_PRESS_MAXIMIZE:", afterMax);
  assert.equal(afterMax.maxRestoreCount, 1, "Tapping Maximize in long-press menu must maximize");
  assert.equal(afterMax.overflow, 0, "Maximized phone layout must have 0px overflow");
  await pPage.locator(".header-btn--all").first().tap();
  await pPage.waitForTimeout(200);

  assert.equal(pErrors.length, 0, `Phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(pOffHost.length, 0, `Phone off-host requests: ${JSON.stringify(pOffHost)}`);
  await phoneCtx.close();

  console.log("ALL_CONTROLS_PANELS_SMOKE_PASSED: true");
} finally {
  await browser.close();
}
