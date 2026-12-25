import assert from "node:assert";
import { beforeEach, test } from "node:test";
import { _resetBundleBusForTests, getBundle } from "./bundle-bus.ts";
import {
  fetchServedBundles,
  openBundleFromSearch,
  resolveBundleQueryTarget,
  shouldAutoProbeServedBundles,
} from "./served-bundles.ts";

beforeEach(() => _resetBundleBusForTests());

test("resolveBundleQueryTarget maps sample slugs, served bundle slugs, and same-origin paths while rejecting off-host URLs", () => {
  assert.deepStrictEqual(resolveBundleQueryTarget("state-chain"), {
    kind: "sample",
    slug: "state-chain",
  });
  assert.deepStrictEqual(resolveBundleQueryTarget("pipeline"), {
    kind: "url",
    manifestUrl: "/__bundles/pipeline.src-bundle/manifest.json",
  });
  assert.deepStrictEqual(resolveBundleQueryTarget("pipeline.src-bundle"), {
    kind: "url",
    manifestUrl: "/__bundles/pipeline.src-bundle/manifest.json",
  });
  assert.deepStrictEqual(resolveBundleQueryTarget("/__bundles/pipeline.src-bundle"), {
    kind: "url",
    manifestUrl: "/__bundles/pipeline.src-bundle/manifest.json",
  });
  assert.deepStrictEqual(resolveBundleQueryTarget("/__bundles/pipeline.src-bundle/manifest.json"), {
    kind: "url",
    manifestUrl: "/__bundles/pipeline.src-bundle/manifest.json",
  });

  // Never allow off-host or traversal targets
  assert.strictEqual(resolveBundleQueryTarget("https://example.com/manifest.json"), null);
  assert.strictEqual(resolveBundleQueryTarget("http://192.168.1.3/manifest.json"), null);
  assert.strictEqual(resolveBundleQueryTarget("//evil.example/manifest.json"), null);
  assert.strictEqual(resolveBundleQueryTarget("/__bundles/../secret/manifest.json"), null);
  assert.strictEqual(resolveBundleQueryTarget(""), null);
});

test("shouldAutoProbeServedBundles gates automatic probing on DEV", () => {
  assert.strictEqual(shouldAutoProbeServedBundles({ DEV: true }), true);
  assert.strictEqual(shouldAutoProbeServedBundles({ DEV: false }), false);
  assert.strictEqual(shouldAutoProbeServedBundles(), false);
});

test("fetchServedBundles parses valid catalog JSON and degrades to [] on missing or non-JSON responses", async () => {
  const valid = await fetchServedBundles(async () => ({
    ok: true,
    headers: { get: () => "application/json; charset=utf-8" },
    json: async () => [
      {
        slug: "pipeline",
        title: "information2topology pipeline: anything in, a src-bundle out",
        manifestUrl: "/__bundles/pipeline.src-bundle/manifest.json",
      },
      { slug: "bad", title: "Off-host", manifestUrl: "https://example.com/manifest.json" },
    ],
  }));
  assert.deepStrictEqual(valid, [
    {
      slug: "pipeline",
      title: "information2topology pipeline: anything in, a src-bundle out",
      manifestUrl: "/__bundles/pipeline.src-bundle/manifest.json",
    },
  ]);

  const wrappedEmpty = await fetchServedBundles(async () => ({
    ok: true,
    headers: { get: () => "application/json" },
    json: async () => ({ bundles: [] }),
  }));
  assert.deepStrictEqual(wrappedEmpty, []);

  const htmlFallback = await fetchServedBundles(async () => ({
    ok: true,
    headers: { get: () => "text/html" },
    json: async () => {
      throw new Error("not json");
    },
  }));
  assert.deepStrictEqual(htmlFallback, []);

  const missingHeader = await fetchServedBundles(async () => ({
    ok: true,
    headers: { get: () => null },
    json: async () => [],
  }));
  assert.deepStrictEqual(missingHeader, []);

  const missing = await fetchServedBundles(async () => ({
    ok: false,
    headers: { get: () => "application/json" },
    json: async () => [],
  }));
  assert.deepStrictEqual(missing, []);
});

test("openBundleFromSearch loads a sample bundle onto the canonical bundle bus when ?bundle= names a sample", async () => {
  const loaded = await openBundleFromSearch("?bundle=state-chain");
  assert.ok(loaded);
  assert.strictEqual(loaded.id, "state-chain");
  assert.strictEqual(getBundle("state-chain")?.title, "State chain");
});
