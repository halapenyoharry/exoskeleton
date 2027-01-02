// Life on a surface: a grid of cells over the u-v square whose neighbours
// follow the surface's joining rule (surfaces.ts). On a plane cells fall off
// the edge; on a torus they come round; on a Möbius strip a glider that
// leaves one end comes back mirrored.
//
// Pure: no drawing here. The pattern in patterns.ts paints the grid.
import { cellAt, type Joins } from "./surfaces.ts";

export interface LifeRule {
  birth: number[];
  survive: number[];
}

export const RULES: Record<string, { label: string; rule: LifeRule }> = {
  life: { label: "Life (B3/S23)", rule: { birth: [3], survive: [2, 3] } },
  highlife: { label: "HighLife (B36/S23)", rule: { birth: [3, 6], survive: [2, 3] } },
  daynight: {
    label: "Day and night (B3678/S34678)",
    rule: { birth: [3, 6, 7, 8], survive: [3, 4, 6, 7, 8] },
  },
  seeds: { label: "Seeds (B2/S)", rule: { birth: [2], survive: [] } },
  maze: { label: "Maze (B3/S12345)", rule: { birth: [3], survive: [1, 2, 3, 4, 5] } },
};

/** Upper bound for synchronous replay on link open so slow links never freeze the tab. */
export const LIFE_MAX_REPLAY_GENERATIONS = 500;

export interface LifeGrid {
  cols: number;
  rows: number;
  /** 1 alive, 0 dead. */
  cells: Uint8Array;
  /** How many steps each live cell has been alive, capped at 255. */
  age: Uint8Array;
  /** Fades after a cell dies, 255 down to 0. */
  trail: Uint8Array;
  generation: number;
}

export function makeGrid(cols: number, rows: number): LifeGrid {
  const n = cols * rows;
  return {
    cols,
    rows,
    cells: new Uint8Array(n),
    age: new Uint8Array(n),
    trail: new Uint8Array(n),
    generation: 0,
  };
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

export function randomize(grid: LifeGrid, seed: number, fill: number): void {
  const rand = mulberry32(seed);
  for (let i = 0; i < grid.cells.length; i++) {
    grid.cells[i] = rand() < fill ? 1 : 0;
    grid.age[i] = 0;
    grid.trail[i] = 0;
  }
  grid.generation = 0;
}

export function clear(grid: LifeGrid): void {
  grid.cells.fill(0);
  grid.age.fill(0);
  grid.trail.fill(0);
  grid.generation = 0;
}

/** Each neighbour's index (or -1) for every cell, eight per cell. Built once
 *  per grid size and joining rule; this is where the surface's edges enter. */
export function neighbourTable(cols: number, rows: number, joins: Joins): Int32Array {
  const table = new Int32Array(cols * rows * 8);
  let k = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (di === 0 && dj === 0) continue;
          table[k++] = cellAt(i + di, j + dj, cols, rows, joins);
        }
      }
    }
  }
  return table;
}

export function step(grid: LifeGrid, table: Int32Array, rule: LifeRule): void {
  const n = grid.cells.length;
  const next = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    let count = 0;
    const base = c * 8;
    for (let k = 0; k < 8; k++) {
      const at = table[base + k];
      if (at >= 0) count += grid.cells[at];
    }
    const alive = grid.cells[c] === 1;
    next[c] = (alive ? rule.survive : rule.birth).includes(count) ? 1 : 0;
  }
  for (let c = 0; c < n; c++) {
    if (next[c]) {
      grid.age[c] = grid.cells[c] ? Math.min(255, grid.age[c] + 1) : 0;
      grid.trail[c] = 255;
    } else {
      grid.age[c] = 0;
      grid.trail[c] = Math.max(0, grid.trail[c] - 12);
    }
  }
  grid.cells = next;
  grid.generation++;
}

/** Shapes to drop onto the grid, as [column, row] offsets. */
export const SHAPES: Record<string, { label: string; cells: Array<[number, number]> }> = {
  glider: {
    label: "Glider",
    cells: [
      [1, 0],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ],
  },
  ship: {
    label: "Spaceship",
    cells: [
      [1, 0],
      [4, 0],
      [0, 1],
      [0, 2],
      [4, 2],
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ],
  },
  rpent: {
    label: "R-pentomino",
    cells: [
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ],
  },
  blob: {
    label: "Blob",
    cells: [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ],
  },
};

/** Put a shape with its corner at (i, j); cells that would land off an open edge are dropped. */
export function stamp(
  grid: LifeGrid,
  shape: Array<[number, number]>,
  i: number,
  j: number,
  joins: Joins,
): void {
  for (const [di, dj] of shape) {
    const at = cellAt(i + di, j + dj, grid.cols, grid.rows, joins);
    if (at >= 0) {
      grid.cells[at] = 1;
      grid.trail[at] = 255;
    }
  }
}

export function population(grid: LifeGrid): number {
  let n = 0;
  for (let i = 0; i < grid.cells.length; i++) n += grid.cells[i];
  return n;
}
