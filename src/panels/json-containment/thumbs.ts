// Pictures for tiles, made small and a few at a time so a folder of large
// photos can be looked at while it loads.
import type { ContentResolver } from "../../bundle/types.ts";

const AT_ONCE = 4;
const LONGEST = 360;

export function isPicture(format: string | undefined): boolean {
  return format?.startsWith("image/") ?? false;
}

/** Calls `ready` with an object URL as each picture is made. Returns what stops it. */
export function loadThumbs(
  resolver: ContentResolver | undefined,
  wanted: ReadonlyArray<{ id: string; path: string; format: string }>,
  kept: Map<string, string>,
  ready: (id: string, url: string) => void,
): () => void {
  let stopped = false;
  const queue = wanted.filter((w) => {
    const url = kept.get(w.path);
    if (url) ready(w.id, url);
    return !url;
  });
  const one = async (): Promise<void> => {
    for (let w = queue.shift(); w && !stopped; w = queue.shift()) {
      try {
        const bytes = await resolver?.readBytes?.(w.path);
        if (!bytes || stopped) continue;
        const blob = new Blob([bytes as BlobPart], { type: w.format });
        const small = w.format === "image/svg+xml" ? blob : await shrink(blob);
        if (stopped) return;
        const url = URL.createObjectURL(small);
        kept.set(w.path, url);
        ready(w.id, url);
      } catch {
        // not a picture this browser can draw: the tile keeps its name
      }
    }
  };
  for (let i = 0; i < AT_ONCE; i++) void one();
  return () => {
    stopped = true;
  };
}

async function shrink(blob: Blob): Promise<Blob> {
  const full = await createImageBitmap(blob);
  const k = Math.min(1, LONGEST / Math.min(full.width, full.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(full.width * k));
  canvas.height = Math.max(1, Math.round(full.height * k));
  canvas.getContext("2d")?.drawImage(full, 0, 0, canvas.width, canvas.height);
  full.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/webp", 0.88);
  });
}
