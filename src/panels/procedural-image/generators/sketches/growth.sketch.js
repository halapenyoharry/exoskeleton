// Growth: the drawing code of ~/Projects/procedural_visuals/growth.html as it stands.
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

  const PALETTES = {
    grey: (t) => {
      const v = Math.floor(t * 255);
      return [v, v, v];
    },
    cream: (t) => [Math.floor(60 + t * 180), Math.floor(50 + t * 160), Math.floor(30 + t * 120)],
    blue: (t) => [Math.floor(10 + t * 60), Math.floor(15 + t * 90), Math.floor(40 + t * 200)],
    amber: (t) => [Math.floor(40 + t * 210), Math.floor(25 + t * 140), Math.floor(5 + t * 40)],
    moss: (t) => [Math.floor(20 + t * 100), Math.floor(35 + t * 170), Math.floor(15 + t * 80)],
    mineral: (t) => [Math.floor(30 + t * 190), Math.floor(25 + t * 180), Math.floor(40 + t * 150)],
  };

  function placeSeeds(mode, count, N, margin, rng) {
    const seeds = [];
    const m = Math.min(margin, Math.floor(N * 0.4));

    switch (mode) {
      case "edge": {
        // Distribute seeds along all four edges
        for (let i = 0; i < count; i++) {
          const edge = Math.floor(rng() * 4);
          const t = rng();
          let x, y;
          if (edge === 0) {
            x = Math.floor(t * N);
            y = 0;
          } // top
          else if (edge === 1) {
            x = Math.floor(t * N);
            y = N - 1;
          } // bottom
          else if (edge === 2) {
            x = 0;
            y = Math.floor(t * N);
          } // left
          else {
            x = N - 1;
            y = Math.floor(t * N);
          } // right
          seeds.push({ x, y });
        }
        break;
      }
      case "inside_edge": {
        // Seeds placed m pixels inside the boundary
        for (let i = 0; i < count; i++) {
          const edge = Math.floor(rng() * 4);
          const t = rng();
          let x, y;
          const offset = Math.floor(m * 0.5 + rng() * m * 0.5);
          if (edge === 0) {
            x = Math.floor(t * N);
            y = offset;
          } else if (edge === 1) {
            x = Math.floor(t * N);
            y = N - 1 - offset;
          } else if (edge === 2) {
            x = offset;
            y = Math.floor(t * N);
          } else {
            x = N - 1 - offset;
            y = Math.floor(t * N);
          }
          x = Math.max(0, Math.min(N - 1, x));
          y = Math.max(0, Math.min(N - 1, y));
          seeds.push({ x, y });
        }
        break;
      }
      case "outside_edge": {
        // Seeds right at the border, but we also pre-fill a margin band
        // so growth moves inward from a shell
        // Place seeds densely along all edges within margin
        const step = Math.max(1, Math.floor(N / count));
        for (let i = 0; i < count; i++) {
          const edge = Math.floor(rng() * 4);
          const t = rng();
          let x, y;
          if (edge === 0) {
            x = Math.floor(t * N);
            y = Math.floor(rng() * Math.min(m, 5));
          } else if (edge === 1) {
            x = Math.floor(t * N);
            y = N - 1 - Math.floor(rng() * Math.min(m, 5));
          } else if (edge === 2) {
            x = Math.floor(rng() * Math.min(m, 5));
            y = Math.floor(t * N);
          } else {
            x = N - 1 - Math.floor(rng() * Math.min(m, 5));
            y = Math.floor(t * N);
          }
          seeds.push({ x, y });
        }
        break;
      }
      case "center": {
        const cx = N / 2,
          cy = N / 2;
        const spread = m;
        for (let i = 0; i < count; i++) {
          const a = rng() * Math.PI * 2;
          const r = rng() * spread;
          const x = Math.floor(cx + Math.cos(a) * r);
          const y = Math.floor(cy + Math.sin(a) * r);
          seeds.push({
            x: Math.max(0, Math.min(N - 1, x)),
            y: Math.max(0, Math.min(N - 1, y)),
          });
        }
        break;
      }
      case "corners": {
        const corners = [
          [0, 0],
          [N - 1, 0],
          [0, N - 1],
          [N - 1, N - 1],
        ];
        for (let i = 0; i < count; i++) {
          const c = corners[i % 4];
          const jx = Math.floor((rng() - 0.5) * m * 2);
          const jy = Math.floor((rng() - 0.5) * m * 2);
          seeds.push({
            x: Math.max(0, Math.min(N - 1, c[0] + jx)),
            y: Math.max(0, Math.min(N - 1, c[1] + jy)),
          });
        }
        break;
      }
      case "ring": {
        const cx = N / 2,
          cy = N / 2;
        const ringR = N * 0.35;
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + rng() * 0.3;
          const wobble = (rng() - 0.5) * m;
          const x = Math.floor(cx + Math.cos(a) * (ringR + wobble));
          const y = Math.floor(cy + Math.sin(a) * (ringR + wobble));
          seeds.push({
            x: Math.max(0, Math.min(N - 1, x)),
            y: Math.max(0, Math.min(N - 1, y)),
          });
        }
        break;
      }
      case "random":
      default: {
        for (let i = 0; i < count; i++) {
          seeds.push({
            x: Math.floor(rng() * N),
            y: Math.floor(rng() * N),
          });
        }
        break;
      }
    }
    return seeds;
  }

  function grow() {
    const N = +env.value("gridSize");
    const numSeeds = +env.value("seeds");
    const numShades = +env.value("shades");
    const driftAmt = +env.value("drift") / 100;
    const rule = env.value("rule");
    const shadeRule = env.value("shadeRule");
    const paletteName = env.value("palette");
    const bgColor = env.value("bg");
    const rngSeed = +env.value("rngSeed");
    const placement = env.value("placement");
    const margin = +env.value("margin");

    const status = env.status;
    status.textContent = "Growing...";

    const canvas = env.canvas;
    canvas.width = N;
    canvas.height = N;
    const ctx = canvas.getContext("2d");
    const rng = mulberry32(rngSeed);

    const grid = new Int8Array(N * N).fill(-1);

    let offsets;
    if (rule === "diagonal")
      offsets = [
        [-1, -1],
        [-1, 1],
        [1, -1],
        [1, 1],
      ];
    else if (rule === "cardinal")
      offsets = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ];
    else
      offsets = [
        [-1, -1],
        [-1, 0],
        [-1, 1],
        [0, -1],
        [0, 1],
        [1, -1],
        [1, 0],
        [1, 1],
      ];

    const seedPositions = placeSeeds(placement, numSeeds, N, margin, rng);
    const frontier = [];

    for (const sp of seedPositions) {
      const shade = Math.floor(rng() * numShades);
      const idx = sp.y * N + sp.x;
      if (grid[idx] === -1) {
        grid[idx] = shade;
        frontier.push(idx);
      }
    }

    let filled = frontier.length;
    let iterations = 0;

    while (frontier.length > 0) {
      iterations++;
      const fi = Math.floor(rng() * frontier.length);
      const cellIdx = frontier[fi];
      const cx = cellIdx % N;
      const cy = (cellIdx / N) | 0;

      const emptyNeighbors = [];
      for (const [dx, dy] of offsets) {
        const nx = cx + dx,
          ny = cy + dy;
        if (nx >= 0 && nx < N && ny >= 0 && ny < N) {
          const ni = ny * N + nx;
          if (grid[ni] === -1) emptyNeighbors.push(ni);
        }
      }

      if (emptyNeighbors.length === 0) {
        frontier[fi] = frontier[frontier.length - 1];
        frontier.pop();
        continue;
      }

      const targetIdx = emptyNeighbors[Math.floor(rng() * emptyNeighbors.length)];
      const tx = targetIdx % N;
      const ty = (targetIdx / N) | 0;

      const filledNeighborShades = [];
      for (const [dx, dy] of offsets) {
        const nx = tx + dx,
          ny = ty + dy;
        if (nx >= 0 && nx < N && ny >= 0 && ny < N) {
          const ni = ny * N + nx;
          if (grid[ni] !== -1) filledNeighborShades.push(grid[ni]);
        }
      }

      let shade;
      if (filledNeighborShades.length === 0 || shadeRule === "random") {
        shade = Math.floor(rng() * numShades);
      } else {
        let base;
        if (shadeRule === "avg_drift") {
          base = filledNeighborShades.reduce((a, b) => a + b, 0) / filledNeighborShades.length;
        } else if (shadeRule === "min_drift") {
          base = Math.min(...filledNeighborShades);
        } else {
          base = Math.max(...filledNeighborShades);
        }
        const drift = (rng() - 0.5) * 2 * driftAmt * numShades;
        shade = Math.round(base + drift);
        shade = Math.max(0, Math.min(numShades - 1, shade));
      }

      grid[targetIdx] = shade;
      frontier.push(targetIdx);
      filled++;
    }

    // Render
    const imgData = ctx.createImageData(N, N);
    const data = imgData.data;
    const palFn = PALETTES[paletteName];
    const bgVal = bgColor === "white" ? 255 : 0;

    for (let i = 0; i < N * N; i++) {
      const pi = i * 4;
      if (grid[i] === -1) {
        data[pi] = bgVal;
        data[pi + 1] = bgVal;
        data[pi + 2] = bgVal;
        data[pi + 3] = 255;
      } else {
        const t = grid[i] / Math.max(1, numShades - 1);
        const [r, g, b] = palFn(t);
        data[pi] = r;
        data[pi + 1] = g;
        data[pi + 2] = b;
        data[pi + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    status.textContent = `${filled} cells | ${iterations} steps`;
  }

  return { run: grow };
}
