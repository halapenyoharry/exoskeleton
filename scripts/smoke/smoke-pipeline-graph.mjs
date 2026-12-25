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
  // ── 1. Always exercise pipeline-graph on an in-app sample/pasted bundle (CI-safe) ──
  {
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

    await page.goto(`${URL}?bundle=state-chain&view=pipeline-graph`, {
      waitUntil: "networkidle",
    });
    await page.waitForSelector(".pipeline-graph-root", { timeout: 10000 });
    await page.waitForSelector('.pipeline-graph-card[data-node-role="step"]', { timeout: 10000 });
    await page.waitForTimeout(400);

    const sampleCounts = await page.evaluate(() => ({
      steps: document.querySelectorAll('.pipeline-graph-card[data-node-role="step"]').length,
      enclosures: document.querySelectorAll(".pipeline-graph-enclosure").length,
      wires: document.querySelectorAll(".pipeline-graph-wire").length,
    }));
    console.log("PIPELINE_GRAPH_SAMPLE_COUNTS:", sampleCounts);
    assert.ok(sampleCounts.steps >= 9, `Expected >=9 state-chain steps, got ${sampleCounts.steps}`);
    assert.ok(sampleCounts.enclosures >= 3, "Expected >=3 enclosures in state-chain");
    assert.ok(sampleCounts.wires >= 8, "Expected >=8 order wires in state-chain");

    assert.equal(
      consoleErrors.length,
      0,
      `Unexpected sample console errors: ${JSON.stringify(consoleErrors)}`,
    );
    assert.equal(
      offHost.length,
      0,
      `Unexpected sample off-host requests: ${JSON.stringify(offHost)}`,
    );
    await ctx.close();
  }

  // ── 2. Probe /__bundles/catalog.json for live sibling pipeline.src-bundle ──
  let hasPipeline = false;
  try {
    const res = await fetch(`${ORIGIN}/__bundles/catalog.json`);
    const ct = res.headers.get("content-type") ?? "";
    if (res.ok && ct.toLowerCase().includes("application/json")) {
      const catalog = await res.json();
      const list = Array.isArray(catalog)
        ? catalog
        : catalog && typeof catalog === "object" && Array.isArray(catalog.bundles)
          ? catalog.bundles
          : [];
      hasPipeline = list.some((b) => b && b.slug === "pipeline");
    }
  } catch {
    hasPipeline = false;
  }
  console.log("CATALOG_HAS_PIPELINE:", hasPipeline);

  if (hasPipeline) {
    // 2a. Desktop 1440x900 on live ?bundle=pipeline&view=pipeline-graph
    const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const dPage = await dCtx.newPage();
    const dErrors = [];
    const dOffHost = [];
    dPage.on("console", (msg) => {
      if (msg.type() === "error") dErrors.push(msg.text());
    });
    dPage.on("pageerror", (err) => dErrors.push(`pageerror: ${err.message}`));
    dPage.on("request", (req) => {
      if (!isLocalUrl(req.url())) dOffHost.push(req.url());
    });

    await dPage.goto(`${URL}?bundle=pipeline&view=pipeline-graph`, {
      waitUntil: "networkidle",
    });
    await dPage.waitForSelector(".pipeline-graph-root", { timeout: 10000 });
    await dPage.waitForSelector('.pipeline-graph-enclosure[data-enclosure-id="phase:inputs"]', {
      timeout: 10000,
    });
    await dPage.waitForTimeout(600);

    const liveDesktop = await dPage.evaluate(() => {
      const steps = Array.from(
        document.querySelectorAll('.pipeline-graph-card[data-node-role="step"]'),
      );
      const doors = steps.filter((el) => {
        const sk = el.getAttribute("data-step-kind");
        return sk === "front_door" || sk === "input_step";
      });
      const actors = Array.from(
        document.querySelectorAll('.pipeline-graph-card[data-node-role="actor"]'),
      ).map((el) => el.getAttribute("data-node-id"));
      const enclosures = Array.from(document.querySelectorAll(".pipeline-graph-enclosure")).map(
        (el) => el.getAttribute("data-enclosure-id"),
      );
      const promptCards = steps.filter((el) =>
        (el.getAttribute("data-node-id") ?? "").startsWith("prompt:"),
      );
      const orderWires = document.querySelectorAll(
        '.pipeline-graph-wire[data-wire-kind="order"]',
      ).length;
      return {
        stepCount: steps.length,
        doorCount: doors.length,
        actors,
        enclosures,
        promptCardCount: promptCards.length,
        orderWires,
      };
    });
    console.log("LIVE_PIPELINE_DESKTOP:", liveDesktop);
    assert.ok(liveDesktop.stepCount >= 20, `Expected >=20 steps, got ${liveDesktop.stepCount}`);
    assert.ok(liveDesktop.doorCount >= 8, `Expected >=8 front doors, got ${liveDesktop.doorCount}`);
    assert.equal(
      liveDesktop.promptCardCount,
      0,
      "prompt_section nodes must never render as step cards",
    );
    assert.ok(liveDesktop.enclosures.includes("phase:inputs"), "Expected phase:inputs enclosure");
    assert.ok(
      liveDesktop.enclosures.includes("phase:shared-middle"),
      "Expected phase:shared-middle enclosure",
    );
    assert.ok(
      liveDesktop.enclosures.includes("phase:bundle-writer"),
      "Expected phase:bundle-writer enclosure",
    );
    assert.ok(liveDesktop.actors.includes("actor:code"), "Expected actor:code");
    assert.ok(liveDesktop.actors.includes("actor:reader"), "Expected actor:reader");
    assert.ok(liveDesktop.actors.includes("actor:harold"), "Expected actor:harold");
    assert.ok(liveDesktop.orderWires >= 25, "Expected >=25 order wires");

    await dPage.screenshot({ path: `${OUT}/desktop-pipeline-graph-${PORT}.png` });

    // Open bundle-drawer drill-down on pipeline and verify comfyui projection displays cleanly
    await dPage
      .locator(".bundle-drawer__card-title", { hasText: /pipeline/i })
      .first()
      .click();
    await dPage.waitForTimeout(350);
    const drillText = await dPage.locator(".bundle-drawer").textContent();
    console.log(
      "LIVE_PIPELINE_DRAWER_DRILL:",
      drillText?.replace(/\s+/g, " ").trim().slice(0, 480),
    );
    assert.ok(drillText?.includes("comfyui"), "Expected comfyui projection in pipeline drill-down");
    assert.ok(
      drillText?.includes("derived"),
      "Expected comfyui projection state/class in pipeline drill-down",
    );
    await dPage.screenshot({ path: `${OUT}/desktop-pipeline-drawer-comfyui-${PORT}.png` });

    assert.equal(
      dErrors.length,
      0,
      `Unexpected live desktop console errors: ${JSON.stringify(dErrors)}`,
    );
    assert.equal(
      dOffHost.length,
      0,
      `Unexpected live desktop off-host requests: ${JSON.stringify(dOffHost)}`,
    );
    await dCtx.close();

    // 2b. iPhone 15 profile on live ?bundle=pipeline&view=pipeline-graph
    const pCtx = await browser.newContext({ ...devices["iPhone 15"] });
    const pPage = await pCtx.newPage();
    const pErrors = [];
    const pOffHost = [];
    pPage.on("console", (msg) => {
      if (msg.type() === "error") pErrors.push(msg.text());
    });
    pPage.on("pageerror", (err) => pErrors.push(`pageerror: ${err.message}`));
    pPage.on("request", (req) => {
      if (!isLocalUrl(req.url())) pOffHost.push(req.url());
    });

    await pPage.goto(`${URL}?bundle=pipeline&view=pipeline-graph`, {
      waitUntil: "networkidle",
    });
    await pPage.waitForSelector(".pipeline-graph-root", { timeout: 10000 });
    await pPage.waitForSelector('.pipeline-graph-enclosure[data-enclosure-id="phase:inputs"]', {
      timeout: 10000,
    });
    await pPage.waitForTimeout(600);

    const overflow = await pPage.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    await pPage.screenshot({ path: `${OUT}/iphone15-pipeline-graph-${PORT}.png` });

    console.log("LIVE_PIPELINE_PHONE_OVERFLOW_PX:", overflow);
    assert.equal(overflow, 0, `Expected 0px phone horizontal overflow, got ${overflow}`);
    assert.equal(
      pErrors.length,
      0,
      `Unexpected live phone console errors: ${JSON.stringify(pErrors)}`,
    );
    assert.equal(
      pOffHost.length,
      0,
      `Unexpected live phone off-host requests: ${JSON.stringify(pOffHost)}`,
    );
    await pCtx.close();
  }

  console.log("ALL_PIPELINE_GRAPH_SMOKE_ASSERTIONS_PASSED: true");
} finally {
  await browser.close();
}
