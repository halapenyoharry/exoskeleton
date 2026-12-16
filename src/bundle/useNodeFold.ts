// The hook behind a pane's fold tab in its Controls: the containment edges
// of the bundle's current node (the last node clicked on that bundle), and
// a way to fold or unfold each one in this pane only.
//
// It reads the same params as useBundleView (params.bundleId,
// params.closedEdges, defaultClosedEdges when the pane has not chosen) and
// writes params.closedEdges, so the pane redraws at its new grain; other
// panes on the bundle keep their own. It has none of useBundleView's
// side effects (pane binding, drawer requests), so it can sit in a
// Controls tab beside the pane's own useBundleView.
//
// When a fold hides the current node, the node lands on the container it
// folded into: the bundle's current node moves there and a selection of
// it goes out on OSC, so the status bar and other panes follow.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DockviewPanelApi } from "dockview-react";
import { broadcastBundleSelection, onBundleFocus } from "../osc/channels/bundle.ts";
import { getBundle, getDefaultBundleId, onBundleChange, onBundleListChange } from "./bundle-bus.ts";
import { getCurrentNode, onCurrentNode, setCurrentNode } from "./current-node.ts";
import { defaultClosedEdges } from "./groupings.ts";
import { foldNodeEdge, isInBundle, labelFor, nodeFoldRows, type NodeFoldRow } from "./node-fold.ts";
import type { LoadedBundle } from "./types.ts";
import type { BundleViewParams } from "./useBundleView.ts";

// Every click or tap on a node (OSC focus), in any pane and any bundle,
// becomes that bundle's current node. Subscribed once, when this module
// loads, so clicks made before any fold tab is open still count.
let tracking = false;
function trackFocus(): void {
  if (tracking) return;
  tracking = true;
  onBundleFocus((e) => setCurrentNode(e.bundleId, e.nodeId));
}
trackFocus();

export interface NodeFold {
  bundleId: string | undefined;
  /** The bundle's current node, when it is in the bundle. */
  node: { id: string; label: string } | null;
  /** Its containment edges, each with whether this pane has it folded. */
  rows: NodeFoldRow[];
  /** Fold (close) or unfold (open) one containment edge in this pane. */
  setFolded: (edgeId: string, folded: boolean) => void;
}

/** Source id for the selection a fold sends; not the pane's own id, so the pane hears it too. */
export function foldSourceId(panelId: string): string {
  return `${panelId}:fold`;
}

export function useNodeFold(api: DockviewPanelApi, params: BundleViewParams): NodeFold {
  const [defaultId, setDefaultId] = useState(() => getDefaultBundleId());
  useEffect(() => {
    setDefaultId(getDefaultBundleId());
    return onBundleListChange(() => setDefaultId(getDefaultBundleId()));
  }, []);
  const bundleId = params.bundleId ?? defaultId;

  const [bundle, setBundle] = useState<LoadedBundle | undefined>(() =>
    bundleId ? getBundle(bundleId) : undefined,
  );
  useEffect(() => {
    if (!bundleId) {
      setBundle(undefined);
      return;
    }
    setBundle(getBundle(bundleId));
    return onBundleChange(bundleId, setBundle);
  }, [bundleId]);

  const [currentId, setCurrentId] = useState<string | null>(() =>
    bundleId ? getCurrentNode(bundleId) : null,
  );
  useEffect(() => {
    if (!bundleId) {
      setCurrentId(null);
      return;
    }
    setCurrentId(getCurrentNode(bundleId));
    return onCurrentNode(bundleId, setCurrentId);
  }, [bundleId]);

  const hypergraph = bundle?.hypergraph;
  const closedEdges = useMemo(
    () => params.closedEdges ?? (hypergraph ? defaultClosedEdges(hypergraph) : []),
    [params.closedEdges, hypergraph],
  );

  const node = useMemo(
    () =>
      hypergraph && currentId !== null && isInBundle(hypergraph, currentId)
        ? { id: currentId, label: labelFor(hypergraph, currentId) }
        : null,
    [hypergraph, currentId],
  );

  const rows = useMemo(
    () => (hypergraph && node ? nodeFoldRows(hypergraph, node.id, closedEdges) : []),
    [hypergraph, node, closedEdges],
  );

  const setFolded = useCallback(
    (edgeId: string, folded: boolean) => {
      if (!hypergraph || !bundleId) return;
      const result = foldNodeEdge(hypergraph, closedEdges, edgeId, folded, node?.id ?? null);
      api.updateParameters({ closedEdges: result.closedEdges });
      const landOn = result.landOn;
      if (landOn === undefined) return;
      setCurrentNode(bundleId, landOn);
      const label = landOn === null ? undefined : labelFor(hypergraph, landOn);
      // After the pane has redrawn at its new grain, so it can show the
      // selection on the node that now stands for the hidden one.
      setTimeout(() => broadcastBundleSelection(bundleId, landOn, foldSourceId(api.id), label), 0);
    },
    [api, bundleId, hypergraph, closedEdges, node],
  );

  return { bundleId, node, rows, setFolded };
}
