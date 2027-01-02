// Transient runtime flags for panels opened from an untrusted share link.
// Never persisted into panel params or re-encoded into new share links.

const pendingWebviewIds = new Set<string>();

export function markSharedWebviewPending(panelId: string): void {
  pendingWebviewIds.add(panelId);
}

export function isSharedWebviewPending(panelId: string): boolean {
  return pendingWebviewIds.has(panelId);
}

export function clearSharedWebviewPending(panelId: string): void {
  pendingWebviewIds.delete(panelId);
}
