// Recursive subdivision: the SVG quadrant generator of
// ../../procedural-visuals-suite/RecursiveSubdivisionPanel.tsx as a generator.
// The picture is built as an SVG string, so the same text is what gets drawn
// and what gets exported. The original panel is unchanged.
import type { DialValue, Generator } from "../generator.ts";

function makePRNG(seed: number) {
  let s = seed >>> 0 || 0xdeadbeef;
  return () => {
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function hexToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h * 360, s * 100, l * 100];
}

const f = (n: number) => n.toFixed(2);

/** The whole picture as SVG text. Same dials in, same text out. */
export function subdivisionSvg(values: Record<string, DialValue>): string {
  const maxDepth = Number(values.depth);
  const variation = Number(values.variation) / 100;
  const rand = makePRNG(Number(values.seed));
  const [bh, bs, bl] = hexToHsl(String(values.hue));
  const shapes: string[] = [];

  const subdivide = (x: number, y: number, w: number, h: number, depth: number) => {
    if (depth >= maxDepth || w < 4 || h < 4) return;
    const split = rand() < 0.5;
    const ratio = 0.25 + rand() * 0.5;
    if (depth >= 1 && rand() < 0.65) {
      const hue = (bh + (rand() - 0.5) * 60 * variation + 360) % 360;
      const sat = Math.max(0, Math.min(100, bs + (rand() - 0.5) * 30 * variation));
      const lum = Math.max(8, Math.min(88, bl + (rand() - 0.5) * 25 * variation));
      const fill = `hsl(${f(hue)} ${f(sat)}% ${f(lum)}%)`;
      const alpha = f(0.4 + rand() * 0.55);
      if (rand() < 0.25) {
        const rx = (w / 2) * (0.6 + rand() * 0.4);
        const ry = (h / 2) * (0.6 + rand() * 0.4);
        shapes.push(
          `<ellipse cx="${f(x + w / 2)}" cy="${f(y + h / 2)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}" fill-opacity="${alpha}"/>`,
        );
      } else {
        const pad = rand() * Math.min(w, h) * 0.15;
        const radius = rand() * Math.min(w, h) * 0.3;
        shapes.push(
          `<rect x="${f(x + pad)}" y="${f(y + pad)}" width="${f(Math.max(1, w - pad * 2))}" height="${f(Math.max(1, h - pad * 2))}" rx="${f(radius)}" fill="${fill}" fill-opacity="${alpha}"/>`,
        );
      }
    }
    if (split) {
      const cut = w * ratio;
      subdivide(x, y, cut, h, depth + 1);
      subdivide(x + cut, y, w - cut, h, depth + 1);
    } else {
      const cut = h * ratio;
      subdivide(x, y, w, cut, depth + 1);
      subdivide(x, y + cut, w, h - cut, depth + 1);
    }
  };
  subdivide(0, 0, 800, 800, 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800"><rect width="800" height="800" fill="#0a0a0f"/>${shapes.join("")}</svg>`;
}

export const recursiveSubdivision: Generator = {
  id: "recursive-subdivision",
  title: "Recursive subdivision",
  summary: "A square cut again and again into uneven quarters, some of them filled.",
  dials: [
    { id: "seed", label: "Seed", type: "seed", default: 1977 },
    { id: "depth", label: "Depth", type: "range", min: 1, max: 9, step: 1, default: 5 },
    {
      id: "variation",
      label: "Variation",
      type: "range",
      min: 0,
      max: 100,
      step: 1,
      default: 60,
      unit: "%",
    },
    { id: "hue", label: "Base colour", type: "color", default: "#7c6af5" },
  ],
  mount(host, initial) {
    const values = { ...initial };
    const box = document.createElement("div");
    box.style.cssText = "width:100%;height:100%;display:flex";
    host.appendChild(box);
    let svg = "";
    const draw = () => {
      svg = subdivisionSvg(values);
      box.innerHTML = svg;
      const el = box.firstElementChild as SVGElement | null;
      if (el) el.style.cssText = "width:100%;height:100%;display:block";
    };
    draw();
    return {
      set(id, value) {
        values[id] = value;
        draw();
      },
      resize() {},
      setRunning() {},
      exports: () => [{ label: "picture", ext: "svg", text: svg }],
      dispose() {
        box.remove();
      },
    };
  },
};
