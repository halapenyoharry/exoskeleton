// Concentric packing: the drawing code of ~/Projects/procedural_visuals/circle_packing_v2_concentric.html as it stands.
// Only its reads of the page were replaced with `env` (inputs, canvas, size,
// frame requests), by a one-time transformation; nothing else was rewritten.
// Everything lives inside create(), so each pane gets its own copy.
export function create(env) {
  function mulberry32(a) {
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let rng;

  const PALETTE = {
    bg: "#3d3535",
    fill: ["#f0ead6", "#ede7d1", "#e8e2cc", "#f2eddb", "#eee8d4", "#ebe5cf"],
    stroke: "#5a4838",
    accents: [
      "#2255aa",
      "#3366cc",
      "#6fc8d0",
      "#5bbac4",
      "#aa2233",
      "#cc3344",
      "#d4a020",
      "#e8b830",
      "#e87820",
    ],
  };

  function getSettings() {
    return {
      maxDepth: +env.value("maxDepth"),
      density: +env.value("density"),
      minSize: +env.value("minSize"),
      maxRadius: +env.value("maxRadius"),
      rings: +env.value("rings"),
      accentProb: +env.value("accentProb") / 100,
      gapFill: +env.value("gapFill") / 100,
      lineWidth: +env.value("lineWidth"),
      padding: +env.value("padding"),
      seed: +env.value("seed"),
    };
  }

  function packCircles(bx, by, br, minR, maxR, attempts, pad) {
    const placed = [];
    for (let i = 0; i < attempts; i++) {
      const t = rng();
      let r;
      if (t < 0.2)
        r = minR + rng() * (maxR - minR); // some large
      else if (t < 0.55)
        r = minR + rng() * Math.max(maxR * 0.35, minR); // medium
      else r = minR + rng() * Math.max(maxR * 0.12, minR); // many small
      r = Math.max(r, minR);
      if (r > br * 0.9) continue;

      const angle = rng() * Math.PI * 2;
      const maxDist = br - r - pad * 0.3;
      if (maxDist <= 0) continue;
      const dist = Math.sqrt(rng()) * maxDist; // sqrt for uniform area distribution
      const x = bx + Math.cos(angle) * dist;
      const y = by + Math.sin(angle) * dist;

      if (Math.hypot(x - bx, y - by) + r > br - pad * 0.3) continue;

      let ok = true;
      for (let j = 0; j < placed.length; j++) {
        if (Math.hypot(x - placed[j].x, y - placed[j].y) < r + placed[j].r + pad) {
          ok = false;
          break;
        }
      }
      if (ok) placed.push({ x, y, r });
    }
    return placed;
  }

  function packRect(W, H, minR, maxR, attempts, pad) {
    const placed = [];
    for (let i = 0; i < attempts; i++) {
      const t = rng();
      let r;
      if (t < 0.12) r = maxR * (0.6 + rng() * 0.4);
      else if (t < 0.35) r = maxR * (0.3 + rng() * 0.3);
      else if (t < 0.65) r = maxR * (0.1 + rng() * 0.2);
      else r = minR + rng() * Math.max(maxR * 0.1, minR);
      r = Math.max(r, minR);

      const x = r + rng() * (W - 2 * r);
      const y = r + rng() * (H - 2 * r);

      let ok = true;
      for (let j = 0; j < placed.length; j++) {
        if (Math.hypot(x - placed[j].x, y - placed[j].y) < r + placed[j].r + pad) {
          ok = false;
          break;
        }
      }
      if (ok) placed.push({ x, y, r });
    }
    return placed;
  }

  function drawCircle(ctx, cx, cy, r, depth, s) {
    if (r < 1.5) return;

    const fillColor = PALETTE.fill[Math.floor(rng() * PALETTE.fill.length)];
    const isAccent = rng() < s.accentProb;
    const accent1 = PALETTE.accents[Math.floor(rng() * PALETTE.accents.length)];
    const accent2 = PALETTE.accents[Math.floor(rng() * PALETTE.accents.length)];

    // Fill base
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = fillColor;
    ctx.fill();

    // Outer stroke
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = isAccent ? accent1 : PALETTE.stroke;
    ctx.lineWidth = s.lineWidth * (isAccent ? 2 : 1.1);
    ctx.stroke();

    // Concentric rings
    const maxRings = Math.min(s.rings, Math.max(1, Math.floor(r / 10)));
    for (let i = 0; i < maxRings; i++) {
      const frac = (i + 1) / (maxRings + 1.5);
      const ringR = r * (1 - frac);
      if (ringR < 2) break;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      if (isAccent && i === 0) {
        ctx.strokeStyle = accent1;
        ctx.lineWidth = s.lineWidth * 1.4;
      } else {
        ctx.strokeStyle = PALETTE.stroke;
        ctx.lineWidth = s.lineWidth * 0.7;
      }
      ctx.stroke();
    }

    // Accent inner fill dot
    if (isAccent && r > 6) {
      const ir = r * (0.1 + rng() * 0.15);
      ctx.beginPath();
      ctx.arc(cx, cy, ir, 0, Math.PI * 2);
      ctx.fillStyle = accent1;
      ctx.fill();
      // Sometimes a second colored ring
      if (rng() < 0.45 && r > 14) {
        const mr = r * (0.28 + rng() * 0.12);
        ctx.beginPath();
        ctx.arc(cx, cy, mr, 0, Math.PI * 2);
        ctx.strokeStyle = accent2;
        ctx.lineWidth = s.lineWidth * 1.3;
        ctx.stroke();
      }
    }

    // Recurse: pack children inside
    if (depth < s.maxDepth && r > s.minSize * 5) {
      const childMaxR = r * 0.42;
      const attFactor = Math.max(0.25, r / s.maxRadius);
      const childAttempts = Math.floor(s.density * 0.4 * attFactor);
      const children = packCircles(
        cx,
        cy,
        r * 0.85,
        Math.max(s.minSize, 2),
        childMaxR,
        Math.max(childAttempts, 80),
        s.padding * 0.7,
      );
      children.sort((a, b) => b.r - a.r);
      for (const child of children) {
        drawCircle(ctx, child.x, child.y, child.r, depth + 1, s);
      }
    } else if (r > 3.5) {
      // Terminal circle: center dot
      const dotR = r * (0.18 + rng() * 0.12);
      ctx.beginPath();
      ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
      ctx.fillStyle =
        rng() < s.accentProb
          ? PALETTE.accents[Math.floor(rng() * PALETTE.accents.length)]
          : PALETTE.stroke;
      ctx.fill();
    }
  }

  function generate() {
    const s = getSettings();
    rng = mulberry32(s.seed);
    const status = env.status;
    status.textContent = "Generating...";

    env.defer(() => {
      const canvas = env.canvas;
      const W = 1400,
        H = 900;
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");

      // Background
      ctx.fillStyle = PALETTE.bg;
      ctx.fillRect(0, 0, W, H);

      // Main packing
      const topCircles = packRect(W, H, s.minSize, s.maxRadius, s.density, s.padding);
      topCircles.sort((a, b) => b.r - a.r);

      // Collect all placed circles for gap detection
      const allTop = [...topCircles];

      for (const c of topCircles) {
        drawCircle(ctx, c.x, c.y, c.r, 0, s);
      }

      // Gap filling: multiple passes of decreasing size
      if (s.gapFill > 0) {
        const passes = [
          { maxR: 18, minR: 5, attempts: Math.floor(4000 * s.gapFill) },
          { maxR: 8, minR: 3, attempts: Math.floor(5000 * s.gapFill) },
          { maxR: 4, minR: 1.5, attempts: Math.floor(4000 * s.gapFill) },
        ];

        for (const pass of passes) {
          for (let i = 0; i < pass.attempts; i++) {
            const r = pass.minR + rng() * (pass.maxR - pass.minR);
            const x = r + rng() * (W - 2 * r);
            const y = r + rng() * (H - 2 * r);

            let ok = true;
            for (let j = 0; j < allTop.length; j++) {
              if (
                Math.hypot(x - allTop[j].x, y - allTop[j].y) <
                r + allTop[j].r + s.padding * 0.4
              ) {
                ok = false;
                break;
              }
            }
            if (ok) {
              allTop.push({ x, y, r });
              drawCircle(ctx, x, y, r, s.maxDepth - 1, s);
            }
          }
        }

        // Tiny dots in remaining gaps
        for (let i = 0; i < Math.floor(5000 * s.gapFill); i++) {
          const x = rng() * W,
            y = rng() * H;
          const r = 0.5 + rng() * 1.5;
          let ok = true;
          for (let j = 0; j < allTop.length; j++) {
            if (Math.hypot(x - allTop[j].x, y - allTop[j].y) < allTop[j].r + 0.3) {
              ok = false;
              break;
            }
          }
          if (ok) {
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = PALETTE.stroke;
            ctx.globalAlpha = 0.3 + rng() * 0.35;
            ctx.fill();
            ctx.globalAlpha = 1;
          }
        }
      }

      status.textContent = `Done — ${topCircles.length} top-level circles`;
    }, 20);
  }

  return { run: generate };
}
