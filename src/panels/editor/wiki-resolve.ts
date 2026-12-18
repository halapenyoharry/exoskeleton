// Resolving an Obsidian-style `[[wiki link]]` target to an open editor panel,
// a file in the current file's folder, or a document/node in a loaded bundle
// on the canonical bundle bus.
//
// Read-only by rule: resolution never creates, touches or writes any file,
// panel or bundle. When nothing matches, it returns null.

import { listBundles } from "../../bundle/bundle-bus.ts";
import { resolveNodeText, type ResolvedNodeText } from "../../bundle/fulltext.ts";
import { bundleFileName } from "../../bundle/stamp.ts";
import type { LoadedBundle } from "../../bundle/types.ts";
import {
  fileNameFor,
  fileSignature,
  inTauri,
  readTextFileAt,
  type ReadOptions,
} from "../../utils/file-io.ts";

export interface OpenEditorSummary {
  panelId: string;
  filePath?: string | null;
}

export interface WikiResolveDeps {
  inTauri: () => boolean;
  fileSignature: (path: string) => Promise<string | null>;
  readTextFileAt: (path: string, options?: ReadOptions) => Promise<string>;
  listBundles: () => LoadedBundle[];
  resolveNodeText: (bundle: LoadedBundle, nodeId: string) => Promise<ResolvedNodeText>;
  openEditors?: readonly OpenEditorSummary[];
}

export type WikiResolution =
  | { kind: "same-file" }
  | { kind: "existing-panel"; panelId: string; path: string }
  | { kind: "file"; path: string; text: string };

const KNOWN_TEXT_EXT_RE = /\.(md|markdown|txt)$/i;

export function defaultWikiResolveDeps(
  openEditors: readonly OpenEditorSummary[] = [],
): WikiResolveDeps {
  return {
    inTauri,
    fileSignature,
    readTextFileAt,
    listBundles,
    resolveNodeText,
    openEditors,
  };
}

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/");
}

/** Directory part of a path (`"/a/b/c.md"` -> `"/a/b"`, `"docs/a.md"` -> `"docs"`), or null. */
export function dirOfPath(filePath: string | null | undefined): string | null {
  if (!filePath) return null;
  const norm = normalizeSlashes(filePath).replace(/\/+$/, "");
  const idx = norm.lastIndexOf("/");
  if (idx === -1) return null;
  return idx === 0 ? "/" : norm.slice(0, idx);
}

function baseName(p: string): string {
  const norm = normalizeSlashes(p).replace(/\/+$/, "");
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1);
}

function stripTextExt(name: string): string {
  return name.replace(KNOWN_TEXT_EXT_RE, "");
}

/** Join `dir` and `rel`, resolving `.` and `..` cleanly. Returns null if a relative
 *  path escapes above a relative root. */
export function joinNormalizedPath(dir: string | null, rel: string): string | null {
  const raw = dir ? (dir === "/" ? `/${rel}` : `${dir}/${rel}`) : rel;
  const norm = normalizeSlashes(raw);
  const absolute = norm.startsWith("/");
  const parts = norm.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) {
        if (!absolute) return null;
      } else {
        stack.pop();
      }
    } else {
      stack.push(part);
    }
  }
  return absolute ? `/${stack.join("/")}` : stack.join("/");
}

/** Candidate relative file paths for a wiki-link target, in priority order. */
export function wikiCandidateNames(rawTarget: string): string[] {
  const clean = normalizeSlashes(rawTarget)
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/^\/+|\/+$/g, "");
  if (clean === "") return [];

  const out: string[] = [];
  const push = (v: string) => {
    if (v !== "" && !out.includes(v)) out.push(v);
  };

  if (KNOWN_TEXT_EXT_RE.test(clean)) {
    push(clean);
  } else {
    push(`${clean}.md`);
    push(`${clean}.markdown`);
    push(`${clean}.txt`);
    push(clean);
    if (/\s/.test(clean)) {
      const dashed = clean.replace(/\s+/g, "-");
      push(`${dashed}.md`);
      push(`${dashed.toLowerCase()}.md`);
    }
  }
  return out;
}

function matchesTargetStem(candidatePath: string, rawTarget: string): boolean {
  const cleanTarget = normalizeSlashes(rawTarget)
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/^\/+|\/+$/g, "");
  if (cleanTarget === "") return false;
  const targetLower = cleanTarget.toLowerCase();
  const targetStemLower = stripTextExt(baseName(cleanTarget)).toLowerCase();
  const targetDashed = targetStemLower.replace(/\s+/g, "-");

  const normCand = normalizeSlashes(candidatePath).replace(/^\.\/+/, "");
  const candLower = normCand.toLowerCase();
  const candStem = stripTextExt(normCand).toLowerCase();
  const candBase = baseName(normCand).toLowerCase();
  const candBaseStem = stripTextExt(candBase).toLowerCase();

  if (candLower === targetLower || candStem === targetLower) return true;
  if (!cleanTarget.includes("/")) {
    return (
      candBase === targetLower || candBaseStem === targetStemLower || candBaseStem === targetDashed
    );
  }
  return false;
}

function findMatchingOpenPanel(
  openEditors: readonly OpenEditorSummary[],
  exactPaths: readonly string[],
  fallbackStemTarget?: string,
): { panelId: string; path: string } | null {
  const exactLower = new Set(exactPaths.map((p) => normalizeSlashes(p).toLowerCase()));
  for (const ed of openEditors) {
    if (!ed.filePath) continue;
    if (exactLower.has(normalizeSlashes(ed.filePath).toLowerCase())) {
      return { panelId: ed.panelId, path: ed.filePath };
    }
  }
  if (fallbackStemTarget) {
    for (const ed of openEditors) {
      if (!ed.filePath) continue;
      if (matchesTargetStem(ed.filePath, fallbackStemTarget)) {
        return { panelId: ed.panelId, path: ed.filePath };
      }
    }
  }
  return null;
}

function bundleTouchesPath(
  bundle: LoadedBundle,
  currentFilePath: string | null | undefined,
): boolean {
  if (!currentFilePath) return false;
  const norm = normalizeSlashes(currentFilePath).toLowerCase();
  const curDir = dirOfPath(currentFilePath)?.toLowerCase();
  if (bundle.origin && norm.startsWith(normalizeSlashes(bundle.origin).toLowerCase())) return true;
  const textFile = bundleFileName(bundle, "text");
  if (textFile && norm.endsWith(textFile.toLowerCase())) return true;
  if (
    (bundle.manifest.documents ?? []).some((d) => {
      const df = normalizeSlashes(d.file).toLowerCase();
      return (
        df === norm || (curDir !== null && curDir !== undefined && df.startsWith(`${curDir}/`))
      );
    })
  ) {
    return true;
  }
  return bundle.hypergraph.nodes.some((n) => {
    const p = n.attrs?.["i2t:path"] ?? n.attrs?.source_file;
    if (typeof p !== "string") return false;
    const np = normalizeSlashes(p).toLowerCase();
    return np === norm || (curDir !== null && curDir !== undefined && np.startsWith(`${curDir}/`));
  });
}

async function tryBundleInFolder(
  bundle: LoadedBundle,
  folder: string,
  candidates: readonly string[],
  rawTarget: string,
  deps: WikiResolveDeps,
): Promise<WikiResolution | null> {
  const openEditors = deps.openEditors ?? [];
  if (bundle.resolver) {
    for (const cand of candidates) {
      const rel = joinNormalizedPath(folder, cand);
      if (!rel || rel.startsWith("/")) continue;
      try {
        const text = await bundle.resolver.readText(rel);
        if (typeof text === "string") {
          const open = findMatchingOpenPanel(openEditors, [rel]);
          if (open) return { kind: "existing-panel", panelId: open.panelId, path: open.path };
          return { kind: "file", path: rel, text };
        }
      } catch {
        // Unreadable or absent in resolver; continue checking candidates.
      }
    }
  }

  for (const node of bundle.hypergraph.nodes) {
    const nodePath = node.attrs?.["i2t:path"] ?? node.attrs?.source_file;
    if (typeof nodePath !== "string") continue;
    if (dirOfPath(nodePath)?.toLowerCase() !== folder.toLowerCase()) continue;
    if (!matchesTargetStem(baseName(nodePath), rawTarget)) continue;
    const resolved = await deps.resolveNodeText(bundle, node.id);
    if (resolved.content !== null) {
      const path = resolved.path ?? nodePath;
      const open = findMatchingOpenPanel(openEditors, [path]);
      if (open) return { kind: "existing-panel", panelId: open.panelId, path: open.path };
      return { kind: "file", path, text: resolved.content };
    }
  }

  return null;
}

async function tryBundleAnywhere(
  bundle: LoadedBundle,
  candidates: readonly string[],
  rawTarget: string,
  deps: WikiResolveDeps,
): Promise<WikiResolution | null> {
  const openEditors = deps.openEditors ?? [];

  // 1. Bundle's primary inline text file.
  const textName = bundleFileName(bundle, "text");
  if (
    typeof bundle.inlineText === "string" &&
    ((textName && matchesTargetStem(textName, rawTarget)) ||
      matchesTargetStem(bundle.slug, rawTarget) ||
      (bundle.title && matchesTargetStem(bundle.title, rawTarget)))
  ) {
    const path = textName ?? `${bundle.slug}.md`;
    const open = findMatchingOpenPanel(openEditors, [path]);
    if (open) return { kind: "existing-panel", panelId: open.panelId, path: open.path };
    return { kind: "file", path, text: bundle.inlineText };
  }

  // 2. Resolver relative paths and manifest.documents entries.
  if (bundle.resolver) {
    for (const cand of candidates) {
      const rel = joinNormalizedPath(null, cand);
      if (!rel || rel.startsWith("/")) continue;
      try {
        const text = await bundle.resolver.readText(rel);
        if (typeof text === "string") {
          const open = findMatchingOpenPanel(openEditors, [rel]);
          if (open) return { kind: "existing-panel", panelId: open.panelId, path: open.path };
          return { kind: "file", path: rel, text };
        }
      } catch {
        // Ignore missing resolver entries.
      }
    }

    for (const docEntry of bundle.manifest.documents ?? []) {
      if (!matchesTargetStem(docEntry.file, rawTarget)) continue;
      try {
        const text = await bundle.resolver.readText(docEntry.file);
        if (typeof text === "string") {
          const open = findMatchingOpenPanel(openEditors, [docEntry.file]);
          if (open) return { kind: "existing-panel", panelId: open.panelId, path: open.path };
          return { kind: "file", path: docEntry.file, text };
        }
      } catch {
        // Ignore failed document reads.
      }
    }
  }

  // 3. Hypergraph nodes (matching path/source_file first, then id/label).
  const pathMatched = bundle.hypergraph.nodes.filter((n) => {
    const p = n.attrs?.["i2t:path"] ?? n.attrs?.source_file;
    return typeof p === "string" && matchesTargetStem(p, rawTarget);
  });
  const labelMatched = bundle.hypergraph.nodes.filter((n) => {
    if (pathMatched.includes(n)) return false;
    if (matchesTargetStem(n.id, rawTarget)) return true;
    const label = n.attrs?.label;
    return typeof label === "string" && matchesTargetStem(label, rawTarget);
  });

  for (const node of [...pathMatched, ...labelMatched]) {
    const resolved = await deps.resolveNodeText(bundle, node.id);
    if (resolved.content !== null) {
      const path = resolved.path ?? fileNameFor(resolved.title || rawTarget, "md");
      const open = findMatchingOpenPanel(openEditors, [path]);
      if (open) return { kind: "existing-panel", panelId: open.panelId, path: open.path };
      return { kind: "file", path, text: resolved.content };
    }
  }

  return null;
}

/**
 * Resolve `rawTarget` against:
 *  1. Same-file (`""` when a `[[#heading]]` link was clicked).
 *  2. The folder of `currentFilePath` FIRST (open editor tabs in that folder,
 *     on-disk sibling files in Tauri, and bundle files in that folder).
 *  3. Other open editor tabs and loaded bundles on the canonical bundle bus.
 * Returns `null` and creates nothing when no matching file exists.
 */
export async function resolveWikiLink(
  rawTarget: string,
  currentFilePath: string | null | undefined,
  deps: WikiResolveDeps = defaultWikiResolveDeps(),
): Promise<WikiResolution | null> {
  const trimmed = rawTarget.trim();
  if (trimmed === "") return { kind: "same-file" };

  const candidates = wikiCandidateNames(trimmed);
  if (candidates.length === 0) return null;

  const openEditors = deps.openEditors ?? [];
  const currentDir = dirOfPath(currentFilePath);
  const allBundles = deps.listBundles();
  const orderedBundles = [
    ...allBundles.filter((b) => bundleTouchesPath(b, currentFilePath)),
    ...allBundles.filter((b) => !bundleTouchesPath(b, currentFilePath)),
  ];

  // Step 1: Folder of the currently open file FIRST.
  if (currentDir !== null) {
    const dirCandidates = candidates
      .map((c) => joinNormalizedPath(currentDir, c))
      .filter((p): p is string => p !== null);

    const openInSameFolder = findMatchingOpenPanel(openEditors, dirCandidates);
    if (openInSameFolder) {
      return {
        kind: "existing-panel",
        panelId: openInSameFolder.panelId,
        path: openInSameFolder.path,
      };
    }

    if (deps.inTauri() && currentDir.startsWith("/")) {
      for (const fullPath of dirCandidates) {
        const sig = await deps.fileSignature(fullPath);
        if (sig === null) continue;
        try {
          const text = await deps.readTextFileAt(fullPath, { exact: true });
          return { kind: "file", path: fullPath, text };
        } catch {
          // Unreadable candidate; keep trying remaining candidates.
        }
      }
    }

    if (!currentDir.startsWith("/")) {
      for (const bundle of orderedBundles) {
        const hit = await tryBundleInFolder(bundle, currentDir, candidates, trimmed, deps);
        if (hit) return hit;
      }
    } else if (
      orderedBundles.length > 0 &&
      bundleTouchesPath(orderedBundles[0], currentFilePath) &&
      orderedBundles[0].origin
    ) {
      const origin = normalizeSlashes(orderedBundles[0].origin).replace(/\/+$/, "");
      if (currentDir.toLowerCase().startsWith(origin.toLowerCase())) {
        const relDir = currentDir.slice(origin.length).replace(/^\/+/, "");
        if (relDir !== "") {
          const hit = await tryBundleInFolder(orderedBundles[0], relDir, candidates, trimmed, deps);
          if (hit) return hit;
        }
      }
    }
  }

  // Step 2: Any open editor panel in the workspace whose filename matches.
  const openAnywhere = findMatchingOpenPanel(openEditors, candidates, trimmed);
  if (openAnywhere) {
    return { kind: "existing-panel", panelId: openAnywhere.panelId, path: openAnywhere.path };
  }

  // Step 3: Loaded bundles on the canonical bundle bus.
  for (const bundle of orderedBundles) {
    const hit = await tryBundleAnywhere(bundle, candidates, trimmed, deps);
    if (hit) return hit;
  }

  return null;
}

function cleanHeadingLabel(raw: string): string {
  return raw
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/[*_~`]+/g, "")
    .trim();
}

function headingSlug(raw: string): string {
  return cleanHeadingLabel(raw)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/**
 * Find the 1-based line number of a Markdown heading matching `heading`
 * (ATX `# Heading` or Setext `===` / `---`), skipping YAML frontmatter and
 * fenced code blocks. Returns null when not found.
 */
export function findHeadingLine(docText: string, heading: string): number | null {
  const wantedClean = cleanHeadingLabel(heading).toLowerCase();
  const wantedSlug = headingSlug(heading);
  if (wantedClean === "" && wantedSlug === "") return null;

  const rawLines = docText.split(/\r\n|\n|\r/);
  let i = 0;

  // Skip YAML frontmatter at line 1 if closed.
  const firstTrimmed = (rawLines[0] ?? "").replace(/^\uFEFF/, "").trimEnd();
  if (firstTrimmed === "---") {
    for (let j = 1; j < rawLines.length; j++) {
      const t = rawLines[j].trimEnd();
      if (t === "---" || t === "...") {
        i = j + 1;
        break;
      }
    }
  }

  let fence: string | null = null;
  for (; i < rawLines.length; i++) {
    const line = rawLines[i];
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const token = fenceMatch[1];
      if (!fence) {
        fence = token;
        continue;
      }
      if (token[0] === fence[0] && token.length >= fence.length) {
        fence = null;
        continue;
      }
    }
    if (fence) continue;

    const atx = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line);
    if (atx) {
      const clean = cleanHeadingLabel(atx[1]).toLowerCase();
      if (clean === wantedClean || (wantedSlug !== "" && headingSlug(atx[1]) === wantedSlug)) {
        return i + 1;
      }
      continue;
    }

    if (
      i + 1 < rawLines.length &&
      line.trim() !== "" &&
      /^ {0,3}(?:=+|-+)[ \t]*$/.test(rawLines[i + 1])
    ) {
      const clean = cleanHeadingLabel(line).toLowerCase();
      if (clean === wantedClean || (wantedSlug !== "" && headingSlug(line) === wantedSlug)) {
        return i + 1;
      }
    }
  }

  return null;
}
