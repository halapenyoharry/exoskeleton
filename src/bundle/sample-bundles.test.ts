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

// Tests read the fixtures with fs; the app imports them lazily.
function readSample(slug: string) {
  const dir = new URL(`../fixtures/bundles/${slug}.src-bundle/`, import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8"));
  const hypergraph = JSON.parse(
    readFileSync(new URL(`${slug}.hypergraph.topothink.json`, dir), "utf8"),
  );
  return sampleBundleFrom(slug, manifest, hypergraph);
}

function readOldFixture(slug: string) {
  return JSON.parse(
    readFileSync(new URL(`../fixtures/graphs/${slug}.json`, import.meta.url), "utf8"),
  );
}

beforeEach(() => _resetBundleBusForTests());

test("the catalog lists the three samples, Berry Thief first", () => {
  assert.deepStrictEqual(
    sampleBundles.map((s) => s.slug),
    ["berry-thief", "state-chain", "exoskeleton-system"],
  );
  assert.strictEqual(DEFAULT_SAMPLE_SLUG, "berry-thief");
});

for (const { slug } of sampleBundles) {
  test(`${slug}: stamped, checked, and keeps every entity of the old fixture`, async () => {
    const b = readSample(slug);
    assert.strictEqual(b.manifest.rights, "harold");
    const check = await checkBundle(b);
    assert.deepStrictEqual(check.errors, []);
    assert.deepStrictEqual(check.warnings, []);
    const old = readOldFixture(slug);
    const oldEntities = old.nodes
      .filter((n: { kind: string }) => n.kind === "node")
      .map((n: { id: string }) => n.id);
    assert.deepStrictEqual(
      b.hypergraph.nodes.map((n) => n.id),
      oldEntities,
    );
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

test("Berry Thief keeps its text exactly as the old fixture has it", () => {
  const b = readSample("berry-thief");
  const old = readOldFixture("berry-thief");
  const byId = new Map(b.hypergraph.nodes.map((n) => [n.id, n]));
  for (const n of old.nodes.filter((x: { kind: string }) => x.kind === "node")) {
    assert.deepStrictEqual(byId.get(n.id)?.attrs, n.attrs);
  }
  assert.strictEqual(b.manifest.counts?.nodes, old.metadata.originalCounts.nodes);
  assert.strictEqual(b.manifest.counts?.edges, old.metadata.originalCounts.edges);
  assert.strictEqual(b.manifest.counts?.incidences, old.metadata.originalCounts.incidences);
});

test("ensureInitialBundle keeps a bundle already on the bus", async () => {
  const b = readSample("state-chain");
  putBundle(b);
  assert.strictEqual(await ensureInitialBundle(), b);
  assert.strictEqual(getDefaultBundleId(), "state-chain");
});

test("bundleFromDocument wraps a dyadic or canonical document", () => {
  const fromDyadic = bundleFromDocument(readOldFixture("state-chain"), "seed-document", "x.json");
  assert.strictEqual(fromDyadic.title, "State chain");
  assert.strictEqual(fromDyadic.hypergraph.nodes.length, 12);
  const canonical = readSample("exoskeleton-system").hypergraph;
  const fromCanonical = bundleFromDocument(canonical, "seed-document", "y.json");
  assert.strictEqual(fromCanonical.hypergraph, canonical);
});
