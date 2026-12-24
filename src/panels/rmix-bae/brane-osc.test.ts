import { test } from "node:test";
import assert from "node:assert/strict";
import { BRANE_CONTROLS } from "rmix-brane-audio-environment";
import { argsToValue, findNode, panelBase } from "../../osc/describe.ts";
import {
  braneControlPath,
  describeBranePanel,
  indexBraneControls,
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

test("sanitizeBraneParams drops transient recording/replaying flags and validates actuators", () => {
  const cleaned = sanitizeBraneParams({
    waveSpeed: 0.22,
    palette: "ice",
    wireframe: true,
    recording: true,
    replaying: true,
    audioChannel: "wheelz",
    badNum: Number.NaN,
    actuators: [
      { id: 1, x: -50, y: 50, channel: "left" },
      { x: 0, y: 0 },
      { x: Number.NaN, y: 10 } as unknown as { x: number; y: number },
    ],
  });

  assert.equal(cleaned.recording, undefined);
  assert.equal(cleaned.replaying, undefined);
  assert.equal(cleaned.audioChannel, undefined);
  assert.equal(cleaned.badNum, undefined);
  assert.equal(cleaned.waveSpeed, 0.22);
  assert.equal(cleaned.palette, "ice");
  assert.equal(cleaned.wireframe, true);
  assert.deepEqual(cleaned.actuators, [
    { id: 1, x: -50, y: 50, channel: "left" },
    { x: 0, y: 0, channel: "mono" },
  ]);
});
