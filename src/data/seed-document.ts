// A build can open with a document of its own. Set VITE_SEED_DOCUMENT_URL=<file>
// when building (a deploy option, like VITE_WEB_DEFAULT_PRESET): on first run,
// when the active document is empty, that JSON file is fetched, relative to the
// page, and opened on the json bus. The document travels beside the build; it is
// never part of this repository. Kept free of browser globals at module level so
// node tests can import it.

export const SEED_DOCUMENT_ID = "seed-document";

/** The seed document's address for this build, or undefined when none is set. */
export function seedDocumentUrl(overrideUrl?: string): string | undefined {
  const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const nodeEnv =
    typeof process !== "undefined"
      ? (process as unknown as { env?: Record<string, string | undefined> }).env
      : undefined;
  const raw =
    overrideUrl !== undefined
      ? overrideUrl
      : (viteEnv?.VITE_SEED_DOCUMENT_URL ?? nodeEnv?.VITE_SEED_DOCUMENT_URL);
  const url = raw?.trim();
  return url ? url : undefined;
}

/** A title for the seed document: the title an i2t file carries in its metadata
 *  (a src-bundle's graph or its dyadic projection), else `fallback`. */
export function seedDocumentTitle(doc: unknown, fallback: string): string {
  const meta =
    doc && typeof doc === "object" ? (doc as Record<string, unknown>).metadata : undefined;
  if (meta && typeof meta === "object") {
    const m = meta as Record<string, unknown>;
    const source = m["source-metadata"];
    const candidates = [
      m.title,
      m["schema:name"],
      source && typeof source === "object" ? (source as Record<string, unknown>).title : undefined,
      source && typeof source === "object"
        ? (source as Record<string, unknown>)["schema:name"]
        : undefined,
    ];
    for (const c of candidates) {
      if (typeof c === "string" && c.trim()) return c.trim();
    }
  }
  return fallback;
}

/** True when a stored value is missing or empty, so the seed should be fetched. */
export function needsSeed(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

/** Fetch the seed document and make it the active document. Reuses it when it
 *  is already on the bus with content. Returns its document id. */
export async function openSeedDocument(url: string): Promise<string> {
  const [{ getJson, setJson }, { setActiveDocumentId }] = await Promise.all([
    import("./json-bus.ts"),
    import("../osc/channels/index.ts"),
  ]);
  if (needsSeed(getJson(SEED_DOCUMENT_ID))) {
    const res = await fetch(new URL(url, document.baseURI));
    if (!res.ok) throw new Error(`seed document ${url}: HTTP ${res.status}`);
    const value = await res.json();
    if (needsSeed(getJson(SEED_DOCUMENT_ID))) {
      setJson(SEED_DOCUMENT_ID, value, {
        title: seedDocumentTitle(value, url),
        source: "seed",
        path: url,
      });
    }
  }
  setActiveDocumentId(SEED_DOCUMENT_ID);
  return SEED_DOCUMENT_ID;
}
