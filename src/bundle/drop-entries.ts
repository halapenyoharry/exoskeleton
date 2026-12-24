// Pure helper for reading dropped DataTransfer FileSystemEntry objects
// (both .src-bundle folders and standalone .json files) into the shape
// loadBundleFromFiles and addJsonText expect.

export interface DropFile {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export interface DropEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  file?: (resolve: (f: DropFile) => void, reject: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (resolve: (entries: DropEntry[]) => void, reject: (err: unknown) => void) => void;
  };
}

export interface CollectedFolder {
  name: string;
  entries: Map<string, () => Promise<Uint8Array>>;
}

export interface CollectedDrop {
  folders: CollectedFolder[];
  files: DropFile[];
  errors: string[];
}

function readEntryFile(entry: DropEntry): Promise<DropFile> {
  return new Promise((resolve, reject) => {
    if (!entry.file) {
      reject(new Error(`${entry.name} cannot be read as a file.`));
      return;
    }
    entry.file(resolve, reject);
  });
}

async function readAllEntries(entry: DropEntry): Promise<DropEntry[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const out: DropEntry[] = [];
  while (true) {
    const batch = await new Promise<DropEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    out.push(...batch);
  }
  return out;
}

async function walkEntry(
  entry: DropEntry,
  prefix: string,
  out: Map<string, () => Promise<Uint8Array>>,
): Promise<void> {
  if (entry.isFile) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    out.set(path, async () => {
      const f = await readEntryFile(entry);
      return new Uint8Array(await f.arrayBuffer());
    });
    return;
  }
  if (entry.isDirectory) {
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const children = await readAllEntries(entry);
    for (const child of children) {
      await walkEntry(child, nextPrefix, out);
    }
  }
}

/**
 * Walk FileSystemEntry items that were synchronously captured from
 * `e.dataTransfer.items[i].webkitGetAsEntry()` during a drop event.
 *
 * Each dropped directory becomes one entry map with paths relative to that
 * directory (matching Open folder / `loadBundleFromFiles`).
 */
export async function collectDroppedEntries(entries: DropEntry[]): Promise<CollectedDrop> {
  const folders: CollectedFolder[] = [];
  const files: DropFile[] = [];
  const errors: string[] = [];

  for (const entry of entries) {
    if (entry.isDirectory) {
      try {
        const map = new Map<string, () => Promise<Uint8Array>>();
        const children = await readAllEntries(entry);
        for (const child of children) {
          await walkEntry(child, "", map);
        }
        folders.push({ name: entry.name, entries: map });
      } catch (err) {
        errors.push(`${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (entry.isFile) {
      try {
        files.push(await readEntryFile(entry));
      } catch {
        errors.push(`${entry.name} could not be read.`);
      }
    }
  }

  return { folders, files, errors };
}
