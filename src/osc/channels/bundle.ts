// Per-bundle selection and focus, on OSC.
//
// Addresses:
//   /bundle/{bundleId}/select   [nodeId: string|nil, sourcePanelId: string, label: string?]   retained
//   /bundle/{bundleId}/focus    [nodeId: string, sourcePanelId: string]                      not retained
//
// Each loaded bundle gets its own address, so two panes on two bundles never
// hear each other, and two panes on the same bundle do. The /json/* channels
// in ./selection.ts and ./focus.ts stay until every panel has moved over.

import { sendOsc, subscribeOsc } from "../index.ts";
import type { OscArg } from "../types.ts";
import { getLast, getMostRecent } from "../retainer.ts";
import { isEcho, registerLocalSource } from "../local-sources.ts";
import {
  ADDR,
  decodeBundleFocus,
  decodeBundleSelection,
  encodeBundleFocus,
  encodeBundleSelection,
  type BundleFocusEvent,
  type BundleSelectionEvent,
} from "./codecs.ts";

export type { BundleFocusEvent, BundleSelectionEvent };

export function broadcastBundleSelection(
  bundleId: string,
  nodeId: string | null,
  sourcePanelId: string,
  label?: string,
): void {
  registerLocalSource(sourcePanelId);
  void sendOsc(ADDR.bundleSelect(bundleId), encodeBundleSelection(nodeId, sourcePanelId, label));
}

/** Subscribe to selection in every bundle, or in one when bundleId is given. */
export function onBundleSelection(
  handler: (event: BundleSelectionEvent) => void,
  bundleId?: string,
): () => void {
  const pattern = bundleId === undefined ? ADDR.bundleSelectAny : ADDR.bundleSelect(bundleId);
  return subscribeOsc(pattern, (address, args) => {
    const event = decodeBundleSelection(address, args);
    if (event === null) return;
    if (bundleId !== undefined && event.bundleId !== bundleId) return;
    if (isEcho(event.sourcePanelId)) return;
    handler(event);
  });
}

/**
 * Current selection. With a bundleId, that bundle's retained selection;
 * without one, the most recent selection in any bundle (with its bundleId).
 */
export function getSelectedNodeForBundle(bundleId?: string): {
  bundleId?: string;
  nodeId: string | null;
  label?: string;
} {
  let address: string;
  let args: OscArg[] | undefined;
  if (bundleId === undefined) {
    const hit = getMostRecent(ADDR.bundleSelectAny);
    if (hit === undefined) return { nodeId: null };
    [address, args] = hit;
  } else {
    address = ADDR.bundleSelect(bundleId);
    args = getLast(address);
  }
  if (args === undefined)
    return bundleId === undefined ? { nodeId: null } : { bundleId, nodeId: null };
  const event = decodeBundleSelection(address, args);
  if (event === null) return { nodeId: null };
  return event.label === undefined
    ? { bundleId: event.bundleId, nodeId: event.nodeId }
    : { bundleId: event.bundleId, nodeId: event.nodeId, label: event.label };
}

export function broadcastBundleFocus(
  bundleId: string,
  nodeId: string,
  sourcePanelId: string,
): void {
  registerLocalSource(sourcePanelId);
  void sendOsc(ADDR.bundleFocus(bundleId), encodeBundleFocus(nodeId, sourcePanelId));
}

/** Subscribe to focus in every bundle, or in one when bundleId is given. */
export function onBundleFocus(
  handler: (event: BundleFocusEvent) => void,
  bundleId?: string,
): () => void {
  const pattern = bundleId === undefined ? ADDR.bundleFocusAny : ADDR.bundleFocus(bundleId);
  return subscribeOsc(pattern, (address, args) => {
    const event = decodeBundleFocus(address, args);
    if (event === null) return;
    if (bundleId !== undefined && event.bundleId !== bundleId) return;
    if (isEcho(event.sourcePanelId)) return;
    handler(event);
  });
}
