// Discovering and opening live local src-bundles served by the Vite dev
// server (`/__bundles/catalog.json` and `/__bundles/<slug>.src-bundle/...`),
// plus same-origin `?bundle=` query parameter resolution.
//
// Exoskeleton keeps no copy of sibling repositories' bundles (such as
// information2topology's pipeline.src-bundle): when served locally, they load
// straight from disk over HTTP through `openBundleFromUrl` onto the canonical
// bundle bus. Automatic startup probing is gated on `import.meta.env.DEV` so
// static `dist/` / `vite preview` builds never emit 404 console errors.

import { putBundle } from "./bundle-bus.ts";
import { openBundleFromUrl } from "./io.ts";
import { openSampleBundle, sampleBundles } from "./sample-bundles.ts";
import type { LoadedBundle } from "./types.ts";

export interface ServedBundleEntry {
  slug: string;
  title: string;
  manifestUrl: string;
}

export type BundleQueryTarget =
  | { kind: "sample"; slug: string }
  | { kind: "url"; manifestUrl: string };

const SAFE_SLUG_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Only probe `/__bundles/catalog.json` automatically when running under Vite
 * dev server (`import.meta.env.DEV === true`), so static `dist/` / `vite preview`
 * builds never fire 404 requests on mount.
 */
export function shouldAutoProbeServedBundles(envOverride?: { DEV?: boolean }): boolean {
  if (envOverride !== undefined) return Boolean(envOverride.DEV);
  const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
  return Boolean(metaEnv?.DEV);
}

/**
 * Resolve a `?bundle=<value>` value to either a built-in sample slug or a
 * same-origin relative manifest URL. External URLs (`http:`, `https:`, `//`,
 * schemes) are rejected so URL parameters never trigger off-host requests.
 */
export function resolveBundleQueryTarget(
  rawValue: string | null | undefined,
  knownSampleSlugs: readonly string[] = sampleBundles.map((s) => s.slug),
): BundleQueryTarget | null {
  const value = rawValue?.trim() ?? "";
  if (!value) return null;
  // Reject protocol-relative or scheme-prefixed URLs and parent traversal.
  if (value.startsWith("//") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) || value.includes("..")) {
    return null;
  }
  if (knownSampleSlugs.includes(value)) {
    return { kind: "sample", slug: value };
  }
  if (value.startsWith("/")) {
    const manifestUrl = value.endsWith("/manifest.json")
      ? value
      : `${value.replace(/\/+$/, "")}/manifest.json`;
    return { kind: "url", manifestUrl };
  }
  if (SAFE_SLUG_RE.test(value)) {
    const dir = value.endsWith(".src-bundle") ? value : `${value}.src-bundle`;
    return { kind: "url", manifestUrl: `/__bundles/${dir}/manifest.json` };
  }
  return null;
}

/**
 * Fetch the dev server's live `/__bundles/catalog.json` list of local
 * `.src-bundle` folders. Returns `[]` in Node tests or on static hosts.
 */
export async function fetchServedBundles(
  fetchImpl?: (url: string) => Promise<{
    ok: boolean;
    headers?: { get(name: string): string | null };
    json(): Promise<unknown>;
  }>,
): Promise<ServedBundleEntry[]> {
  if (!fetchImpl && !shouldAutoProbeServedBundles()) {
    return [];
  }
  const doFetch =
    fetchImpl ??
    (typeof globalThis.fetch === "function" &&
    typeof globalThis.location?.protocol === "string" &&
    globalThis.location.protocol.startsWith("http")
      ? (u: string) => globalThis.fetch(u)
      : null);
  if (!doFetch) return [];

  try {
    const res = await doFetch("/__bundles/catalog.json");
    if (!res.ok) return [];
    const ct = res.headers?.get("content-type") ?? "";
    if (!ct.toLowerCase().includes("application/json")) return [];
    const raw = await res.json();
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { bundles?: unknown }).bundles)
        ? (raw as { bundles: unknown[] }).bundles
        : null;
    if (!list) return [];
    const out: ServedBundleEntry[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      if (
        typeof rec.slug === "string" &&
        rec.slug &&
        typeof rec.manifestUrl === "string" &&
        rec.manifestUrl.startsWith("/")
      ) {
        out.push({
          slug: rec.slug,
          title: typeof rec.title === "string" && rec.title ? rec.title : rec.slug,
          manifestUrl: rec.manifestUrl,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * If `search` (e.g. `window.location.search`) carries `?bundle=<target>`,
 * open that bundle and put it on the canonical bundle bus.
 */
export async function openBundleFromSearch(search: string): Promise<LoadedBundle | null> {
  const params = new URLSearchParams(search);
  const target = resolveBundleQueryTarget(params.get("bundle"));
  if (!target) return null;
  const bundle =
    target.kind === "sample"
      ? await openSampleBundle(target.slug)
      : await openBundleFromUrl(target.manifestUrl);
  putBundle(bundle);
  return bundle;
}
