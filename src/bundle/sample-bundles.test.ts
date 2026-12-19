import { beforeEach, test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  DEFAULT_SAMPLE_SLUG,
  bundleFromDocument,
  ensureInitialBundle,
  sampleBundleFrom,
  sampleBundles,
} from "./sample-bundles.ts";
import { _resetBundleBusForTests, getDefaultBundleId, putBundle } from "./bundle-bus.ts";
import { checkBundle } from "./stamp.ts";
import { hypergraphToDyadic } from "./dyadic.ts";
import { closeContainment, listContainmentEdges } from "./groupings.ts";
import { buildBundleTextBlocks } from "./fulltext.ts";

// Tests read the fixtures with fs; the app imports them lazily.
function readSample(slug: string) {
  const dir = new URL(`../fixtures/bundles/${slug}.src-bundle/`, import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8"));
  const hypergraph = JSON.parse(
    readFileSync(new URL(`${slug}.hypergraph.topothink.json`, dir), "utf8"),
  );
  return sampleBundleFrom(slug, manifest, hypergraph);
}

beforeEach(() => _resetBundleBusForTests());

test("the catalog lists the three samples, Berry Thief first", () => {
  assert.deepStrictEqual(
    sampleBundles.map((s) => s.slug),
    ["berry-thief", "state-chain", "exoskeleton-system"],
  );
  assert.strictEqual(DEFAULT_SAMPLE_SLUG, "berry-thief");
});

const EXPECTED_NODES: Record<string, number> = {
  "berry-thief": 70,
  "state-chain": 12,
  "exoskeleton-system": 63,
};

for (const { slug } of sampleBundles) {
  test(`${slug}: stamped, checked, and projects with reversible containment`, async () => {
    const b = readSample(slug);
    assert.strictEqual(b.manifest.rights, "harold");
    const check = await checkBundle(b);
    assert.deepStrictEqual(check.errors, []);
    assert.deepStrictEqual(check.warnings, []);
    if (slug in EXPECTED_NODES) {
      assert.strictEqual(b.hypergraph.nodes.length, EXPECTED_NODES[slug]);
    }
    assert.strictEqual(b.manifest.counts?.nodes, b.hypergraph.nodes.length);
    assert.strictEqual(b.manifest.counts?.edges, b.hypergraph.edges.length);
    assert.strictEqual(b.manifest.counts?.incidences, b.hypergraph.incidences.length);

    const d = hypergraphToDyadic(b.hypergraph);
    for (const n of d.nodes) assert.strictEqual(typeof n.label, "string");
    // every containment edge closes and reopens to the same graph
    const ids = listContainmentEdges(b.hypergraph).map((g) => g.edgeId);
    assert.ok(ids.length > 0, "has containment");
    const closed = closeContainment(b.hypergraph, ids);
    assert.ok(closed.nodes.length < b.hypergraph.nodes.length);
    assert.deepStrictEqual(closeContainment(b.hypergraph, []), b.hypergraph);
  });
}

test("Berry Thief keeps its canonical counts and resolves evidence text blocks", async () => {
  const b = readSample("berry-thief");
  assert.strictEqual(b.hypergraph.nodes.length, 70);
  assert.strictEqual(b.hypergraph.edges.length, 117);
  const d = hypergraphToDyadic(b.hypergraph);
  const blocks = await buildBundleTextBlocks(b, d);
  assert.strictEqual(blocks.length, 70);
  assert.ok(blocks.some((blk) => typeof blk.content === "string" && blk.content.length > 0));
});

test("ensureInitialBundle keeps a bundle already on the bus", async () => {
  const b = readSample("state-chain");
  putBundle(b);
  assert.strictEqual(await ensureInitialBundle(), b);
  assert.strictEqual(getDefaultBundleId(), "state-chain");
});

test("bundleFromDocument wraps a dyadic or canonical document", () => {
  const stateChain = readSample("state-chain");
  const dyadicDoc = hypergraphToDyadic(stateChain.hypergraph);
  const fromDyadic = bundleFromDocument(dyadicDoc, "seed-document", "x.json");
  assert.strictEqual(fromDyadic.title, "State chain");
  assert.strictEqual(fromDyadic.hypergraph.nodes.length, 12);
  const canonical = readSample("exoskeleton-system").hypergraph;
  const fromCanonical = bundleFromDocument(canonical, "seed-document", "y.json");
  assert.strictEqual(fromCanonical.hypergraph, canonical);
});
