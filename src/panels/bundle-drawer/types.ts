// Local copies of the bundle shapes the drawer reads.
//
// These are structurally identical to the contracts in the canonical bundle
// bus plan (src/bundle/types.ts, built in a parallel track). They live here so
// the drawer builds and tests on its own; at integration the imports switch to
// src/bundle/types.ts and this block of copies is deleted. Only the
// BundleDrawerDriver interface at the bottom belongs to the drawer.

export interface CanonicalNode {
  id: string;
  attrs?: Record<string, unknown>;
}

export interface CanonicalEdge {
  id: string;
  directed?: boolean;
  attrs?: Record<string, unknown>;
}

export interface CanonicalIncidence {
  id?: string;
  edge: string;
  node: string;
  role?: string;
  attrs?: Record<string, unknown>;
}

export interface CanonicalHypergraph {
  metadata?: Record<string, unknown>;
  nodes: CanonicalNode[];
  edges: CanonicalEdge[];
  incidences: CanonicalIncidence[];
}

export type BundleRights = "public-domain" | "harold" | "copyrighted";

export interface BundleProjectionEntry {
  file: string;
  made_by?: string;
  made_from?: string;
  made_from_sha256?: string;
  sha256?: string;
  versioned?: boolean;
  [k: string]: unknown;
}

export interface BundleManifest {
  slug?: string;
  title?: string | null;
  author?: string | null;
  year?: number | string | null;
  kind?: string;
  rights?: BundleRights;
  version?: number;
  files?: {
    text?: string | null;
    hypergraph?: string | null;
    dyadic?: string | null;
  };
  content?: {
    held: "in the bundle" | "beside the bundle";
    root?: string;
    [k: string]: unknown;
  };
  projections?: Record<string, BundleProjectionEntry>;
  shards?: Record<string, string>;
  documents?: Array<{ file: string; sha256: string; [k: string]: unknown }>;
  counts?: Record<string, unknown>;
  sha256?: Record<string, string>;
  locked?: Record<string, boolean | string>;
  history?: Array<Record<string, unknown>>;
  "i2t:library"?: string;
  "i2t:adapter"?: string;
  [k: string]: unknown;
}

export interface ContentResolver {
  readText(relativePath: string): Promise<string | null>;
  readBytes?(relativePath: string): Promise<Uint8Array | null>;
  resolveObjectUrl?(relativePath: string): Promise<string | null>;
}

export type LoadedBundleKind = "content-included" | "structure-only" | "topothink-library";

export interface LoadedBundle {
  id: string;
  slug: string;
  title: string;
  bundleKind: LoadedBundleKind;
  manifest: BundleManifest;
  hypergraph: CanonicalHypergraph;
  inlineText?: string | null;
  projectionsData?: Record<string, unknown>;
  resolver?: ContentResolver;
  origin?: string;
}

export interface ContainmentGroup {
  edgeId: string;
  containerId: string;
  containerLabel: string;
  predicate: string;
  groupedBy?: string;
  memberIds: string[];
}

export interface PaneBinding {
  panelId: string;
  component: string;
  title: string;
  bundleId: string;
  closedEdgeCount?: number;
}

// --- The drawer's own contract ---------------------------------------------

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
  sampleSlugs(): { slug: string; title: string }[];
  rewirePane(panelId: string, bundleId: string): void;
  focusPane(panelId: string): void;
  spawnView(component: string, bundleId: string): void;
  viewComponents(): { id: string; title: string }[];
  setPaneClosedEdges(panelId: string, edgeIds: string[]): void;
  getPaneClosedEdges(panelId: string): string[];
  exportBundle(bundleId: string): Promise<void>;
  removeBundle(bundleId: string): void;
}
