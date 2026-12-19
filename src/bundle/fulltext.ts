// Full text for a node, resolved on demand.
//
// Order: (1) the content a node points at, by attrs["i2t:path"] (a path
// from the content root of a structure-only bundle, fingerprint checked
// against attrs["i2t:sha256"]) or by attrs.source_file with an optional
// source_char_offset (+ source_char_length / source_char_end) or
// source_line, read from the bundle's inline text or through its resolver;
// (2) attrs.text, the node's own words; (3) the node's own i2t:evidence and
// then the i2t:evidence quotes on its incident edges; (4) null. A resolver
// that is missing, offline or throws is passed over, never fatal.

import { sha256Hex } from "./stamp.ts";
import { bundleFileName } from "./stamp.ts";
import { nodeLabel } from "./groupings.ts";
import type {
  BundleTextBlock,
  CanonicalNode,
  LoadedBundle,
  NormalizedDyadicGraph,
} from "./types.ts";

export interface ResolvedNodeText {
  nodeId: string;
  title: string;
  content: string | null;
  path?: string;
  sha256Drifted?: boolean;
}

type FileCache = Map<string, Promise<string | null>>;

function str(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

async function readFile(bundle: LoadedBundle, path: string, cache: FileCache) {
  const textName = bundleFileName(bundle, "text");
  if (typeof bundle.inlineText === "string" && (path === textName || path === `./${textName}`)) {
    return bundle.inlineText;
  }
  let p = cache.get(path);
  if (!p) {
    const resolver = bundle.resolver;
    p = resolver
      ? resolver.readText(path).then(
          (t) => (typeof t === "string" ? t : null),
          () => null,
        )
      : Promise.resolve(null);
    cache.set(path, p);
  }
  return p;
}

function paragraphFrom(text: string, start: number): string {
  const end = text.indexOf("\n\n", start);
  return text.slice(start, end === -1 ? text.length : end);
}

function excerpt(text: string, attrs: Record<string, unknown>): string {
  const offset = num(attrs.source_char_offset);
  if (offset !== undefined) {
    const length = num(attrs.source_char_length);
    const end = num(attrs.source_char_end);
    if (length !== undefined) return text.slice(offset, offset + length);
    if (end !== undefined) return text.slice(offset, end);
    return paragraphFrom(text, offset);
  }
  const line = num(attrs.source_line);
  if (line !== undefined && line >= 1) {
    const lines = text.split("\n");
    const endLine = num(attrs.source_line_end);
    if (endLine !== undefined) return lines.slice(line - 1, endLine).join("\n");
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    return paragraphFrom(text, start);
  }
  return text;
}

function evidenceFor(bundle: LoadedBundle, node: CanonicalNode | undefined, nodeId: string) {
  const quotes: string[] = [];
  const push = (v: unknown) => {
    if (Array.isArray(v)) for (const x of v) push(x);
    else if (typeof v === "string" && v.trim() !== "" && !quotes.includes(v)) quotes.push(v);
  };
  push(node?.attrs?.["i2t:evidence"]);
  const doc = bundle.hypergraph;
  const edgeIds = new Set(doc.incidences.filter((i) => i.node === nodeId).map((i) => i.edge));
  for (const e of doc.edges) if (edgeIds.has(e.id)) push(e.attrs?.["i2t:evidence"]);
  return quotes;
}

async function resolveWith(
  bundle: LoadedBundle,
  nodeId: string,
  cache: FileCache,
  node: CanonicalNode | undefined,
): Promise<ResolvedNodeText> {
  const attrs = node?.attrs ?? {};
  const out: ResolvedNodeText = { nodeId, title: nodeLabel(node, nodeId), content: null };

  const path = str(attrs["i2t:path"]);
  if (path) {
    out.path = path;
    const text = await readFile(bundle, path, cache);
    if (text !== null) {
      out.content = text;
      const recorded = str(attrs["i2t:sha256"]);
      if (recorded) {
        let bytes: Uint8Array | null = null;
        try {
          bytes = (await bundle.resolver?.readBytes?.(path)) ?? null;
        } catch {
          bytes = null;
        }
        out.sha256Drifted = (await sha256Hex(bytes ?? text)) !== recorded;
      }
      return out;
    }
  }

  const sourceFile = str(attrs.source_file);
  if (sourceFile) {
    out.path ??= sourceFile;
    const text = await readFile(bundle, sourceFile, cache);
    if (text !== null) {
      out.content = excerpt(text, attrs);
      return out;
    }
  }

  const own = str(attrs.text);
  if (own !== undefined) {
    out.content = own;
    return out;
  }

  const quotes = evidenceFor(bundle, node, nodeId);
  if (quotes.length > 0) out.content = quotes.join("\n\n");
  return out;
}

function findNode(bundle: LoadedBundle, nodeId: string): CanonicalNode | undefined {
  return bundle.hypergraph.nodes.find((n) => n.id === nodeId);
}

export function resolveNodeText(bundle: LoadedBundle, nodeId: string): Promise<ResolvedNodeText> {
  return resolveWith(bundle, nodeId, new Map(), findNode(bundle, nodeId));
}

/** Text blocks for every entity node of a projection (hyperedge rows are skipped). */
export async function buildBundleTextBlocks(
  bundle: LoadedBundle,
  dyadic: NormalizedDyadicGraph,
): Promise<BundleTextBlock[]> {
  const cache: FileCache = new Map();
  const byId = new Map(bundle.hypergraph.nodes.map((n) => [n.id, n]));
  const rows = dyadic.nodes.filter((n) => n.kind !== "hyperedge");
  const blocks: BundleTextBlock[] = new Array(rows.length);
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      const row = rows[i];
      const r = await resolveWith(bundle, row.id, cache, byId.get(row.id));
      const attrs = row.attrs ?? {};
      const color = str(attrs["instagraph:color"]) ?? str(attrs.color) ?? null;
      const block: BundleTextBlock = {
        id: row.id,
        title: row.label || r.title,
        content: r.content,
        color,
        allAttrs: attrs,
      };
      if (r.path !== undefined) block.path = r.path;
      if (r.sha256Drifted !== undefined) block.sha256Drifted = r.sha256Drifted;
      blocks[i] = block;
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, rows.length) }, worker));
  return blocks;
}
