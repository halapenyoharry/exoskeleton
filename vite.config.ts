import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

/** Hosts the Ollama relay may forward to: loopback, private LAN, Tailscale. */
function isLocalNetworkTarget(target: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const h = url.hostname;
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".ts.net")) return true;
  const ip = h.split(".").map(Number);
  if (ip.length !== 4 || ip.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = ip;
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 100 && b >= 64 && b <= 127) // Tailscale / CGNAT
  );
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// Dev-server relay for Ollama. Ollama answers CORS only for its allowed
// origins (localhost, tauri://, app://), so a page opened from another
// machine at http://<ip>:3805 gets a 403 calling it directly. The page
// calls /__ollama/<api path> with the Ollama base URL in the
// x-exo-ollama-target header; this forwards the request without the Origin
// header and streams the response back. Targets are limited to loopback,
// private-LAN, and Tailscale addresses.
function ollamaRelay(): Plugin {
  return {
    name: "exo-ollama-relay",
    configureServer(server) {
      server.middlewares.use("/__ollama", async (req, res) => {
        const target = String(req.headers["x-exo-ollama-target"] ?? "").replace(/\/+$/, "");
        if (!isLocalNetworkTarget(target)) {
          res.statusCode = 400;
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({ error: `Ollama relay: "${target}" is not a local-network address` }),
          );
          return;
        }
        const controller = new AbortController();
        res.on("close", () => controller.abort()); // browser cancelled
        try {
          const body =
            req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
          const upstream = await fetch(`${target}${req.url ?? "/"}`, {
            method: req.method,
            headers: { "content-type": "application/json" },
            body,
            signal: controller.signal,
          });
          res.statusCode = upstream.status;
          res.setHeader("content-type", upstream.headers.get("content-type") ?? "application/json");
          if (!upstream.body) {
            res.end();
            return;
          }
          const reader = upstream.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
          res.end();
        } catch (err) {
          if (controller.signal.aborted) return;
          if (!res.headersSent) {
            res.statusCode = 502;
            res.setHeader("content-type", "application/json");
          }
          res.end(
            JSON.stringify({
              error: `Ollama relay could not reach ${target}: ${err instanceof Error ? err.message : String(err)}`,
            }),
          );
        }
      });
    },
  };
}

// Dev-server relay for wheelz (spoken-ipod / audiobook server on :2002).
// Exposes /__wheelz/__status (always HTTP 200 JSON { online: boolean } so
// mount-time probing when :2002 is offline never produces a 502 console
// error in Chromium) and proxies /__wheelz/* to EXO_WHEELZ_URL (default
// http://127.0.0.1:2002), forwarding Range and streaming media/JSON cleanly.
const DEFAULT_WHEELZ_URL = "http://127.0.0.1:2002";

function wheelzRelay(): Plugin {
  return {
    name: "exo-wheelz-relay",
    configureServer(server) {
      server.middlewares.use("/__wheelz", async (req, res) => {
        const target = (process.env.EXO_WHEELZ_URL?.trim() || DEFAULT_WHEELZ_URL).replace(
          /\/+$/,
          "",
        );
        const rawUrl = req.url ?? "/";
        const pathname = rawUrl.split("?")[0] || "/";

        if (!isLocalNetworkTarget(target)) {
          if (pathname === "/__status") {
            res.statusCode = 200;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ online: false, error: "target not on local network" }));
            return;
          }
          res.statusCode = 400;
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({ error: `wheelz relay: "${target}" is not a local-network address` }),
          );
          return;
        }

        if (pathname === "/__status" && (req.method === "GET" || req.method === "HEAD")) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 1500);
          res.on("close", () => controller.abort());
          try {
            const health = await fetch(`${target}/api/health`, {
              method: "GET",
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (!health.ok) {
              res.statusCode = 200;
              res.setHeader("content-type", "application/json");
              res.end(JSON.stringify({ online: false, target }));
              return;
            }
            let bookCount: number | undefined;
            try {
              const data = (await health.json()) as { bookCount?: unknown };
              if (typeof data.bookCount === "number") bookCount = data.bookCount;
            } catch {
              /* ignore non-JSON health body */
            }
            res.statusCode = 200;
            res.setHeader("content-type", "application/json");
            if (req.method === "HEAD") {
              res.end();
              return;
            }
            res.end(
              JSON.stringify({
                online: true,
                target,
                ...(bookCount !== undefined ? { bookCount } : {}),
              }),
            );
            return;
          } catch {
            clearTimeout(timer);
            if (res.writableEnded) return;
            res.statusCode = 200;
            res.setHeader("content-type", "application/json");
            if (req.method === "HEAD") {
              res.end();
              return;
            }
            res.end(JSON.stringify({ online: false, target }));
            return;
          }
        }

        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.end();
          return;
        }

        const controller = new AbortController();
        res.on("close", () => controller.abort());
        try {
          const body =
            req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
          const forwardHeaders: Record<string, string> = {};
          for (const h of [
            "range",
            "content-type",
            "accept",
            "x-wheelz",
            "x-filename",
            "x-rights",
            "x-voice",
          ]) {
            const v = req.headers[h];
            if (typeof v === "string" && v) forwardHeaders[h] = v;
          }
          const upstream = await fetch(`${target}${rawUrl}`, {
            method: req.method,
            headers: forwardHeaders,
            body,
            signal: controller.signal,
          });
          res.statusCode = upstream.status;
          for (const h of [
            "content-type",
            "content-length",
            "content-range",
            "accept-ranges",
            "cache-control",
            "etag",
            "last-modified",
          ]) {
            const v = upstream.headers.get(h);
            if (v) res.setHeader(h, v);
          }
          if (req.method === "HEAD" || !upstream.body) {
            res.end();
            return;
          }
          const reader = upstream.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
          res.end();
        } catch (err) {
          if (controller.signal.aborted) return;
          if (!res.headersSent) {
            res.statusCode = 502;
            res.setHeader("content-type", "application/json");
          }
          res.end(
            JSON.stringify({
              error: `wheelz relay could not reach ${target}: ${err instanceof Error ? err.message : String(err)}`,
            }),
          );
        }
      });
    },
  };
}

// Dev-server bridge for sibling src-bundles (such as information2topology's
// data/pipeline.src-bundle) so Exoskeleton keeps zero copy of their files or
// step order and always reads the live bundle onto the canonical bundle bus.
function resolveLocalBundleRoots(projectRoot: string): string[] {
  const candidates: string[] = [];
  const envRoots = process.env.EXO_LOCAL_BUNDLES_ROOT;
  if (envRoots) {
    for (const part of envRoots.split(path.delimiter)) {
      const trimmed = part.trim();
      if (trimmed) candidates.push(path.resolve(projectRoot, trimmed));
    }
  }
  candidates.push(path.resolve(projectRoot, "../information2topology/data"));

  // When running inside a linked git worktree, `.git` is a file pointing into
  // `<mainRepo>/.git/worktrees/<name>`; include `<mainRepo>/../information2topology/data`.
  try {
    const dotGit = path.join(projectRoot, ".git");
    if (fs.existsSync(dotGit) && fs.statSync(dotGit).isFile()) {
      const text = fs.readFileSync(dotGit, "utf8").trim();
      const m = /^gitdir:\s*(.+)$/m.exec(text);
      if (m) {
        const gitDir = path.resolve(projectRoot, m[1].trim());
        const mainRepoRoot = path.resolve(gitDir, "../../..");
        candidates.push(path.resolve(mainRepoRoot, "../information2topology/data"));
      }
    }
  } catch {
    // Ignore git worktree discovery errors.
  }

  const seen = new Set<string>();
  const existing: string[] = [];
  for (const dir of candidates) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        existing.push(dir);
      }
    } catch {
      // Ignore unreadable directories.
    }
  }
  return existing;
}

function contentTypeForBundleFile(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".md")) return "text/markdown; charset=utf-8";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".txt") || lower.endsWith(".py")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

function localBundlesRelay(): Plugin {
  return {
    name: "exo-local-bundles-relay",
    configureServer(server) {
      server.middlewares.use("/__bundles", (req, res) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.statusCode = 405;
          res.end();
          return;
        }
        const roots = resolveLocalBundleRoots(server.config.root);
        const rawPath = (req.url ?? "/").split("?")[0] || "/";
        const cleanPath = decodeURIComponent(rawPath).replace(/^\/+/, "");

        if (cleanPath === "" || cleanPath === "catalog.json") {
          const catalog: { slug: string; dir: string; title: string; manifestUrl: string }[] = [];
          const seenDirs = new Set<string>();
          for (const root of roots) {
            let entries: fs.Dirent[] = [];
            try {
              entries = fs.readdirSync(root, { withFileTypes: true });
            } catch {
              continue;
            }
            for (const entry of entries) {
              if (!entry.isDirectory() || !entry.name.endsWith(".src-bundle")) continue;
              if (seenDirs.has(entry.name)) continue;
              const manifestPath = path.join(root, entry.name, "manifest.json");
              if (!fs.existsSync(manifestPath)) continue;
              try {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
                  slug?: unknown;
                  title?: unknown;
                };
                const fallbackSlug = entry.name.slice(0, -".src-bundle".length);
                const slug =
                  typeof manifest.slug === "string" && manifest.slug ? manifest.slug : fallbackSlug;
                const title =
                  typeof manifest.title === "string" && manifest.title ? manifest.title : slug;
                seenDirs.add(entry.name);
                catalog.push({
                  slug,
                  dir: entry.name,
                  title,
                  manifestUrl: `/__bundles/${encodeURIComponent(entry.name)}/manifest.json`,
                });
              } catch {
                // Skip malformed manifests.
              }
            }
          }
          catalog.sort((a, b) => a.slug.localeCompare(b.slug));
          res.statusCode = 200;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.setHeader("cache-control", "no-store");
          res.end(req.method === "HEAD" ? undefined : JSON.stringify(catalog));
          return;
        }

        const slash = cleanPath.indexOf("/");
        if (slash <= 0) {
          res.statusCode = 404;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Bundle file not found" }));
          return;
        }
        const bundleDirName = cleanPath.slice(0, slash);
        const relInside = cleanPath.slice(slash + 1);
        if (!/^[A-Za-z0-9._-]+\.src-bundle$/.test(bundleDirName) || !relInside) {
          res.statusCode = 404;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Invalid bundle path" }));
          return;
        }

        for (const root of roots) {
          const bundleRoot = path.resolve(root, bundleDirName);
          if (!bundleRoot.startsWith(root + path.sep)) continue;
          const targetFile = path.resolve(bundleRoot, relInside);
          if (!targetFile.startsWith(bundleRoot + path.sep)) continue;
          try {
            if (fs.existsSync(targetFile) && fs.statSync(targetFile).isFile()) {
              const bytes = fs.readFileSync(targetFile);
              res.statusCode = 200;
              res.setHeader("content-type", contentTypeForBundleFile(targetFile));
              res.setHeader("cache-control", "no-store");
              res.end(req.method === "HEAD" ? undefined : bytes);
              return;
            }
          } catch {
            // Try next root.
          }
        }

        res.statusCode = 404;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: `Not found: ${cleanPath}` }));
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), ollamaRelay(), wheelzRelay(), localBundlesRelay()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    // 3805 reads as "exos" (Harold, 2026-11-09). 1420/1421 belong to post-pipe now.
    // Registered in ~/Projects/localNetworkZ/services-registry.json.
    port: 3805,
    strictPort: true,
    // Serve on all interfaces by default so the page is reachable over LAN and Tailscale
    // (Harold, 2026-10-22). TAURI_DEV_HOST still wins when Tauri sets it.
    host: host || true,
    // Allow mDNS (.local) and Tailscale MagicDNS (.ts.net) hostnames so phones and
    // laptops on Wi-Fi or Tailscale are not blocked with a 403 host error.
    allowedHosts: [".local", ".ts.net"],
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 3806,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
