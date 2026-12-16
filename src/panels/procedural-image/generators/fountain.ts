// Fountain: the particle fountain of
// ../../procedural-visuals-suite/FountainPanel.tsx as a generator. The
// original panel is unchanged.
import type { Generator } from "../generator.ts";
import { addCanvas } from "../generator.ts";

const BASE_GRAVITY = 0.15;

const interpolators: Record<string, (t: number) => string> = {
  viridis: (t) => {
    const r = Math.floor(255 * (0.267 + 0.7 * t));
    const g = Math.floor(255 * (0.005 + 0.9 * t));
    const b = Math.floor(255 * (0.329 + 0.1 * (1 - t)));
    return `rgb(${r}, ${g}, ${b})`;
  },
  turbo: (t) => {
    const r = Math.floor(255 * Math.sin(t * Math.PI));
    const g = Math.floor(255 * Math.sin(t * Math.PI + 0.5));
    const b = Math.floor(255 * Math.cos(t * Math.PI * 0.5));
    return `rgb(${r}, ${g}, ${b})`;
  },
  magma: (t) => {
    const r = Math.floor(255 * t ** 0.5);
    const g = Math.floor(255 * t ** 1.5);
    const b = Math.floor(255 * t ** 3.0);
    return `rgb(${r}, ${g}, ${b})`;
  },
  rainbow: (t) => `hsl(${t * 360}, 80%, 60%)`,
  cool: (t) => `hsl(${180 + t * 60}, 80%, 60%)`,
};

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  life: number;
  decay: number;
  size: number;
  speed: number;
  scheme: string;
}

export const fountain: Generator = {
  id: "fountain",
  title: "Fountain",
  summary: "Particle fountains with fading trails and a choice of colour maps.",
  dials: [
    {
      id: "trailFade",
      label: "Trail fade",
      type: "range",
      min: 0.05,
      max: 1,
      step: 0.05,
      default: 0.2,
    },
    { id: "sources", label: "Sources", type: "range", min: 1, max: 5, step: 1, default: 1 },
    {
      id: "particleSize",
      label: "Particle size",
      type: "range",
      min: 1,
      max: 10,
      step: 1,
      default: 4,
    },
    {
      id: "animSpeed",
      label: "Speed",
      type: "range",
      min: 0.2,
      max: 2,
      step: 0.1,
      default: 1,
      unit: "×",
    },
    {
      id: "colorScheme",
      label: "Colours",
      type: "choice",
      default: "viridis",
      options: Object.keys(interpolators).map((value) => ({ value, label: value })),
    },
  ],
  mount(host, initial, size) {
    const canvas = addCanvas(host);
    const ctx = canvas.getContext("2d");
    canvas.width = size.width;
    canvas.height = size.height;
    const config: Record<string, number | string> = {
      trailFade: Number(initial.trailFade),
      sources: Number(initial.sources),
      particleSize: Number(initial.particleSize),
      animSpeed: Number(initial.animSpeed),
      colorScheme: String(initial.colorScheme),
    };
    const particles: Particle[] = [];
    let frame = 0;
    let running = true;

    const loop = () => {
      if (!running || !ctx) return;
      const sources = Number(config.sources);
      const speed = Number(config.animSpeed);
      ctx.fillStyle = `rgba(19, 19, 26, ${config.trailFade})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const spacing = canvas.width / (sources + 1);
      for (let i = 1; i <= sources; i++) {
        const t = (i / (sources + 1) + Date.now() / 5000) % 1.0;
        const count = Math.floor(Math.random() * 4) + 2;
        for (let j = 0; j < count; j++) {
          particles.push({
            x: spacing * i,
            y: canvas.height - 20,
            vx: (Math.random() - 0.5) * 6 * speed,
            vy: (Math.random() * -10 - 2) * speed,
            t,
            life: 1,
            decay: (Math.random() * 0.02 + 0.005) * (1 / speed),
            size: Number(config.particleSize) * (0.5 + Math.random() * 0.5),
            speed,
            scheme: String(config.colorScheme),
          });
        }
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += BASE_GRAVITY * p.speed;
        p.life -= p.decay;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.life;
        ctx.fillStyle = (interpolators[p.scheme] ?? interpolators.viridis)(p.t);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    return {
      set(id, value) {
        if (id in config) config[id] = typeof value === "boolean" ? Number(value) : value;
      },
      resize(w, h) {
        canvas.width = w;
        canvas.height = h;
      },
      setRunning(next) {
        if (next === running) return;
        running = next;
        if (running) frame = requestAnimationFrame(loop);
        else cancelAnimationFrame(frame);
      },
      png: () => canvas.toDataURL("image/png"),
      dispose() {
        running = false;
        cancelAnimationFrame(frame);
        canvas.remove();
      },
    };
  },
};
