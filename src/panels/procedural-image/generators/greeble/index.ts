// Three greeble generators over one part-maker and one renderer. They differ
// only in how parts are placed (see core.ts), so they share every dial they
// can: panes on the same channel keep the same seed and compare like for like.
import type { Dial, DialValue, Generator, GeneratorHandle } from "../../generator.ts";
import { addCanvas } from "../../generator.ts";
import {
  generate,
  type FillOrigin,
  type GreebleDescription,
  type GreebleMethod,
  type GreebleParams,
  type InputGraph,
} from "./core.ts";
import { initGreebleScene } from "./greeble-scene.ts";

const percent = (id: string, label: string, value: number): Dial => ({
  id,
  label,
  type: "range",
  min: 0,
  max: 100,
  step: 1,
  default: value,
  unit: "%",
});

const shared: Dial[] = [
  { id: "seed", label: "Seed", type: "seed", default: 1977 },
  percent("reuse", "Part reuse", 60),
  percent("density", "Density", 60),
  percent("rest", "Rest area", 45),
  { id: "levels", label: "Levels of detail", type: "range", min: 1, max: 3, step: 1, default: 3 },
];
const resetView: Dial = { id: "resetView", label: "Reset view", type: "trigger" };

function readGraph(text: unknown): InputGraph | undefined {
  if (typeof text !== "string" || !text.trim()) return undefined;
  try {
    const parsed = JSON.parse(text);
    const lists = Array.isArray(parsed?.edges) || Array.isArray(parsed?.links);
    return Array.isArray(parsed?.nodes) && lists ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function toParams(method: GreebleMethod, v: Record<string, DialValue>): Partial<GreebleParams> {
  return {
    method,
    seed: Number(v.seed),
    reuse: Number(v.reuse) / 100,
    density: Number(v.density) / 100,
    rest: Number(v.rest) / 100,
    levels: Number(v.levels),
    fill: Number(v.fill ?? 55) / 100,
    origin: (v.origin as FillOrigin) ?? "corner",
    graph: readGraph(v.graph),
  };
}

function greeble(method: GreebleMethod, title: string, summary: string, own: Dial[]): Generator {
  return {
    id: `greeble-${method}`,
    title,
    summary,
    dials: [...shared, ...own, resetView],
    mount(host, initial, size) {
      const canvas = addCanvas(host);
      const scene = initGreebleScene(canvas, size.width, size.height);
      const values = { ...initial };
      let description: GreebleDescription;
      const rebuild = () => {
        description = generate(toParams(method, values));
        scene.setDescription(description);
      };
      rebuild();
      const handle: GeneratorHandle = {
        set(id, value) {
          values[id] = value;
          rebuild();
        },
        trigger(id) {
          if (id === "resetView") scene.resetCamera();
        },
        resize: (w, h) => scene.resize(w, h),
        setRunning: (running) => scene.setRunning(running),
        exports: () => [
          { label: "description", ext: "json", text: JSON.stringify(description, null, 2) },
        ],
        png: () => scene.png(),
        dispose() {
          scene.dispose();
          canvas.remove();
        },
      };
      return handle;
    },
  };
}

export const greebleFill = greeble(
  "fill",
  "Greeble fill",
  "Parts packed edge to edge, growing outward from one place until Fill says stop.",
  [
    percent("fill", "Fill", 55),
    {
      id: "origin",
      label: "Fill starts from",
      type: "choice",
      default: "corner",
      options: [
        { value: "corner", label: "A corner" },
        { value: "centre", label: "The centre" },
        { value: "point", label: "A point picked by the seed" },
      ],
    },
  ],
);

export const greebleGraph = greeble(
  "graph",
  "Greeble graph first",
  "A connection graph laid on the surface: a part at each node, pipes along the edges.",
  [
    {
      id: "graph",
      label: "Graph to lay on the surface",
      type: "text",
      default: "",
      hint: '{"nodes":[{"id":"a"},{"id":"b"}],"edges":[{"source":"a","target":"b"}]}',
    },
  ],
);

export const greebleScatter = greeble(
  "scatter",
  "Greeble scatter",
  "Parts placed panel by panel by density, with whole panels left empty.",
  [],
);
