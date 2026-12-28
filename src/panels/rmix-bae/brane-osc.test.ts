import { test } from "node:test";
import assert from "node:assert/strict";
import { BRANE_CONTROLS } from "rmix-brane-audio-environment";
import { argsToValue, findNode, panelBase } from "../../osc/describe.ts";
import {
  braneControlPath,
  computeMembraneEnergyAndPeak,
  computeModulatedValue,
  describeBranePanel,
  indexBraneControls,
  isAllowedModTarget,
  normalizeModRoutes,
  parseBraneModSetArgs,
  sanitizeBraneParams,
} from "./brane-osc.ts";

test("describeBranePanel builds an OSCQuery tree for all BRANE_CONTROLS including nested synth/* nodes", () => {
  const base = panelBase("rmix-bae-a1b2");
  assert.equal(base, "/exo/panel/rmix-bae-a1b2");

  const tree = describeBranePanel(base, BRANE_CONTROLS, {
    waveSpeed: 0.31,
    palette: "viridis",
    wireframe: false,
    "synth.cutoff": 4200,
    "synth.wave": "square",
  });

  assert.equal(tree.FULL_PATH, "/exo/panel/rmix-bae-a1b2");

  const waveSpeed = findNode(tree, "/exo/panel/rmix-bae-a1b2/waveSpeed");
  assert.ok(waveSpeed);
  assert.equal(waveSpeed.TYPE, "f");
  assert.deepEqual(waveSpeed.VALUE, [0.31]);
  assert.equal(waveSpeed.ACCESS, 3);
  assert.equal(argsToValue(waveSpeed, [{ type: "float", value: 99 }]), 0.45);

  const palette = findNode(tree, "/exo/panel/rmix-bae-a1b2/palette");
  assert.ok(palette);
  assert.equal(palette.TYPE, "s");
  assert.deepEqual(palette.VALUE, ["viridis"]);
  assert.ok(palette.RANGE?.[0]?.VALS?.includes("heat"));
  assert.equal(argsToValue(palette, [{ type: "string", value: "heat" }]), "heat");
  assert.equal(argsToValue(palette, [{ type: "string", value: "not-a-palette" }]), undefined);

  const wireframe = findNode(tree, "/exo/panel/rmix-bae-a1b2/wireframe");
  assert.ok(wireframe);
  assert.equal(wireframe.TYPE, "T");
  assert.deepEqual(wireframe.VALUE, [false]);

  const placeCenter = findNode(tree, "/exo/panel/rmix-bae-a1b2/placeCenterBall");
  assert.ok(placeCenter);
  assert.equal(placeCenter.TYPE, "N");
  assert.equal(placeCenter.ACCESS, 2);

  // Nested synth/* nodes
  const cutoff = findNode(tree, "/exo/panel/rmix-bae-a1b2/synth/cutoff");
  assert.ok(cutoff);
  assert.equal(cutoff.TYPE, "f");
  assert.deepEqual(cutoff.VALUE, [4200]);

  const synthWave = findNode(tree, "/exo/panel/rmix-bae-a1b2/synth/wave");
  assert.ok(synthWave);
  assert.equal(synthWave.TYPE, "s");
  assert.deepEqual(synthWave.VALUE, ["square"]);

  const synthNoteOn = findNode(tree, "/exo/panel/rmix-bae-a1b2/synth/noteOn");
  assert.ok(synthNoteOn);
  assert.equal(synthNoteOn.TYPE, "N");
  assert.equal(synthNoteOn.ACCESS, 2);

  // Every descriptor in BRANE_CONTROLS resolves in the tree
  for (const ctrl of BRANE_CONTROLS) {
    const p = braneControlPath(base, ctrl);
    const hit = findNode(tree, p);
    assert.ok(hit, `missing OscNode for ${ctrl.id} at ${p}`);
  }
});

test("indexBraneControls resolves both panel-scoped /exo/panel/<id>/... and global /brane/... paths", () => {
  const base = panelBase("rmix-bae");
  const idx = indexBraneControls(base, BRANE_CONTROLS);

  const panelHit = idx.get("/exo/panel/rmix-bae/synth/cutoff");
  const globalHit = idx.get("/brane/synth/cutoff");
  assert.ok(panelHit);
  assert.ok(globalHit);
  assert.equal(panelHit.descriptor.id, "synth.cutoff");
  assert.equal(globalHit.descriptor.id, "synth.cutoff");
  assert.equal(globalHit.panelPath, "/exo/panel/rmix-bae/synth/cutoff");
});

test("sanitizeBraneParams drops transient recording/replaying flags, audioChannel, modRoutes, and validates actuators", () => {
  const cleaned = sanitizeBraneParams({
    waveSpeed: 0.22,
    palette: "ice",
    wireframe: true,
    recording: true,
    replaying: true,
    audioChannel: "wheelz",
    modRoutes: [{ id: "r1", source: "energy", targetAddress: "/exo/panel/synth/macro/brightness" }],
    badNum: Number.NaN,
    actuators: [
      { id: 1, x: -50, y: 50, channel: "left" },
      { x: 0, y: 0 },
      { x: Number.NaN, y: 10 } as unknown as { x: number; y: number },
    ],
  } as unknown as Parameters<typeof sanitizeBraneParams>[0]);

  assert.equal(cleaned.recording, undefined);
  assert.equal(cleaned.replaying, undefined);
  assert.equal(cleaned.audioChannel, undefined);
  assert.equal((cleaned as Record<string, unknown>).modRoutes, undefined);
  assert.equal(cleaned.badNum, undefined);
  assert.equal(cleaned.waveSpeed, 0.22);
  assert.equal(cleaned.palette, "ice");
  assert.equal(cleaned.wireframe, true);
  assert.deepEqual(cleaned.actuators, [
    { id: 1, x: -50, y: 50, channel: "left" },
    { x: 0, y: 0, channel: "mono" },
  ]);
});

test("computeMembraneEnergyAndPeak handles empty, zeros, known RMS/peak, non-finite values, and clamping to 1", () => {
  assert.deepEqual(computeMembraneEnergyAndPeak([]), { energy: 0, peak: 0 });
  assert.deepEqual(computeMembraneEnergyAndPeak(new Float32Array(0)), { energy: 0, peak: 0 });
  assert.deepEqual(computeMembraneEnergyAndPeak(new Float32Array(8)), { energy: 0, peak: 0 });

  // Uniform ±0.1 => RMS = 0.1, energy = 0.4; maxAbs = 0.1, peak = 0.15
  const uniform = computeMembraneEnergyAndPeak([0.1, -0.1, 0.1, -0.1]);
  assert.ok(Math.abs(uniform.energy - 0.4) < 1e-6);
  assert.ok(Math.abs(uniform.peak - 0.15) < 1e-6);

  // Impulse [0.2, 0, 0, 0] => RMS = 0.1, energy = 0.4; peak = 0.3
  const impulse = computeMembraneEnergyAndPeak(new Float32Array([0.2, 0, 0, 0]));
  assert.ok(Math.abs(impulse.energy - 0.4) < 1e-6);
  assert.ok(Math.abs(impulse.peak - 0.3) < 1e-6);

  // Non-finite values are skipped without turning output into NaN
  const nonFinite = computeMembraneEnergyAndPeak([Number.NaN, 0.1, Number.POSITIVE_INFINITY, -0.1]);
  assert.ok(Math.abs(nonFinite.energy - Math.sqrt(0.02 / 4) * 4) < 1e-6);
  assert.ok(Math.abs(nonFinite.peak - 0.15) < 1e-6);

  // Large values clamp cleanly to 1
  assert.deepEqual(computeMembraneEnergyAndPeak([2.0, -2.5]), { energy: 1, peak: 1 });
});

test("isAllowedModTarget enforces safe /exo/panel/<target>/... targets and blocks broadcasts, loops, outputs, mod, and invalid syntax", () => {
  const allowed = [
    "/exo/panel/synth/macro/brightness",
    "/exo/panel/instrument-1/macro/volume",
    "/exo/panel/rmix-bae-2/damping",
  ];
  for (const addr of allowed) {
    assert.equal(isAllowedModTarget("rmix-bae", addr), true, `expected allowed: ${addr}`);
  }

  const rejected = [
    "",
    "   ",
    "exo/panel/synth/macro/brightness",
    "/exo/panel/synth/macro/brightness/",
    "/exo/panel//synth/macro/brightness",
    "/exo/panel/synth",
    "/brane/",
    "/brane/cutoff",
    "/brane/synth/cutoff",
    "/brane/waveSpeed",
    "/exo/panel/rmix-bae",
    "/exo/panel/rmix-bae/waveSpeed",
    "/exo/panel/synth/out/energy",
    "/exo/panel/synth/mod/set",
    "/brane/out/energy",
    "/brane/mod/clear",
    "/exo/panel/*/macro/brightness",
    "/exo/panel/synth/macro/bright?",
    "/brane/[ab]",
    "/brane/{a,b}",
    "/exoskeleton/piano/note-on",
    "/unknown/path",
  ];
  for (const addr of rejected) {
    assert.equal(isAllowedModTarget("rmix-bae", addr), false, `expected rejected: ${addr}`);
  }
});

test("normalizeModRoutes filters invalid routes, clamps ranges, applies defaults, and deduplicates ids", () => {
  assert.deepEqual(normalizeModRoutes(null, "rmix-bae"), []);
  assert.deepEqual(normalizeModRoutes({ not: "an-array" }, "rmix-bae"), []);

  const routes = normalizeModRoutes(
    [
      null,
      { targetAddress: "/exo/panel/rmix-bae/waveSpeed", amount: 0.5 },
      { targetAddress: "/exo/panel/synth/out/energy", amount: 0.5 },
      { source: "invalid", targetAddress: "/exo/panel/synth/macro/tone" },
      { targetAddress: "  /exo/panel/synth/macro/brightness  " },
      {
        id: "dup",
        source: "peak",
        targetAddress: "/exo/panel/synth/macro/drive",
        amount: 3,
        base: -0.5,
        enabled: false,
      },
      {
        id: "dup",
        source: "energy",
        targetAddress: "/exo/panel/instrument/macro/space",
        amount: -2,
        base: 1.5,
      },
    ],
    "rmix-bae",
  );

  assert.deepEqual(routes, [
    {
      id: "route-5",
      source: "energy",
      targetAddress: "/exo/panel/synth/macro/brightness",
      amount: 0.5,
      base: 0,
      enabled: true,
    },
    {
      id: "dup",
      source: "peak",
      targetAddress: "/exo/panel/synth/macro/drive",
      amount: 1,
      base: 0,
      enabled: false,
    },
    {
      id: "dup-2",
      source: "energy",
      targetAddress: "/exo/panel/instrument/macro/space",
      amount: -1,
      base: 1,
      enabled: true,
    },
  ]);
});

test("computeModulatedValue clamps and scales to default [0,1] and custom target ranges", () => {
  assert.ok(Math.abs(computeModulatedValue(0.5, { base: 0.2, amount: 0.6 }) - 0.5) < 1e-6);
  assert.equal(computeModulatedValue(-1, { base: 0.3, amount: 0.5 }), 0.3);
  assert.equal(computeModulatedValue(2, { base: 0.6, amount: 0.8 }), 1);
  assert.ok(Math.abs(computeModulatedValue(0.6, { base: 0.8, amount: -0.5 }) - 0.5) < 1e-6);

  // Non-[0,1] scaling
  const scaledFreq = computeModulatedValue(
    0.5,
    { base: 0.2, amount: 0.6 },
    { min: 100, max: 1100 },
  );
  assert.ok(Math.abs(scaledFreq - 600) < 1e-6);

  const scaledBipolar = computeModulatedValue(
    1,
    { base: 0.25, amount: 0.5 },
    { min: -12, max: 12 },
  );
  assert.ok(Math.abs(scaledBipolar - 6) < 1e-6);

  // Degenerate range falls back to normalized 0..1
  assert.ok(
    Math.abs(computeModulatedValue(0.5, { base: 0.2, amount: 0.4 }, { min: 10, max: 10 }) - 0.4) <
      1e-6,
  );
});

test("parseBraneModSetArgs replaces with array, upserts single route, and rejects malformed inputs", () => {
  const initial = [
    {
      id: "r1",
      source: "energy" as const,
      targetAddress: "/exo/panel/synth/macro/brightness",
      amount: 0.5,
      base: 0.1,
      enabled: true,
    },
  ];

  // Append new route
  const appended = parseBraneModSetArgs(
    [
      {
        type: "string",
        value: JSON.stringify({
          id: "r2",
          source: "peak",
          targetAddress: "/exo/panel/synth/macro/drive",
          amount: 0.4,
          base: 0.2,
        }),
      },
    ],
    initial,
    "rmix-bae",
  );
  assert.equal(appended?.length, 2);
  assert.equal(appended?.[1]?.id, "r2");

  // Update existing route by id
  const updated = parseBraneModSetArgs(
    [
      {
        type: "char",
        value: JSON.stringify({
          id: "r1",
          source: "peak",
          targetAddress: "/exo/panel/synth/macro/tone",
          amount: -0.3,
          base: 0.7,
        }),
      },
    ],
    initial,
    "rmix-bae",
  );
  assert.equal(updated?.length, 1);
  assert.equal(updated?.[0]?.targetAddress, "/exo/panel/synth/macro/tone");
  assert.equal(updated?.[0]?.amount, -0.3);

  // Replace via JSON array (filtering out self-target)
  const replaced = parseBraneModSetArgs(
    [
      {
        type: "string",
        value: JSON.stringify([
          { id: "bad", targetAddress: "/exo/panel/rmix-bae/waveSpeed" },
          { id: "good", targetAddress: "/exo/panel/instrument/macro/brightness", amount: 0.8 },
        ]),
      },
    ],
    initial,
    "rmix-bae",
  );
  assert.equal(replaced?.length, 1);
  assert.equal(replaced?.[0]?.id, "good");

  // Reject missing / non-string / invalid JSON / disallowed single route
  assert.equal(parseBraneModSetArgs([], initial, "rmix-bae"), null);
  assert.equal(parseBraneModSetArgs([{ type: "float", value: 1 }], initial, "rmix-bae"), null);
  assert.equal(
    parseBraneModSetArgs([{ type: "string", value: "{bad json" }], initial, "rmix-bae"),
    null,
  );
  assert.equal(
    parseBraneModSetArgs(
      [{ type: "string", value: JSON.stringify({ targetAddress: "/exo/panel/rmix-bae/damping" }) }],
      initial,
      "rmix-bae",
    ),
    null,
  );
});

test("describeBranePanel publishes read-only out/energy, out/peak (ACCESS: 1) and mod/set, mod/clear", () => {
  const base = panelBase("rmix-bae");
  const modRoutes = [
    {
      id: "r1",
      source: "energy" as const,
      targetAddress: "/exo/panel/synth/macro/brightness",
      amount: 0.6,
      base: 0.2,
      enabled: true,
    },
  ];
  const tree = describeBranePanel(base, BRANE_CONTROLS, {}, modRoutes);

  const outEnergy = findNode(tree, "/exo/panel/rmix-bae/out/energy");
  const outPeak = findNode(tree, "/exo/panel/rmix-bae/out/peak");
  assert.ok(outEnergy);
  assert.ok(outPeak);
  assert.equal(outEnergy.TYPE, "f");
  assert.equal(outEnergy.ACCESS, 1);
  assert.deepEqual(outEnergy.RANGE, [{ MIN: 0, MAX: 1 }]);
  assert.equal(outPeak.TYPE, "f");
  assert.equal(outPeak.ACCESS, 1);
  assert.deepEqual(outPeak.RANGE, [{ MIN: 0, MAX: 1 }]);

  const modSet = findNode(tree, "/exo/panel/rmix-bae/mod/set");
  const modClear = findNode(tree, "/exo/panel/rmix-bae/mod/clear");
  assert.ok(modSet);
  assert.ok(modClear);
  assert.equal(modSet.TYPE, "s");
  assert.equal(modSet.ACCESS, 3);
  assert.deepEqual(modSet.VALUE, [JSON.stringify(modRoutes)]);
  assert.equal(modClear.TYPE, "N");
  assert.equal(modClear.ACCESS, 2);
});
