// Pure fractal renderers: escape-time sets (Mandelbrot, Julia, Burning Ship,
// Tricorn, Multibrot 3) and deterministic chaos-game / IFS shapes (Sierpiński
// triangle, Barnsley fern, Heighway dragon).
//
// No DOM, no dependencies. The pattern in patterns.ts paints the returned RGBA buffer.

export type FractalKind =
  | "mandelbrot"
  | "julia"
  | "burning-ship"
  | "tricorn"
  | "multibrot3"
  | "sierpinski"
  | "fern"
  | "dragon";

export type FractalPaletteId = "aurora" | "fire" | "ocean" | "ink";

export interface FractalParams {
  kind: FractalKind;
  centerX: number;
  centerY: number;
  /** Log2 magnification: 0 fits the default frame, 1 is 2x, 2 is 4x, ... */
  zoom: number;
  iterations: number;
  juliaRe: number;
  juliaIm: number;
  palette: FractalPaletteId;
  cycles: number;
  seed: number;
}

export const FRACTAL_KINDS: Array<{
  value: FractalKind;
  label: string;
  defaultCenterX: number;
  defaultCenterY: number;
  defaultSpan: number;
}> = [
  {
    value: "mandelbrot",
    label: "Mandelbrot set",
    defaultCenterX: -0.5,
    defaultCenterY: 0,
    defaultSpan: 3.2,
  },
  {
    value: "julia",
    label: "Julia set",
    defaultCenterX: 0,
    defaultCenterY: 0,
    defaultSpan: 3.2,
  },
  {
    value: "burning-ship",
    label: "Burning Ship",
    defaultCenterX: -0.4,
    defaultCenterY: -0.5,
    defaultSpan: 3.6,
  },
  {
    value: "tricorn",
    label: "Tricorn (Mandelbar)",
    defaultCenterX: -0.3,
    defaultCenterY: 0,
    defaultSpan: 3.6,
  },
  {
    value: "multibrot3",
    label: "Multibrot (z³ + c)",
    defaultCenterX: 0,
    defaultCenterY: 0,
    defaultSpan: 3.2,
  },
  {
    value: "sierpinski",
    label: "Sierpiński triangle (chaos game)",
    defaultCenterX: 0,
    defaultCenterY: 0.1,
    defaultSpan: 2.3,
  },
  {
    value: "fern",
    label: "Barnsley fern (chaos game)",
    defaultCenterX: 0,
    defaultCenterY: 5.0,
    defaultSpan: 11.2,
  },
  {
    value: "dragon",
    label: "Heighway dragon (chaos game)",
    defaultCenterX: 0.35,
    defaultCenterY: 0.2,
    defaultSpan: 2.1,
  },
];

export const FRACTAL_PALETTES: Array<{ value: FractalPaletteId; label: string }> = [
  { value: "aurora", label: "Aurora" },
  { value: "fire", label: "Fire" },
  { value: "ocean", label: "Ocean" },
  { value: "ink", label: "Ink & cream" },
];

type Vec3 = [number, number, number];

// Cosine palettes: a + b * cos(2 * pi * (c * t + d))
const COSINE_PALETTES: Record<FractalPaletteId, { a: Vec3; b: Vec3; c: Vec3; d: Vec3 }> = {
  aurora: {
    a: [0.42, 0.52, 0.62],
    b: [0.45, 0.42, 0.36],
    c: [1.0, 1.0, 1.0],
    d: [0.05, 0.32, 0.58],
  },
  fire: {
    a: [0.55, 0.34, 0.18],
    b: [0.45, 0.36, 0.22],
    c: [1.0, 1.0, 1.0],
    d: [0.0, 0.12, 0.28],
  },
  ocean: {
    a: [0.22, 0.48, 0.62],
    b: [0.22, 0.38, 0.36],
    c: [1.0, 1.0, 1.0],
    d: [0.55, 0.65, 0.72],
  },
  ink: {
    a: [0.52, 0.5, 0.46],
    b: [0.46, 0.44, 0.4],
    c: [1.0, 1.0, 1.0],
    d: [0.0, 0.0, 0.0],
  },
};

const TAU = Math.PI * 2;
const INSIDE: Vec3 = [9, 11, 18];

export function samplePalette(t: number, palette: FractalPaletteId): Vec3 {
  const p = COSINE_PALETTES[palette] ?? COSINE_PALETTES.aurora;
  const r = p.a[0] + p.b[0] * Math.cos(TAU * (p.c[0] * t + p.d[0]));
  const g = p.a[1] + p.b[1] * Math.cos(TAU * (p.c[1] * t + p.d[1]));
  const b = p.a[2] + p.b[2] * Math.cos(TAU * (p.c[2] * t + p.d[2]));
  return [
    Math.max(0, Math.min(255, Math.round(r * 255))),
    Math.max(0, Math.min(255, Math.round(g * 255))),
    Math.max(0, Math.min(255, Math.round(b * 255))),
  ];
}

export function isChaosFractal(kind: FractalKind): kind is "sierpinski" | "fern" | "dragon" {
  return kind === "sierpinski" || kind === "fern" || kind === "dragon";
}

export function fractalSpan(kind: FractalKind, zoom: number): number {
  const info = FRACTAL_KINDS.find((k) => k.value === kind) ?? FRACTAL_KINDS[0];
  return info.defaultSpan / 2 ** Math.max(0, zoom);
}

/** Escape-time iteration count (with smooth fractional part), or -1 if inside the set. */
export function escapeSmooth(
  kind: Exclude<FractalKind, "sierpinski" | "fern" | "dragon">,
  x: number,
  y: number,
  maxIter: number,
  juliaRe = -0.8,
  juliaIm = 0.156,
): number {
  let zx = kind === "julia" ? x : 0;
  let zy = kind === "julia" ? y : 0;
  const cx = kind === "julia" ? juliaRe : x;
  const cy = kind === "julia" ? juliaIm : y;

  for (let i = 0; i < maxIter; i++) {
    let nx = 0;
    let ny = 0;
    if (kind === "burning-ship") {
      const ax = Math.abs(zx);
      const ay = Math.abs(zy);
      nx = ax * ax - ay * ay + cx;
      ny = 2 * ax * ay + cy;
    } else if (kind === "tricorn") {
      nx = zx * zx - zy * zy + cx;
      ny = -2 * zx * zy + cy;
    } else if (kind === "multibrot3") {
      const x2 = zx * zx;
      const y2 = zy * zy;
      nx = zx * (x2 - 3 * y2) + cx;
      ny = zy * (3 * x2 - y2) + cy;
    } else {
      nx = zx * zx - zy * zy + cx;
      ny = 2 * zx * zy + cy;
    }
    zx = nx;
    zy = ny;
    const r2 = zx * zx + zy * zy;
    if (r2 > 256) {
      const power = kind === "multibrot3" ? 3 : 2;
      const logZn = Math.log(r2) / 2;
      const nu = Math.log(logZn / Math.log(power)) / Math.log(power);
      return Math.max(0.0001, i + 1 - (Number.isFinite(nu) ? nu : 0));
    }
  }
  return -1;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function renderChaos(
  params: FractalParams,
  width: number,
  height: number,
  out: Uint8ClampedArray,
): void {
  const counts = new Float32Array(width * height);
  const span = fractalSpan(params.kind, params.zoom);
  const aspect = width / height;
  const halfW = (span * aspect) / 2;
  const halfH = span / 2;
  const minX = params.centerX - halfW;
  const maxY = params.centerY + halfH;
  const scaleX = width / (halfW * 2);
  const scaleY = height / (halfH * 2);

  const rng = mulberry32(params.seed);
  const totalPoints = width * height <= 1024 ? 12000 : 300000;
  let x = 0;
  let y = 0;

  if (params.kind === "sierpinski") {
    const verts: Array<[number, number]> = [
      [0, 1.0],
      [-0.95, -0.7],
      [0.95, -0.7],
    ];
    for (let n = 0; n < totalPoints; n++) {
      const v = verts[Math.floor(rng() * 3)];
      x = (x + v[0]) * 0.5;
      y = (y + v[1]) * 0.5;
      if (n < 20) continue;
      const px = Math.floor((x - minX) * scaleX);
      const py = Math.floor((maxY - y) * scaleY);
      if (px >= 0 && px < width && py >= 0 && py < height) {
        counts[py * width + px] += 1;
      }
    }
  } else if (params.kind === "fern") {
    for (let n = 0; n < totalPoints; n++) {
      const r = rng();
      let nx = 0;
      let ny = 0;
      if (r < 0.01) {
        nx = 0;
        ny = 0.16 * y;
      } else if (r < 0.86) {
        nx = 0.85 * x + 0.04 * y;
        ny = -0.04 * x + 0.85 * y + 1.6;
      } else if (r < 0.93) {
        nx = 0.2 * x - 0.26 * y;
        ny = 0.23 * x + 0.22 * y + 1.6;
      } else {
        nx = -0.15 * x + 0.28 * y;
        ny = 0.26 * x + 0.24 * y + 0.44;
      }
      x = nx;
      y = ny;
      if (n < 20) continue;
      const px = Math.floor((x - minX) * scaleX);
      const py = Math.floor((maxY - y) * scaleY);
      if (px >= 0 && px < width && py >= 0 && py < height) {
        counts[py * width + px] += 1;
      }
    }
  } else {
    // Heighway dragon IFS
    for (let n = 0; n < totalPoints; n++) {
      const r = rng();
      let nx = 0;
      let ny = 0;
      if (r < 0.5) {
        nx = 0.5 * x - 0.5 * y;
        ny = 0.5 * x + 0.5 * y;
      } else {
        nx = -0.5 * x - 0.5 * y + 1;
        ny = 0.5 * x - 0.5 * y;
      }
      x = nx;
      y = ny;
      if (n < 20) continue;
      const px = Math.floor((x - minX) * scaleX);
      const py = Math.floor((maxY - y) * scaleY);
      if (px >= 0 && px < width && py >= 0 && py < height) {
        counts[py * width + px] += 1;
      }
    }
  }

  let maxCount = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > maxCount) maxCount = counts[i];
  }
  const denom = maxCount > 0 ? Math.log1p(maxCount) : 1;

  for (let i = 0; i < counts.length; i++) {
    const o = i * 4;
    if (counts[i] <= 0) {
      out[o] = INSIDE[0];
      out[o + 1] = INSIDE[1];
      out[o + 2] = INSIDE[2];
    } else {
      const intensity = Math.log1p(counts[i]) / denom;
      const [r, g, b] = samplePalette(intensity * params.cycles * 0.5, params.palette);
      const lift = 0.35 + 0.65 * Math.sqrt(intensity);
      out[o] = Math.round(r * lift);
      out[o + 1] = Math.round(g * lift);
      out[o + 2] = Math.round(b * lift);
    }
    out[o + 3] = 255;
  }
}

export function renderFractal(
  params: FractalParams,
  width: number,
  height: number,
  out: Uint8ClampedArray,
): void {
  if (isChaosFractal(params.kind)) {
    renderChaos(params, width, height, out);
    return;
  }
  const span = fractalSpan(params.kind, params.zoom);
  const aspect = width / height;
  const halfW = (span * aspect) / 2;
  const halfH = span / 2;
  const maxIter = Math.max(16, Math.floor(params.iterations));
  const invMax = 1 / maxIter;

  for (let py = 0; py < height; py++) {
    const y = params.centerY + (py / height - 0.5) * halfH * 2;
    for (let px = 0; px < width; px++) {
      const x = params.centerX + (px / width - 0.5) * halfW * 2;
      const s = escapeSmooth(params.kind, x, y, maxIter, params.juliaRe, params.juliaIm);
      const o = (py * width + px) * 4;
      if (s < 0) {
        out[o] = INSIDE[0];
        out[o + 1] = INSIDE[1];
        out[o + 2] = INSIDE[2];
      } else {
        const t = Math.sqrt(Math.max(0, s * invMax)) * params.cycles;
        const [r, g, b] = samplePalette(t, params.palette);
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
      }
      out[o + 3] = 255;
    }
  }
}
