// Fingerprints, checks and stamping for a loaded bundle, after
// `library.py stamp` / `check` in information2topology (src-bundle.spec.md,
// "Stamped fields" and "Open and locked files").
//
// A file's fingerprint is the SHA-256 of its bytes. A hypergraph that came
// off disk is remembered with the fingerprint of the bytes it was read from
// (rememberLoadedSha), so an unchanged graph keeps its stamped fingerprint
// even though JSON.stringify would lay it out differently. Every change
// makes a new object (nothing here mutates a bundle), so the same object
// means the same bytes. A graph made or edited in the browser is
// fingerprinted as serializeJson writes it.
//
// The dyadic projection is derived in the browser and is not fingerprinted
// here; only the text and the hypergraph are stamped and lock-checked.

import type {
  BundleManifest,
  CanonicalHypergraph,
  LoadedBundle,
  TopologicalEdit,
} from "./types.ts";

type FileKey = "text" | "hypergraph";

const loadedSha = new WeakMap<object, string>();

/** Record the fingerprint of the bytes `value` was parsed from. */
export function rememberLoadedSha(value: object, sha256: string): void {
  loadedSha.set(value, sha256);
}

/** The byte form a bundle writes JSON in. */
export function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function shaOfValue(value: unknown): Promise<string> {
  if (typeof value === "object" && value !== null) {
    const known = loadedSha.get(value);
    if (known) return known;
  }
  if (typeof value === "string" || value instanceof Uint8Array) return sha256Hex(value);
  return sha256Hex(serializeJson(value));
}

/** The file name of the text or hypergraph, or null when the bundle has none. */
export function bundleFileName(bundle: LoadedBundle, key: FileKey): string | null {
  const files = bundle.manifest.files ?? {};
  if (key === "text") {
    if (files.text === null) return null;
    return files.text ?? `${bundle.slug}.md`;
  }
  if (files.hypergraph === null) return null;
  return files.hypergraph ?? `${bundle.slug}.hypergraph.topothink.json`;
}

function presentValue(bundle: LoadedBundle, key: FileKey): unknown {
  if (key === "text") return typeof bundle.inlineText === "string" ? bundle.inlineText : undefined;
  return bundle.hypergraph;
}

/** The lock on a file: undefined when open, else its note ("locked" when only `true`). */
export function lockNote(manifest: BundleManifest, key: string): string | undefined {
  const v = manifest.locked?.[key];
  if (v === true) return "locked";
  if (typeof v === "string" && v.trim() !== "") return v;
  return undefined;
}

function counts(doc: CanonicalHypergraph) {
  return {
    nodes: doc.nodes.length,
    edges: doc.edges.length,
    incidences: doc.incidences.length,
  };
}

export async function checkBundle(
  bundle: LoadedBundle,
): Promise<{ ok: boolean; errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const m = bundle.manifest;
  const structureOnly = m.content?.held === "beside the bundle" || !!m["i2t:library"];

  if (!m.rights) {
    if (structureOnly) warnings.push("no rights stated");
    else errors.push("manifest has no rights");
  }
  if (structureOnly) {
    const hasGraph =
      bundle.hypergraph.nodes.length > 0 ||
      Object.keys(m.shards ?? {}).length > 0 ||
      (m.documents ?? []).length > 0;
    if (!hasGraph) errors.push("structure-only bundle has no hypergraph, shards or documents");
  }

  for (const key of ["text", "hypergraph"] as const) {
    const name = bundleFileName(bundle, key);
    const value = presentValue(bundle, key);
    const note = lockNote(m, key);
    if (!name || value === undefined) {
      if (note) errors.push(`${key} is locked but the bundle has no ${key} file`);
      continue;
    }
    const stamped = m.sha256?.[name];
    const now = await shaOfValue(value);
    if (note) {
      if (!stamped) errors.push(`${name} is locked but was never stamped (lock note: "${note}")`);
      else if (stamped !== now) {
        errors.push(`${name} is locked and changed since it was stamped (lock note: "${note}")`);
      }
    } else if (stamped && stamped !== now) {
      warnings.push(`${name} changed since it was stamped`);
    }
  }

  if (m.counts) {
    const c = counts(bundle.hypergraph);
    for (const k of ["nodes", "edges", "incidences"] as const) {
      if (typeof m.counts[k] === "number" && m.counts[k] !== c[k]) {
        warnings.push(`counts.${k} is ${m.counts[k]} but the hypergraph has ${c[k]}`);
      }
    }
  }

  const graphName = bundleFileName(bundle, "hypergraph");
  const graphSha = await shaOfValue(bundle.hypergraph);
  for (const [key, p] of Object.entries(m.projections ?? {})) {
    const data = bundle.projectionsData?.[key];
    if (data === undefined) {
      errors.push(`projection ${key}: ${p.file} is missing`);
      continue;
    }
    if (p.sha256 && (await shaOfProjection(data)) !== p.sha256) {
      warnings.push(`projection ${key}: ${p.file} changed since it was made`);
    }
    if (p.made_from && p.made_from === graphName && p.made_from_sha256 !== graphSha) {
      warnings.push(`projection ${key}: ${p.file} was made from an earlier graph`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

function shaOfProjection(data: unknown): Promise<string> {
  return shaOfValue(data);
}

const IDENTITY_KEYS = ["i2t:bundle", "i2t:bundle_version", "schema:name", "dcterms:creator"];

function withIdentity(doc: CanonicalHypergraph, bundle: LoadedBundle, version: number | undefined) {
  const m = bundle.manifest;
  const meta: Record<string, unknown> = { ...(doc.metadata ?? {}) };
  const want: Record<string, unknown> = { "i2t:bundle": bundle.slug };
  if (typeof version === "number") want["i2t:bundle_version"] = version;
  if (m.title) want["schema:name"] = m.title;
  if (m.author) want["dcterms:creator"] = m.author;
  let changed = false;
  for (const k of IDENTITY_KEYS) {
    if (k in want && meta[k] !== want[k]) {
      meta[k] = want[k];
      changed = true;
    }
  }
  if (m.title && (meta.title === undefined || meta.title === "merged hypergraph")) {
    meta.title = m.title;
    changed = true;
  }
  return changed ? { ...doc, metadata: meta } : doc;
}

/**
 * Stamp counts, fingerprints, version and identity keys into a copy of the
 * bundle. A locked file that would change (or was never stamped) throws an
 * error quoting its lock note unless `changeLockedReason` is given; with a
 * reason, a history entry records who changed it, why, and the fingerprints
 * before and after, and the file stays locked.
 */
export async function stampBundle(
  bundle: LoadedBundle,
  opts: { changeLockedReason?: string; by?: string } = {},
): Promise<LoadedBundle> {
  const m = bundle.manifest;
  const graphName = bundleFileName(bundle, "hypergraph");
  const oldGraphSha = graphName ? m.sha256?.[graphName] : undefined;

  let version = m.version;
  let hypergraph = bundle.hypergraph;
  if (graphName) {
    const contentSha = await shaOfValue(hypergraph);
    if (oldGraphSha && contentSha !== oldGraphSha) {
      // Changed by something other than our own identity keys?
      const bare = withIdentity(hypergraph, bundle, m.version);
      const bareSha = await shaOfValue(bare);
      if (bareSha !== oldGraphSha) version = (version ?? 0) + 1;
    }
    hypergraph = withIdentity(hypergraph, bundle, version);
  }

  const next: LoadedBundle = { ...bundle, hypergraph };
  const sha256: Record<string, string> = { ...(m.sha256 ?? {}) };
  const history = [...(m.history ?? [])];
  const date = new Date().toISOString().slice(0, 10);
  const by = opts.by ?? "exoskeleton";

  for (const key of ["text", "hypergraph"] as const) {
    const name = bundleFileName(next, key);
    const value = presentValue(next, key);
    if (!name || value === undefined) continue;
    const now = await shaOfValue(value);
    const before = m.sha256?.[name];
    const note = lockNote(m, key);
    if (note && before !== now) {
      if (!opts.changeLockedReason) {
        throw new Error(
          `${name} is locked: "${note}". Stamping would change it; give a reason to change a locked file.`,
        );
      }
      history.push({
        ...(typeof version === "number" ? { version } : {}),
        date,
        by,
        what: `changed locked ${key} ${name}: ${opts.changeLockedReason}`,
        file: name,
        sha256_before: before ?? null,
        sha256_after: now,
      });
    }
    sha256[name] = now;
  }

  const manifest: BundleManifest = {
    ...m,
    counts: { ...(m.counts ?? {}), ...counts(hypergraph) },
    sha256,
  };
  if (typeof version === "number") manifest.version = version;
  if (history.length > 0 || m.history) manifest.history = history;
  next.manifest = manifest;
  return next;
}

/**
 * Keep a projection in the bundle: its data in projectionsData[key] and an
 * entry in manifest.projections[key] saying which file it is, what made it,
 * what it was made from with that file's fingerprint, its own fingerprint,
 * and whether it is versioned (hand-edited, no longer simply remade).
 */
export async function saveBundleProjection(
  bundle: LoadedBundle,
  key: string,
  data: unknown,
  opts: { file: string; madeBy: string; versioned: boolean },
): Promise<LoadedBundle> {
  const graphName = bundleFileName(bundle, "hypergraph");
  const prev = bundle.manifest.projections?.[key] ?? {};
  const entry = {
    ...prev,
    file: opts.file,
    made_by: opts.madeBy,
    ...(graphName
      ? { made_from: graphName, made_from_sha256: await shaOfValue(bundle.hypergraph) }
      : {}),
    sha256: await shaOfProjection(data),
    versioned: opts.versioned,
  };
  return {
    ...bundle,
    manifest: {
      ...bundle.manifest,
      projections: { ...(bundle.manifest.projections ?? {}), [key]: entry },
    },
    projectionsData: { ...(bundle.projectionsData ?? {}), [key]: data },
  };
}

/**
 * Add a person's reading to the hypergraph. Added nodes, edges and
 * incidences carry who read it, with what, and when
 * (i2t:asserted_by, i2t:edited_with, i2t:asserted_on), unless they already
 * say; an added node or edge with an existing id replaces it. Removed nodes
 * and edges take their incidences with them. A history entry records the
 * reading. The bundle is not stamped; stampBundle enforces locks.
 */
export function recordHumanReading(bundle: LoadedBundle, edit: TopologicalEdit): LoadedBundle {
  const record = {
    "i2t:asserted_by": edit.by,
    "i2t:edited_with": edit.editor,
    "i2t:asserted_on": edit.date,
  };
  const stampAttrs = <T extends { attrs?: Record<string, unknown> }>(row: T): T => ({
    ...row,
    attrs: { ...record, ...(row.attrs ?? {}) },
  });

  const doc = bundle.hypergraph;
  const removeNodes = new Set(edit.remove?.nodes ?? []);
  const removeEdges = new Set(edit.remove?.edges ?? []);
  const addNodes = (edit.add?.nodes ?? []).map(stampAttrs);
  const addEdges = (edit.add?.edges ?? []).map(stampAttrs);
  const addIncs = (edit.add?.incidences ?? []).map(stampAttrs);
  const addNodeIds = new Map(addNodes.map((n) => [n.id, n]));
  const addEdgeIds = new Map(addEdges.map((e) => [e.id, e]));

  const nodes = doc.nodes
    .filter((n) => !removeNodes.has(n.id))
    .map((n) => addNodeIds.get(n.id) ?? n);
  const existingNodes = new Set(doc.nodes.map((n) => n.id));
  for (const n of addNodes) if (!existingNodes.has(n.id)) nodes.push(n);

  const edges = doc.edges
    .filter((e) => !removeEdges.has(e.id))
    .map((e) => addEdgeIds.get(e.id) ?? e);
  const existingEdges = new Set(doc.edges.map((e) => e.id));
  for (const e of addEdges) if (!existingEdges.has(e.id)) edges.push(e);

  const key = (i: { edge: string; node: string; role?: string }) =>
    JSON.stringify([i.edge, i.node, i.role ?? null]);
  const incidences = doc.incidences.filter(
    (i) => !removeNodes.has(i.node) && !removeEdges.has(i.edge),
  );
  const seen = new Set(incidences.map(key));
  for (const i of addIncs) {
    if (seen.has(key(i))) continue;
    seen.add(key(i));
    incidences.push(i);
  }

  const parts = [
    `+${addNodes.length} nodes`,
    `+${addEdges.length} edges`,
    `+${addIncs.length} incidences`,
  ];
  if (removeNodes.size) parts.push(`-${removeNodes.size} nodes`);
  if (removeEdges.size) parts.push(`-${removeEdges.size} edges`);

  return {
    ...bundle,
    hypergraph: { ...doc, nodes, edges, incidences },
    manifest: {
      ...bundle.manifest,
      history: [
        ...(bundle.manifest.history ?? []),
        { date: edit.date, by: edit.by, what: `reading in ${edit.editor}: ${parts.join(", ")}` },
      ],
    },
  };
}
