// The hook every bundle viewer pane uses: which bundle it shows, which
// containment edges it has closed, and the dyadic projection of that view.
//
// Each pane instance keeps its own choices in its Dockview params
// (params.bundleId, params.closedEdges), so two instances of one component
// can show different bundles, or one bundle at different grains. A pane
// without a bundleId follows the bus default. A pane without closedEdges
// closes nothing: it shows the whole graph until the person folds a group
// (from the bundles drawer, or the fold tab in the pane's Controls).
//
// Like src/data/useJsonDoc.ts, updates that arrive while the pane is hidden
// are buffered and applied when it becomes visible, so a bundle change does
// not re-project every mounted tab.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DockviewPanelApi } from "dockview-react";
import {
  getBundle,
  getDefaultBundleId,
  onBundleChange,
  onBundleListChange,
  onPaneBundleRequest,
  registerPaneBinding,
  unregisterPaneBinding,
} from "./bundle-bus.ts";
import { closeContainment } from "./groupings.ts";
import { hypergraphToDyadic } from "./dyadic.ts";
import type { LoadedBundle, NormalizedDyadicGraph } from "./types.ts";

export interface BundleViewParams {
  bundleId?: string;
  closedEdges?: string[];
}

export interface BundleView {
  bundle: LoadedBundle | undefined;
  bundleId: string | undefined;
  dyadic: NormalizedDyadicGraph | undefined;
  closedEdges: string[];
  setClosedEdges: (ids: string[]) => void;
}

const NONE: string[] = [];

export function useBundleView(
  api: DockviewPanelApi,
  params: BundleViewParams,
  meta: { component: string; title: string },
): BundleView {
  // The bus default, for panes that have not chosen.
  const [defaultId, setDefaultId] = useState(() => getDefaultBundleId());
  useEffect(() => {
    setDefaultId(getDefaultBundleId());
    return onBundleListChange(() => setDefaultId(getDefaultBundleId()));
  }, []);
  const bundleId = params.bundleId ?? defaultId;

  // The bundle, buffered while the pane is hidden.
  const [bundle, setBundle] = useState<LoadedBundle | undefined>(() =>
    bundleId ? getBundle(bundleId) : undefined,
  );
  useEffect(() => {
    if (!bundleId) {
      setBundle(undefined);
      return;
    }
    setBundle(getBundle(bundleId));
    let pending: { value: LoadedBundle | undefined } | null = null;
    const off = onBundleChange(bundleId, (value) => {
      if (api.isVisible) setBundle(value);
      else pending = { value };
    });
    const vis = api.onDidVisibilityChange((e) => {
      if (e.isVisible && pending) {
        setBundle(pending.value);
        pending = null;
      }
    });
    return () => {
      off();
      vis.dispose();
    };
  }, [api, bundleId]);

  // Keep the tab title set to the bound bundle's slug regardless of visibility
  // so hidden tabs also reflect their source bundle; fall back to the panel
  // kind title when no bundle is loaded for it.
  useEffect(() => {
    const applyTitle = (b: LoadedBundle | undefined) => {
      const nextTitle = b ? b.slug || b.id : meta.title;
      if (typeof api.setTitle === "function" && api.title !== nextTitle) {
        api.setTitle(nextTitle);
      }
    };
    if (!bundleId) {
      applyTitle(undefined);
      return;
    }
    applyTitle(getBundle(bundleId));
    return onBundleChange(bundleId, applyTitle);
  }, [api, bundleId, meta.title]);

  // The drawer asks this pane to show another bundle.
  useEffect(
    () => onPaneBundleRequest(api.id, (id) => api.updateParameters({ bundleId: id })),
    [api],
  );

  const hypergraph = bundle?.hypergraph;
  const closedEdges = params.closedEdges ?? NONE;
  const closedKey = closedEdges.join("\u0000");

  // biome-ignore lint/correctness/useExhaustiveDependencies: closedKey stands for closedEdges by value
  const dyadic = useMemo(
    () => (hypergraph ? hypergraphToDyadic(closeContainment(hypergraph, closedEdges)) : undefined),
    [hypergraph, closedKey],
  );

  const setClosedEdges = useCallback(
    (ids: string[]) => api.updateParameters({ closedEdges: [...ids] }),
    [api],
  );

  // Say which bundle this pane shows; leave the list when it unmounts.
  useEffect(() => {
    if (!bundleId) return;
    registerPaneBinding({
      panelId: api.id,
      component: meta.component,
      title: meta.title,
      bundleId,
      closedEdgeCount: closedEdges.length,
    });
  }, [api, bundleId, meta.component, meta.title, closedEdges.length]);
  useEffect(() => () => unregisterPaneBinding(api.id), [api]);

  return { bundle, bundleId, dyadic, closedEdges, setClosedEdges };
}
