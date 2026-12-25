// Combine two or more LoadedBundles into a single canonical hypergraph bundle.
//
// - Nodes unify by `id` (first bundle's attrs win; later bundles add missing keys).
// - Colliding `edge.id` values with identical directedness & attrs stay shared;
//   colliding `edge.id` values whose predicate/attrs/directedness differ are
//   namespaced as `${source.slug}:${edge.id}` (deduplicated if needed) and their
//   `incidences[].edge` references are rewritten so unrelated edges never merge.
// - Inline text composes across sources, and `resolver` chains `readText`,
//   `readBytes`, and `resolveObjectUrl` across sources in order.
// - Inputs are never mutated.

import { slugFromName, uniqueId } from "./from-json.ts";
import { bundleFileName } from "./stamp.ts";
import type {
  BundleRights,
  CanonicalEdge,
  CanonicalHypergraph,
  CanonicalIncidence,
  CanonicalNode,
  ContentResolver,
  LoadedBundle,
  LoadedBundleKind,
} from "./types.ts";

export interface CombineBundlesOptions {
  title?: string;
  existingIds?: Set<string>;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object" && typeof b === "object") {
    const oa = a as Record<string, unknown>;
    const ob = b as Record<string, unknown>;
    const ka = Object.keys(oa);
    const kb = Object.keys(ob);
    if (ka.length !== kb.length) return false;
    const obKeys = new Set(kb);
    for (const k of ka) {
      if (!obKeys.has(k) || !deepEqual(oa[k], ob[k])) return false;
    }
    return true;
  }
  return false;
}

function edgesEquivalent(a: CanonicalEdge, b: CanonicalEdge): boolean {
  return Boolean(a.directed) === Boolean(b.directed) && deepEqual(a.attrs ?? {}, b.attrs ?? {});
}

function sanitizeSlugPart(raw: string): string {
  return raw.replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "") || "bundle";
}

function combinedRights(sources: LoadedBundle[]): BundleRights {
  const list = sources.map((s) => s.manifest?.rights);
  if (list.includes("copyrighted")) return "copyrighted";
  if (list.includes("harold")) return "harold";
  if (list.includes("public-domain")) return "public-domain";
  return "harold";
}

function matchesTextFile(bundle: LoadedBundle, rel: string): boolean {
  const textName = bundleFileName(bundle, "text");
  if (!textName) return false;
  return rel === textName || rel === `./${textName}`;
}

function chainResolvers(sources: LoadedBundle[]): ContentResolver | undefined {
  const hasAny = sources.some((s) => typeof s.inlineText === "string" || s.resolver !== undefined);
  if (!hasAny) return undefined;

  return {
    async readText(rel) {
      for (const s of sources) {
        if (typeof s.inlineText === "string" && matchesTextFile(s, rel)) {
          return s.inlineText;
        }
        if (s.resolver) {
          const text = await s.resolver.readText(rel).catch(() => null);
          if (text !== null) return text;
        }
      }
      return null;
    },
    async readBytes(rel) {
      for (const s of sources) {
        if (typeof s.inlineText === "string" && matchesTextFile(s, rel)) {
          return new TextEncoder().encode(s.inlineText);
        }
        if (s.resolver?.readBytes) {
          const bytes = await s.resolver.readBytes(rel).catch(() => null);
          if (bytes !== null) return bytes;
        }
      }
      return null;
    },
    async resolveObjectUrl(rel) {
      for (const s of sources) {
        if (s.resolver?.resolveObjectUrl) {
          const url = await s.resolver.resolveObjectUrl(rel).catch(() => null);
          if (url !== null) return url;
        }
      }
      return null;
    },
  };
}

export function combineBundles(
  sources: LoadedBundle[],
  opts: CombineBundlesOptions = {},
): LoadedBundle {
  if (sources.length === 0) {
    throw new Error("combineBundles requires at least one source bundle.");
  }

  const nodesById = new Map<string, CanonicalNode>();
  const edgesById = new Map<string, CanonicalEdge>();
  const edges: CanonicalEdge[] = [];
  const incSeen = new Set<string>();
  const incidences: CanonicalIncidence[] = [];

  for (const source of sources) {
    const doc = source.hypergraph;
    for (const n of doc.nodes ?? []) {
      const prev = nodesById.get(n.id);
      if (prev) {
        const add = n.attrs ?? {};
        if (Object.keys(add).length === 0) continue;
        const merged = { ...(prev.attrs ?? {}) };
        for (const [k, v] of Object.entries(add)) {
          if (!(k in merged)) merged[k] = v;
        }
        prev.attrs = merged;
      } else {
        nodesById.set(n.id, {
          id: n.id,
          ...(n.attrs ? { attrs: { ...n.attrs } } : {}),
        });
      }
    }

    const sourceTag = source.slug || source.id;
    const edgeIdMap = new Map<string, string>();

    for (const e of doc.edges ?? []) {
      const existing = edgesById.get(e.id);
      if (!existing) {
        const clone: CanonicalEdge = {
          ...e,
          ...(e.attrs ? { attrs: { ...e.attrs } } : {}),
        };
        edgesById.set(e.id, clone);
        edges.push(clone);
        edgeIdMap.set(e.id, e.id);
        continue;
      }
      if (edgesEquivalent(existing, e)) {
        edgeIdMap.set(e.id, e.id);
        continue;
      }

      const base = `${sourceTag}:${e.id}`;
      let finalId = base;
      let suffix = 2;
      for (;;) {
        const prev = edgesById.get(finalId);
        if (!prev || edgesEquivalent(prev, e)) break;
        finalId = `${base}-${suffix++}`;
      }
      if (!edgesById.has(finalId)) {
        const clone: CanonicalEdge = {
          ...e,
          id: finalId,
          ...(e.attrs ? { attrs: { ...e.attrs } } : {}),
        };
        edgesById.set(finalId, clone);
        edges.push(clone);
      }
      edgeIdMap.set(e.id, finalId);
    }

    for (const inc of doc.incidences ?? []) {
      const mappedEdge = edgeIdMap.get(inc.edge) ?? inc.edge;
      const key = JSON.stringify([mappedEdge, inc.node, inc.role ?? null]);
      if (incSeen.has(key)) continue;
      incSeen.add(key);
      incidences.push({
        ...inc,
        edge: mappedEdge,
        ...(inc.attrs ? { attrs: { ...inc.attrs } } : {}),
      });
    }
  }

  const nodes = [...nodesById.values()];
  const sourceSlugs = sources.map((s) => s.slug || s.id);
  const customTitle = opts.title?.trim();
  const title = customTitle || sources.map((s) => s.title || s.slug || s.id).join(" + ");

  const baseSlug = customTitle
    ? slugFromName(customTitle) || "combined"
    : `combined-${sourceSlugs.map(sanitizeSlugPart).join("+")}`;
  const existingIds = opts.existingIds;
  const slug = uniqueId(baseSlug, (cand) => Boolean(existingIds?.has(cand)));

  const textParts = sources
    .map((s) => s.inlineText)
    .filter((t): t is string => typeof t === "string" && t.length > 0);
  const inlineText = textParts.length > 0 ? textParts.join("\n\n---\n\n") : null;

  const bundleKind: LoadedBundleKind = sources.some((s) => s.bundleKind === "content-included")
    ? "content-included"
    : "structure-only";

  const hypergraph: CanonicalHypergraph = {
    metadata: {
      title,
      "schema:name": title,
      "i2t:bundle": slug,
      "i2t:combined_from": sourceSlugs,
    },
    nodes,
    edges,
    incidences,
  };

  const resolver = chainResolvers(sources);

  return {
    id: slug,
    slug,
    title,
    bundleKind,
    manifest: {
      slug,
      title,
      kind: "combined",
      rights: combinedRights(sources),
      version: 1,
      files: {
        text: inlineText !== null ? `${slug}.md` : null,
        hypergraph: `${slug}.hypergraph.topothink.json`,
        dyadic: null,
      },
      content: {
        held: bundleKind === "content-included" ? "in the bundle" : "beside the bundle",
      },
      counts: {
        nodes: nodes.length,
        edges: edges.length,
        incidences: incidences.length,
      },
      "i2t:combined_from": sourceSlugs,
    },
    hypergraph,
    inlineText,
    ...(resolver ? { resolver } : {}),
    origin: `combined from ${sourceSlugs.join(", ")}`,
  };
}
