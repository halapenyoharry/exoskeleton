import { useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import ReactMarkdown from "react-markdown";
import {
  buildBundleTextBlocks,
  useBundleView,
  type BundleViewParams,
  type LoadedBundle,
  type NormalizedDyadicGraph,
} from "../../bundle";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import {
  blockIdForNode,
  buildNodeBlocks,
  mergeResolvedBlocks,
  shouldFollowNodeBroadcast,
  shouldScrollOnBroadcast,
  visibleBlocks,
  type NodeBlock,
  type NodeBroadcastChannel,
} from "./nodeBlocks";
import "./TextViewerPanel.css";

export interface TextViewerParams extends BundleViewParams {
  scrollOnHover: boolean;
  /** Show only nodes that carry text (a book's paragraphs), without their titles
   *  and fields, so the panel reads as the full text; a node without text
   *  scrolls to the first one linked to it. */
  textOnly: boolean;
}

export const textViewerDefaults: TextViewerParams = {
  scrollOnHover: true,
  textOnly: false,
};

export default function TextViewerPanel(props: IDockviewPanelProps<TextViewerParams>) {
  const params: TextViewerParams = {
    ...textViewerDefaults,
    ...(props.params ?? {}),
  };

  // Reflect the default in the pane when the panel was created without scrollOnHover in params.
  useEffect(() => {
    if (props.params?.scrollOnHover === undefined) {
      props.api.updateParameters({ scrollOnHover: textViewerDefaults.scrollOnHover });
    }
  }, [props.api, props.params?.scrollOnHover]);

  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "text-viewer",
    title: props.api.title || "text-viewer",
  });

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const nodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Synchronous baseline while async fulltext (i2t:path / source_file / incident evidence) resolves.
  const syncBlocks = useMemo(() => buildNodeBlocks(dyadic), [dyadic]);
  const [resolved, setResolved] = useState<{
    bundle: LoadedBundle;
    dyadic: NormalizedDyadicGraph;
    blocks: NodeBlock[];
  } | null>(null);

  useEffect(() => {
    if (!bundle || !dyadic) {
      setResolved(null);
      return;
    }
    let alive = true;
    void buildBundleTextBlocks(bundle, dyadic)
      .then((asyncBlocks) => {
        if (!alive) return;
        setResolved({
          bundle,
          dyadic,
          blocks: mergeResolvedBlocks(syncBlocks, asyncBlocks),
        });
      })
      .catch(() => {
        /* keep sync fallback on unexpected resolver failure */
      });
    return () => {
      alive = false;
    };
  }, [bundle, dyadic, syncBlocks]);

  const rawBlocks =
    resolved && resolved.bundle === bundle && resolved.dyadic === dyadic
      ? resolved.blocks
      : syncBlocks;

  const nodeBlocks = useMemo(
    () => visibleBlocks(rawBlocks, params.textOnly),
    [rawBlocks, params.textOnly],
  );
  const links = dyadic?.links ?? [];

  const shownRef = useRef({ nodeBlocks, links });
  shownRef.current = { nodeBlocks, links };

  // Listen to per-bundle selection and focus events
  useEffect(() => {
    if (!bundleId) return;
    const handleNodeEvent = (channel: NodeBroadcastChannel, nodeId: string | null) => {
      if (!shouldFollowNodeBroadcast(channel, params.scrollOnHover)) return;
      const { nodeBlocks: shown, links: docLinks } = shownRef.current;
      const blockId = nodeId ? blockIdForNode(nodeId, shown, docLinks) : null;
      setSelectedNodeId(blockId ?? nodeId);

      if (shouldScrollOnBroadcast(channel, nodeId, params.scrollOnHover) && blockId) {
        const el = nodeRefs.current.get(blockId);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    };

    const unsubSelect = onBundleSelection((e) => {
      if (e.sourcePanelId === props.api.id) return;
      handleNodeEvent("selection", e.nodeId);
    }, bundleId);
    const unsubFocus = onBundleFocus((e) => {
      if (e.sourcePanelId === props.api.id) return;
      handleNodeEvent("focus", e.nodeId);
    }, bundleId);

    return () => {
      unsubSelect();
      unsubFocus();
    };
  }, [bundleId, props.api.id, params.scrollOnHover]);

  const handleNodeClick = (nodeId: string, label: string) => {
    setSelectedNodeId(nodeId);
    if (!bundleId) return;
    broadcastBundleSelection(bundleId, nodeId, props.api.id, label);
    broadcastBundleFocus(bundleId, nodeId, props.api.id);
  };

  return (
    <div className="text-viewer-container">
      <div className="text-viewer-body">
        {nodeBlocks.length === 0 ? (
          <div className="text-viewer-empty">
            {bundle === undefined ? "Waiting for bundle…" : "No nodes found in bundle view."}
          </div>
        ) : (
          <div className="text-viewer-flow">
            {nodeBlocks.map((block) => {
              const isSelected = selectedNodeId === block.id;
              let className = "text-viewer-block";
              if (isSelected) className += " selected";

              const blockStyle: React.CSSProperties =
                isSelected && block.color
                  ? { borderColor: block.color as string, boxShadow: `0 0 10px ${block.color}40` }
                  : {};
              const titleStyle: React.CSSProperties = block.color
                ? { color: block.color as string }
                : {};

              return (
                // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: prose block card selects node on click without turning block heading and markdown into a button
                <div
                  key={block.id}
                  ref={(el) => {
                    if (el) nodeRefs.current.set(block.id, el);
                    else nodeRefs.current.delete(block.id);
                  }}
                  className={className}
                  style={blockStyle}
                  onClick={() => handleNodeClick(block.id, String(block.title))}
                >
                  {!params.textOnly && (
                    <h3 className="text-viewer-block-title" style={titleStyle}>
                      {String(block.title)}
                    </h3>
                  )}
                  {block.content && (
                    <div className="text-viewer-block-content">
                      <ReactMarkdown>{block.content}</ReactMarkdown>
                    </div>
                  )}
                  <div className="text-viewer-block-attrs" hidden={params.textOnly}>
                    <span className="text-viewer-pill">id: {block.id}</span>
                    {block.sha256Drifted && (
                      <span
                        className="text-viewer-pill"
                        title="Content SHA-256 differs from recorded i2t:sha256"
                      >
                        drifted: sha256
                      </span>
                    )}
                    {Object.entries(block.allAttrs).map(([k, v]) => {
                      if (
                        [
                          "text",
                          "description",
                          "content",
                          "detail",
                          "theme",
                          "narrative_arc",
                          "i2t:evidence",
                        ].includes(k) &&
                        block.content
                      )
                        return null;
                      return (
                        <span key={k} className="text-viewer-pill">
                          {k}: {typeof v === "object" ? JSON.stringify(v) : String(v)}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
