import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeSmooth, renderFractal, type FractalParams } from "./fractals.ts";

test("escapeSmooth keeps (0,0) inside Mandelbrot and escapes (2,2) on the first step", () => {
  assert.equal(escapeSmooth("mandelbrot", 0, 0, 64), -1);
  const fast = escapeSmooth("mandelbrot", 2, 2, 64);
  assert.ok(fast > 0 && fast < 3, `Expected fast escape for (2,2), got ${fast}`);
});

test("escapeSmooth escapes a far Julia point", () => {
  const s = escapeSmooth("julia", 2.0, 2.0, 64, -0.8, 0.156);
  assert.ok(s > 0 && s < 4, `Expected Julia point to escape quickly, got ${s}`);
});

test("renderFractal fills a 16x16 buffer with alpha 255 and is deterministic", () => {
  const params: FractalParams = {
    kind: "mandelbrot",
    centerX: -0.5,
    centerY: 0,
    zoom: 0,
    iterations: 64,
    juliaRe: -0.8,
    juliaIm: 0.156,
    palette: "aurora",
    cycles: 3,
    seed: 1977,
  };
  const a = new Uint8ClampedArray(16 * 16 * 4);
  const b = new Uint8ClampedArray(16 * 16 * 4);
  renderFractal(params, 16, 16, a);
  renderFractal(params, 16, 16, b);
  assert.deepEqual(a, b);
  for (let i = 3; i < a.length; i += 4) {
    assert.equal(a[i], 255);
  }
});

test("chaos-game fern and sierpinski are deterministic for the same seed", () => {
  for (const kind of ["fern", "sierpinski"] as const) {
    const params: FractalParams = {
      kind,
      centerX: kind === "fern" ? 0 : 0,
      centerY: kind === "fern" ? 5 : 0.1,
      zoom: 0,
      iterations: 64,
      juliaRe: 0,
      juliaIm: 0,
      palette: "aurora",
      cycles: 3,
      seed: 4242,
    };
    const a = new Uint8ClampedArray(16 * 16 * 4);
    const b = new Uint8ClampedArray(16 * 16 * 4);
    renderFractal(params, 16, 16, a);
    renderFractal(params, 16, 16, b);
    assert.deepEqual(a, b, `${kind} should be identical for the same seed`);
    for (let i = 3; i < a.length; i += 4) {
      assert.equal(a[i], 255);
    }
  }
});
