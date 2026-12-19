import assert from "node:assert/strict";
import { test } from "node:test";
import { blendJoins, type PixelBuffer } from "./joins-blend.ts";

function makeGradient(width: number, height: number): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      data[o] = (x * 7 + y * 13) % 256;
      data[o + 1] = (x * 19 + y * 3 + 41) % 256;
      data[o + 2] = (x * 5 + y * 23 + 97) % 256;
      data[o + 3] = 200 + ((x + y) % 56);
    }
  }
  return { data, width, height };
}

function pixel(img: PixelBuffer, x: number, y: number): number[] {
  const o = (y * img.width + x) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
}

test("open/open leaves every pixel untouched", () => {
  const img = makeGradient(32, 32);
  const before = new Uint8ClampedArray(img.data);
  blendJoins(img, { u: "open", v: "open" });
  assert.deepEqual(img.data, before);
});

test("wrap/open matches left and right edges pixel-for-pixel and leaves interior alone", () => {
  const img = makeGradient(64, 64);
  const before = new Uint8ClampedArray(img.data);
  blendJoins(img, { u: "wrap", v: "open" });

  for (let y = 0; y < img.height; y++) {
    assert.deepEqual(pixel(img, 0, y), pixel(img, img.width - 1, y), `row ${y}`);
  }
  // Centre pixel is well outside the 8% band on both sides.
  const mid = (32 * 64 + 32) * 4;
  assert.deepEqual(img.data.slice(mid, mid + 4), before.slice(mid, mid + 4));
});

test("flip/open matches left edge to mirrored right edge pixel-for-pixel", () => {
  const img = makeGradient(64, 64);
  blendJoins(img, { u: "flip", v: "open" });

  for (let y = 0; y < img.height; y++) {
    assert.deepEqual(pixel(img, 0, y), pixel(img, img.width - 1, img.height - 1 - y), `row ${y}`);
  }
});

test("wrap/wrap (torus) matches both axes and makes all four corners identical", () => {
  const img = makeGradient(64, 64);
  const c00 = pixel(img, 0, 0);
  const c10 = pixel(img, 63, 0);
  const c01 = pixel(img, 0, 63);
  const c11 = pixel(img, 63, 63);
  blendJoins(img, { u: "wrap", v: "wrap" });

  for (let y = 0; y < img.height; y++) {
    assert.deepEqual(pixel(img, 0, y), pixel(img, 63, y), `u wrap row ${y}`);
  }
  for (let x = 0; x < img.width; x++) {
    assert.deepEqual(pixel(img, x, 0), pixel(img, x, 63), `v wrap col ${x}`);
  }
  const corners = [pixel(img, 0, 0), pixel(img, 63, 0), pixel(img, 0, 63), pixel(img, 63, 63)];
  for (const c of corners) assert.deepEqual(c, corners[0]);
  // Verify exact two-pass average of the original corners.
  const avgTop = c00.map((v, i) => Math.round(0.5 * v + 0.5 * c10[i]));
  const avgBot = c01.map((v, i) => Math.round(0.5 * v + 0.5 * c11[i]));
  const expected = avgTop.map((v, i) => Math.round(0.5 * v + 0.5 * avgBot[i]));
  assert.deepEqual(corners[0], expected);
});

test("flip/wrap (Klein) matches flipped u, wrapped v, and makes all four corners identical", () => {
  const img = makeGradient(64, 64);
  blendJoins(img, { u: "flip", v: "wrap" });

  for (let y = 0; y < img.height; y++) {
    assert.deepEqual(pixel(img, 0, y), pixel(img, 63, 63 - y), `u flip row ${y}`);
  }
  for (let x = 0; x < img.width; x++) {
    assert.deepEqual(pixel(img, x, 0), pixel(img, x, 63), `v wrap col ${x}`);
  }
  const corners = [pixel(img, 0, 0), pixel(img, 63, 0), pixel(img, 0, 63), pixel(img, 63, 63)];
  for (const c of corners) assert.deepEqual(c, corners[0]);
});

test("open/flip and flip/flip also match their declared edge partners", () => {
  const a = makeGradient(48, 48);
  blendJoins(a, { u: "open", v: "flip" });
  for (let x = 0; x < a.width; x++) {
    assert.deepEqual(pixel(a, x, 0), pixel(a, a.width - 1 - x, a.height - 1), `v flip col ${x}`);
  }

  const b = makeGradient(48, 48);
  blendJoins(b, { u: "flip", v: "flip" });
  for (let y = 0; y < b.height; y++) {
    assert.deepEqual(pixel(b, 0, y), pixel(b, b.width - 1, b.height - 1 - y), `u flip row ${y}`);
  }
  for (let x = 0; x < b.width; x++) {
    assert.deepEqual(pixel(b, x, 0), pixel(b, b.width - 1 - x, b.height - 1), `v flip col ${x}`);
  }
});

test("works on odd dimensions like the height canvas (161x161) without disturbing the centre", () => {
  const img = makeGradient(161, 161);
  const mid = (80 * 161 + 80) * 4;
  const midBefore = new Uint8ClampedArray(img.data.slice(mid, mid + 4));
  blendJoins(img, { u: "flip", v: "wrap" });

  for (let y = 0; y < 161; y++) {
    assert.deepEqual(pixel(img, 0, y), pixel(img, 160, 160 - y));
  }
  for (let x = 0; x < 161; x++) {
    assert.deepEqual(pixel(img, x, 0), pixel(img, x, 160));
  }
  assert.deepEqual(img.data.slice(mid, mid + 4), midBefore);
});

test("blend fades smoothly across the band instead of dropping off sharply", () => {
  const width = 100;
  const height = 10;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      data[o] = x < 50 ? 0 : 255;
      data[o + 1] = 0;
      data[o + 2] = 0;
      data[o + 3] = 255;
    }
  }
  blendJoins({ data, width, height }, { u: "wrap", v: "open" }, 0.08);
  // At x=0 left and right edges average to 128; as x moves inward values decrease smoothly to 0 at x=8.
  assert.equal(data[0], 128);
  assert.equal(data[(width - 1) * 4], 128);
  let prev = data[0];
  for (let x = 1; x <= 8; x++) {
    const val = data[x * 4];
    assert.ok(val <= prev, `monotonic at x=${x}: ${val} <= ${prev}`);
    prev = val;
  }
  assert.equal(data[8 * 4], 0);
});
