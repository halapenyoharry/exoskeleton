// Host driver connecting BundleDrawerPanel to the canonical bundle bus and
// Dockview pane spawning / parameter updates.

import type { DockviewApi } from "dockview-react";
import type { BundleDrawerDriver } from "../panels/bundle-drawer/types.ts";
import {
  getBundle,
  listBundles,
  listPaneBindings,
  onBundleListChange,
  onPaneBindingsChange,
  putBundle,
  registerPaneBinding,
  removeBundle,
  updatePaneBundle,
} from "./bundle-bus.ts";
import { combineBundles as mergeBundles } from "./combine.ts";
import { bundleFromJsonText } from "./from-json.ts";
import { listContainmentEdges } from "./groupings.ts";
import {
  exportBundleDownload,
  loadBundleFromFiles,
  openBundleDirectory,
  openBundleFromUrl,
} from "./io.ts";
import { openSampleBundle, sampleBundles } from "./sample-bundles.ts";
import {
  fetchServedBundles,
  shouldAutoProbeServedBundles,
  type ServedBundleEntry,
} from "./served-bundles.ts";
import {
  isPanelSupported,
  panelRegistry,
  spawnPanelInstance,
} from "../persistence/default-layout.ts";

const BUNDLE_VIEW_COMPONENT_IDS = new Set([
  "text-viewer",
  "json-tree",
  "json-graph",
  "json-cytoscape",
  "json-graph3d",
  "json-circles",
  "json-mass",
  "json-dyadic",
  "json-graph3d-inspect",
  "json-attention",
  "json-cosmos",
  "json-containment",
  "textual-graph",
  "pipeline-graph",
]);

export function createBundleDrawerDriver(getApi: () => DockviewApi | null): BundleDrawerDriver {
  let served: ServedBundleEntry[] = [];
  let servedStarted = false;
  const catalogSubs = new Set<() => void>();

  const ensureServedCatalog = () => {
    if (servedStarted) return;
    servedStarted = true;
    if (!shouldAutoProbeServedBundles()) return;
    void fetchServedBundles().then((entries) => {
      if (entries.length === 0) return;
      served = entries;
      for (const fn of [...catalogSubs]) {
        try {
          fn();
        } catch {
          // Ignore listener failure.
        }
      }
    });
  };

  return {
    listBundles: () => listBundles(),
    onBundleListChange: (fn) => {
      ensureServedCatalog();
      catalogSubs.add(fn);
      const off = onBundleListChange(fn);
      return () => {
        catalogSubs.delete(fn);
        off();
      };
    },
    listPaneBindings: () => listPaneBindings(),
    onPaneBindingsChange: (fn) => onPaneBindingsChange(fn),
    listContainmentGroups: (bundleId) => {
      const bundle = getBundle(bundleId);
      return bundle ? listContainmentEdges(bundle.hypergraph) : [];
    },
    openFolder: async () => {
      const bundle = await openBundleDirectory();
      if (bundle) putBundle(bundle);
    },
    openSample: async (slug) => {
      const bundle = await openSampleBundle(slug);
      putBundle(bundle);
    },
    addFolder: async (folderName, entries) => {
      try {
        const bundle = await loadBundleFromFiles(entries, folderName);
        putBundle(bundle);
        return { ok: true, title: bundle.title };
      } catch (err) {
        return {
          ok: false,
          reason: `${folderName}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    },
    addJsonText: (text, fileName) => {
      const r = bundleFromJsonText(text, fileName, (id) => getBundle(id) !== undefined);
      if (!r.ok) return r;
      putBundle(r.bundle);
      return { ok: true, title: r.bundle.title };
    },
    sampleSlugs: () => sampleBundles.map(({ slug, title }) => ({ slug, title })),
    servedBundles: () => {
      ensureServedCatalog();
      return served;
    },
    openServedBundle: async (manifestUrl) => {
      const bundle = await openBundleFromUrl(manifestUrl);
      putBundle(bundle);
    },
    rewirePane: (panelId, bundleId) => {
      const panel = getApi()?.getPanel(panelId);
      panel?.api.updateParameters({ bundleId, closedEdges: undefined });
      updatePaneBundle(panelId, bundleId);
    },
    disconnectPane: (panelId) => {
      const panel = getApi()?.getPanel(panelId);
      panel?.api.updateParameters({ bundleId: "", closedEdges: undefined });
      updatePaneBundle(panelId, "");
    },
    focusPane: (panelId) => {
      getApi()?.getPanel(panelId)?.api.setActive();
    },
    spawnView: (component, bundleId) => {
      const api = getApi();
      if (!api) return;
      spawnPanelInstance(api, component, { bundleId, newGroup: true });
    },
    viewComponents: () =>
      panelRegistry
        .filter((entry) => BUNDLE_VIEW_COMPONENT_IDS.has(entry.id) && isPanelSupported(entry))
        .map((entry) => ({ id: entry.id, title: entry.title ?? entry.id })),
    setPaneClosedEdges: (panelId, edgeIds) => {
      const closedEdges = [...edgeIds];
      const panel = getApi()?.getPanel(panelId);
      panel?.api.updateParameters({ closedEdges });
      const existing = listPaneBindings().find((b) => b.panelId === panelId);
      if (existing) {
        registerPaneBinding({ ...existing, closedEdgeCount: closedEdges.length });
      }
    },
    // A pane that has not folded anything has nothing closed.
    getPaneClosedEdges: (panelId) => {
      const panel = getApi()?.getPanel(panelId);
      const params = panel?.params as { closedEdges?: unknown } | undefined;
      if (Array.isArray(params?.closedEdges)) {
        return params.closedEdges.filter((x): x is string => typeof x === "string");
      }
      return [];
    },
    combineBundles: (bundleIds, title) => {
      const uniqueIds = [...new Set(bundleIds)].filter((id) => id !== "");
      if (uniqueIds.length < 2) {
        return { ok: false, reason: "Select at least two bundles to combine." };
      }
      const sources = [];
      for (const id of uniqueIds) {
        const b = getBundle(id);
        if (!b) return { ok: false, reason: `Bundle "${id}" is no longer loaded.` };
        sources.push(b);
      }
      const existingIds = new Set(listBundles().map((b) => b.id));
      const combined = mergeBundles(sources, { title, existingIds });
      putBundle(combined);
      return { ok: true, bundleId: combined.id, title: combined.title };
    },
    exportBundle: async (bundleId) => {
      const bundle = getBundle(bundleId);
      if (!bundle) throw new Error(`There is no loaded bundle "${bundleId}".`);
      await exportBundleDownload(bundle);
    },
    removeBundle: (bundleId) => {
      removeBundle(bundleId);
    },
  };
}
