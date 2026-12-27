// Versioned and derived projections stored inside a LoadedBundle.
//
// Viewer panes (such as json-graph and textual-graph) record their initial
// computed layout as a derived projection (`versioned: false`) so the bundle's
// drill-down in the bundles drawer reflects what projections have been made.
// Once a person moves or resizes a node by hand, the pane promotes that
// projection to `versioned: true`, protecting it from being overwritten by
// derived layouts and preserving it across `.src-bundle.json` exports.

import { getBundle, putBundle } from "./bundle-bus.ts";
import { saveBundleProjection } from "./stamp.ts";
import type { LoadedBundle } from "./types.ts";

export type RevealLevel = "slug" | "sentence" | "paragraph" | "section" | "document";

export const TEXTUAL_GRAPH_PROJECTION_KEY = "textual-graph";
export const TEXTUAL_GRAPH_PROJECTION_OPTS = {
  file: "projections/textual-graph.projection.json",
  madeBy: "exoskeleton:textual-graph",
} as const;

export interface TextualGraphNodeProjection {
  /** Center X coordinate in graph world space. */
  x: number;
  /** Center Y coordinate in graph world space. */
  y: number;
  width?: number;
  height?: number;
  revealLevel?: RevealLevel;
}

export interface TextualGraphProjectionData {
  kind: "exoskeleton.textual-graph.v1";
  nodes: Record<string, TextualGraphNodeProjection>;
}

export const JSON_GRAPH_PROJECTION_KEY = "json-graph";
export const JSON_GRAPH_PROJECTION_OPTS = {
  file: "projections/json-graph.projection.json",
  madeBy: "exoskeleton:json-graph",
} as const;

export interface JsonGraphNodeProjection {
  x: number;
  y: number;
  pinned?: boolean;
}

export interface JsonGraphProjectionData {
  kind: "exoskeleton.json-graph.v1";
  nodes: Record<string, JsonGraphNodeProjection>;
}

export const PIPELINE_GRAPH_PROJECTION_KEY = "pipeline-graph";
export const PIPELINE_GRAPH_PROJECTION_OPTS = {
  file: "projections/pipeline-graph.projection.json",
  madeBy: "exoskeleton:pipeline-graph",
} as const;

export interface PipelineGraphNodeProjection {
  x: number;
  y: number;
  pinned?: boolean;
}

export interface PipelineGraphProjectionData {
  kind: "exoskeleton.pipeline-graph.v1";
  flow?: "wrapped" | "horizontal" | "vertical";
  nodes: Record<string, PipelineGraphNodeProjection>;
}

export interface ProjectionWriteOpts {
  file: string;
  madeBy: string;
}

/**
 * Read a saved projection payload from `bundle`, along with whether it has
 * been promoted to `versioned: true`. Returns `null` when absent.
 */
export function readBundleProjection<T = unknown>(
  bundle: LoadedBundle | undefined,
  key: string,
): { data: T; versioned: boolean } | null {
  if (!bundle) return null;
  const raw = bundle.projectionsData?.[key];
  if (raw === undefined) return null;
  const entry = bundle.manifest?.projections?.[key];
  return {
    data: raw as T,
    versioned: entry?.versioned === true,
  };
}

function sameProjectionMeta(
  a: LoadedBundle,
  b: LoadedBundle,
  key: string,
  versioned: boolean,
): boolean {
  const pa = a.manifest?.projections?.[key];
  const pb = b.manifest?.projections?.[key];
  if (!pa || !pb) return false;
  return (
    Boolean(pa.versioned) === versioned &&
    Boolean(pb.versioned) === versioned &&
    pa.file === pb.file &&
    pa.made_by === pb.made_by &&
    pa.sha256 === pb.sha256 &&
    pa.made_from === pb.made_from &&
    pa.made_from_sha256 === pb.made_from_sha256 &&
    a.projectionsData?.[key] !== undefined
  );
}

/**
 * Record a derived (`versioned: false`) projection on the bundle named by
 * `bundleId`. Never overwrites an existing `versioned: true` projection under
 * the same `key`, and skips `putBundle` when the stored projection already has
 * identical bytes and metadata.
 */
export async function recordDerivedProjection(
  bundleId: string,
  key: string,
  data: unknown,
  opts: ProjectionWriteOpts,
): Promise<LoadedBundle | undefined> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const base = getBundle(bundleId);
    if (!base) return undefined;
    if (base.manifest?.projections?.[key]?.versioned === true) {
      return base;
    }
    const next = await saveBundleProjection(base, key, data, {
      file: opts.file,
      madeBy: opts.madeBy,
      versioned: false,
    });
    const latest = getBundle(bundleId);
    if (!latest) return undefined;
    if (latest.manifest?.projections?.[key]?.versioned === true) {
      return latest;
    }
    if (latest !== base) continue;
    if (sameProjectionMeta(base, next, key, false)) {
      return base;
    }
    putBundle(next);
    return next;
  }
  return getBundle(bundleId);
}

/**
 * Save `data` as a hand-authored (`versioned: true`) projection on the bundle
 * named by `bundleId`. Preserves `bundle.hypergraph` by reference so active
 * viewers do not recompute `dyadic` or restart layouts.
 */
export async function promoteVersionedProjection(
  bundleId: string,
  key: string,
  data: unknown,
  opts: ProjectionWriteOpts,
): Promise<LoadedBundle | undefined> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const base = getBundle(bundleId);
    if (!base) return undefined;
    const next = await saveBundleProjection(base, key, data, {
      file: opts.file,
      madeBy: opts.madeBy,
      versioned: true,
    });
    const latest = getBundle(bundleId);
    if (!latest) return undefined;
    if (latest !== base) continue;
    if (sameProjectionMeta(base, next, key, true)) {
      return base;
    }
    putBundle(next);
    return next;
  }
  return getBundle(bundleId);
}
