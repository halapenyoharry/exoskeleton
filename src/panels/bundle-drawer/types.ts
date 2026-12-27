// Bundle shapes shared with src/bundle/types.ts, plus the drawer's own driver
// contract.

export type {
  BundleManifest,
  BundleProjectionEntry,
  BundleRights,
  CanonicalEdge,
  CanonicalHypergraph,
  CanonicalIncidence,
  CanonicalNode,
  ContainmentGroup,
  ContentResolver,
  LoadedBundle,
  LoadedBundleKind,
  PaneBinding,
} from "../../bundle/types.ts";

import type { ServedBundleEntry } from "../../bundle/served-bundles.ts";
import type { ContainmentGroup, LoadedBundle, PaneBinding } from "../../bundle/types.ts";

export type { ServedBundleEntry } from "../../bundle/served-bundles.ts";

/**
 * Everything the drawer asks of the rest of the app. The drawer never reaches
 * into the bundle bus, Dockview or the file system itself; whoever mounts it
 * provides one of these through BundleDrawerContext.
 */
export interface BundleDrawerDriver {
  listBundles(): LoadedBundle[];
  onBundleListChange(fn: () => void): () => void;
  listPaneBindings(): PaneBinding[];
  onPaneBindingsChange(fn: () => void): () => void;
  listContainmentGroups(bundleId: string): ContainmentGroup[];
  openFolder(): Promise<void>;
  openSample(slug: string): Promise<void>;
  /**
   * Add a dropped folder (entries keyed relative to that folder) as a bundle
   * via the same loader as Open folder.
   */
  addFolder(
    folderName: string,
    entries: Map<string, () => Promise<Uint8Array>>,
  ): Promise<{ ok: true; title: string } | { ok: false; reason: string }>;
  /**
   * Add dropped or pasted JSON text as an in-memory bundle. Nothing is put on
   * the bus unless the text is a graph; otherwise `reason` is a sentence for
   * the status line.
   */
  addJsonText(
    text: string,
    fileName?: string,
  ): { ok: true; title: string } | { ok: false; reason: string };
  sampleSlugs(): { slug: string; title: string }[];
  servedBundles?(): ServedBundleEntry[];
  openServedBundle?(manifestUrl: string): Promise<void>;
  rewirePane(panelId: string, bundleId: string): void;
  disconnectPane(panelId: string): void;
  focusPane(panelId: string): void;
  spawnView(component: string, bundleId: string): void;
  viewComponents(): { id: string; title: string }[];
  setPaneClosedEdges(panelId: string, edgeIds: string[]): void;
  getPaneClosedEdges(panelId: string): string[];
  combineBundles(
    bundleIds: string[],
    title?: string,
  ): { ok: true; bundleId: string; title: string } | { ok: false; reason: string };
  exportBundle(bundleId: string): Promise<void>;
  removeBundle(bundleId: string): void;
}
