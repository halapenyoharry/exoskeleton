// The hook every bundle viewer pane uses: which bundle it shows, which
// containment edges it has closed, and the dyadic projection of that view.
//
// Each pane instance keeps its own choices in its Dockview params
// (params.bundleId, params.closedEdges), so two instances of one component
// can show different bundles, or one bundle at different grains. A pane
// without a bundleId follows the bus default. A pane without closedEdges
// closes the i2t:member_of_group edges (defaultClosedEdges).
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
import { closeContainment, defaultClosedEdges } from "./groupings.ts";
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

  // The drawer asks this pane to show another bundle.
  useEffect(
    () => onPaneBundleRequest(api.id, (id) => api.updateParameters({ bundleId: id })),
    [api],
  );

  const hypergraph = bundle?.hypergraph;
  const closedEdges = useMemo(
    () => params.closedEdges ?? (hypergraph ? defaultClosedEdges(hypergraph) : NONE),
    [params.closedEdges, hypergraph],
  );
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
