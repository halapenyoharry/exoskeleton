// Bouncing balls: the physics and drawing of
// ../../procedural-visuals-suite/BouncingBallsPanel.tsx, lifted out of its
// panel so it runs as a generator. The original panel is unchanged.
import type { Generator } from "../generator.ts";
import { addCanvas } from "../generator.ts";

const MIN_R = 8;
const MAX_R = 22;
const FRICTION = 0.9995;
const DT = 1 / 60;
const PALETTE = ["#7c6af5", "#f5a623", "#4ecca3", "#f26d85", "#61c0ff", "#f5e642"];

type Ball = { x: number; y: number; vx: number; vy: number; r: number; color: string };

function randomBall(w: number, h: number): Ball {
  const r = MIN_R + Math.random() * (MAX_R - MIN_R);
  return {
    x: r + Math.random() * Math.max(1, w - 2 * r),
    y: r + Math.random() * (h / 2),
    vx: (Math.random() - 0.5) * 6,
    vy: (Math.random() - 0.5) * 6,
    r,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
  };
}

export const bouncingBalls: Generator = {
  id: "bouncing-balls",
  title: "Bouncing balls",
  summary: "Balls under gravity that bounce off the walls and each other.",
  dials: [
    { id: "count", label: "Balls", type: "range", min: 1, max: 80, step: 1, default: 20 },
    { id: "gravity", label: "Gravity", type: "range", min: 0, max: 30, step: 1, default: 10 },
    {
      id: "restitution",
      label: "Bounce",
      type: "range",
      min: 10,
      max: 100,
      step: 1,
      default: 85,
      unit: "%",
    },
    { id: "reset", label: "Throw them again", type: "trigger" },
  ],
  mount(host, initial, size) {
    const canvas = addCanvas(host);
    const ctx = canvas.getContext("2d");
    canvas.width = size.width;
    canvas.height = size.height;
    const p = {
      count: Number(initial.count),
      gravity: Number(initial.gravity),
      restitution: Number(initial.restitution) / 100,
    };
    let balls = Array.from({ length: p.count }, () => randomBall(canvas.width, canvas.height));
    let frame = 0;
    let running = true;

    const loop = () => {
      if (!running || !ctx) return;
      const W = canvas.width;
      const H = canvas.height;
      for (const b of balls) {
        b.vy += p.gravity * DT;
        b.vx *= FRICTION;
        b.vy *= FRICTION;
        b.x += b.vx;
        b.y += b.vy;
        if (b.x - b.r < 0) {
          b.x = b.r;
          b.vx = Math.abs(b.vx) * p.restitution;
        }
        if (b.x + b.r > W) {
          b.x = W - b.r;
          b.vx = -Math.abs(b.vx) * p.restitution;
        }
        if (b.y - b.r < 0) {
          b.y = b.r;
          b.vy = Math.abs(b.vy) * p.restitution;
        }
        if (b.y + b.r > H) {
          b.y = H - b.r;
          b.vy = -Math.abs(b.vy) * p.restitution;
        }
      }
      for (let i = 0; i < balls.length; i++) {
        for (let j = i + 1; j < balls.length; j++) {
          const a = balls[i];
          const b = balls[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const minDist = a.r + b.r;
          if (dist < minDist && dist > 0) {
            const overlap = (minDist - dist) / 2;
            const nx = dx / dist;
            const ny = dy / dist;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            const dot = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
            if (dot > 0) {
              const impulse = dot * p.restitution;
              a.vx -= impulse * nx;
              a.vy -= impulse * ny;
              b.vx += impulse * nx;
              b.vy += impulse * ny;
            }
          }
        }
      }
      ctx.fillStyle = "#13131a";
      ctx.fillRect(0, 0, W, H);
      for (const b of balls) {
        const grd = ctx.createRadialGradient(
          b.x - b.r * 0.3,
          b.y - b.r * 0.3,
          b.r * 0.1,
          b.x,
          b.y,
          b.r,
        );
        grd.addColorStop(0, `${b.color}cc`);
        grd.addColorStop(1, `${b.color}33`);
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = grd;
        ctx.fill();
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    return {
      set(id, value) {
        if (id === "gravity") p.gravity = Number(value);
        if (id === "restitution") p.restitution = Number(value) / 100;
        if (id === "count") {
          p.count = Number(value);
          while (balls.length < p.count) balls.push(randomBall(canvas.width, canvas.height));
          balls.length = Math.min(balls.length, p.count);
        }
      },
      trigger(id) {
        if (id === "reset") {
          balls = Array.from({ length: p.count }, () => randomBall(canvas.width, canvas.height));
        }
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
