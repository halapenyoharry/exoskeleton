// Types for the canonical bundle bus: src-bundles held in their canonical
// TopoThink hypergraph form (nodes, edges, incidences), their manifests, and
// the dyadic projection viewers draw from. See
// information2topology/src-bundle.spec.md and hypergraph.topothink.spec.md.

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

export type BundleNodeKind = "node" | "hyperedge" | "edge-as-node";

export interface ProjectedNode {
  id: string;
  label: string;
  kind: BundleNodeKind;
  type?: string;
  size?: number;
  color?: string;
  attrs?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

export interface ProjectedLink {
  source: string;
  target: string;
  label?: string;
  directed?: boolean;
  role?: string;
  source_role?: string;
  target_role?: string;
  layer?: string;
  attrs?: Record<string, unknown>;
}

export interface NormalizedDyadicGraph {
  metadata: Record<string, unknown>;
  nodes: ProjectedNode[];
  links: ProjectedLink[];
}

export type GraphNodeKind = BundleNodeKind;
export type GraphNode = ProjectedNode;
export type GraphLink = ProjectedLink;
export type DetectedGraph = Pick<NormalizedDyadicGraph, "nodes" | "links">;

export type BundleRights = "public-domain" | "harold" | "copyrighted";

export interface BundleProjectionEntry {
  file?: string;
  folder?: string;
  files?: Record<string, string>;
  state?: string;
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

/** One node's text, resolved for a text view. */
export interface BundleTextBlock {
  id: string;
  title: string;
  content: string | null;
  path?: string;
  sha256Drifted?: boolean;
  color?: string | null;
  allAttrs: Record<string, unknown>;
}

/** A person's reading added to a bundle's hypergraph (see recordHumanReading). */
export interface TopologicalEdit {
  by: string;
  editor: string;
  date: string;
  add?: Partial<CanonicalHypergraph>;
  remove?: { nodes?: string[]; edges?: string[] };
}
