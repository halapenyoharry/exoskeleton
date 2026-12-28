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
  // ── 1. Desktop 1440x900 end-to-end verification ────────────────────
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
  await page.waitForTimeout(1200);

  // 0. Verify json-tree control panels render by default and active-tab click toggles them
  const initialTreeControls = await page.evaluate(() => {
    const ppRoot = document.querySelector(".json-tree-body")?.closest(".pp-root");
    return Boolean(ppRoot?.querySelector('.pp-pane[data-controls-tab="layout"] button'));
  });
  assert.equal(initialTreeControls, true, "json-tree control panels must be shown by default");

  const initialJsonTreeTab = page
    .locator(
      '.dv-groupview:not(.dv-groupview-edge):has(.json-tree-body) > .dv-tabs-and-actions-container .dv-tab[data-tab-panel-id="json-tree"]',
    )
    .first();
  await initialJsonTreeTab.click();
  await page.waitForTimeout(250);
  const treeControlsHidden = await page.evaluate(() => {
    const ppRoot = document.querySelector(".json-tree-body")?.closest(".pp-root");
    return Boolean(ppRoot?.querySelector('.pp-pane[data-controls-tab="layout"]'));
  });
  assert.equal(treeControlsHidden, false, "Clicking active json-tree tab must hide controls");

  await initialJsonTreeTab.click();
  await page.waitForTimeout(250);
  const treeControlsRestored = await page.evaluate(() => {
    const ppRoot = document.querySelector(".json-tree-body")?.closest(".pp-root");
    return Boolean(ppRoot?.querySelector('.pp-pane[data-controls-tab="layout"] button'));
  });
  assert.equal(
    treeControlsRestored,
    true,
    "Clicking active json-tree tab again must restore controls",
  );

  // 0a. Patch bay verification: two-column layout on desktop
  const patchbayCols = await page.evaluate(() => {
    const b = document.querySelector(".bundle-drawer__col--bundles")?.getBoundingClientRect();
    const p = document.querySelector(".bundle-drawer__col--panes")?.getBoundingClientRect();
    return { b, p };
  });
  assert(patchbayCols.b && patchbayCols.p, "Expected both Bundles and Panes columns in patchbay");
  assert(
    patchbayCols.b.right <= patchbayCols.p.left + 1,
    `Expected Bundles and Panes side-by-side on desktop, got ${JSON.stringify(patchbayCols)}`,
  );

  // A. Spawn textual-graph on Berry Thief via bundles drawer "New view…"
  const newViewBerry = page.locator('select[aria-label="New view of Berry Thief"]');
  await newViewBerry.selectOption("textual-graph");
  await page.waitForSelector(".textual-graph-box", { timeout: 10000 });
  await page.waitForTimeout(600);

  const boxCount = await page.locator(".textual-graph-box").count();
  const edgeCount = await page.locator(".textual-graph-edge-line").count();
  console.log("TEXTUAL_GRAPH_BOXES:", boxCount, "EDGES:", edgeCount);
  assert(boxCount > 10, `Expected >10 textual-graph boxes, got ${boxCount}`);
  assert(edgeCount > 10, `Expected >10 textual-graph edges, got ${edgeCount}`);

  // Drill down into Berry Thief and confirm textual-graph recorded as derived initially
  await page.locator(".bundle-drawer__card-title", { hasText: "Berry Thief" }).click();
  await page.waitForTimeout(400);
  const drillBefore = await page.locator(".bundle-drawer").textContent();
  console.log("DRILL_BEFORE_EDIT:", drillBefore?.replace(/\s+/g, " ").trim().slice(0, 420));
  assert(
    drillBefore?.includes("textual-graph") && drillBefore?.includes("derived"),
    "Expected textual-graph derived projection in drill-down before edit",
  );

  // Pick a visible box with prose content, check initial slug state & dimensions
  const targetBox = page.locator(".textual-graph-box").first();
  const targetId = await targetBox.getAttribute("data-node-id");
  const initialLevel = await targetBox.getAttribute("data-reveal-level");
  const initialStyle = await targetBox.evaluate((el) => ({
    w: Number.parseFloat(el.style.width),
    h: Number.parseFloat(el.style.height),
    text: el.textContent ?? "",
  }));
  console.log("TARGET_BOX_INITIAL:", targetId, initialLevel, initialStyle.w, initialStyle.h);
  assert.equal(initialLevel, "slug");

  // Zoom stage with wheel -> box logical width/height and revealLevel MUST NOT change!
  const viewportEl = page.locator(".textual-graph-viewport");
  const vpBox = await viewportEl.boundingBox();
  await page.mouse.move(vpBox.x + vpBox.width / 2, vpBox.y + vpBox.height / 2);
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(200);
  const afterZoom = await targetBox.evaluate((el) => ({
    w: Number.parseFloat(el.style.width),
    h: Number.parseFloat(el.style.height),
    level: el.getAttribute("data-reveal-level"),
  }));
  assert.equal(afterZoom.w, initialStyle.w, "Zoom must not alter box width");
  assert.equal(afterZoom.h, initialStyle.h, "Zoom must not alter box height");
  assert.equal(afterZoom.level, "slug", "Zoom must not alter revealLevel");

  // Double-tap / double-click interior of targetBox -> revealLevel steps up and promotes projection to versioned!
  const innerEl = targetBox.locator(".textual-graph-box-inner");
  const innerBB = await innerEl.boundingBox();
  await page.mouse.click(innerBB.x + innerBB.width / 2, innerBB.y + innerBB.height / 2);
  await page.waitForTimeout(60);
  await page.mouse.click(innerBB.x + innerBB.width / 2, innerBB.y + innerBB.height / 2);
  await page.waitForTimeout(400);

  const afterDblTap = await targetBox.evaluate((el) => ({
    w: Number.parseFloat(el.style.width),
    h: Number.parseFloat(el.style.height),
    level: el.getAttribute("data-reveal-level"),
  }));
  console.log("AFTER_DOUBLE_TAP:", afterDblTap);
  assert.notEqual(afterDblTap.level, "slug", "Double-tap should advance reveal level beyond slug");

  // Also test corner resize handle drag on second box
  const secondBox = page.locator(".textual-graph-box").nth(1);
  const secondBefore = await secondBox.evaluate((el) => ({
    w: Number.parseFloat(el.style.width),
    h: Number.parseFloat(el.style.height),
  }));
  const seHandle = secondBox.locator('[data-resize-handle="se"]');
  const seBB = await seHandle.boundingBox();
  await page.mouse.move(seBB.x + seBB.width / 2, seBB.y + seBB.height / 2);
  await page.mouse.down();
  await page.mouse.move(seBB.x + seBB.width / 2 + 120, seBB.y + seBB.height / 2 + 90, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);

  const secondAfter = await secondBox.evaluate((el) => ({
    w: Number.parseFloat(el.style.width),
    h: Number.parseFloat(el.style.height),
  }));
  console.log("RESIZE_HANDLE_BEFORE_AFTER:", secondBefore, "->", secondAfter);
  assert(secondAfter.w > secondBefore.w + 30, "Corner handle drag should widen box");
  assert(secondAfter.h > secondBefore.h + 20, "Corner handle drag should heighten box");

  // Verify drill-down now shows textual-graph promoted to "versioned"!
  const drillAfter = await page.locator(".bundle-drawer").textContent();
  console.log("DRILL_AFTER_EDIT:", drillAfter?.replace(/\s+/g, " ").trim().slice(0, 480));
  assert(
    drillAfter?.includes("textual-graph") && drillAfter?.includes("versioned"),
    "Expected textual-graph projection to promote to versioned after manual edit",
  );

  await page.screenshot({ path: `${OUT}/desktop-textual-graph-${PORT}.png` });

  // B. Patch bay unplug/reconnect 3D-Inspect + json-tree OSC sync + cluster/tidy
  await page.locator("button", { hasText: "← All bundles" }).click();
  await page.waitForTimeout(250);

  await newViewBerry.selectOption("json-graph3d-inspect");
  const inspectRow = page.locator('.bundle-drawer__pane[data-panel-id="json-graph3d-inspect"]');
  await inspectRow.waitFor({ state: "visible", timeout: 8000 });
  await page.waitForTimeout(300);
  const initialInspectLabel = (
    await inspectRow.locator(".bundle-drawer__pane-label").textContent()
  )?.trim();
  console.log("PATCHBAY_INSPECT_INITIAL:", initialInspectLabel);
  assert.equal(initialInspectLabel, "3D-Inspect: Berry Thief");
  assert.equal(await inspectRow.getAttribute("data-bound"), "true");

  await inspectRow.locator("button", { hasText: "Unplug" }).click();
  await page.waitForTimeout(300);
  const unpluggedLabel = (
    await inspectRow.locator(".bundle-drawer__pane-label").textContent()
  )?.trim();
  console.log("PATCHBAY_INSPECT_UNPLUGGED:", unpluggedLabel);
  assert.equal(unpluggedLabel, "3D-Inspect:");
  assert.equal(await inspectRow.getAttribute("data-bound"), "false");
  const tabTitleUnbound = await page.evaluate(() => {
    return Array.from(document.querySelectorAll(".dv-default-tab-content")).some(
      (el) => el.textContent?.trim() === "3D-Inspect",
    );
  });
  assert.equal(
    tabTitleUnbound,
    true,
    "Unbound 3D-Inspect Dockview tab title must show '3D-Inspect'",
  );
  await page.screenshot({ path: `${OUT}/desktop-patchbay-unbound-${PORT}.png` });

  await inspectRow.locator("select").selectOption("berry-thief");
  await page.waitForTimeout(300);
  const reconnectedLabel = (
    await inspectRow.locator(".bundle-drawer__pane-label").textContent()
  )?.trim();
  console.log("PATCHBAY_INSPECT_RECONNECTED:", reconnectedLabel);
  assert.equal(reconnectedLabel, "3D-Inspect: Berry Thief");
  assert.equal(await inspectRow.getAttribute("data-bound"), "true");

  // Paste a custom dyadic graph with explicit mass attributes into the bundle drawer!
  const massGraphJson = JSON.stringify({
    metadata: { title: "Mass Probe" },
    nodes: [
      { id: "n_root", label: "Root Hub", attrs: { mass: 2, substrate: "text" } },
      { id: "n_heavy", label: "Heavy Atlas", attrs: { mass: 64, substrate: "image" } },
      { id: "n_light", label: "Light Feather", attrs: { mass: 1, substrate: "text" } },
    ],
    links: [
      { source: "n_root", target: "n_heavy", label: "holds" },
      { source: "n_root", target: "n_light", label: "holds" },
    ],
  });
  await page.locator(".bundle-drawer").evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    const evt = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(evt);
  }, massGraphJson);
  await page.waitForTimeout(500);

  // Spawn json-mass and json-tree on "Mass Probe"
  await page.locator('select[aria-label="New view of Mass Probe"]').selectOption("json-mass");
  await page.waitForTimeout(600);
  const radii = await page.evaluate(() => {
    const heavy = document.querySelector('.json-mass-svg circle[data-node-id="n_heavy"]');
    const light = document.querySelector('.json-mass-svg circle[data-node-id="n_light"]');
    return {
      heavyR: heavy ? Number.parseFloat(heavy.getAttribute("r") ?? "0") : 0,
      lightR: light ? Number.parseFloat(light.getAttribute("r") ?? "0") : 0,
    };
  });
  console.log("MASS_RADII:", radii);
  assert(
    radii.heavyR > radii.lightR * 3,
    `Expected heavyR >> lightR, got ${JSON.stringify(radii)}`,
  );

  await page.locator('select[aria-label="New view of Mass Probe"]').selectOption("json-tree");
  await page.waitForTimeout(500);

  // Click n_heavy in json-tree and verify n_heavy circle in json-mass gets .is-osc-active!
  const clickedTree = await page.evaluate(() => {
    const treeNode = document.querySelector(
      '.json-tree-body g.json-tree-node[data-node-id="n_heavy"]',
    );
    if (!treeNode) return false;
    treeNode.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return true;
  });
  assert.equal(clickedTree, true, "Expected to find n_heavy node in json-tree-body");
  await page.waitForTimeout(200);
  const massHighlighted = await page.evaluate(() => {
    const c = document.querySelector('.json-mass-svg circle[data-node-id="n_heavy"]');
    return c?.classList.contains("is-osc-active") ?? false;
  });
  console.log("TREE_TO_MASS_OSC_SYNC:", massHighlighted);
  assert.equal(
    massHighlighted,
    true,
    "Clicking node in json-tree must highlight matching circle in json-mass via OSC",
  );

  // Control panels are already visible by default (no .dv-pane-header click needed);
  // exercise cluster/tidy and RL/TB/BT/LR directly!
  const controlsVisibleByDefault = await page.evaluate(() => {
    const ppRoot = document.querySelector(".json-tree-body")?.closest(".pp-root");
    return Boolean(ppRoot?.querySelector('.pp-pane[data-controls-tab="layout"] button'));
  });
  assert.equal(controlsVisibleByDefault, true, "json-tree control panels must be shown by default");

  for (const layoutChoice of ["cluster", "tidy"]) {
    await page.evaluate((choice) => {
      const ppRoot = document.querySelector(".json-tree-body")?.closest(".pp-root");
      const btn = Array.from(ppRoot?.querySelectorAll(".pp-pane button") ?? []).find(
        (b) => b.textContent?.trim() === choice,
      );
      if (btn instanceof HTMLElement) btn.click();
    }, layoutChoice);
    await page.waitForTimeout(200);
  }
  for (const dirChoice of ["RL", "TB", "BT", "LR"]) {
    await page.evaluate((choice) => {
      const ppRoot = document.querySelector(".json-tree-body")?.closest(".pp-root");
      const btn = Array.from(ppRoot?.querySelectorAll(".pp-pane button") ?? []).find(
        (b) => b.textContent?.trim() === choice,
      );
      if (btn instanceof HTMLElement) btn.click();
    }, dirChoice);
    await page.waitForTimeout(150);
  }
  // Leave tree in "cluster" + "TB" before reload so we also verify saved workspace with layout: "cluster" restores!
  await page.evaluate(() => {
    const ppRoot = document.querySelector(".json-tree-body")?.closest(".pp-root");
    const clusterBtn = Array.from(ppRoot?.querySelectorAll(".pp-pane button") ?? []).find(
      (b) => b.textContent?.trim() === "cluster",
    );
    if (clusterBtn instanceof HTMLElement) clusterBtn.click();
  });
  await page.waitForTimeout(200);

  // C. Markdown Editor: OpenDyslexic font persistence + Wiki links & Tags
  // Open Exo-skeleton menu tab in left edge and add "editor" panel
  await page.locator(".dv-tab", { hasText: "Exo-skeleton" }).click();
  await page.waitForTimeout(300);
  await page.locator(".menu-panel button", { hasText: "editor" }).first().click();
  await page.waitForSelector(".exo-editor.editor-root", { timeout: 8000 });
  await page.waitForTimeout(400);

  // Switch editor font to OpenDyslexic
  const dysBtn = page.locator('.exo-editor fieldset[aria-label="Font"] button', {
    hasText: /dyslexic/i,
  });
  await dysBtn.click();
  await page.waitForTimeout(250);
  const fontAttr = await page
    .locator(".exo-editor.editor-root")
    .first()
    .getAttribute("data-ed-font");
  assert.equal(fontAttr, "dyslexic", "Font attribute should switch to dyslexic");

  // Force font load and check document.fonts
  const fontLoaded = await page.evaluate(async () => {
    await document.fonts.load('15px "OpenDyslexic"');
    return document.fonts.check('15px "OpenDyslexic"');
  });
  console.log("OPENDYSLEXIC_LOADED:", fontLoaded);
  assert.equal(fontLoaded, true, "Local OpenDyslexic woff2 font should load cleanly");

  // Paste a .src-bundle.json envelope holding inline Markdown "second-note.md" + a versioned projection
  // so we verify BOTH .src-bundle.json envelope paste AND wiki-link opening in a new editor panel!
  const noteBundleEnvelope = JSON.stringify({
    manifest: {
      slug: "second-note",
      title: "Second Note",
      kind: "document",
      rights: "harold",
      version: 1,
      files: {
        text: "second-note.md",
        hypergraph: "second-note.hypergraph.topothink.json",
        dyadic: null,
      },
      projections: {
        "textual-graph": {
          file: "projections/textual-graph.projection.json",
          made_by: "exoskeleton:textual-graph",
          versioned: true,
        },
      },
    },
    hypergraph: {
      nodes: [{ id: "n1", attrs: { label: "Opening thought" } }],
      edges: [],
      incidences: [],
    },
    text: "# Second Note\n\nOpened straight from a wiki link.\n",
    projections: {
      "textual-graph": {
        kind: "exoskeleton.textual-graph.v1",
        nodes: { n1: { x: 100, y: 120, width: 260, height: 90, revealLevel: "sentence" } },
      },
    },
  });
  await page.locator(".dv-tab", { hasText: "bundles" }).click();
  await page.waitForTimeout(200);
  await page.locator(".bundle-drawer").evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    const evt = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(evt);
  }, noteBundleEnvelope);
  await page.waitForTimeout(300);

  // Combine Berry Thief + Second Note in the patchbay left column
  await page.locator('input[aria-label="Select Berry Thief to combine"]').check();
  await page.locator('input[aria-label="Select Second Note to combine"]').check();
  await page.waitForTimeout(150);
  const combineBtn = page.locator("button", { hasText: "Combine (2)" });
  await combineBtn.waitFor({ state: "visible", timeout: 3000 });
  await combineBtn.click();
  await page.waitForTimeout(300);
  const combinedCardVisible = await page
    .locator(".bundle-drawer__card-title", { hasText: "Berry Thief + Second Note" })
    .isVisible();
  console.log("PATCHBAY_COMBINED_VISIBLE:", combinedCardVisible);
  assert.equal(combinedCardVisible, true, "Combined bundle card should appear in left column");
  await page.screenshot({ path: `${OUT}/desktop-patchbay-combined-${PORT}.png` });

  // Type wiki link + tag into CodeMirror editor
  const cmContent = page.locator(".exo-editor .cm-content").first();
  await cmContent.click();
  await page.keyboard.press("Meta+A");
  await page.keyboard.type(
    "# Notes\n\nRead [[second-note|Second Story]] and [[Missing Ghost]] under #topology.\n\nSecond line.",
  );
  await page.waitForTimeout(300);

  // In live mode (cursor on "Second line."), line 3 is inactive -> wiki link & tag decorated!
  const liveWikiCount = await page.locator(".exo-editor .cm-md-wikilink").count();
  const liveTagCount = await page.locator(".exo-editor .cm-md-tag").count();
  console.log("EDITOR_LIVE_WIKILINKS:", liveWikiCount, "TAGS:", liveTagCount);
  assert.equal(liveWikiCount, 2, "Expected 2 styled wiki links in live view");
  assert.equal(liveTagCount, 1, "Expected 1 styled tag in live view");

  // Switch to source view -> wiki links and tags stay plain text (0 decorations)
  await page
    .locator('.exo-editor fieldset[aria-label="View"] button', { hasText: "source" })
    .click();
  await page.waitForTimeout(200);
  assert.equal(
    await page.locator(".exo-editor .cm-md-wikilink").count(),
    0,
    "Source view keeps wiki links plain",
  );
  assert.equal(
    await page.locator(".exo-editor .cm-md-tag").count(),
    0,
    "Source view keeps tags plain",
  );

  // Switch to reading view -> styled, and clicking [[Missing Ghost]] flashes error & creates nothing;
  // clicking [[second-note|Second Story]] opens Second Note's markdown in a second editor panel!
  await page
    .locator('.exo-editor fieldset[aria-label="View"] button', { hasText: "reading" })
    .click();
  await page.waitForTimeout(200);
  await page.locator('.exo-editor .cm-md-wikilink[data-wiki-target="Missing Ghost"]').click();
  await page.waitForTimeout(250);
  const missingFlash = await page.locator(".editor-flash-error").textContent();
  console.log("MISSING_WIKILINK_FLASH:", missingFlash?.trim());
  assert(missingFlash?.includes("Missing Ghost"), "Missing wiki link should show error flash");
  assert.equal(
    await page.locator(".exo-editor.editor-root").count(),
    1,
    "Missing wiki link must create no panel",
  );

  await page.locator('.exo-editor .cm-md-wikilink[data-wiki-target="second-note"]').click();
  await page.waitForTimeout(400);
  const editorPanelsAfterLink = await page.locator(".exo-editor.editor-root").count();
  console.log("EDITOR_PANELS_AFTER_VALID_WIKILINK:", editorPanelsAfterLink);
  assert.equal(
    editorPanelsAfterLink,
    2,
    "Valid wiki link should open target file in a new editor panel",
  );

  await page.screenshot({ path: `${OUT}/desktop-editor-wikilinks-${PORT}.png` });

  // D. Reload page and verify font choice ("dyslexic") + workspace state survived reload!
  await page.waitForTimeout(600); // allow debounced workspace save
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".exo-editor.editor-root", { timeout: 10000 });
  const fontAfterReload = await page
    .locator(".exo-editor.editor-root")
    .first()
    .getAttribute("data-ed-font");
  console.log("FONT_AFTER_RELOAD:", fontAfterReload);
  assert.equal(fontAfterReload, "dyslexic", "OpenDyslexic font choice must persist across reload");

  console.log("DESKTOP_CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("DESKTOP_OFF_HOST:", JSON.stringify(offHost));
  assert.equal(
    consoleErrors.length,
    0,
    `Unexpected console errors: ${JSON.stringify(consoleErrors)}`,
  );
  assert.equal(offHost.length, 0, `Unexpected off-host requests: ${JSON.stringify(offHost)}`);
  await desktopCtx.close();

  // ── 2. iPhone 15 profile: workspace "+ New" sheet collapse, Deck mode, & 0px overflow ──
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
  pPage.on("dialog", async (dialog) => {
    if (dialog.type() === "prompt") await dialog.accept("Phone Workspace Two");
    else await dialog.accept();
  });

  await pPage.goto(URL, { waitUntil: "networkidle" });
  await pPage.waitForTimeout(1200);

  // Verify tapping an active grid tab on iPhone 15 toggles controls (does NOT maximize)
  const phoneFirstTab = pPage
    .locator(".dv-groupview:not(.dv-groupview-edge) .dv-tab.dv-active-tab")
    .first();
  const phonePanelId = await phoneFirstTab.getAttribute("data-tab-panel-id");
  const phoneHadControlsBefore = await pPage.evaluate((pid) => {
    const panelView = document
      .querySelector(`.dv-tab[data-tab-panel-id="${pid}"]`)
      ?.closest(".dv-groupview")
      ?.querySelector(".pp-root");
    return Boolean(panelView?.querySelector(".pp-pane"));
  }, phonePanelId);
  if (phoneHadControlsBefore) {
    await phoneFirstTab.tap();
    await pPage.waitForTimeout(250);
    const maxBtnCount = await pPage.locator(".header-btn--all").count();
    assert.equal(maxBtnCount, 0, "Tapping active tab on phone must NOT maximize");
    const hasControlsAfterTap = await pPage.evaluate((pid) => {
      const panelView = document
        .querySelector(`.dv-tab[data-tab-panel-id="${pid}"]`)
        ?.closest(".dv-groupview")
        ?.querySelector(".pp-root");
      return Boolean(panelView?.querySelector(".pp-pane"));
    }, phonePanelId);
    assert.equal(hasControlsAfterTap, false, "Tapping active tab on phone must hide controls");
    await phoneFirstTab.tap();
    await pPage.waitForTimeout(250);
  }

  // Check patch bay on iPhone 15 (0px overflow & visible columns)
  await pPage.locator(".exo-doc-edge .dv-tab", { hasText: "bundles" }).tap();
  await pPage.waitForSelector(".bundle-drawer__patchbay", { state: "visible", timeout: 5000 });
  await pPage.waitForTimeout(300);
  const patchbayPhoneOverflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  console.log("PHONE_PATCHBAY_OVERFLOW_PX:", patchbayPhoneOverflow);
  assert.equal(
    patchbayPhoneOverflow,
    0,
    `Expected 0px phone overflow with patchbay open, got ${patchbayPhoneOverflow}`,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-patchbay-${PORT}.png` });

  // Expand left edge sheet by tapping the Exo-skeleton menu tab
  await pPage.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).tap();
  await pPage.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });
  const edgeWidthOpen = await pPage
    .locator(".exo-doc-edge")
    .evaluate((el) => el.getBoundingClientRect().width);
  console.log("PHONE_EDGE_WIDTH_WHEN_OPEN:", edgeWidthOpen);
  assert(edgeWidthOpen > 200, `Expected phone sheet open >200px, got ${edgeWidthOpen}`);

  // Tap "+ New" workspace -> prompt accepts "Phone Workspace Two" -> sheet MUST collapse automatically!
  await pPage.locator(".menu-panel button", { hasText: "+ New" }).tap();
  await pPage.waitForTimeout(600);
  const edgeStateAfterNew = await pPage.locator(".exo-doc-edge").evaluate((el) => ({
    width: el.getBoundingClientRect().width,
    collapsedClass: el.classList.contains("dv-edge-collapsed"),
  }));
  console.log("PHONE_EDGE_AFTER_NEW_WORKSPACE:", edgeStateAfterNew);
  assert(
    edgeStateAfterNew.width <= 40 || edgeStateAfterNew.collapsedClass,
    `Expected phone menu sheet to collapse after + New, got ${JSON.stringify(edgeStateAfterNew)}`,
  );

  // Also test "One pane at a time" (Deck mode) toggle on phone
  await pPage.locator(".exo-doc-edge .dv-tab", { hasText: "Exo-skeleton" }).tap();
  await pPage.waitForSelector(".menu-panel", { state: "visible", timeout: 5000 });
  await pPage.locator(".menu-panel button", { hasText: "One pane at a time" }).tap();
  await pPage.waitForTimeout(500);
  const inDeck = await pPage.locator(".app-frame.exo-deck").count();
  console.log("PHONE_IN_DECK_MODE:", inDeck);
  assert.equal(inDeck, 1, "Expected app-frame to enter exo-deck mode");

  const overflow = await pPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  await pPage.screenshot({ path: `${OUT}/iphone15-deck-${PORT}.png` });

  console.log("PHONE_OVERFLOW_PX:", overflow);
  console.log("PHONE_CONSOLE_ERRORS:", JSON.stringify(pErrors));
  console.log("PHONE_OFF_HOST:", JSON.stringify(pOffHost));
  assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
  assert.equal(pErrors.length, 0, `Unexpected phone console errors: ${JSON.stringify(pErrors)}`);
  assert.equal(
    pOffHost.length,
    0,
    `Unexpected phone off-host requests: ${JSON.stringify(pOffHost)}`,
  );

  await phoneCtx.close();
  console.log("ALL_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
