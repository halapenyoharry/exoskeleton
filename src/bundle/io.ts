// Opening src-bundles from disk, from a URL, and handing one back as a file.
//
// loadBundleFromFiles is pure (no DOM, no Tauri) and is what the tests
// exercise. It recognizes, in the folder that was picked:
//   - a `<slug>.src-bundle` folder (manifest.json inside);
//   - a `.topothink` library folder (manifest.json with `shards`, joined
//     into one graph by mergeHypergraphShards);
//   - a parent folder holding either one (a src-bundle is preferred).
// A bundle whose content is held beside it gets a resolver that reads the
// content folder's files only when asked; nothing outside the bundle is read
// while loading, so a media drive's audio and images are never touched.
//
// The open functions (openBundleDirectory, openBundleFromUrl) return a
// LoadedBundle and do not put it on the bus; the caller does. A bundle's id
// is its slug (a .topothink library's id is its i2t:library), so opening the
// same bundle again replaces the copy on the bus.

import { mergeHypergraphShards } from "./shards.ts";
import { dyadicToCanonical } from "./dyadic.ts";
import { FOLDER_FILE_LIMIT, folderToBundle, isHiddenPath } from "./folder-bundle.ts";
import { rememberLoadedSha, serializeJson, sha256Hex } from "./stamp.ts";
import type {
  BundleManifest,
  CanonicalHypergraph,
  ContentResolver,
  LoadedBundle,
  LoadedBundleKind,
} from "./types.ts";

/** Reads a file by its path from the picked folder; null when it is not there. */
type ReadAt = (path: string) => Promise<Uint8Array | null>;

const SRC_BUNDLE = ".src-bundle";
const TOPOTHINK = ".topothink";

// ── Paths and text ──────────────────────────────────────────────────

/** Join and normalize `/` paths; a result may start with `../` when it leaves the root. */
export function joinPath(...parts: string[]): string {
  const out: string[] = [];
  for (const part of parts) {
    for (const seg of part.split(/[/\\]+/)) {
      if (seg === "" || seg === ".") continue;
      if (seg === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else out.push(seg);
    }
  }
  return out.join("/");
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function parseJson(bytes: Uint8Array, path: string): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8").decode(bytes));
  } catch (err) {
    throw new Error(`${path} is not valid JSON: ${err instanceof Error ? err.message : err}`);
  }
}

function isTextFile(path: string): boolean {
  return /\.(json|svg|md|txt|html|csv|tsv|xml|css)$/i.test(path);
}

function makeResolver(read: ReadAt, root: string): ContentResolver {
  const at = (rel: string) => joinPath(root, rel);
  return {
    async readText(rel) {
      const bytes = await read(at(rel)).catch(() => null);
      return bytes ? decodeText(bytes) : null;
    },
    async readBytes(rel) {
      return read(at(rel)).catch(() => null);
    },
    async resolveObjectUrl(rel) {
      if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
      const bytes = await read(at(rel)).catch(() => null);
      if (!bytes) return null;
      return URL.createObjectURL(new Blob([bytes as BlobPart]));
    },
  };
}

// ── Loading ─────────────────────────────────────────────────────────

interface BundleSpot {
  /** Path of the bundle folder from the picked folder ("" when it is the picked folder). */
  dir: string;
  /** The bundle folder's own name. */
  name: string;
  /** The folder the bundle sits in, by name, when known. */
  parentName?: string;
}

function findBundle(keys: Set<string>, folderName: string): BundleSpot | null {
  if (keys.has("manifest.json")) return { dir: "", name: folderName };
  const bundles = [...keys]
    .map((k) => /^([^/]+)\/manifest\.json$/.exec(k)?.[1])
    .filter((d): d is string => !!d && (d.endsWith(SRC_BUNDLE) || d === TOPOTHINK))
    .sort((a, b) => Number(a === TOPOTHINK) - Number(b === TOPOTHINK) || a.localeCompare(b));
  if (bundles.length === 0) return null;
  return { dir: bundles[0], name: bundles[0], parentName: folderName };
}

async function readJson(
  read: ReadAt,
  path: string,
): Promise<{ value: unknown; sha: string } | null> {
  const bytes = await read(path);
  if (!bytes) return null;
  return { value: parseJson(bytes, path), sha: await sha256Hex(bytes) };
}

function asGraph(value: unknown, path: string): CanonicalHypergraph {
  const v = value as Partial<CanonicalHypergraph> | null;
  if (!v || !Array.isArray(v.nodes)) throw new Error(`${path} has no nodes array`);
  return {
    ...v,
    nodes: v.nodes,
    edges: Array.isArray(v.edges) ? v.edges : [],
    incidences: Array.isArray(v.incidences) ? v.incidences : [],
  } as CanonicalHypergraph;
}

/**
 * Load the bundle at `spot`. `read` takes paths from the picked folder; a
 * path that leaves it starts with `../`.
 */
async function loadAt(read: ReadAt, spot: BundleSpot, origin: string): Promise<LoadedBundle> {
  const inDir = (p: string) => joinPath(spot.dir, p);
  const m = await readJson(read, inDir("manifest.json"));
  if (!m) throw new Error(`${spot.name} has no manifest.json.`);
  if (!m.value || typeof m.value !== "object" || Array.isArray(m.value)) {
    throw new Error(`${spot.name}/manifest.json is not a JSON object.`);
  }
  const manifest = m.value as BundleManifest;

  const isLibrary = spot.name === TOPOTHINK || typeof manifest["i2t:library"] === "string";
  const bundleKind: LoadedBundleKind = isLibrary
    ? "topothink-library"
    : manifest.content?.held === "beside the bundle"
      ? "structure-only"
      : "content-included";

  const slug = isLibrary
    ? (manifest["i2t:library"] ?? spot.parentName ?? "topothink")
    : spot.name.endsWith(SRC_BUNDLE)
      ? spot.name.slice(0, -SRC_BUNDLE.length)
      : (manifest.slug ?? spot.name);

  // The hypergraph: its file, else its shards joined, else the dyadic file turned back.
  const files = manifest.files ?? {};
  let hypergraph: CanonicalHypergraph | null = null;
  if (files.hypergraph !== null) {
    const name = files.hypergraph ?? `${slug}.hypergraph.topothink.json`;
    const g = await readJson(read, inDir(name));
    if (g) {
      hypergraph = asGraph(g.value, name);
      rememberLoadedSha(hypergraph, g.sha);
    } else if (files.hypergraph) {
      throw new Error(`${spot.name}/${name} is named in the manifest but is not there.`);
    }
  }
  if (!hypergraph && manifest.shards && Object.keys(manifest.shards).length > 0) {
    const shards: CanonicalHypergraph[] = [];
    for (const rel of Object.keys(manifest.shards).sort()) {
      const s = await readJson(read, inDir(rel));
      if (!s) throw new Error(`shard ${rel} is listed in ${spot.name}/manifest.json but missing.`);
      shards.push(asGraph(s.value, rel));
    }
    hypergraph = mergeHypergraphShards(shards);
    if (isLibrary) {
      hypergraph.metadata = {
        ...(hypergraph.metadata ?? {}),
        title: `library graph of ${spot.parentName ?? slug}`,
        "i2t:library": manifest["i2t:library"],
      };
    }
  }
  if (!hypergraph && files.dyadic !== null) {
    const name = files.dyadic ?? `${slug}.normalized-dyadic.json`;
    const d = await readJson(read, inDir(name));
    if (d?.value && typeof d.value === "object") {
      hypergraph = dyadicToCanonical(d.value as Record<string, unknown>);
    }
  }
  hypergraph ??= { nodes: [], edges: [], incidences: [] };

  // The text, when the bundle holds it.
  let inlineText: string | null = null;
  if (bundleKind === "content-included" && files.text !== null) {
    const bytes = await read(inDir(files.text ?? `${slug}.md`));
    if (bytes) inlineText = decodeText(bytes);
  }

  // Projections kept in the bundle.
  const projectionsData: Record<string, unknown> = {};
  for (const [key, p] of Object.entries(manifest.projections ?? {})) {
    if (!p || typeof p.file !== "string") continue;
    const bytes = await read(inDir(p.file)).catch(() => null);
    if (!bytes) continue;
    if (/\.json$/i.test(p.file)) {
      const value = parseJson(bytes, p.file);
      if (value && typeof value === "object") rememberLoadedSha(value, await sha256Hex(bytes));
      projectionsData[key] = value;
    } else {
      projectionsData[key] = isTextFile(p.file) ? decodeText(bytes) : bytes;
    }
  }

  // Content beside the bundle is read from content.root (default ".."),
  // and a library's from the folder it sits in. Content in the bundle is
  // read from the bundle folder.
  const contentRoot =
    bundleKind === "content-included"
      ? spot.dir
      : joinPath(spot.dir, (manifest.content?.root as string | undefined) ?? "..");

  const title =
    (typeof manifest.title === "string" && manifest.title) ||
    (isLibrary ? `library graph of ${spot.parentName ?? slug}` : slug);

  const bundle: LoadedBundle = {
    id: slug,
    slug,
    title,
    bundleKind,
    manifest,
    hypergraph,
    inlineText,
    resolver: makeResolver(read, contentRoot),
    origin,
  };
  if (Object.keys(projectionsData).length > 0) bundle.projectionsData = projectionsData;
  return bundle;
}

/**
 * Load a bundle from a picked folder's files, keyed by their path from that
 * folder (`/`-separated). Each value reads its file only when called.
 * `readOutside`, when given, reads paths outside the map (a path that
 * leaves the picked folder starts with `../`); it is how a picked bundle
 * folder still reaches content beside it in the desktop app. A folder with no
 * bundle in it becomes a bundle of its own files and folders.
 */
export async function loadBundleFromFiles(
  entries: Map<string, () => Promise<Uint8Array>>,
  folderName: string,
  readOutside?: ReadAt,
): Promise<LoadedBundle> {
  const keys = new Set([...entries.keys()].map((k) => joinPath(k)));
  const byKey = new Map([...entries].map(([k, v]) => [joinPath(k), v]));
  const spot = findBundle(keys, folderName);
  const read: ReadAt = async (path) => {
    const p = joinPath(path);
    const fn = byKey.get(p);
    if (fn) return fn();
    return readOutside ? readOutside(p) : null;
  };
  // Not a bundle: the folder itself is what there is to see.
  if (!spot) return folderToBundle(keys, folderName, makeResolver(read, ""));
  return loadAt(read, spot, `folder:${folderName}`);
}

// ── Browser and desktop ─────────────────────────────────────────────

interface DirHandle {
  kind: "directory";
  name: string;
  values(): AsyncIterable<DirHandle | FileHandleLike>;
  getDirectoryHandle(name: string): Promise<DirHandle>;
  getFileHandle(name: string): Promise<FileHandleLike>;
}
interface FileHandleLike {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}

async function fileBytes(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

async function walkHandle(
  dir: DirHandle,
  prefix: string,
  out: Map<string, () => Promise<Uint8Array>>,
  plain = false,
): Promise<void> {
  for await (const h of dir.values()) {
    const path = prefix ? `${prefix}/${h.name}` : h.name;
    if (plain && (isHiddenPath(h.name) || out.size > FOLDER_FILE_LIMIT)) continue;
    if (h.kind === "file") out.set(path, async () => fileBytes(await h.getFile()));
    else await walkHandle(h, path, out, plain);
  }
}

function handleReader(root: DirHandle): ReadAt {
  return async (path) => {
    if (path.startsWith("../")) return null; // a browser folder cannot see its parent
    const segs = path.split("/");
    try {
      let dir = root;
      for (const seg of segs.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
      const fh = await dir.getFileHandle(segs[segs.length - 1]);
      return fileBytes(await fh.getFile());
    } catch {
      return null;
    }
  };
}

function isBundleDirName(name: string): boolean {
  return name.endsWith(SRC_BUNDLE) || name === TOPOTHINK;
}

/**
 * Lists only the bundle folder's own files: the picked folder when it is a
 * bundle, else its first .src-bundle (or .topothink) child. Content files
 * stay unlisted and are read on demand.
 */
async function bundleEntriesFromHandle(root: DirHandle) {
  const entries = new Map<string, () => Promise<Uint8Array>>();
  if (isBundleDirName(root.name)) {
    await walkHandle(root, "", entries);
    return entries;
  }
  const children: DirHandle[] = [];
  for await (const h of root.values()) {
    if (h.kind === "file" && h.name === "manifest.json") {
      await walkHandle(root, "", entries);
      return entries;
    }
    if (h.kind === "directory" && isBundleDirName(h.name)) children.push(h);
  }
  children.sort((a, b) => Number(a.name === TOPOTHINK) - Number(b.name === TOPOTHINK));
  if (children[0]) await walkHandle(children[0], children[0].name, entries);
  else await walkHandle(root, "", entries, true);
  return entries;
}

function pickWithInput(): Promise<{
  name: string;
  entries: Map<string, () => Promise<Uint8Array>>;
} | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.setAttribute("webkitdirectory", "");
    input.style.display = "none";
    const done = (v: Parameters<typeof resolve>[0]) => {
      input.remove();
      resolve(v);
    };
    input.addEventListener("cancel", () => done(null));
    input.addEventListener("change", () => {
      const list = Array.from(input.files ?? []);
      if (list.length === 0) return done(null);
      const entries = new Map<string, () => Promise<Uint8Array>>();
      let name = "";
      for (const f of list) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const segs = rel.split("/");
        name ||= segs[0];
        entries.set(segs.slice(1).join("/") || f.name, () => fileBytes(f));
      }
      done({ name, entries });
    });
    document.body.appendChild(input);
    input.click();
  });
}

async function openInTauri(): Promise<LoadedBundle | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const fs = await import("@tauri-apps/plugin-fs");
  const picked = await open({ directory: true, multiple: false });
  if (!picked || Array.isArray(picked)) return null;
  const rootPath = picked.replace(/[/\\]+$/, "");
  const folderName = rootPath.split(/[/\\]/).pop() ?? rootPath;

  const entries = new Map<string, () => Promise<Uint8Array>>();
  const walk = async (abs: string, rel: string, plain = false): Promise<void> => {
    for (const e of await fs.readDir(abs)) {
      if (plain && (isHiddenPath(e.name) || entries.size > FOLDER_FILE_LIMIT)) continue;
      const childAbs = `${abs}/${e.name}`;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory) await walk(childAbs, childRel, plain);
      else if (e.isFile) entries.set(childRel, () => fs.readFile(childAbs));
    }
  };
  if (isBundleDirName(folderName)) {
    await walk(rootPath, "");
  } else {
    const top = await fs.readDir(rootPath);
    if (top.some((e) => e.isFile && e.name === "manifest.json")) {
      await walk(rootPath, "");
    } else {
      const dirs = top
        .filter((e) => e.isDirectory && isBundleDirName(e.name))
        .map((e) => e.name)
        .sort((a, b) => Number(a === TOPOTHINK) - Number(b === TOPOTHINK));
      if (dirs[0]) await walk(`${rootPath}/${dirs[0]}`, dirs[0]);
      else await walk(rootPath, "", true);
    }
  }
  const readOutside: ReadAt = async (path) => {
    try {
      return await fs.readFile(`${rootPath}/${path}`);
    } catch {
      return null;
    }
  };
  return loadBundleFromFiles(entries, folderName, readOutside);
}

/**
 * Ask for a folder and load it: a .src-bundle, a .topothink, a folder holding
 * one, or any other folder, which is shown as what it contains. Returns null when the person cancels. In a browser, a picked
 * bundle folder cannot reach content beside it; picking the folder that
 * holds the bundle can.
 */
export async function openBundleDirectory(): Promise<LoadedBundle | null> {
  const { inTauri } = await import("../utils/file-io.ts");
  if (inTauri()) return openInTauri();

  const picker = (globalThis as { showDirectoryPicker?: () => Promise<DirHandle> })
    .showDirectoryPicker;
  if (typeof picker === "function") {
    let root: DirHandle;
    try {
      root = await picker.call(globalThis);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return null;
      throw err;
    }
    const entries = await bundleEntriesFromHandle(root);
    return loadBundleFromFiles(entries, root.name, handleReader(root));
  }

  const picked = await pickWithInput();
  if (!picked) return null;
  return loadBundleFromFiles(picked.entries, picked.name);
}

/**
 * Load a bundle served over HTTP, from the URL of its manifest.json. Files
 * are fetched beside the manifest; content files only when asked.
 */
export async function openBundleFromUrl(manifestUrl: string): Promise<LoadedBundle> {
  const base = new URL(manifestUrl, globalThis.location?.href ?? "http://localhost/");
  const dirUrl = new URL("./", base);
  const dirName = decodeURIComponent(dirUrl.pathname.replace(/\/+$/, "").split("/").pop() ?? "");
  const read: ReadAt = async (path) => {
    const url = path === "manifest.json" ? base : new URL(path, dirUrl);
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      return new Uint8Array(await res.arrayBuffer());
    } catch {
      return null;
    }
  };
  // Paths from the bundle folder; "../" reaches the folder it sits in.
  const spot: BundleSpot = { dir: "", name: dirName || "bundle" };
  return loadAt(read, spot, base.href);
}

export interface BundleEnvelope {
  manifest: BundleManifest;
  hypergraph: CanonicalHypergraph;
  text: string | null;
  projections: Record<string, unknown>;
}

/** Build the portable `.src-bundle.json` envelope object for `bundle`. */
export function buildBundleEnvelope(bundle: LoadedBundle): BundleEnvelope {
  const manifest =
    typeof bundle.manifest.slug === "string" && bundle.manifest.slug.trim() !== ""
      ? bundle.manifest
      : { ...bundle.manifest, slug: bundle.slug };
  return {
    manifest,
    hypergraph: bundle.hypergraph,
    text: typeof bundle.inlineText === "string" ? bundle.inlineText : null,
    projections: bundle.projectionsData ?? {},
  };
}

/**
 * Hand the bundle to the person as one file. For now this is a JSON
 * envelope `{ manifest, hypergraph, text, projections }` named
 * `<slug>.src-bundle.json`, not a folder: a browser cannot write a folder,
 * and the desktop app's folder export is still to be built.
 */
export async function exportBundleDownload(bundle: LoadedBundle): Promise<void> {
  const { saveTextFile } = await import("../utils/file-io.ts");
  const envelope = buildBundleEnvelope(bundle);
  await saveTextFile(serializeJson(envelope), `${bundle.slug}.src-bundle.json`, [
    { name: "src-bundle envelope", extensions: ["json"] },
  ]);
}
