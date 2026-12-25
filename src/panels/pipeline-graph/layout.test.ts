import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { closeContainment, listContainmentEdges } from "../../bundle/groupings.ts";
import { loadBundleFromFiles } from "../../bundle/io.ts";
import { openSampleBundle } from "../../bundle/sample-bundles.ts";
import type { CanonicalHypergraph } from "../../bundle/types.ts";
import {
  buildPipelineGraphLayout,
  computePipelineFitTransform,
  zoomPipelineAroundPoint,
} from "./layout.ts";

function makeSyntheticPipelineGraph(
  doorNames: string[],
  middleNames: string[],
): CanonicalHypergraph {
  const nodes: CanonicalHypergraph["nodes"] = [
    { id: "actor:engine", attrs: { label: "deterministic code", system_type: "actor" } },
    { id: "actor:model", attrs: { label: "part reader", system_type: "actor" } },
    { id: "actor:author", attrs: { label: "author gatekeeper", system_type: "actor" } },
    { id: "phase:doors", attrs: { label: "input doors", system_type: "phase" } },
    { id: "phase:middle", attrs: { label: "common middle", system_type: "phase" } },
    { id: "phase:writer", attrs: { label: "disk writer", system_type: "phase" } },
    { id: "art:config", attrs: { label: "loaded config", system_type: "artifact" } },
    { id: "art:prompt", attrs: { label: "reading prompt", system_type: "artifact" } },
    { id: "art:out", attrs: { label: "saved bundle", system_type: "artifact" } },
    { id: "prompt:sec1", attrs: { label: "prompt intro", system_type: "prompt_section" } },
    { id: "prompt:sec2", attrs: { label: "prompt rules", system_type: "prompt_section" } },
    { id: "prompt:untyped-member", attrs: { label: "contained prompt note" } },
    {
      id: "step:init",
      attrs: {
        label: "load config",
        system_type: "step",
        "i2t:step_kind": "middle_step",
        "i2t:calls": "engine/config.py#load",
      },
    },
    ...doorNames.map((name, i) => ({
      id: `door:d${i}`,
      attrs: {
        label: name,
        system_type: "step",
        "i2t:step_kind": "front_door",
        "i2t:input_kind": `kind_${i}`,
        "i2t:calls": `adapters/d${i}.py#run`,
      },
    })),
    ...middleNames.map((name, i) => ({
      id: `step:m${i}`,
      attrs: {
        label: name,
        system_type: "step",
        "i2t:step_kind": "middle_step",
        "i2t:calls": `engine/m${i}.py#run`,
      },
    })),
    {
      id: "step:write",
      attrs: {
        label: "write bundle",
        system_type: "step",
        "i2t:step_kind": "writer_step",
        "i2t:calls": "adapters/writer.py#write",
      },
    },
  ];

  const edges: CanonicalHypergraph["edges"] = [];
  const incidences: CanonicalHypergraph["incidences"] = [];

  const addEdge = (
    id: string,
    predicate: string,
    category: string,
    members: [string, string][],
  ) => {
    edges.push({
      id,
      directed: true,
      attrs: { "i2t:predicate": predicate, "i2t:edge_category": category },
    });
    for (const [node, role] of members) {
      incidences.push({ edge: id, node, role });
    }
  };

  addEdge("e:c-doors", "phase_contains_steps", "containment", [
    ["phase:doors", "container"],
    ...doorNames.map((_, i): [string, string] => [`door:d${i}`, "member"]),
  ]);
  addEdge("e:c-mid", "phase_contains_steps", "containment", [
    ["phase:middle", "container"],
    ["step:init", "member"],
    ...middleNames.map((_, i): [string, string] => [`step:m${i}`, "member"]),
  ]);
  addEdge("e:c-write", "phase_contains_steps", "containment", [
    ["phase:writer", "container"],
    ["step:write", "member"],
  ]);
  addEdge("e:c-prompt", "prompt_contains_sections", "containment", [
    ["art:prompt", "container"],
    ["prompt:sec1", "member"],
    ["prompt:sec2", "member"],
    ["prompt:untyped-member", "member"],
  ]);
  addEdge("e:prompt-order", "precedes", "state_change", [
    ["prompt:sec1", "source"],
    ["prompt:sec2", "target"],
  ]);

  doorNames.forEach((_, i) => {
    addEdge(`e:init-d${i}`, "precedes", "state_change", [
      ["step:init", "source"],
      [`door:d${i}`, "target"],
    ]);
    addEdge(`e:d${i}-m0`, "feeds_into", "state_change", [
      [`door:d${i}`, "source"],
      ["step:m0", "target"],
    ]);
  });

  for (let i = 0; i < middleNames.length - 1; i++) {
    addEdge(`e:m${i}-m${i + 1}`, "precedes", "state_change", [
      [`step:m${i}`, "source"],
      [`step:m${i + 1}`, "target"],
    ]);
  }
  addEdge(`e:last-write`, "precedes", "state_change", [
    [`step:m${middleNames.length - 1}`, "source"],
    ["step:write", "target"],
  ]);

  const readerStep = "step:m2";
  const codeSteps = [
    "step:init",
    ...doorNames.map((_, i) => `door:d${i}`),
    ...middleNames.map((_, i) => `step:m${i}`).filter((id) => id !== readerStep),
    "step:write",
  ];
  addEdge("e:code", "carries_out", "interactivity", [
    ["actor:engine", "source"],
    ...codeSteps.map((id): [string, string] => [id, "target"]),
  ]);
  addEdge("e:reader", "carries_out", "interactivity", [
    ["actor:model", "source"],
    [readerStep, "target"],
  ]);
  addEdge("e:govern", "governs", "state_change", [
    ["actor:author", "source"],
    ["step:m3", "target"],
    ["art:out", "target"],
  ]);
  addEdge("e:prod-cfg", "produces", "state_change", [
    ["step:init", "source"],
    ["art:config", "target"],
  ]);
  addEdge("e:read-cfg", "reads_from", "reference", [
    ["step:m1", "source"],
    ["art:config", "target"],
  ]);
  addEdge("e:read-prompt", "reads_from", "reference", [
    [readerStep, "source"],
    ["art:prompt", "target"],
  ]);
  addEdge("e:prod-out", "produces", "state_change", [
    ["step:write", "source"],
    ["art:out", "target"],
  ]);

  return { nodes, edges, incidences };
}

test("recovers step order, parallel doors, non-overlapping phase enclosures, and actors while excluding prompt_section nodes", () => {
  const hg = makeSyntheticPipelineGraph(
    ["alpha input", "beta input", "gamma input", "delta input"],
    ["step one", "step two", "read passage", "gate check", "merge", "project", "stamp"],
  );

  const layout = buildPipelineGraphLayout(hg, { flow: "wrapped", maxChainRows: 3 });

  // Order predicates recovered dynamically
  assert.deepStrictEqual(layout.orderPredicatesUsed.sort(), ["feeds_into", "precedes"]);

  // Prompt sections and prompt_section -> prompt_section precedes edges never become pipeline steps!
  assert.strictEqual(layout.nodesById.get("prompt:sec1"), undefined);
  assert.strictEqual(layout.nodesById.get("prompt:sec2"), undefined);
  assert.strictEqual(layout.nodesById.get("prompt:untyped-member"), undefined);

  // Prompt artifact itself stays an artifact card (not swallowed as a phase enclosure!)
  assert.strictEqual(layout.nodesById.get("art:prompt")?.role, "artifact");
  assert.strictEqual(
    layout.enclosures.some((e) => e.containerId === "art:prompt"),
    false,
  );

  // Init is stage 1 (rank 0); all 4 parallel doors share stage 2 (rank 1); middle runs stages 3..9; writer is stage 10
  assert.strictEqual(layout.nodesById.get("step:init")?.stage, 1);
  for (let i = 0; i < 4; i++) {
    const door = layout.nodesById.get(`door:d${i}`);
    assert.ok(door);
    assert.strictEqual(door.stage, 2);
    assert.strictEqual(door.inputKind, `kind_${i}`);
  }
  assert.strictEqual(layout.nodesById.get("step:m0")?.stage, 3);
  assert.strictEqual(layout.nodesById.get("step:write")?.stage, 10);

  // Actors & badges recovered
  assert.strictEqual(layout.nodesById.get("step:m2")?.carriedOutBy[0]?.label, "part reader");
  assert.strictEqual(layout.nodesById.get("step:m0")?.carriedOutBy[0]?.label, "deterministic code");
  assert.strictEqual(layout.nodesById.get("step:m3")?.governedBy[0]?.label, "author gatekeeper");
  assert.notStrictEqual(
    layout.nodesById.get("step:m2")?.accentColor,
    layout.nodesById.get("step:m0")?.accentColor,
    "Specialist reader gets a distinct accent color from bulk code actor",
  );

  // Non-contiguous phase:middle (around step:init before doors, and around m0..m6 after doors)
  // splits cleanly so input doors enclosure never overlaps common middle enclosure!
  const doorsEnc = layout.enclosures.find((e) => e.containerId === "phase:doors");
  const midEncs = layout.enclosures.filter((e) => e.containerId === "phase:middle");
  assert.ok(doorsEnc);
  if (!doorsEnc) throw new Error("Expected doors enclosure");
  assert.strictEqual(midEncs.length, 2);
  for (const me of midEncs) {
    const overlaps: boolean =
      me.x < doorsEnc.x + doorsEnc.width &&
      me.x + me.width > doorsEnc.x &&
      me.y < doorsEnc.y + doorsEnc.height &&
      me.y + me.height > doorsEnc.y;
    assert.strictEqual(overlaps, false, "Phase enclosures must not overlap parallel doors");
  }

  // Renaming steps in the bundle updates labels directly with zero stale names
  hg.nodes.find((n) => n.id === "door:d0")!.attrs!.label = "renamed front door";
  const relaid = buildPipelineGraphLayout(hg);
  assert.strictEqual(relaid.nodesById.get("door:d0")?.label, "renamed front door");
});

test("supports horizontal, vertical, artifact hiding, saved node overrides, and containment folding", async () => {
  const hg = makeSyntheticPipelineGraph(
    ["door a", "door b", "door c", "door d"],
    ["m0", "m1", "m2", "m3"],
  );

  const horiz = buildPipelineGraphLayout(hg, { flow: "horizontal" });
  assert.ok(
    (horiz.nodesById.get("step:write")?.x ?? 0) > (horiz.nodesById.get("step:init")?.x ?? 0),
  );

  const vert = buildPipelineGraphLayout(hg, { flow: "vertical", showArtifacts: false });
  assert.ok((vert.nodesById.get("step:write")?.y ?? 0) > (vert.nodesById.get("step:init")?.y ?? 0));
  assert.strictEqual(
    vert.nodes.filter((n) => n.role === "artifact").length,
    0,
    "showArtifacts: false hides side-lane artifacts",
  );

  const pinned = buildPipelineGraphLayout(hg, {
    saved: { "step:init": { x: -777, y: 333, pinned: true } },
  });
  assert.strictEqual(pinned.nodesById.get("step:init")?.x, -777);
  assert.strictEqual(pinned.nodesById.get("step:init")?.y, 333);
  assert.strictEqual(pinned.nodesById.get("step:init")?.pinned, true);

  // Closing the front-doors containment group folds the 4 doors into `phase:doors`
  // at stage 2 without breaking downstream stages!
  const closedHg = closeContainment(hg, ["e:c-doors"]);
  const foldedLayout = buildPipelineGraphLayout(closedHg);
  assert.strictEqual(foldedLayout.nodesById.get("phase:doors")?.stage, 2);
  assert.strictEqual(foldedLayout.nodesById.get("step:m0")?.stage, 3);

  // Also lays out built-in state-chain sample cleanly via Tier 2 state_change fallback
  const stateChain = await openSampleBundle("state-chain");
  const scLayout = buildPipelineGraphLayout(stateChain.hypergraph);
  assert.strictEqual(scLayout.enclosures.length, 3);
  assert.strictEqual(scLayout.nodesById.get("engine:s0")?.stage, 1);
  assert.strictEqual(scLayout.nodesById.get("engine:s8")?.stage, 9);

  // Fit & zoom math keep cursor anchor fixed
  const fit = computePipelineFitTransform(scLayout.bounds, 1000, 700);
  assert.ok(fit.scale > 0.1 && fit.scale <= 1.15);
  const zoomed = zoomPipelineAroundPoint(fit, 400, 300, 1.5);
  const wxBefore = (400 - fit.tx) / fit.scale;
  const wxAfter = (400 - zoomed.tx) / zoomed.scale;
  assert.ok(Math.abs(wxBefore - wxAfter) < 1e-6);
});

function resolveLivePipelineBundleDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, "../../..");
  const candidates = [path.resolve(repoRoot, "../information2topology/data/pipeline.src-bundle")];
  try {
    const dotGit = path.join(repoRoot, ".git");
    if (fs.existsSync(dotGit) && fs.statSync(dotGit).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8").trim());
      if (m) {
        const mainRepo = path.resolve(repoRoot, m[1].trim(), "../../..");
        candidates.push(path.resolve(mainRepo, "../information2topology/data/pipeline.src-bundle"));
      }
    }
  } catch {
    // Ignore worktree lookup error.
  }
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "manifest.json"))) return dir;
  }
  return null;
}

test("loads and lays out live sibling information2topology pipeline.src-bundle when present on disk", async (t) => {
  const bundleDir = resolveLivePipelineBundleDir();
  if (!bundleDir) {
    t.skip("Sibling information2topology/data/pipeline.src-bundle not present in this checkout");
    return;
  }

  const entries = new Map<string, () => Promise<Uint8Array>>();
  const walk = (abs: string, rel: string) => {
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const cAbs = path.join(abs, ent.name);
      const cRel = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(cAbs, cRel);
      else if (ent.isFile()) entries.set(cRel, async () => new Uint8Array(fs.readFileSync(cAbs)));
    }
  };
  walk(bundleDir, "");

  const loaded = await loadBundleFromFiles(entries, "pipeline.src-bundle");
  assert.strictEqual(loaded.slug, "pipeline");
  assert.ok(listContainmentEdges(loaded.hypergraph).length >= 3);

  const layout = buildPipelineGraphLayout(loaded.hypergraph, { flow: "wrapped" });
  const steps = layout.nodes.filter((n) => n.role === "step");
  const actors = layout.nodes.filter((n) => n.role === "actor");
  const artifacts = layout.nodes.filter((n) => n.role === "artifact");

  assert.ok(steps.length >= 20, `expected >=20 pipeline steps, got ${steps.length}`);
  assert.ok(actors.length >= 2, `expected >=2 pipeline actors, got ${actors.length}`);
  assert.ok(artifacts.length >= 5, `expected >=5 pipeline artifacts, got ${artifacts.length}`);
  assert.strictEqual(
    steps.some((s) => s.attrs.system_type === "prompt_section"),
    false,
    "prompt_section nodes must never be classified as pipeline steps",
  );
  assert.strictEqual(
    layout.enclosures.some((e) => e.containerId === "artifact:reading-prompt"),
    false,
    "prompt artifacts must not become pipeline step enclosures",
  );
  assert.ok(
    layout.nodesById.get("artifact:reading-prompt")?.role === "artifact",
    "reading prompt stays an artifact card",
  );

  // Every single order wire (`precedes` / `feeds_into`) strictly advances in stage/rank!
  const orderWires = layout.wires.filter((w) => w.kind === "order");
  assert.ok(orderWires.length >= 25);
  for (const w of orderWires) {
    const src = layout.nodesById.get(w.source)!;
    const tgt = layout.nodesById.get(w.target)!;
    assert.ok(
      src.rank < tgt.rank,
      `Expected ${w.source} (rank ${src.rank}) < ${w.target} (rank ${tgt.rank}) on ${w.predicate}`,
    );
  }

  // Every step carries at least one actor in carriedOutBy so Harold sees who does each one
  for (const s of steps) {
    assert.ok(
      s.carriedOutBy.length > 0,
      `Step ${s.id} (${s.label}) should recover who carries it out`,
    );
  }
});
