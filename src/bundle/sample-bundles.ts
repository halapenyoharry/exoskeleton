// Sample src-bundles that ship with Exoskeleton (src/fixtures/bundles/),
// loaded lazily, and the first bundle a fresh window opens with.
//
// A build may open with a bundle of its own: VITE_SEED_BUNDLE_URL names a
// served bundle's manifest.json; VITE_SEED_DOCUMENT_URL (the older option)
// names one JSON file, a hypergraph or a dyadic projection, which is
// wrapped as a bundle. Otherwise the window opens with Berry Thief. No
// browser globals run at module level, so node tests can import this.

import { getBundle, getDefaultBundleId, putBundle } from "./bundle-bus.ts";
import { dyadicToCanonical } from "./dyadic.ts";
import type { BundleManifest, CanonicalHypergraph, LoadedBundle } from "./types.ts";

export interface SampleBundleEntry {
  slug: string;
  title: string;
  description: string;
  load: () => Promise<{ manifest: unknown; hypergraph: unknown }>;
}

const inVite = Boolean((import.meta as unknown as { env?: unknown }).env);

async function readNodeJson(relFromHere: string): Promise<{ default: unknown }> {
  const fsMod = "node:fs/promises";
  const fs = (await import(/* @vite-ignore */ fsMod)) as {
    readFile: (path: URL, enc: string) => Promise<string>;
  };
  return { default: JSON.parse(await fs.readFile(new URL(relFromHere, import.meta.url), "utf8")) };
}

const pair = (
  viteManifest: () => Promise<{ default: unknown }>,
  nodeManifestRel: string,
  viteHypergraph: () => Promise<{ default: unknown }>,
  nodeHypergraphRel: string,
) =>
  Promise.all([
    inVite ? viteManifest() : readNodeJson(nodeManifestRel),
    inVite ? viteHypergraph() : readNodeJson(nodeHypergraphRel),
  ]).then(([m, h]) => ({
    manifest: m.default,
    hypergraph: h.default,
  }));

export const sampleBundles: SampleBundleEntry[] = [
  {
    slug: "berry-thief",
    title: "Berry Thief",
    description:
      "The Epic of Elinor Jones, Act 1, Chapter 1: 70 entities, 117 relations, the hand-built gold extraction.",
    load: () =>
      pair(
        () => import("../fixtures/bundles/berry-thief.src-bundle/manifest.json"),
        "../fixtures/bundles/berry-thief.src-bundle/manifest.json",
        () =>
          import(
            "../fixtures/bundles/berry-thief.src-bundle/berry-thief.hypergraph.topothink.json"
          ),
        "../fixtures/bundles/berry-thief.src-bundle/berry-thief.hypergraph.topothink.json",
      ),
  },
  {
    slug: "state-chain",
    title: "State chain",
    description: "A chain of 8 state changes across 9 states, inside 3 containment enclosures.",
    load: () =>
      pair(
        () => import("../fixtures/bundles/state-chain.src-bundle/manifest.json"),
        "../fixtures/bundles/state-chain.src-bundle/manifest.json",
        () =>
          import(
            "../fixtures/bundles/state-chain.src-bundle/state-chain.hypergraph.topothink.json"
          ),
        "../fixtures/bundles/state-chain.src-bundle/state-chain.hypergraph.topothink.json",
      ),
  },
  {
    slug: "exoskeleton-system",
    title: "Exoskeleton system map",
    description:
      "Hand-verified map of the Exoskeleton app: containment, state change, interactivity, reference.",
    load: () =>
      pair(
        () => import("../fixtures/bundles/exoskeleton-system.src-bundle/manifest.json"),
        "../fixtures/bundles/exoskeleton-system.src-bundle/manifest.json",
        () =>
          import(
            "../fixtures/bundles/exoskeleton-system.src-bundle/exoskeleton-system.hypergraph.topothink.json"
          ),
        "../fixtures/bundles/exoskeleton-system.src-bundle/exoskeleton-system.hypergraph.topothink.json",
      ),
  },
];

export const DEFAULT_SAMPLE_SLUG = "berry-thief";

/** A LoadedBundle from a sample's parsed manifest and hypergraph. */
export function sampleBundleFrom(
  slug: string,
  manifest: unknown,
  hypergraph: unknown,
): LoadedBundle {
  const m = manifest as BundleManifest;
  return {
    id: slug,
    slug,
    title: (typeof m.title === "string" && m.title) || slug,
    bundleKind: "content-included",
    manifest: m,
    hypergraph: hypergraph as CanonicalHypergraph,
    inlineText: null,
    origin: `sample:${slug}`,
  };
}

export async function openSampleBundle(slug: string): Promise<LoadedBundle> {
  const entry = sampleBundles.find((s) => s.slug === slug);
  if (!entry) throw new Error(`There is no sample bundle called ${slug}.`);
  const { manifest, hypergraph } = await entry.load();
  return sampleBundleFrom(slug, manifest, hypergraph);
}

function env(name: string): string | undefined {
  const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const nodeEnv =
    typeof process !== "undefined"
      ? (process as unknown as { env?: Record<string, string | undefined> }).env
      : undefined;
  const v = (viteEnv?.[name] ?? nodeEnv?.[name])?.trim();
  return v ? v : undefined;
}

/** Wrap one JSON document (a hypergraph, or a dyadic projection) as a bundle. */
export function bundleFromDocument(doc: unknown, id: string, fallbackTitle: string): LoadedBundle {
  const d = (doc ?? {}) as Record<string, unknown>;
  const hypergraph: CanonicalHypergraph = Array.isArray(d.incidences)
    ? (d as unknown as CanonicalHypergraph)
    : dyadicToCanonical(d);
  const meta = hypergraph.metadata ?? {};
  const title =
    (typeof meta.title === "string" && meta.title) ||
    (typeof meta["schema:name"] === "string" && (meta["schema:name"] as string)) ||
    fallbackTitle;
  return {
    id,
    slug: id,
    title,
    bundleKind: "content-included",
    manifest: { slug: id, title, files: { text: null } },
    hypergraph,
    inlineText: null,
    origin: fallbackTitle,
  };
}

/**
 * Make sure the bus holds a bundle for panes to show, and return the
 * default one. When the bus is empty this loads the build's seed bundle
 * (VITE_SEED_BUNDLE_URL, else VITE_SEED_DOCUMENT_URL) or Berry Thief.
 */
export async function ensureInitialBundle(): Promise<LoadedBundle> {
  const current = getDefaultBundleId();
  const existing = current ? getBundle(current) : undefined;
  if (existing) return existing;

  let bundle: LoadedBundle;
  const bundleUrl = env("VITE_SEED_BUNDLE_URL");
  const documentUrl = env("VITE_SEED_DOCUMENT_URL");
  if (bundleUrl) {
    const { openBundleFromUrl } = await import("./io.ts");
    bundle = await openBundleFromUrl(bundleUrl);
  } else if (documentUrl) {
    const base = globalThis.document?.baseURI ?? globalThis.location?.href;
    const res = await fetch(base ? new URL(documentUrl, base) : documentUrl);
    if (!res.ok) throw new Error(`seed document ${documentUrl}: HTTP ${res.status}`);
    bundle = bundleFromDocument(await res.json(), "seed-document", documentUrl);
  } else {
    bundle = await openSampleBundle(DEFAULT_SAMPLE_SLUG);
  }
  // Something else may have put a bundle while this one loaded.
  const now = getDefaultBundleId();
  const raced = now ? getBundle(now) : undefined;
  if (raced) return raced;
  putBundle(bundle);
  return bundle;
}
