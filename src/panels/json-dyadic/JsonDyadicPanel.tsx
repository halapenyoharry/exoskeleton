import { publishOptions } from "../../chrome/runtime-options";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import { useBundleView, type BundleViewParams } from "../../bundle";
import {
  parseTopology,
  emptyTopology,
  type LayerData,
  type ParsedTopology,
  type ReifiedRelation,
} from "./parse";
import { CATEGORY_TOKENS } from "./categories";
import type { EdgeCategory, RenderableNode, TopoLink } from "./types";
import "./JsonDyadicPanel.css";

// ─── params ─────────────────────────────────────────────────────────────

export interface JsonDyadicParams extends BundleViewParams {
  /** null on first open — the directive forbids a default whole-graph view. */
  selectedLayer: string | null;
  /** Additional layers stacked beneath the primary, each in its own register. */
  overlayLayers: string[];
  showMetadata: boolean;
  showCategoryLegend: boolean;
}

const PARSE_THRESHOLD = 100000;

export const jsonDyadicDefaults: JsonDyadicParams = {
  selectedLayer: null,
  overlayLayers: [],
  showMetadata: false,
  showCategoryLegend: true,
};

interface DyadicSync {
  selectedNodeId: string | null;
  onHover: (nodeId: string | null, label?: string) => void;
  onClick: (nodeId: string, label: string) => void;
}

const DyadicSyncContext = createContext<DyadicSync>({
  selectedNodeId: null,
  onHover: () => {},
  onClick: () => {},
});

// ─── label / role helpers ───────────────────────────────────────────────

function nodeLabel(n: RenderableNode): string {
  return n.attrs?.label ?? n.label ?? n.id;
}

function nodeKindTag(n: RenderableNode): string | undefined {
  const k = n.attrs?.["i2t:kind"];
  return typeof k === "string" ? k : undefined;
}

function linkSpokeRole(link: TopoLink): string | undefined {
  if (link.role) return link.role;
  if (link.target_role) return link.target_role;
  return undefined;
}

// ─── category renderers ────────────────────────────────────────────────

interface RenderArgs {
  layer: LayerData;
  topology: ParsedTopology;
}

function NodeTile({
  node,
  role,
  size = "md",
}: {
  node: RenderableNode;
  role?: string;
  size?: "sm" | "md";
}) {
  const sync = useContext(DyadicSyncContext);
  const kind = nodeKindTag(node);
  const label = nodeLabel(node);
  const isSelected = sync.selectedNodeId === node.id;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: node tile syncs hover and click selection across views
    <div
      className={`dp-tile dp-tile--${size}${isSelected ? " dp-tile--selected" : ""}`}
      data-kind={kind ?? "node"}
      data-node-id={node.id}
      data-selected={isSelected || undefined}
      style={isSelected ? { outline: "1.5px solid #00e5ff", outlineOffset: 1 } : undefined}
      title={node.id}
      onMouseEnter={() => sync.onHover(node.id, label)}
      onMouseLeave={() => sync.onHover(null)}
      onClick={() => sync.onClick(node.id, label)}
    >
      <span className="dp-tile-label">{label}</span>
      {kind && <span className="dp-tile-kind">{kind}</span>}
      {role && <span className="dp-tile-role">{role}</span>}
    </div>
  );
}

function MissingTile({ id }: { id: string }) {
  return (
    <div className="dp-tile dp-tile--missing" title={`Referenced id not in nodes: ${id}`}>
      <span className="dp-tile-label">{id}</span>
      <span className="dp-tile-kind">unresolved</span>
    </div>
  );
}

function renderContainment({ layer, topology }: RenderArgs) {
  const tokens = CATEGORY_TOKENS.containment;
  return (
    <div className="dp-layer dp-layer--containment">
      {layer.reifications.map(({ relation, spokes }) => (
        <ReificationRegion
          key={relation.id}
          relation={relation}
          spokes={spokes}
          topology={topology}
          color={tokens.color}
          fill={tokens.fill}
          stroke={tokens.stroke}
        />
      ))}
      {layer.dyadicLinks.map((link, i) => {
        const source = topology.nodesById.get(link.source);
        const target = topology.nodesById.get(link.target);
        if (!source || !target) return null;
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: parallel links between the same source and target require index disambiguation
            key={`${link.source}-${link.target}-${i}`}
            className="dp-containment-pair"
            style={{ borderColor: tokens.stroke, background: tokens.fill }}
          >
            <div className="dp-containment-pair-heading">
              <span className="dp-region-predicate">
                {link.attrs?.["i2t:predicate"] ?? link.layer}
              </span>
              {link.label && <span className="dp-region-note">{link.label}</span>}
            </div>
            <NodeTile node={source} role={link.source_role} />
            <div className="dp-containment-nested">
              <NodeTile node={target} role={link.target_role} size="sm" />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ReificationRegion({
  relation,
  spokes,
  topology,
  color,
  fill,
  stroke,
}: {
  relation: ReifiedRelation["relation"];
  spokes: TopoLink[];
  topology: ParsedTopology;
  color: string;
  fill: string;
  stroke: string;
}) {
  const predicate = relation.attrs?.["i2t:predicate"] ?? relation.attrs?.label ?? relation.id;
  return (
    <section
      className="dp-region"
      style={{ borderColor: stroke, background: fill }}
      data-reification-id={relation.id}
    >
      <header className="dp-region-header">
        <span className="dp-region-predicate" style={{ color }}>
          {predicate}
        </span>
        <span className="dp-region-count">{spokes.length} participants</span>
      </header>
      <div className="dp-region-body">
        {spokes.map((spoke, i) => {
          const node = topology.nodesById.get(spoke.target);
          const role = linkSpokeRole(spoke);
          // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
          if (!node) return <MissingTile key={i} id={spoke.target} />;
          // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
          return <NodeTile key={spoke.target + i} node={node} role={role} />;
        })}
      </div>
    </section>
  );
}

function renderStateChange({ layer, topology }: RenderArgs) {
  return (
    <div className="dp-layer dp-layer--state-change">
      {layer.reifications.map(({ relation, spokes }) => (
        <StateChangeRegion
          key={relation.id}
          relation={relation}
          spokes={spokes}
          topology={topology}
        />
      ))}
      {layer.dyadicLinks.map((link, i) => {
        const source = topology.nodesById.get(link.source);
        const target = topology.nodesById.get(link.target);
        if (!source || !target) return null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: parallel links between the same source and target require index disambiguation
          <div key={`${link.source}-${link.target}-${i}`} className="dp-state-pair">
            <NodeTile node={source} role={link.source_role} />
            <div className="dp-state-flow">
              <span className="dp-state-flow-label">
                {link.attrs?.["i2t:predicate"] ?? link.layer}
              </span>
            </div>
            <NodeTile node={target} role={link.target_role} />
          </div>
        );
      })}
    </div>
  );
}

function StateChangeRegion({
  relation,
  spokes,
  topology,
}: {
  relation: ReifiedRelation["relation"];
  spokes: TopoLink[];
  topology: ParsedTopology;
}) {
  const outputs: TopoLink[] = [];
  const inputs: TopoLink[] = [];
  for (const spoke of spokes) {
    const role = linkSpokeRole(spoke) ?? "";
    if (/output|result|sink|to/i.test(role)) {
      outputs.push(spoke);
    } else {
      inputs.push(spoke);
    }
  }
  const predicate = relation.attrs?.["i2t:predicate"] ?? relation.attrs?.label ?? relation.id;
  return (
    <section className="dp-state-region" data-reification-id={relation.id}>
      <header className="dp-region-header">
        <span className="dp-region-predicate" style={{ color: CATEGORY_TOKENS.state_change.color }}>
          {predicate}
        </span>
        <span className="dp-region-count">
          {inputs.length} → {outputs.length}
        </span>
      </header>
      <div className="dp-state-region-body">
        <div className="dp-state-side dp-state-side--from">
          {inputs.map((spoke, i) => {
            const node = topology.nodesById.get(spoke.target);
            const role = linkSpokeRole(spoke);
            // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
            if (!node) return <MissingTile key={i} id={spoke.target} />;
            // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
            return <NodeTile key={spoke.target + i} node={node} role={role} />;
          })}
        </div>
        <div className="dp-state-side dp-state-side--to">
          {outputs.map((spoke, i) => {
            const node = topology.nodesById.get(spoke.target);
            const role = linkSpokeRole(spoke);
            // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
            if (!node) return <MissingTile key={i} id={spoke.target} />;
            // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
            return <NodeTile key={spoke.target + i} node={node} role={role} />;
          })}
        </div>
      </div>
    </section>
  );
}

function renderInteractivity({ layer, topology }: RenderArgs) {
  return (
    <div className="dp-layer dp-layer--interactivity">
      {layer.reifications.map(({ relation, spokes }) => (
        <InteractivityRegion
          key={relation.id}
          relation={relation}
          spokes={spokes}
          topology={topology}
        />
      ))}
      {layer.dyadicLinks.map((link, i) => {
        const source = topology.nodesById.get(link.source);
        const target = topology.nodesById.get(link.target);
        if (!source || !target) return null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: parallel links between the same source and target require index disambiguation
          <div key={`${link.source}-${link.target}-${i}`} className="dp-interactivity-pair">
            <div className="dp-interactivity-blob dp-interactivity-blob--a">
              <NodeTile node={source} role={link.source_role} />
            </div>
            <div className="dp-interactivity-blob dp-interactivity-blob--b">
              <NodeTile node={target} role={link.target_role} />
            </div>
            <span className="dp-interactivity-label">
              {link.attrs?.["i2t:predicate"] ?? link.layer}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function InteractivityRegion({
  relation,
  spokes,
  topology,
}: {
  relation: ReifiedRelation["relation"];
  spokes: TopoLink[];
  topology: ParsedTopology;
}) {
  const predicate = relation.attrs?.["i2t:predicate"] ?? relation.attrs?.label ?? relation.id;
  return (
    <section className="dp-interactivity-region" data-reification-id={relation.id}>
      <header className="dp-region-header">
        <span
          className="dp-region-predicate"
          style={{ color: CATEGORY_TOKENS.interactivity.color }}
        >
          {predicate}
        </span>
        <span className="dp-region-count">{spokes.length} participants</span>
      </header>
      <div className="dp-interactivity-region-body">
        {spokes.map((spoke, i) => {
          const node = topology.nodesById.get(spoke.target);
          const role = linkSpokeRole(spoke);
          // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
          if (!node) return <MissingTile key={i} id={spoke.target} />;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
            <div key={spoke.target + i} className="dp-interactivity-participant">
              <NodeTile node={node} role={role} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function renderReference({ layer, topology }: RenderArgs) {
  return (
    <div className="dp-layer dp-layer--reference">
      {layer.dyadicLinks.map((link, i) => {
        const source = topology.nodesById.get(link.source);
        const target = topology.nodesById.get(link.target);
        if (!source) return null;
        const targetLabel = target ? nodeLabel(target) : link.target;
        const predicate = link.attrs?.["i2t:predicate"] ?? link.layer;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: parallel links between the same source and target require index disambiguation
          <div key={`${link.source}-${link.target}-${i}`} className="dp-reference-row">
            <NodeTile node={source} />
            <span className="dp-reference-tag">
              <span className="dp-reference-predicate">{predicate}</span>
              {link.directed && (
                <span className="dp-reference-arrow" aria-hidden>
                  ›
                </span>
              )}
              <span className="dp-reference-target">{targetLabel}</span>
            </span>
          </div>
        );
      })}
      {layer.reifications.map(({ relation, spokes }) => (
        <div key={relation.id} className="dp-reference-bundle">
          <span className="dp-reference-predicate">
            {relation.attrs?.["i2t:predicate"] ?? relation.id}
          </span>
          {spokes.map((spoke, i) => {
            const node = topology.nodesById.get(spoke.target);
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: spokes may target the same node multiple times with different roles
              <span key={i} className="dp-reference-target">
                {node ? nodeLabel(node) : spoke.target}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const RENDERERS: Record<EdgeCategory, (args: RenderArgs) => React.ReactElement> = {
  containment: renderContainment,
  state_change: renderStateChange,
  interactivity: renderInteractivity,
  reference: renderReference,
};

// ─── panel ─────────────────────────────────────────────────────────────

export default function JsonDyadicPanel(props: IDockviewPanelProps<JsonDyadicParams>) {
  const params: JsonDyadicParams = {
    ...jsonDyadicDefaults,
    ...(props.params ?? {}),
  };

  const { bundle, bundleId, dyadic } = useBundleView(props.api, params, {
    component: "json-dyadic",
    title: "dyadic",
  });

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bundleId) return;
    const unsubSel = onBundleSelection((event) => {
      if (event.sourcePanelId === props.api.id) return;
      setSelectedNodeId(event.nodeId);
    }, bundleId);
    const unsubFocus = onBundleFocus((event) => {
      if (event.sourcePanelId === props.api.id) return;
      setSelectedNodeId(event.nodeId);
      const container = bodyRef.current;
      if (container) {
        const tiles = container.querySelectorAll<HTMLElement>("[data-node-id]");
        for (const tile of tiles) {
          if (tile.dataset.nodeId === event.nodeId) {
            tile.scrollIntoView({ behavior: "smooth", block: "center" });
            break;
          }
        }
      }
    }, bundleId);
    return () => {
      unsubSel();
      unsubFocus();
    };
  }, [bundleId, props.api.id]);

  const sync = useMemo<DyadicSync>(
    () => ({
      selectedNodeId,
      onHover: (nodeId, label) => {
        setSelectedNodeId(nodeId);
        if (bundleId) broadcastBundleSelection(bundleId, nodeId, props.api.id, label);
      },
      onClick: (nodeId, label) => {
        setSelectedNodeId(nodeId);
        if (bundleId) {
          broadcastBundleSelection(bundleId, nodeId, props.api.id, label);
          broadcastBundleFocus(bundleId, nodeId, props.api.id);
        }
      },
    }),
    [selectedNodeId, bundleId, props.api.id],
  );

  const [bypassPerf, setBypassPerf] = useState(false);
  const docNodeCount = dyadic ? dyadic.nodes.length + dyadic.links.length : 0;
  const perfBlocked = docNodeCount > PARSE_THRESHOLD && !bypassPerf;

  const topology = useMemo<ParsedTopology>(() => {
    if (dyadic === undefined || perfBlocked) return emptyTopology();
    return parseTopology(dyadic);
  }, [dyadic, perfBlocked]);

  useEffect(() => {
    if (topology.warnings.length > 0) {
      console.warn("[json-dyadic] parse warnings:", topology.warnings);
    }
  }, [topology]);

  const layerOrder = topology.layerOrder;
  const hasLayers = layerOrder.length > 0;
  const effectiveLayer =
    params.selectedLayer && topology.layers.has(params.selectedLayer)
      ? params.selectedLayer
      : (layerOrder[0] ?? null);
  const selected = effectiveLayer ? topology.layers.get(effectiveLayer)! : null;
  const overlays = params.overlayLayers
    .filter((l) => l !== effectiveLayer)
    .map((l) => topology.layers.get(l))
    .filter((l): l is LayerData => Boolean(l));

  useEffect(() => {
    publishOptions(
      props.api.id,
      "layers",
      layerOrder.map((id) => {
        const l = topology.layers.get(id)!;
        return {
          value: id,
          label: `${CATEGORY_TOKENS[l.primaryCategory].label.charAt(0).toUpperCase()}\u00b7${l.layer} (${l.linkCount})`,
        };
      }),
    );
  }, [props.api.id, topology, layerOrder]);

  useEffect(() => {
    if (effectiveLayer && params.selectedLayer !== effectiveLayer) {
      props.api.updateParameters({ selectedLayer: effectiveLayer });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveLayer]);

  return (
    <DyadicSyncContext.Provider value={sync}>
      <div className="dp-root">
        <div className="dp-doc">{bundle?.title ?? bundleId ?? "no bundle"}</div>
        {params.showCategoryLegend && <CategoryLegend />}

        <div className="dp-body" ref={bodyRef}>
          {bundle === undefined && <p className="dp-hint">Waiting for bundle…</p>}

          {topology.warnings.length > 0 && bundle !== undefined && !hasLayers && (
            <div className="dp-error">
              <p>This bundle has no projected dyadic layers.</p>
              <ul>
                {topology.warnings.slice(0, 5).map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static list of parse warning messages
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {perfBlocked && (
            <div className="dp-empty">
              <p>
                <strong>{docNodeCount.toLocaleString()}</strong> projected elements (threshold{" "}
                {PARSE_THRESHOLD.toLocaleString()}).
              </p>
              <button type="button" onClick={() => setBypassPerf(true)}>
                Parse anyway
              </button>
            </div>
          )}

          {hasLayers && !selected && (
            <div className="dp-empty">
              <p>Pick a layer to start.</p>
              <p className="dp-empty-sub">
                {layerOrder.length} layers · {topology.nodesById.size} nodes ·{" "}
                {topology.reificationsById.size} reified relations
              </p>
            </div>
          )}

          {selected && <LayerView layer={selected} topology={topology} primary />}
          {overlays.map((overlay) => (
            <LayerView key={overlay.layer} layer={overlay} topology={topology} primary={false} />
          ))}

          {params.showMetadata && topology.metadata && (
            <details className="dp-metadata">
              <summary>document metadata</summary>
              <pre>{JSON.stringify(topology.metadata, null, 2)}</pre>
            </details>
          )}
        </div>
      </div>
    </DyadicSyncContext.Provider>
  );
}

function LayerView({
  layer,
  topology,
  primary,
}: {
  layer: LayerData;
  topology: ParsedTopology;
  primary: boolean;
}) {
  const tokens = CATEGORY_TOKENS[layer.primaryCategory];
  return (
    <section
      className={`dp-layer-view${primary ? "" : " dp-layer-view--overlay"}`}
      data-layer={layer.layer}
      data-category={layer.primaryCategory}
    >
      <header className="dp-layer-view-header">
        <span className="dp-layer-view-dot" style={{ background: tokens.color }} />
        <span className="dp-layer-view-name">{layer.layer}</span>
        <span className="dp-layer-view-category">{tokens.label}</span>
        <span className="dp-layer-view-count">{layer.linkCount}</span>
      </header>
      {RENDERERS[layer.primaryCategory]({ layer, topology })}
    </section>
  );
}

function CategoryLegend() {
  return (
    <div className="dp-legend">
      {(["containment", "state_change", "interactivity", "reference"] as EdgeCategory[]).map(
        (c) => (
          <span key={c} className="dp-legend-item">
            <span className="dp-legend-dot" style={{ background: CATEGORY_TOKENS[c].color }} />
            {CATEGORY_TOKENS[c].label}
          </span>
        ),
      )}
    </div>
  );
}
