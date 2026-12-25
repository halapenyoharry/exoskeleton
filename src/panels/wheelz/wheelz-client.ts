// Pure HTTP client, types, built-in offline tracks, and player state helpers
// for the Exoskeleton-native `wheelz` panel. Zero DOM/React imports so
// `node --experimental-strip-types --test` imports it directly.

export const WHEELZ_PROXY_PREFIX = "/__wheelz";

export type WheelzView = "full" | "compact";
export type WheelzScope = "audiobooks" | "all";
export type WheelzScreenMode = "now-playing" | "library" | "chapters";

export interface WheelzChapter {
  index: number;
  title: string;
  startSeconds: number;
  endSeconds: number;
}

export interface WheelzSegment {
  id: string;
  index: number;
  durationSeconds: number;
  startSeconds: number;
  mimeType: string;
  url: string;
}

export interface WheelzBookSummary {
  id: string;
  title: string;
  authors: string[];
  narrators: string[];
  durationSeconds: number;
  chapterCount: number;
  hasCover: boolean;
  coverUrl: string | null;
  sourceGroup: "audiobooks" | "spoken" | "documents";
  sourceId?: string;
  sourceTitle?: string;
  itemKind?: "audio" | "text";
}

export interface WheelzBookDetail extends WheelzBookSummary {
  chapters: WheelzChapter[];
  segments: WheelzSegment[];
}

export interface WheelzSavedPosition {
  bookId: string;
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: string;
}

export interface WheelzStatus {
  online: boolean;
  target?: string;
  bookCount?: number;
}

export interface WheelzLibraryPayload {
  books: WheelzBookSummary[];
  positions: Record<string, WheelzSavedPosition>;
}

export interface BuiltInSynthPreset {
  id: string;
  title: string;
  subtitle: string;
  durationSeconds: number;
  baseHz: number;
  chordRatios: readonly number[];
  tempoBpm: number;
}

export type WheelzPlayableItem =
  | {
      kind: "synth";
      id: string;
      title: string;
      subtitle: string;
      durationSeconds: number;
      preset: BuiltInSynthPreset;
    }
  | {
      kind: "local-file";
      id: string;
      title: string;
      subtitle: string;
      durationSeconds: number;
      objectUrl: string;
    }
  | {
      kind: "remote";
      id: string;
      title: string;
      subtitle: string;
      durationSeconds: number;
      coverUrl: string | null;
      book: WheelzBookSummary;
    };

export const BUILT_IN_TRACKS: readonly BuiltInSynthPreset[] = [
  {
    id: "builtin-chime-c",
    title: "Harmonic Chime (C)",
    subtitle: "Built-in Web Audio · 130.8 Hz",
    durationSeconds: 180,
    baseHz: 130.81,
    chordRatios: [1, 1.5, 2, 2.5, 3],
    tempoBpm: 96,
  },
  {
    id: "builtin-fifths-a",
    title: "Warm Fifths (A)",
    subtitle: "Built-in Web Audio · 110.0 Hz",
    durationSeconds: 180,
    baseHz: 110,
    chordRatios: [1, 1.498, 2, 3],
    tempoBpm: 72,
  },
  {
    id: "builtin-pulse-f",
    title: "Resonant Pulse (F)",
    subtitle: "Built-in Web Audio · 87.3 Hz",
    durationSeconds: 180,
    baseHz: 87.31,
    chordRatios: [1, 1.25, 1.5, 2, 3],
    tempoBpm: 112,
  },
];

export function builtInPlayableItems(): WheelzPlayableItem[] {
  return BUILT_IN_TRACKS.map((preset) => ({
    kind: "synth",
    id: preset.id,
    title: preset.title,
    subtitle: preset.subtitle,
    durationSeconds: preset.durationSeconds,
    preset,
  }));
}

export function normalizeWheelzView(raw: unknown): WheelzView {
  return raw === "compact" ? "compact" : "full";
}

export function toggleWheelzView(current: WheelzView): WheelzView {
  return current === "compact" ? "full" : "compact";
}

export function normalizeAudioChannel(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) return trimmed;
  }
  return "main";
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function stepTrackIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  const normalized = (((current + delta) % count) + count) % count;
  return normalized;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const ss = String(secs).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${ss}`;
  }
  return `${mins}:${ss}`;
}

export function bookMonogram(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "W";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
}

export function prefixWheelzUrl(
  url: string | null | undefined,
  prefix: string = WHEELZ_PROXY_PREFIX,
): string | null {
  if (!url) return null;
  const cleanPrefix = prefix.replace(/\/+$/, "");
  if (url.startsWith("blob:") || url.startsWith("data:")) return url;
  if (cleanPrefix && (url === cleanPrefix || url.startsWith(`${cleanPrefix}/`))) return url;
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.pathname.startsWith("/api/")) {
        return `${cleanPrefix}${parsed.pathname}${parsed.search}`;
      }
    } catch {
      /* keep raw */
    }
    return url;
  }
  return url.startsWith("/") ? `${cleanPrefix}${url}` : `${cleanPrefix}/${url}`;
}

export function wheelzAudioUrl(
  segmentUrlOrId: string,
  prefix: string = WHEELZ_PROXY_PREFIX,
): string {
  if (segmentUrlOrId.startsWith("/") || /^https?:\/\//i.test(segmentUrlOrId)) {
    return prefixWheelzUrl(segmentUrlOrId, prefix) ?? segmentUrlOrId;
  }
  return (
    prefixWheelzUrl(`/api/audio/${encodeURIComponent(segmentUrlOrId)}`, prefix) ?? segmentUrlOrId
  );
}

export function wheelzCoverUrl(bookId: string, prefix: string = WHEELZ_PROXY_PREFIX): string {
  const cleanPrefix = prefix.replace(/\/+$/, "");
  return `${cleanPrefix}/api/cover/${encodeURIComponent(bookId)}`;
}

export function isJsonContentType(contentType: string | null | undefined): boolean {
  return Boolean(contentType && contentType.toLowerCase().includes("application/json"));
}

/**
 * Only auto-probe `/__wheelz/__status` on mount when running under Vite dev
 * server (`import.meta.env.DEV === true`), so static `dist/` / `vite preview`
 * builds never fire 404 requests on mount. Manual Reconnect stays available.
 */
export function shouldAutoProbeWheelz(envOverride?: { DEV?: boolean }): boolean {
  if (envOverride !== undefined) return Boolean(envOverride.DEV);
  const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
  return Boolean(metaEnv?.DEV);
}

export async function probeWheelzStatus(opts?: {
  prefix?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<WheelzStatus> {
  const prefix = (opts?.prefix ?? WHEELZ_PROXY_PREFIX).replace(/\/+$/, "");
  const fetchFn = opts?.fetchFn ?? fetch;
  try {
    const res = await fetchFn(`${prefix}/__status`, {
      method: "GET",
      credentials: "same-origin",
      signal: opts?.signal,
    });
    if (!res.ok || !isJsonContentType(res.headers.get("content-type"))) {
      return { online: false };
    }
    const data = (await res.json()) as {
      online?: unknown;
      target?: unknown;
      bookCount?: unknown;
    };
    return {
      online: Boolean(data.online),
      ...(typeof data.target === "string" ? { target: data.target } : {}),
      ...(typeof data.bookCount === "number" ? { bookCount: data.bookCount } : {}),
    };
  } catch {
    return { online: false };
  }
}

export async function fetchLibrary(
  scope: WheelzScope = "audiobooks",
  opts?: {
    prefix?: string;
    fetchFn?: typeof fetch;
    signal?: AbortSignal;
  },
): Promise<WheelzLibraryPayload> {
  const prefix = (opts?.prefix ?? WHEELZ_PROXY_PREFIX).replace(/\/+$/, "");
  const fetchFn = opts?.fetchFn ?? fetch;
  const res = await fetchFn(`${prefix}/api/library?scope=${encodeURIComponent(scope)}`, {
    method: "GET",
    credentials: "same-origin",
    signal: opts?.signal,
  });
  if (!res.ok) {
    throw new Error(`wheelz library returned HTTP ${res.status}`);
  }
  if (!isJsonContentType(res.headers.get("content-type"))) {
    throw new Error("wheelz library response was not JSON");
  }
  const data = (await res.json()) as {
    books?: WheelzBookSummary[];
    positions?: Record<string, WheelzSavedPosition>;
  };
  const books = (Array.isArray(data.books) ? data.books : []).map((book) => ({
    ...book,
    authors: Array.isArray(book.authors) ? book.authors : [],
    narrators: Array.isArray(book.narrators) ? book.narrators : [],
    coverUrl: prefixWheelzUrl(book.coverUrl, prefix),
  }));
  return {
    books,
    positions: data.positions ?? {},
  };
}

export async function fetchBook(
  bookId: string,
  opts?: {
    prefix?: string;
    fetchFn?: typeof fetch;
    signal?: AbortSignal;
  },
): Promise<WheelzBookDetail> {
  const prefix = (opts?.prefix ?? WHEELZ_PROXY_PREFIX).replace(/\/+$/, "");
  const fetchFn = opts?.fetchFn ?? fetch;
  const res = await fetchFn(`${prefix}/api/books/${encodeURIComponent(bookId)}`, {
    method: "GET",
    credentials: "same-origin",
    signal: opts?.signal,
  });
  if (!res.ok) {
    throw new Error(`wheelz book ${bookId} returned HTTP ${res.status}`);
  }
  if (!isJsonContentType(res.headers.get("content-type"))) {
    throw new Error("wheelz book response was not JSON");
  }
  const detail = (await res.json()) as WheelzBookDetail;
  return {
    ...detail,
    authors: Array.isArray(detail.authors) ? detail.authors : [],
    narrators: Array.isArray(detail.narrators) ? detail.narrators : [],
    chapters: Array.isArray(detail.chapters) ? detail.chapters : [],
    coverUrl: prefixWheelzUrl(detail.coverUrl, prefix),
    segments: (Array.isArray(detail.segments) ? detail.segments : []).map((seg) => ({
      ...seg,
      url: prefixWheelzUrl(seg.url, prefix) ?? seg.url,
    })),
  };
}

export async function savePosition(
  pos: WheelzSavedPosition,
  opts?: {
    prefix?: string;
    fetchFn?: typeof fetch;
  },
): Promise<void> {
  const prefix = (opts?.prefix ?? WHEELZ_PROXY_PREFIX).replace(/\/+$/, "");
  const fetchFn = opts?.fetchFn ?? fetch;
  const res = await fetchFn(`${prefix}/api/state/position`, {
    method: "PUT",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-Wheelz": "1",
    },
    body: JSON.stringify(pos),
  });
  if (!res.ok) {
    throw new Error(`wheelz savePosition returned HTTP ${res.status}`);
  }
}

export function resolveActiveSegmentAndOffset(
  segments: readonly WheelzSegment[],
  positionSeconds: number,
): { segment: WheelzSegment; offsetSeconds: number } | null {
  if (segments.length === 0) return null;
  const clamped = Math.max(0, positionSeconds);
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (clamped >= seg.startSeconds) {
      const offsetSeconds = Math.max(0, Math.min(seg.durationSeconds, clamped - seg.startSeconds));
      return { segment: seg, offsetSeconds };
    }
  }
  return { segment: segments[0], offsetSeconds: 0 };
}

export function resolveActiveChapterIndex(
  chapters: readonly WheelzChapter[],
  positionSeconds: number,
): number {
  if (chapters.length === 0) return 0;
  for (let i = chapters.length - 1; i >= 0; i--) {
    if (positionSeconds >= chapters[i].startSeconds - 0.25) {
      return i;
    }
  }
  return 0;
}
