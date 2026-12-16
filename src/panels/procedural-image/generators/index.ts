// Every generator the panel can load, in the order the picker shows them.
// Adding one is a new file and one line here.
import type { Generator } from "../generator.ts";
import { bouncingBalls } from "./bouncing-balls.ts";
import { fountain } from "./fountain.ts";
import { greebleFill, greebleGraph, greebleScatter } from "./greeble/index.ts";
import { manifold } from "./manifold.ts";
import { recursiveSubdivision } from "./recursive-subdivision.ts";
import { sketches } from "./sketches/catalog.ts";

export const generators: Generator[] = [
  greebleFill,
  greebleGraph,
  greebleScatter,
  recursiveSubdivision,
  ...sketches,
  manifold,
  bouncingBalls,
  fountain,
];

export const DEFAULT_GENERATOR = greebleFill.id;

export function findGenerator(id: unknown): Generator {
  return generators.find((g) => g.id === id) ?? generators[0];
}
