import type { AppStateV8, Workspace } from "./storage.ts";

/**
 * Accept only same-origin root-relative paths (starting with a single `/`,
 * never `//`, no URL scheme, no host, no backslashes or whitespace prefix).
 */
export function isSameOriginPath(raw: string): boolean {
  if (!raw.startsWith("/")) return false;
  if (raw.startsWith("//")) return false;
  if (raw.includes("\\")) return false;
  return true;
}

/**
 * Insert or replace an imported workspace in `AppStateV8` and make it active.
 * Keeps every other workspace and saved preferences intact; creates a fresh
 * `AppStateV8` when `state` is `null`.
 */
export function upsertImportedWorkspace(state: AppStateV8 | null, ws: Workspace): AppStateV8 {
  const stamped: Workspace = { ...ws, updatedAt: Date.now() };
  if (!state) {
    return {
      version: 8,
      activeWorkspaceId: stamped.id,
      workspaces: { [stamped.id]: stamped },
      preferences: {},
    };
  }
  return {
    ...state,
    activeWorkspaceId: stamped.id,
    workspaces: {
      ...state.workspaces,
      [stamped.id]: stamped,
    },
  };
}
