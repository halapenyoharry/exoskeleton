import { useEffect, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  getBundle,
  getDefaultBundleId,
  listBundles,
  onBundleChange,
  onBundleListChange,
} from "../bundle";
import { getSelectedNodeForBundle, onBundleSelection } from "../osc/channels";
import {
  DOCUMENT_EDGE,
  isDocumentOpen,
  isPhoneWidth,
  toggleDocument,
} from "../persistence/document-edge";
import "./StatusBarPanel.css";

export default function StatusBarPanel(props: IDockviewPanelProps) {
  const [selectedNode, setSelectedNode] = useState(() => getSelectedNodeForBundle());
  const [bundles, setBundles] = useState(() => listBundles());
  const [defaultBundleId, setDefaultBundleId] = useState(() => getDefaultBundleId());
  const [drawerOpen, setDrawerOpen] = useState(() =>
    props.containerApi ? isDocumentOpen(props.containerApi) : false,
  );
  const [stats, setStats] = useState({ nodes: 0, edges: 0 });

  // 1. Bundle list subscription
  useEffect(() => {
    const syncList = () => {
      setBundles(listBundles());
      setDefaultBundleId(getDefaultBundleId());
    };
    syncList();
    return onBundleListChange(syncList);
  }, []);

  // 2. Track left drawer open/collapsed state
  useEffect(() => {
    const api = props.containerApi;
    if (!api) return;
    setDrawerOpen(isDocumentOpen(api));
    const edge = api.getEdgeGroup(DOCUMENT_EDGE);
    const sub = edge?.onDidCollapsedChange(() => setDrawerOpen(isDocumentOpen(api)));
    const layoutSub = api.onDidLayoutChange(() => setDrawerOpen(isDocumentOpen(api)));
    return () => {
      sub?.dispose();
      layoutSub.dispose();
    };
  }, [props.containerApi]);

  // 3. Per-bundle selection broadcast subscription
  useEffect(() => {
    setSelectedNode(getSelectedNodeForBundle());
    return onBundleSelection((event) => {
      setSelectedNode({
        bundleId: event.bundleId,
        nodeId: event.nodeId,
        label: event.label,
      });
    });
  }, []);

  // 4. Stats for the selected node's bundle (or default bundle)
  const targetBundleId =
    selectedNode.bundleId && getBundle(selectedNode.bundleId)
      ? selectedNode.bundleId
      : defaultBundleId;

  useEffect(() => {
    const updateStats = (id: string | undefined) => {
      const b = id ? getBundle(id) : undefined;
      if (b) {
        setStats({
          nodes: b.hypergraph.nodes.length,
          edges: b.hypergraph.edges.length,
        });
      } else {
        setStats({ nodes: 0, edges: 0 });
      }
    };

    updateStats(targetBundleId);
    if (!targetBundleId) return;
    return onBundleChange(targetBundleId, () => updateStats(targetBundleId));
  }, [targetBundleId]);

  const targetBundle = targetBundleId ? getBundle(targetBundleId) : undefined;
  const selectedBundle = selectedNode.bundleId ? getBundle(selectedNode.bundleId) : undefined;
  const selectedBundleTitle = selectedBundle?.title ?? selectedNode.bundleId;

  const handleToggleBundlesDrawer = () => {
    if (!props.containerApi) return;
    toggleDocument(props.containerApi, isPhoneWidth());
    setDrawerOpen(isDocumentOpen(props.containerApi));
  };

  const handleClose = () => {
    if (props.api) {
      props.api.close();
    }
  };

  return (
    <div className="status-bar-container">
      <div className="status-bar-left">
        <button
          type="button"
          className={`status-bar-link-btn ${drawerOpen ? "connected" : "decoupled"}`}
          onClick={handleToggleBundlesDrawer}
          title="Toggle the left bundles drawer (⌘J)"
        >
          <span className="status-indicator-dot" />
          <span className="status-link-long">BUNDLES: {bundles.length}</span>
          <span className="status-link-short">bundles: {bundles.length}</span>
        </button>
        <span className="status-doc-badge" title="Active / Default Bundle">
          <span className="status-doc-label">BUNDLE: </span>
          <span className="status-doc-value">
            {targetBundle ? targetBundle.title || targetBundle.id : "none"}
          </span>
        </span>
      </div>

      <div className="status-bar-center">
        <div className="status-selection">
          <span className="status-selection-label">Selected Node:</span>
          <span className="status-selection-value">
            {selectedNode.nodeId
              ? `${selectedNode.label || selectedNode.nodeId}${selectedBundleTitle ? ` · ${selectedBundleTitle}` : ""}`
              : "No Selection"}
          </span>
        </div>
      </div>

      <div className="status-bar-right">
        <div className="status-stats">
          <span className="status-stats-label">Nodes:</span>
          <span className="status-stats-val">{stats.nodes}</span>
          <span className="status-stats-divider">|</span>
          <span className="status-stats-label">Edges:</span>
          <span className="status-stats-val">{stats.edges}</span>
        </div>
        <button
          type="button"
          className="status-bar-close-btn"
          onClick={handleClose}
          title="Minimize Status Bar"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
