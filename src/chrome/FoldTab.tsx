// The fold tab in a bundle viewer's Controls (src/PanelPanes.tsx): the
// containment groups of the bundle's current node (the last node clicked
// on that bundle), each with a button that folds or unfolds it in this pane
// only. The logic is src/bundle/useNodeFold.ts.
//
// Its height does not change with the node: the list has room for three
// rows and scrolls past that, so clicking a node never resizes the
// Controls cell and never makes the pane's graph lay out again.

import type { DockviewPanelApi } from "dockview-react";
import type { BundleViewParams } from "../bundle/useBundleView.ts";
import { useNodeFold } from "../bundle/useNodeFold.ts";
import "./FoldTab.css";

/** Working labels, Harold's to rename. */
export const FOLD_TAB_TITLE = "fold";
const FOLD = "Fold";
const UNFOLD = "Unfold";
const NO_BUNDLE = "No bundle in this pane.";
const NO_NODE = "Click a node to see the containment groups it is in.";
const noGroups = (label: string) => `${label} is in no containment group.`;
const members = (n: number) => `${n} member${n === 1 ? "" : "s"}`;

function bundleViewParams(params: Record<string, unknown>): BundleViewParams {
  const out: BundleViewParams = {};
  if (typeof params.bundleId === "string") out.bundleId = params.bundleId;
  if (Array.isArray(params.closedEdges)) {
    out.closedEdges = params.closedEdges.filter((x): x is string => typeof x === "string");
  }
  return out;
}

export function FoldTab({
  api,
  params,
}: {
  api: DockviewPanelApi;
  /** The panel's own params, as Dockview renders the panel with them. */
  params: Record<string, unknown>;
}) {
  const { bundleId, node, rows, setFolded } = useNodeFold(api, bundleViewParams(params));
  const message = !bundleId
    ? NO_BUNDLE
    : !node
      ? NO_NODE
      : rows.length === 0
        ? noGroups(node.label)
        : null;
  return (
    <div className="fold-tab">
      <div className="pp-row-label fold-tab-node" title={node?.id}>
        {node ? node.label : " "}
      </div>
      <div className="fold-tab-list">
        {message !== null ? (
          <p className="pp-dim fold-tab-message">{message}</p>
        ) : (
          <ul>
            {rows.map((r) => (
              <li key={r.edgeId} className="fold-tab-row">
                <span className="fold-tab-name" title={r.containerId}>
                  {r.containerLabel}
                </span>
                <span className="pp-dim fold-tab-detail">
                  {r.predicate}, {members(r.memberCount)}
                </span>
                <button
                  type="button"
                  className="pp-btn fold-tab-btn"
                  aria-pressed={r.folded}
                  data-fold-edge={r.edgeId}
                  title={
                    r.folded
                      ? `Unfold ${r.containerLabel} in this pane: show its ${members(r.memberCount)} again`
                      : `Fold ${r.containerLabel} in this pane: its ${members(r.memberCount)} fold into it`
                  }
                  onClick={() => setFolded(r.edgeId, !r.folded)}
                >
                  {r.folded ? UNFOLD : FOLD}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
