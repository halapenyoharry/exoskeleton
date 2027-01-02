// URL-fragment share link codec built directly on the canonical
// WorkspaceDocument format (workspace-file.ts). Nothing is uploaded anywhere:
// compact JSON is deflated (deflate-raw), base64url-encoded, and placed after
// `#` so it is never sent to the server.
//
// Format:
//   #v1:<base64url>    full workspace (always opens as a new workspace id)
//   #v1p:<base64url>   single panel (opens full-screen with controls closed)
//
// Zero React/DOM imports so `node --experimental-strip-types --test` runs it.

import {
  parseWorkspaceDocument,
  UNTRUSTED_STRIP_KEYS,
  type WorkspaceDocument,
} from "./workspace-file.ts";
import type { AppStateV8, Workspace } from "./storage.ts";

export const SHARE_WORKSPACE_PREFIX = "v1:";
export const SHARE_PANEL_PREFIX = "v1p:";
export const SHARE_LINK_WARN_LENGTH = 8000;
export const MAX_SHARE_DECOMPRESSED_BYTES = 2 * 1024 * 1024; // 2 MB

export type ShareKind = "workspace" | "panel";

export interface EncodeShareOptions {
  kind: ShareKind;
  origin?: string;
  pathname?: string;
  /** Default param maps keyed by component id; matching values are omitted. */
  defaultsByComponent?: Record<string, Record<string, unknown>>;
  /** Optional custom param compactor per component (e.g. procedural-image recipe). */
  compactParams?: (
    componentKey: string,
    params: Record<string, unknown>,
  ) => Record<string, unknown>;
  /** Resolve a panel id to its component key when `contentComponent` is missing. */
  resolveComponentKey?: (panelId: string) => string | undefined;
}

export interface EncodedShareLink {
  kind: ShareKind;
  fragment: string;
  url: string;
  rawJsonLength: number;
  length: number;
  overLimit: boolean;
}

export interface DecodeShareOptions {
  /** Known component keys accepted from untrusted links. Unknown panels are dropped. */
  knownPanels?: ReadonlySet<string>;
  /** Maximum decompressed byte length (defaults to 2 MB). */
  maxDecompressedBytes?: number;
}

export interface DecodedShareLink {
  kind: ShareKind;
  workspace: Workspace;
  droppedPanels: string[];
}

export interface PrivateDependencyWarning {
  panelId: string;
  label: string;
  reason: string;
}

export interface PrivateDependencyOptions {
  publicBundleSlugs?: ReadonlySet<string>;
  resolveComponentKey?: (panelId: string) => string | undefined;
  /** Optional extra runtime checks (e.g. open editor filePath or unsaved bundleId). */
  bundleIdsByPanel?: Record<string, string | undefined>;
}

const PUBLIC_SAMPLE_SLUGS = new Set(["berry-thief", "state-chain", "exoskeleton-system"]);
const BUILT_IN_WHEELZ_TRACK_PREFIX = "synth:";

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as Record<string, unknown>);
    const kb = Object.keys(b as Record<string, unknown>);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/**
 * Recursively remove object keys whose values equal their corresponding default.
 * Arrays are kept whole whenever they differ from their default array.
 */
export function stripDefaults(
  value: Record<string, unknown>,
  defaults: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (val === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(defaults, key)) {
      out[key] = val;
      continue;
    }
    const def = defaults[key];
    if (deepEqual(val, def)) continue;
    if (
      val !== null &&
      def !== null &&
      typeof val === "object" &&
      typeof def === "object" &&
      !Array.isArray(val) &&
      !Array.isArray(def)
    ) {
      const nested = stripDefaults(val as Record<string, unknown>, def as Record<string, unknown>);
      if (Object.keys(nested).length > 0) out[key] = nested;
      continue;
    }
    out[key] = val;
  }
  return out;
}

function stripKeysShallow(
  obj: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const blocked = new Set(keys);
  for (const [k, v] of Object.entries(obj)) {
    if (!blocked.has(k)) out[k] = v;
  }
  return out;
}

function panelComponentKey(
  panelId: string,
  panel: Record<string, unknown>,
  resolveComponentKey?: (id: string) => string | undefined,
): string {
  const direct = panel.contentComponent;
  if (typeof direct === "string" && direct) return direct;
  return resolveComponentKey?.(panelId) ?? panelId;
}

function compactLayoutForShare(
  layout: Workspace["layout"],
  opts: EncodeShareOptions,
): Workspace["layout"] {
  const panels = layout?.panels;
  if (!panels || typeof panels !== "object") return layout;
  const outPanels: Record<string, (typeof panels)[string]> = {};
  for (const [id, rawPanel] of Object.entries(panels)) {
    if (!rawPanel || typeof rawPanel !== "object") {
      outPanels[id] = rawPanel;
      continue;
    }
    const panelRec = rawPanel as unknown as Record<string, unknown>;
    const key = panelComponentKey(id, panelRec, opts.resolveComponentKey);
    const rawParams =
      rawPanel.params && typeof rawPanel.params === "object"
        ? (rawPanel.params as Record<string, unknown>)
        : {};
    let cleaned = stripKeysShallow(rawParams, UNTRUSTED_STRIP_KEYS);
    if (opts.defaultsByComponent?.[key]) {
      cleaned = stripDefaults(cleaned, opts.defaultsByComponent[key]);
    }
    if (opts.compactParams) {
      cleaned = opts.compactParams(key, cleaned);
    }
    if (Object.keys(cleaned).length === 0) {
      const rest = { ...rawPanel };
      delete (rest as { params?: unknown }).params;
      outPanels[id] = rest;
    } else {
      outPanels[id] = { ...rawPanel, params: cleaned };
    }
  }
  return { ...layout, panels: outPanels };
}

export function sanitizeWorkspaceForShare(
  workspace: Workspace,
  opts: Pick<
    EncodeShareOptions,
    "defaultsByComponent" | "compactParams" | "resolveComponentKey"
  > = {},
): Workspace {
  const fullOpts: EncodeShareOptions = { kind: "workspace", ...opts };
  const out: Workspace = {
    ...workspace,
    layout: compactLayoutForShare(workspace.layout, fullOpts),
  };
  if (workspace.mobileLayout) {
    out.mobileLayout = compactLayoutForShare(workspace.mobileLayout, fullOpts);
  }
  return out;
}

/** Build a single-panel WorkspaceDocument holding only one panel. */
export function buildSinglePanelWorkspace(panel: {
  id: string;
  contentComponent: string;
  title?: string;
  params?: Record<string, unknown>;
}): Workspace {
  const cleanedParams = panel.params
    ? stripKeysShallow(panel.params, UNTRUSTED_STRIP_KEYS)
    : undefined;
  return {
    id: `shared-panel-${Date.now().toString(36)}`,
    name: panel.title?.trim() || panel.contentComponent,
    updatedAt: Date.now(),
    layout: {
      grid: {
        root: {
          type: "branch",
          data: [
            {
              type: "leaf",
              data: { views: [panel.id], activeView: panel.id, id: "shared-group" },
              size: 100,
            },
          ],
          size: 100,
        },
        width: 800,
        height: 600,
        orientation: "HORIZONTAL",
      },
      panels: {
        [panel.id]: {
          id: panel.id,
          contentComponent: panel.contentComponent,
          title: panel.title || panel.contentComponent,
          ...(cleanedParams && Object.keys(cleanedParams).length > 0
            ? { params: cleanedParams }
            : {}),
        },
      },
      activeGroup: "shared-group",
    } as unknown as Workspace["layout"],
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64u: string): Uint8Array {
  if (!b64u || !/^[A-Za-z0-9_-]+$/.test(b64u)) {
    throw new Error("That share link looks broken or cut off.");
  }
  const padded = b64u
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(b64u.length / 4) * 4, "=");
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("That share link looks broken or cut off.");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "function") {
    const stream = new CompressionStream("deflate-raw");
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    const writePromise = writer.write(copy).then(() => writer.close());
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
  throw new Error("This browser does not support compressing share links.");
}

async function inflateRawBounded(input: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser does not support opening compressed share links.");
  }
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writePromise = writer
    .write(copy)
    .then(() => writer.close())
    .catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("That share link is too large after unpacking and was not opened.");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("too large after unpacking")) throw err;
    throw new Error("That share link looks broken or cut off.");
  } finally {
    await writePromise;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function encodeShareLink(
  workspace: Workspace,
  opts: EncodeShareOptions,
): Promise<EncodedShareLink> {
  const sanitized = sanitizeWorkspaceForShare(workspace, opts);
  const doc: WorkspaceDocument = {
    type: "exoskeleton-workspace",
    version: 8,
    workspace: sanitized,
  };
  const compactJson = JSON.stringify(doc);
  const encoded = new TextEncoder().encode(compactJson);
  const compressed = await deflateRaw(encoded);
  const prefix = opts.kind === "panel" ? SHARE_PANEL_PREFIX : SHARE_WORKSPACE_PREFIX;
  const fragment = `#${prefix}${bytesToBase64Url(compressed)}`;
  const origin = opts.origin ?? "";
  const pathname = opts.pathname ?? "";
  const url = `${origin}${pathname}${fragment}`;
  return {
    kind: opts.kind,
    fragment,
    url,
    rawJsonLength: compactJson.length,
    length: url.length,
    overLimit: url.length > SHARE_LINK_WARN_LENGTH,
  };
}

export function isShareHash(hash: string): boolean {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  return body.startsWith(SHARE_WORKSPACE_PREFIX) || body.startsWith(SHARE_PANEL_PREFIX);
}

function removePanelsFromLayout(
  layout: Workspace["layout"],
  dropped: Set<string>,
): Workspace["layout"] {
  if (!layout?.panels || dropped.size === 0) return layout;
  const panels: typeof layout.panels = {};
  for (const [id, p] of Object.entries(layout.panels)) {
    if (!dropped.has(id)) panels[id] = p;
  }
  const cleanNode = (node: unknown): unknown => {
    if (!node || typeof node !== "object") return node;
    const rec = node as { type?: string; data?: unknown };
    if (rec.type === "leaf" && rec.data && typeof rec.data === "object") {
      const leaf = rec.data as { views?: string[]; activeView?: string };
      const views = Array.isArray(leaf.views) ? leaf.views.filter((v) => !dropped.has(v)) : [];
      if (views.length === 0) return null;
      const activeView =
        leaf.activeView && !dropped.has(leaf.activeView) ? leaf.activeView : views[0];
      return { ...rec, data: { ...leaf, views, activeView } };
    }
    if (rec.type === "branch" && Array.isArray(rec.data)) {
      const children = rec.data.map(cleanNode).filter(Boolean);
      return { ...rec, data: children };
    }
    return node;
  };
  const nextGrid = layout.grid
    ? { ...layout.grid, root: cleanNode(layout.grid.root) }
    : layout.grid;
  return { ...layout, panels, grid: nextGrid } as Workspace["layout"];
}

export async function decodeShareLink(
  hash: string,
  opts: DecodeShareOptions = {},
): Promise<DecodedShareLink> {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  let kind: ShareKind;
  let payload: string;
  if (body.startsWith(SHARE_PANEL_PREFIX)) {
    kind = "panel";
    payload = body.slice(SHARE_PANEL_PREFIX.length);
  } else if (body.startsWith(SHARE_WORKSPACE_PREFIX)) {
    kind = "workspace";
    payload = body.slice(SHARE_WORKSPACE_PREFIX.length);
  } else {
    throw new Error("That share link uses an unknown version and could not be opened.");
  }

  const maxBytes = opts.maxDecompressedBytes ?? MAX_SHARE_DECOMPRESSED_BYTES;
  const compressed = base64UrlToBytes(payload);
  const inflated = await inflateRawBounded(compressed, maxBytes);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(inflated);
  } catch {
    throw new Error("That share link looks broken or cut off.");
  }

  let workspace: Workspace;
  try {
    workspace = parseWorkspaceDocument(text);
  } catch (err) {
    throw new Error(
      `That share link could not be opened: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const droppedPanels: string[] = [];
  if (opts.knownPanels) {
    const known = opts.knownPanels;
    const dropFrom = (layout: Workspace["layout"] | undefined) => {
      if (!layout?.panels) return layout;
      const dropped = new Set<string>();
      for (const [id, p] of Object.entries(layout.panels)) {
        const comp =
          p && typeof p === "object" && typeof p.contentComponent === "string"
            ? p.contentComponent
            : undefined;
        if (!comp || !known.has(comp)) {
          dropped.add(id);
          if (!droppedPanels.includes(id)) droppedPanels.push(id);
        }
      }
      return dropped.size > 0 ? removePanelsFromLayout(layout, dropped) : layout;
    };
    workspace = {
      ...workspace,
      layout: dropFrom(workspace.layout)!,
      ...(workspace.mobileLayout ? { mobileLayout: dropFrom(workspace.mobileLayout) } : {}),
    };
    if (kind === "panel" && Object.keys(workspace.layout?.panels ?? {}).length === 0) {
      throw new Error("That shared panel type is not available in this version of Exoskeleton.");
    }
  }

  return { kind, workspace, droppedPanels };
}

/** Always insert a shared workspace under a brand-new id so existing work is never overwritten. */
export function insertNewWorkspace(state: AppStateV8 | null, ws: Workspace): AppStateV8 {
  const newId = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const fresh: Workspace = { ...ws, id: newId, updatedAt: Date.now() };
  if (!state) {
    return {
      version: 8,
      activeWorkspaceId: newId,
      workspaces: { [newId]: fresh },
      preferences: {},
    };
  }
  return {
    ...state,
    activeWorkspaceId: newId,
    workspaces: {
      ...state.workspaces,
      [newId]: fresh,
    },
  };
}

function isPrivateOrLanUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local")) {
      return true;
    }
    if (
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(
        host,
      )
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Warn before copying when any panel in `workspace` references local files,
 * credentials, private/LAN services, or non-public bundles that the recipient
 * will not be able to see.
 */
export function findPrivateDependencies(
  workspace: Workspace,
  opts: PrivateDependencyOptions = {},
): PrivateDependencyWarning[] {
  const publicSlugs = opts.publicBundleSlugs ?? PUBLIC_SAMPLE_SLUGS;
  const warnings: PrivateDependencyWarning[] = [];
  const seen = new Set<string>();
  const add = (panelId: string, label: string, reason: string) => {
    const key = `${panelId}:${reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    warnings.push({ panelId, label, reason });
  };

  for (const [id, rawPanel] of Object.entries(workspace.layout?.panels ?? {})) {
    if (!rawPanel || typeof rawPanel !== "object") continue;
    const panelRec = rawPanel as unknown as Record<string, unknown>;
    const comp = panelComponentKey(id, panelRec, opts.resolveComponentKey);
    const label = typeof rawPanel.title === "string" && rawPanel.title ? rawPanel.title : comp;
    const params = (rawPanel.params ?? {}) as Record<string, unknown>;

    if (typeof params.filePath === "string" && params.filePath.trim()) {
      add(id, label, "Uses a local file on your computer that is not included in the link.");
    }
    if (typeof params.sourcePath === "string" && params.sourcePath.trim()) {
      add(id, label, "References a local source path that is not included in the link.");
    }
    if (typeof params.apiKey === "string" && params.apiKey.trim()) {
      add(
        id,
        label,
        "Your API key is removed from the link, so the other person must add their own.",
      );
    }
    if (comp === "topology-extract" && params.provider === "ollama") {
      add(id, label, "Points at your local Ollama server, which the other person may not reach.");
    }
    if (comp === "topology-extract" && params.provider === "local-cli") {
      add(id, label, "Uses the desktop app's local CLI, which will not run in a shared web link.");
    }
    if (comp === "webview" && typeof params.url === "string" && isPrivateOrLanUrl(params.url)) {
      add(id, label, `Points to a local or private address (${params.url}).`);
    }
    if (comp === "instrument" && params.presetId === "custom-sample") {
      add(id, label, "Uses a local audio sample file that is not included in the link.");
    }
    if (
      comp === "wheelz" &&
      typeof params.activeTrackId === "string" &&
      params.activeTrackId &&
      !params.activeTrackId.startsWith(BUILT_IN_WHEELZ_TRACK_PREFIX)
    ) {
      add(
        id,
        label,
        "Uses a local audio file or private audio server track not included in the link.",
      );
    }
    if (comp === "terminal") {
      add(id, label, "Terminal sessions live only in the desktop app and do not travel in a link.");
    }
    const boundBundle =
      opts.bundleIdsByPanel?.[id] ??
      (typeof params.bundleId === "string" && params.bundleId ? params.bundleId : undefined);
    if (boundBundle && !publicSlugs.has(boundBundle)) {
      add(
        id,
        label,
        `Shows the bundle "${boundBundle}", which is not public and will not travel in the link.`,
      );
    }
  }

  return warnings;
}
