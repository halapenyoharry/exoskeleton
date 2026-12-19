// What to do when the file an editor has open may have changed on disk.
//
// The rule: the file on disk is the only truth, and nothing the person typed
// is lost without their say. Three texts decide everything:
//   known   the file's text as last read from or written to disk
//   buffer  what is in the editor now
//   disk    the file's text on disk now

export type DiskDecision =
  /** Disk still matches what the editor last saw: nothing to do. */
  | "none"
  /** Disk now holds exactly what the editor holds: only the baseline moves. */
  | "adopt"
  /** Disk changed and the editor has no unsaved edits: load the disk text. */
  | "reload"
  /** Disk changed and the editor has unsaved edits: change nothing, ask. */
  | "ask";

export function decideOnDiskChange(input: {
  disk: string;
  known: string;
  buffer: string;
}): DiskDecision {
  const { disk, known, buffer } = input;
  if (disk === known) return "none";
  if (disk === buffer) return "adopt";
  if (buffer === known) return "reload";
  return "ask";
}

/**
 * Whether a save may write now. A save never silently overwrites a file that
 * changed on disk since it was opened or last saved. `disk` is null when the
 * file cannot be read (it was deleted, say): writing then replaces nothing.
 */
export function decideOnSave(input: {
  disk: string | null;
  known: string;
  buffer: string;
}): "write" | "ask" {
  const { disk, known, buffer } = input;
  if (disk === null || disk === known || disk === buffer) return "write";
  return "ask";
}
