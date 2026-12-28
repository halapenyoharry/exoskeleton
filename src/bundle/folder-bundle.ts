// Any folder as a bundle: each folder contains what is in it. Only names and
// paths are read here; a file's content is read through the resolver when a
// view asks for it. Where the listing comes from (this computer, a server, a
// drive that needs signing in to) is the caller's business.

import { slugFromName } from "./from-json.ts";
import type {
  CanonicalEdge,
  CanonicalIncidence,
  CanonicalNode,
  ContentResolver,
  LoadedBundle,
} from "./types.ts";

/** Above this many files a folder is refused rather than half shown. */
export const FOLDER_FILE_LIMIT = 5000;

const FORMATS: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  md: "text/markdown",
  txt: "text/plain",
  json: "application/json",
  csv: "text/csv",
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  py: "text/x-python",
  pdf: "application/pdf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
};

/** Not part of what a person means by the folder. */
export function isHiddenPath(path: string): boolean {
  return path.split("/").some((s) => s.startsWith(".") || s === "node_modules");
}

export function folderToBundle(
  paths: Iterable<string>,
  folderName: string,
  resolver: ContentResolver,
): LoadedBundle {
  const files = [...paths].filter((p) => p !== "" && !isHiddenPath(p)).sort(byName);
  if (files.length === 0) throw new Error(`${folderName} has no files in it.`);
  if (files.length > FOLDER_FILE_LIMIT) {
    throw new Error(
      `${folderName} has ${files.length.toLocaleString()} files; this opens up to ${FOLDER_FILE_LIMIT.toLocaleString()}. Open a folder inside it.`,
    );
  }
  const nodes: CanonicalNode[] = [];
  const members = new Map<string, string[]>();
  const folder = (path: string): string => {
    const id = `folder:${path}`;
    if (members.has(id)) return id;
    members.set(id, []);
    const cut = path.lastIndexOf("/");
    nodes.push({
      id,
      attrs: {
        label: path === "" ? folderName : path.slice(cut + 1),
        "i2t:kind": "folder",
        ...(path === "" ? {} : { "i2t:path": path }),
      },
    });
    if (path !== "") members.get(folder(path.slice(0, Math.max(0, cut))))?.push(id);
    return id;
  };
  folder("");
  for (const path of files) {
    const cut = path.lastIndexOf("/");
    const name = path.slice(cut + 1);
    const format = FORMATS[/\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? ""];
    const id = `file:${path}`;
    nodes.push({
      id,
      attrs: {
        label: name,
        "i2t:kind": "file",
        "i2t:path": path,
        ...(format ? { "schema:encodingFormat": format } : {}),
      },
    });
    members.get(folder(path.slice(0, Math.max(0, cut))))?.push(id);
  }
  const edges: CanonicalEdge[] = [];
  const incidences: CanonicalIncidence[] = [];
  for (const [id, held] of members) {
    const edge = `contains/${id}`;
    edges.push({
      id: edge,
      attrs: { "i2t:edge_category": "containment", "i2t:predicate": "contains" },
    });
    incidences.push({ edge, node: id, role: "container" });
    for (const m of held) incidences.push({ edge, node: m, role: "contained" });
  }
  const slug = slugFromName(folderName) || "folder";
  return {
    id: slug,
    slug,
    title: folderName,
    bundleKind: "structure-only",
    manifest: { slug, title: folderName, kind: "folder", content: { held: "beside the bundle" } },
    hypergraph: { metadata: { title: folderName }, nodes, edges, incidences },
    resolver,
    origin: `folder:${folderName}`,
  };
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}
