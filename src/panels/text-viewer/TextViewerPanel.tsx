import { useEffect, useState, useMemo, useRef } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { useJsonDoc } from "../../data/useJsonDoc";
import {
  blockIdForNode,
  buildNodeBlocks,
  shouldFollowNodeBroadcast,
  shouldScrollOnBroadcast,
  visibleBlocks,
  type NodeBroadcastChannel,
} from "./nodeBlocks";
import { detectGraph } from "../../data/json-utils/graphDetect.ts";
import ReactMarkdown from "react-markdown";
import {
  broadcastNodeSelection,
  broadcastNodeFocus,
  onNodeSelectionBroadcast,
  onNodeFocusBroadcast,
  getActiveDocumentId,
  areGraphsConnected,
  onActiveDocumentIdChange,
  onGraphsConnectionChange,
} from "../../osc/channels";
import "./TextViewerPanel.css";

export interface TextViewerParams {
  documentId: string;
  scrollOnHover: boolean;
  /** Show only nodes that carry text (a book's paragraphs), without their titles
   *  and fields, so the panel reads as the full text; a node without text
   *  scrolls to the first one linked to it. */
  textOnly: boolean;
}

export const textViewerDefaults: TextViewerParams = {
  documentId: "default",
  scrollOnHover: true,
  textOnly: false,
};

export default function TextViewerPanel(props: IDockviewPanelProps<TextViewerParams>) {
  const params: TextViewerParams = {
    ...textViewerDefaults,
    ...(props.params ?? {}),
  };
  const paramDocId = params.documentId;
  const [documentId, setDocumentId] = useState(paramDocId);
  const [connected, setConnected] = useState(areGraphsConnected());

  // Reflect the default in the pane when the panel was created without scrollOnHover in params.
  useEffect(() => {
    if (props.params?.scrollOnHover === undefined) {
      props.api.updateParameters({ scrollOnHover: textViewerDefaults.scrollOnHover });
    }
  }, [props.api, props.params?.scrollOnHover]);

  useEffect(() => onGraphsConnectionChange(setConnected), []);

  useEffect(() => {
    if (!connected) {
      setDocumentId(paramDocId);
      return;
    }
    setDocumentId(getActiveDocumentId());
    return onActiveDocumentIdChange((id) => setDocumentId(id));
  }, [connected, paramDocId]);

  const jsonDoc = useJsonDoc(props.api, documentId);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const nodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Prepare all nodes text blocks in sequence
  const nodeBlocks = useMemo(
    () => visibleBlocks(buildNodeBlocks(jsonDoc), params.textOnly),
    [jsonDoc, params.textOnly],
  );
  const links = useMemo(
    () => (jsonDoc && typeof jsonDoc === "object" ? (detectGraph(jsonDoc)?.links ?? []) : []),
    [jsonDoc],
  );
  // The latest blocks and links, read by the broadcast listener below.
  const shownRef = useRef({ nodeBlocks, links });
  shownRef.current = { nodeBlocks, links };

  // Listen to cross-panel sync events
  useEffect(() => {
    const handleNodeEvent = (channel: NodeBroadcastChannel, nodeId: string | null) => {
      if (!areGraphsConnected() || getActiveDocumentId() !== documentId) return;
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

    const unsubSelect = onNodeSelectionBroadcast((e) => {
      if (e.sourcePanelId === props.api.id) return;
      handleNodeEvent("selection", e.nodeId);
    });
    const unsubFocus = onNodeFocusBroadcast((e) => {
      if (e.sourcePanelId === props.api.id) return;
      handleNodeEvent("focus", e.nodeId);
    });

    return () => {
      unsubSelect();
      unsubFocus();
    };
  }, [documentId, props.api.id, params.scrollOnHover]);

  const handleNodeClick = (nodeId: string, label: string) => {
    setSelectedNodeId(nodeId);
    if (!areGraphsConnected() || getActiveDocumentId() !== documentId) return;
    broadcastNodeSelection(documentId, nodeId, props.api.id, label);
    broadcastNodeFocus(documentId, nodeId, props.api.id);
  };

  return (
    <div className="text-viewer-container">
      <div className="text-viewer-body">
        {nodeBlocks.length === 0 ? (
          <div className="text-viewer-empty">No nodes found in graph.</div>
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
                  {/* Text only reads as the document: its words, without node fields. */}
                  <div className="text-viewer-block-attrs" hidden={params.textOnly}>
                    <span className="text-viewer-pill">id: {block.id}</span>
                    {Object.entries(block.allAttrs).map(([k, v]) => {
                      if (
                        [
                          "text",
                          "description",
                          "content",
                          "detail",
                          "theme",
                          "narrative_arc",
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
