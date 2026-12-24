// The three greeble placements over one part-maker (core.ts). They differ
// only in how parts are placed, so they share every dial they can.
import type { Dial, DialValue } from "../../generator.ts";
import type { FillOrigin, GreebleMethod, GreebleParams, InputGraph } from "./core.ts";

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

export function greebleParams(
  method: GreebleMethod,
  v: Record<string, DialValue>,
): Partial<GreebleParams> {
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
    // scatter's Fill dial; a recipe saved before the dial existed draws all its parts
    ...(method === "scatter" ? { keep: Number(v.fill ?? 100) / 100 } : {}),
  };
}

export interface GreebleKind {
  method: GreebleMethod;
  title: string;
  summary: string;
  dials: Dial[];
}

export const greebleKinds: GreebleKind[] = [
  {
    method: "fill",
    title: "Greeble fill",
    summary:
      "Parts packed edge to edge, growing outward from one place, or landing anywhere at random, until Fill says stop.",
    dials: [
      ...shared,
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
          { value: "everywhere", label: "Everywhere at once" },
        ],
      },
    ],
  },
  {
    method: "graph",
    title: "Greeble graph first",
    summary: "A connection graph laid on the surface: a part at each node, pipes along the edges.",
    dials: [
      ...shared,
      {
        id: "graph",
        label: "Graph to lay on the surface",
        type: "text",
        default: "",
        hint: '{"nodes":[{"id":"a"},{"id":"b"}],"edges":[{"source":"a","target":"b"}]}',
      },
    ],
  },
  {
    method: "scatter",
    title: "Greeble scatter",
    summary:
      "Parts placed panel by panel by density, with whole panels left empty. Fill says how many of them are there.",
    dials: [...shared, percent("fill", "Fill", 100)],
  },
];
