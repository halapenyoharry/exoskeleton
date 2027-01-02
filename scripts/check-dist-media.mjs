import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const BLOCKED_MEDIA_EXTENSIONS = new Set([
  ".wav",
  ".mp3",
  ".m4a",
  ".aac",
  ".ogg",
  ".opus",
  ".flac",
  ".aiff",
  ".aif",
  ".wma",
  ".mid",
  ".midi",
  ".mp4",
  ".m4v",
  ".mov",
  ".webm",
  ".mkv",
  ".avi",
  ".ogv",
  ".3gp",
  ".pdf",
  ".epub",
  ".mobi",
  ".azw",
  ".azw3",
  ".m4b",
  ".cbz",
  ".cbr",
]);

// Explicit allowlist: only rmix-BAE's 4 demo audio loops emitted with Vite's 8-char hash.
export const ALLOWED_DIST_MEDIA_PATTERNS = [
  /^assets\/(bass|drums|kick|snare)-[A-Za-z0-9_-]{8}\.wav$/i,
];

function normalizeRelPath(relPath) {
  return String(relPath)
    .replaceAll("\\", "/")
    .replace(/^(\.\/)+/, "");
}

function getBlockedExtension(normalizedPath) {
  const baseName = path.posix.basename(normalizedPath);
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx < 0) return "";
  const ext = baseName.slice(dotIdx).toLowerCase();
  return BLOCKED_MEDIA_EXTENSIONS.has(ext) ? ext : "";
}

export function isDisallowedDistFile(relPath) {
  const normalized = normalizeRelPath(relPath);
  if (!getBlockedExtension(normalized)) {
    return false;
  }
  return !ALLOWED_DIST_MEDIA_PATTERNS.some((pattern) => pattern.test(normalized));
}

function collectFiles(rootDir, currentDir, visitedRealDirs, outFiles) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, fullPath, visitedRealDirs, outFiles);
      continue;
    }
    if (entry.isFile()) {
      outFiles.push(path.relative(rootDir, fullPath));
      continue;
    }
    if (entry.isSymbolicLink()) {
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          const real = fs.realpathSync(fullPath);
          if (!visitedRealDirs.has(real)) {
            visitedRealDirs.add(real);
            collectFiles(rootDir, fullPath, visitedRealDirs, outFiles);
          }
        } else if (stat.isFile()) {
          outFiles.push(path.relative(rootDir, fullPath));
        }
      } catch {
        // Still record broken symlinks so blocked media names are never silently skipped
        outFiles.push(path.relative(rootDir, fullPath));
      }
    }
  }
}

export function checkDistMedia(distDir) {
  const resolvedDir = path.resolve(distDir);
  let stat;
  try {
    stat = fs.statSync(resolvedDir);
  } catch {
    return {
      ok: false,
      violations: [`missing dist directory: ${resolvedDir}`],
      allowed: [],
    };
  }

  if (!stat.isDirectory()) {
    return {
      ok: false,
      violations: [`dist path is not a directory: ${resolvedDir}`],
      allowed: [],
    };
  }

  const visitedRealDirs = new Set([fs.realpathSync(resolvedDir)]);
  const relFiles = [];
  collectFiles(resolvedDir, resolvedDir, visitedRealDirs, relFiles);

  if (relFiles.length === 0) {
    return {
      ok: false,
      violations: [`dist directory is empty: ${resolvedDir}`],
      allowed: [],
    };
  }

  const violations = [];
  const allowed = [];

  for (const rel of relFiles) {
    const normalized = normalizeRelPath(rel);
    if (!getBlockedExtension(normalized)) {
      continue;
    }
    if (isDisallowedDistFile(normalized)) {
      violations.push(normalized);
    } else {
      allowed.push(normalized);
    }
  }

  violations.sort((a, b) => a.localeCompare(b));
  allowed.sort((a, b) => a.localeCompare(b));

  return {
    ok: violations.length === 0,
    violations,
    allowed,
  };
}

function isExecutedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return (
      import.meta.url === pathToFileURL(path.resolve(entry)).href ||
      import.meta.url === pathToFileURL(fs.realpathSync(entry)).href
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  const targetDir = path.resolve(process.cwd(), process.argv[2] ?? "dist");
  const result = checkDistMedia(targetDir);
  if (!result.ok) {
    console.error(
      `dist media check failed (${result.violations.length} violation${result.violations.length === 1 ? "" : "s"}):`,
    );
    for (const violation of result.violations) {
      console.error(`  - ${violation}`);
    }
    process.exit(1);
  }

  console.log(
    `dist media check passed (${result.allowed.length} allowlisted media file${result.allowed.length === 1 ? "" : "s"}):`,
  );
  for (const file of result.allowed) {
    console.log(`  - ${file}`);
  }
  process.exit(0);
}
