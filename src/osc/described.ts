// Registry of OSCQuery-shaped panel control descriptions.
// Keyed by (panelId, part: "host" | "panel"); answers /exo/describe with
// JSON on /exo/description.

import { encodeSegment, mergeNodes, panelBase, type OscNode } from "./describe.ts";
import { sendOsc, subscribeOsc } from "./index.ts";
import type { OscArg } from "./types.ts";

export type DescriptionPart = "host" | "panel";

export interface DescriptionTransport {
  send(address: string, args: OscArg[]): unknown;
  subscribe(pattern: string, handler: (address: string, args: OscArg[]) => void): () => void;
}

export interface DescriptionRegistry {
  publishDescription(panelId: string, part: DescriptionPart, node: OscNode): void;
  withdrawDescription(panelId: string, part: DescriptionPart): void;
  describeAll(): OscNode;
  onDescriptions(cb: (root: OscNode) => void): () => void;
}

interface PanelParts {
  host?: OscNode;
  panel?: OscNode;
}

/** Create an isolated description registry wired to the given OSC transport. */
export function createDescriptionRegistry(transport: DescriptionTransport): DescriptionRegistry {
  const entries = new Map<string, PanelParts>();
  const listeners = new Set<(root: OscNode) => void>();
  let installed = false;

  const describeAll = (): OscNode => {
    const contents: Record<string, OscNode> = {};
    for (const [panelId, parts] of entries) {
      let merged: OscNode = { FULL_PATH: panelBase(panelId) };
      if (parts.host) merged = mergeNodes(merged, parts.host);
      if (parts.panel) merged = mergeNodes(merged, parts.panel);
      contents[encodeSegment(panelId)] = merged;
    }
    return {
      FULL_PATH: "/exo/panel",
      CONTENTS: contents,
    };
  };

  const notify = () => {
    if (listeners.size === 0) return;
    const root = describeAll();
    for (const cb of [...listeners]) {
      cb(root);
    }
  };

  const ensureResponder = () => {
    if (installed) return;
    installed = true;
    transport.subscribe("/exo/describe", () => {
      void transport.send("/exo/description", [
        { type: "string", value: JSON.stringify(describeAll()) },
      ]);
    });
  };

  const publishDescription = (panelId: string, part: DescriptionPart, node: OscNode) => {
    ensureResponder();
    let parts = entries.get(panelId);
    if (!parts) {
      parts = {};
      entries.set(panelId, parts);
    }
    parts[part] = node;
    notify();
  };

  const withdrawDescription = (panelId: string, part: DescriptionPart) => {
    const parts = entries.get(panelId);
    if (!parts || parts[part] === undefined) return;
    delete parts[part];
    if (parts.host === undefined && parts.panel === undefined) {
      entries.delete(panelId);
    }
    notify();
  };

  const onDescriptions = (cb: (root: OscNode) => void): (() => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };

  return {
    publishDescription,
    withdrawDescription,
    describeAll,
    onDescriptions,
  };
}

const defaultRegistry = createDescriptionRegistry({
  send: sendOsc,
  subscribe: subscribeOsc,
});

export const publishDescription = defaultRegistry.publishDescription;
export const withdrawDescription = defaultRegistry.withdrawDescription;
export const describeAll = defaultRegistry.describeAll;
export const onDescriptions = defaultRegistry.onDescriptions;
