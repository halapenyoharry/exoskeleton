// Turn JSON text that was dropped or pasted into an in-memory bundle.
//
// Two shapes are recognised: a canonical TopoThink hypergraph (nodes, edges
// and incidences arrays), taken as it is; and a dyadic projection (nodes and
// links arrays), turned into a canonical hypergraph by dyadicToCanonical.
// Anything else is refused with a sentence saying what was wrong. Nothing
// here touches the bus: the caller puts the bundle.

import { dyadicToCanonical } from "./dyadic.ts";
import type {
  BundleManifest,
  CanonicalHypergraph,
  LoadedBundle,
  LoadedBundleKind,
} from "./types.ts";

export type JsonBundleResult =
  | { ok: true; bundle: LoadedBundle; shape: "canonical" | "dyadic" | "envelope" }
  | { ok: false; reason: string };

type Obj = Record<string, unknown>;

function isObject(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Strip known graph/bundle JSON suffixes from a filename. */
export function stripGraphExtensions(name: string): string {
  return name.replace(
    /\.(?:(?:src-bundle|hypergraph\.topothink|normalized-dyadic|dyadic)\.)?json$/i,
    "",
  );
}

/** "Berry Thief.json" -> "berry-thief"; empty when nothing usable is left. */
export function slugFromName(name: string): string {
  return stripGraphExtensions(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** An id that is not in `taken`: `base`, else `base-2`, `base-3`, and so on. */
export function uniqueId(base: string, taken: (id: string) => boolean): string {
  if (!taken(base)) return base;
  let i = 2;
  while (taken(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

function titleOf(metadata: unknown): string | null {
  if (!isObject(metadata)) return null;
  for (const key of ["title", "schema:name", "name"]) {
    const v = metadata[key];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return null;
}

function shapeProblem(what: string, name: string | undefined): string {
  return `${name ? `${name}: ` : ""}${what}`;
}

/** Check a canonical hypergraph's rows; returns a sentence, or null when sound. */
function canonicalProblem(g: Obj): string | null {
  const rows: [string, unknown[]][] = [
    ["nodes", g.nodes as unknown[]],
    ["edges", g.edges as unknown[]],
    ["incidences", g.incidences as unknown[]],
  ];
  for (const [key, list] of rows) {
    for (let i = 0; i < list.length; i++) {
      if (!isObject(list[i])) return `${key} entry ${i + 1} is not an object.`;
    }
  }
  for (const key of ["nodes", "edges"] as const) {
    const list = g[key] as Obj[];
    for (let i = 0; i < list.length; i++) {
      const id = list[i].id;
      if (typeof id !== "string" || id === "") return `${key} entry ${i + 1} has no id.`;
    }
  }
  const incs = g.incidences as Obj[];
  for (let i = 0; i < incs.length; i++) {
    if (typeof incs[i].edge !== "string" || typeof incs[i].node !== "string") {
      return `incidences entry ${i + 1} needs an edge and a node.`;
    }
  }
  return null;
}

/**
 * Parse JSON text into a bundle.
 * @param text the JSON text
 * @param fileName the dropped file's name, when there is one; used for the title if the JSON names none
 * @param isTaken true for an id already on the bus
 */
export function bundleFromJsonText(
  text: string,
  fileName: string | undefined,
  isTaken: (id: string) => boolean,
): JsonBundleResult {
  const fail = (what: string): JsonBundleResult => ({
    ok: false,
    reason: shapeProblem(what, fileName),
  });

  if (text.trim() === "") return fail("It is empty, so there is nothing to add.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return fail(`It is not valid JSON (${why}).`);
  }
  if (!isObject(parsed)) {
    return fail(
      "It is JSON, but not a graph: a graph is an object with nodes and links, or with nodes, edges and incidences.",
    );
  }

  // Recognise an exported `.src-bundle.json` envelope `{ manifest, hypergraph, text, projections }`.
  if (
    isObject(parsed.manifest) &&
    isObject(parsed.hypergraph) &&
    Array.isArray(parsed.hypergraph.nodes)
  ) {
    const rawGraph: Obj = {
      ...parsed.hypergraph,
      nodes: parsed.hypergraph.nodes,
      edges: Array.isArray(parsed.hypergraph.edges) ? parsed.hypergraph.edges : [],
      incidences: Array.isArray(parsed.hypergraph.incidences) ? parsed.hypergraph.incidences : [],
    };
    const problem = canonicalProblem(rawGraph);
    if (problem) return fail(`Not a usable hypergraph: ${problem}`);
    const hypergraph = rawGraph as unknown as CanonicalHypergraph;
    const manifest = parsed.manifest as BundleManifest;
    const isLibrary = typeof manifest["i2t:library"] === "string";
    const bundleKind: LoadedBundleKind = isLibrary
      ? "topothink-library"
      : manifest.content?.held === "beside the bundle"
        ? "structure-only"
        : "content-included";

    const rawSlug =
      (typeof manifest.slug === "string" && manifest.slug.trim() !== ""
        ? manifest.slug.trim()
        : undefined) ??
      (typeof manifest["i2t:library"] === "string" && manifest["i2t:library"].trim() !== ""
        ? manifest["i2t:library"].trim()
        : undefined);
    const fileTitle = fileName ? stripGraphExtensions(fileName).trim() : "";
    const finalTitle =
      (typeof manifest.title === "string" && manifest.title.trim() !== ""
        ? manifest.title.trim()
        : null) ??
      titleOf(hypergraph.metadata) ??
      (fileTitle || rawSlug || "Pasted bundle");
    const baseSlug =
      rawSlug || (fileName ? slugFromName(fileName) : "") || slugFromName(finalTitle) || "bundle";
    const id = uniqueId(baseSlug, isTaken);
    const slug = rawSlug || id;

    const bundle: LoadedBundle = {
      id,
      slug,
      title: finalTitle,
      bundleKind,
      manifest,
      hypergraph,
      inlineText: typeof parsed.text === "string" ? parsed.text : null,
      projectionsData: isObject(parsed.projections) ? parsed.projections : undefined,
      origin: fileName ? `dropped file ${fileName}` : "pasted text",
    };
    return { ok: true, bundle, shape: "envelope" };
  }

  const hasNodes = Array.isArray(parsed.nodes);
  const isCanonical = hasNodes && Array.isArray(parsed.edges) && Array.isArray(parsed.incidences);
  const isDyadic = hasNodes && Array.isArray(parsed.links);
  if (!isCanonical && !isDyadic) {
    return fail(
      "It is JSON, but not a graph I know: I need nodes and links (a dyadic projection), or nodes, edges and incidences (a TopoThink hypergraph).",
    );
  }

  let hypergraph: CanonicalHypergraph;
  if (isCanonical) {
    const problem = canonicalProblem(parsed);
    if (problem) return fail(`Not a usable hypergraph: ${problem}`);
    hypergraph = parsed as unknown as CanonicalHypergraph;
  } else {
    const hasRows = (parsed.nodes as unknown[]).some(
      (n) => isObject(n) && typeof n.id === "string" && n.id !== "",
    );
    if (!hasRows) return fail("Not a usable graph: none of its nodes has an id.");
    hypergraph = dyadicToCanonical(parsed);
  }

  const fileTitle = fileName ? stripGraphExtensions(fileName).trim() : "";
  const finalTitle =
    titleOf(hypergraph.metadata) ?? titleOf(parsed.metadata) ?? (fileTitle || "Pasted graph");
  const base = `added-${slugFromName(finalTitle) || "graph"}`;
  const slug = uniqueId(base, isTaken);

  const bundle: LoadedBundle = {
    id: slug,
    slug,
    title: finalTitle,
    bundleKind: "content-included",
    manifest: {
      slug,
      title: finalTitle,
      kind: "added-graph",
      rights: "harold",
      version: 1,
      files: { text: null, hypergraph: `${slug}.hypergraph.topothink.json`, dyadic: null },
      content: { held: "in the bundle" },
    },
    hypergraph,
    inlineText: null,
    origin: fileName ? `dropped file ${fileName}` : "pasted text",
  };
  return { ok: true, bundle, shape: isCanonical ? "canonical" : "dyadic" };
}
