import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PANELS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.dirname(PANELS_DIR);

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(SRC_DIR, rel), "utf8");
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function ruleBody(css: string, selector: string): string {
  const clean = stripComments(css);
  const blockRe = /([^{}]+)\{([^}]*)\}/g;
  const bodies: string[] = [];
  let match = blockRe.exec(clean);
  while (match) {
    const selectors = match[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (selectors.includes(selector)) {
      bodies.push(match[2]);
    }
    match = blockRe.exec(clean);
  }
  assert.ok(bodies.length > 0, `Expected CSS rule for "${selector}"`);
  return bodies.join("\n");
}

function assertOuterPanel3(css: string, selector: string, label: string, requireHeight100 = true) {
  const body = ruleBody(css, selector);
  assert.match(
    body,
    /\boverflow\s*:\s*hidden\s*;/,
    `${label} (${selector}) must set overflow: hidden`,
  );
  assert.doesNotMatch(
    body,
    /\boverflow(?:-[xy])?\s*:\s*auto\s*;/,
    `${label} (${selector}) outer wrapper must not scroll directly`,
  );
  if (requireHeight100) {
    assert.match(body, /\bheight\s*:\s*100%\s*;/, `${label} (${selector}) must set height: 100%`);
  }
  assert.doesNotMatch(
    body,
    /(?:^|[;\s])height\s*:\s*\d+px\b/,
    `${label} (${selector}) must not hardcode pixel height`,
  );
}

function assertInnerScroll(
  css: string,
  selector: string,
  label: string,
  requireMinHeightZero = true,
) {
  const body = ruleBody(css, selector);
  assert.match(body, /\boverflow\s*:\s*auto\s*;/, `${label} (${selector}) must set overflow: auto`);
  if (requireMinHeightZero) {
    assert.match(
      body,
      /\bmin-height\s*:\s*0\s*;/,
      `${label} (${selector}) must set min-height: 0 inside flex column`,
    );
  }
  assert.doesNotMatch(
    body,
    /(?:^|[;\s])height\s*:\s*\d+px\b/,
    `${label} (${selector}) scroll viewport must not hardcode pixel height`,
  );
}

test("scrollable panels follow Dockview Panel 3 outer overflow:hidden + inner overflow:auto", () => {
  // 1. json-dyadic
  const dyadicCss = readSrc("panels/json-dyadic/JsonDyadicPanel.css");
  const dyadicTsx = readSrc("panels/json-dyadic/JsonDyadicPanel.tsx");
  assertOuterPanel3(dyadicCss, ".dp-root", "json-dyadic");
  assertInnerScroll(dyadicCss, ".dp-body", "json-dyadic");
  assert.doesNotMatch(
    dyadicTsx,
    /className="[^"]*\bpanel-body\b[^"]*\bdp-body\b/,
    "json-dyadic must not combine .panel-body with .dp-body",
  );

  // 2. topology-extract
  const topoCss = readSrc("panels/topology-extract/TopologyExtractPanel.css");
  const topoTsx = readSrc("panels/topology-extract/TopologyExtractPanel.tsx");
  assertOuterPanel3(topoCss, ".topo-extract-container", "topology-extract");
  assertInnerScroll(topoCss, ".topo-extract-scroll", "topology-extract");
  assert.match(
    ruleBody(topoCss, ".topo-extract-textarea"),
    /\bmin-height\s*:\s*120px\s*;/,
    "topology-extract textarea must preserve min-height: 120px inside scroll body",
  );
  assert.match(
    topoTsx,
    /className="topo-extract-scroll"/,
    "topology-extract must wrap scrollable body in .topo-extract-scroll",
  );

  // 3. text-viewer
  const textCss = readSrc("panels/text-viewer/TextViewerPanel.css");
  assertOuterPanel3(textCss, ".text-viewer-container", "text-viewer");
  assertInnerScroll(textCss, ".text-viewer-body", "text-viewer");

  // 4. bundle-drawer
  const drawerCss = readSrc("panels/bundle-drawer/BundleDrawerPanel.css");
  const drawerTsx = readSrc("panels/bundle-drawer/BundleDrawerPanel.tsx");
  assertOuterPanel3(drawerCss, ".bundle-drawer", "bundle-drawer");
  assertInnerScroll(drawerCss, ".bundle-drawer__scroll", "bundle-drawer");
  assert.match(
    drawerTsx,
    /className="bundle-drawer__scroll"/,
    "bundle-drawer must render .bundle-drawer__scroll inside .bundle-drawer",
  );

  // 5. menu-panel
  const menuCss = readSrc("panels/MenuPanel.css");
  const menuTsx = readSrc("panels/MenuPanel.tsx");
  assertOuterPanel3(menuCss, ".menu-panel", "menu-panel");
  assertInnerScroll(menuCss, ".menu-panel__scroll", "menu-panel");
  assert.match(
    menuTsx,
    /className="menu-panel__scroll"/,
    "menu-panel must render .menu-panel__scroll inside .menu-panel",
  );

  // 6. blank-panel
  const blankCss = readSrc("panels/BlankPanel.css");
  const blankTsx = readSrc("panels/BlankPanel.tsx");
  assertOuterPanel3(blankCss, ".blank-panel", "blank-panel");
  assertInnerScroll(blankCss, ".blank-panel__scroll", "blank-panel");
  assert.match(
    blankTsx,
    /className="blank-panel__scroll"/,
    "blank-panel must render .blank-panel__scroll inside .blank-panel",
  );

  // 7. settings
  const settingsCss = readSrc("panels/settings/SettingsPanel.css");
  assertOuterPanel3(settingsCss, ".settings-host", "settings host");
  assertOuterPanel3(settingsCss, ".settings-panel", "settings json");
  assertInnerScroll(settingsCss, ".settings-readable", "settings readable");
  assertInnerScroll(settingsCss, ".settings-panel__textarea", "settings textarea");

  // 8. procedural-visuals-suite control panel
  const suiteCss = readSrc("panels/procedural-visuals-suite/Panel.css");
  const suiteTsx = readSrc("panels/procedural-visuals-suite/ControlPanel.tsx");
  assertOuterPanel3(suiteCss, ".procedural-suite-control-root", "procedural-control");
  assertInnerScroll(suiteCss, ".procedural-suite-control-scroll", "procedural-control");
  assert.match(
    suiteTsx,
    /className="procedural-suite-control-scroll"/,
    "procedural-control must render .procedural-suite-control-scroll inside root",
  );

  // 9. scope
  const scopeCss = readSrc("panels/scope/ScopePanel.css");
  assertOuterPanel3(scopeCss, ".scope-body", "scope", false);
  assertInnerScroll(scopeCss, ".scope-log", "scope");

  // 10. PanelPanes Controls
  const panesCss = readSrc("PanelPanes.css");
  const panesTsx = readSrc("PanelPanes.tsx");
  assertOuterPanel3(panesCss, ".pp-panes-cell", "PanelPanes");
  assertOuterPanel3(panesCss, ".pp-controls", "PanelPanes controls");
  assertInnerScroll(panesCss, ".pp-pane-scroll", "PanelPanes controls scroll");
  assert.match(
    ruleBody(panesCss, ".pp-controls .dv-content-container"),
    /\boverflow\s*:\s*auto\s*;/,
    "PanelPanes .pp-controls .dv-content-container must set overflow: auto",
  );
  assert.doesNotMatch(
    ruleBody(panesCss, ".pp-pane"),
    /\b(?:overflow|height)\s*:/,
    ".pp-pane ([data-controls-tab]) must stay unconstrained so PanesCell.fit() measures scrollHeight accurately",
  );
  assert.match(
    panesTsx,
    /className="pp-pane-scroll"/,
    "ControlsTab must wrap .pp-pane in .pp-pane-scroll",
  );

  // 11. editor
  const editorCss = readSrc("panels/EditorPanel.css");
  assertOuterPanel3(editorCss, ".editor-root", "editor");
  assert.match(
    ruleBody(editorCss, ".editor-host > .cm-editor"),
    /\bmin-height\s*:\s*0\s*;/,
    "editor .cm-editor must set min-height: 0 so .cm-scroller scrolls in short splits",
  );
  assertInnerScroll(editorCss, ".editor-textarea", "editor plain textarea");
});

test("no non-forbidden panel CSS file puts overflow:auto or overflow-y:auto on a height:100% root", () => {
  const cssFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "procedural-image") continue;
        walk(full);
      } else if (entry.name.endsWith(".css")) {
        cssFiles.push(full);
      }
    }
  };
  walk(PANELS_DIR);

  for (const file of cssFiles) {
    const clean = stripComments(fs.readFileSync(file, "utf8"));
    const blockRe = /([^{}]+)\{([^}]*)\}/g;
    let m = blockRe.exec(clean);
    while (m) {
      const sel = m[1].trim();
      const body = m[2];
      const hasFullHeight = /\bheight\s*:\s*100%\s*;/.test(body);
      const hasScroll = /\boverflow(?:-[xy])?\s*:\s*auto\s*;/.test(body);
      if (hasFullHeight && hasScroll) {
        const rel = path.relative(SRC_DIR, file);
        assert.fail(
          `${rel} selector "${sel}" combines height: 100% with overflow: auto (Panel 3 requires outer overflow:hidden + inner scroll child)`,
        );
      }
      m = blockRe.exec(clean);
    }
  }
});
