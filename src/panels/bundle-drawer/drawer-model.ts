// Pure view-model for the bundle drawer: what the top view and the
// drill-down show, computed from plain data so it can be tested without React.

import type { ContainmentGroup, LoadedBundle, LoadedBundleKind, PaneBinding } from "./types.ts";

// --- Top view ---------------------------------------------------------------

export interface BundleCounts {
  nodes: number;
  edges: number;
  incidences: number;
  shards: number;
}

export interface BundleCard {
  bundleId: string;
  title: string;
  kindBadge: string;
  counts: BundleCounts;
  panes: PaneBinding[];
}

export interface TopView {
  cards: BundleCard[];
  /** Panes whose bundleId names no loaded bundle. */
  unboundPanes: PaneBinding[];
}

export interface PatchbayPaneRow {
  panelId: string;
  component: string;
  kindTitle: string;
  bundleId: string | null;
  bundleTitle: string | null;
  bound: boolean;
  /** `<KindTitle>:` when unbound, `<KindTitle>: <BundleTitle>` when connected (plus `· 2` when duplicate). */
  label: string;
  colorKey: string;
  closedEdgeCount: number;
}

export interface PatchbayView {
  cards: BundleCard[];
  /** Unified right-column pane list (both bound and unbound), predictably sorted. */
  panes: PatchbayPaneRow[];
}

const KIND_BADGE: Record<LoadedBundleKind, string> = {
  "content-included": "bundle",
  "structure-only": "structure-only",
  "topothink-library": "library",
};

export function kindBadge(kind: LoadedBundleKind): string {
  return KIND_BADGE[kind] ?? String(kind);
}

export function bundleCounts(bundle: LoadedBundle): BundleCounts {
  const h = bundle.hypergraph;
  return {
    nodes: h?.nodes?.length ?? 0,
    edges: h?.edges?.length ?? 0,
    incidences: h?.incidences?.length ?? 0,
    shards: Object.keys(bundle.manifest?.shards ?? {}).length,
  };
}

export function buildTopView(bundles: LoadedBundle[], bindings: PaneBinding[]): TopView {
  const byBundle = new Map<string, PaneBinding[]>();
  for (const b of bundles) byBundle.set(b.id, []);
  const unboundPanes: PaneBinding[] = [];
  for (const pane of bindings) {
    const list = byBundle.get(pane.bundleId);
    if (list) list.push(pane);
    else unboundPanes.push(pane);
  }
  return {
    cards: bundles.map((b) => ({
      bundleId: b.id,
      title: b.title || b.slug || b.id,
      kindBadge: kindBadge(b.bundleKind),
      counts: bundleCounts(b),
      panes: byBundle.get(b.id) ?? [],
    })),
    unboundPanes,
  };
}

export function buildPatchbayView(bundles: LoadedBundle[], bindings: PaneBinding[]): PatchbayView {
  const { cards } = buildTopView(bundles, bindings);
  const byId = new Map(bundles.map((b) => [b.id, b]));
  const sorted = [...bindings].sort((a, b) => {
    const ka = a.title || a.panelId;
    const kb = b.title || b.panelId;
    const cmp = ka.localeCompare(kb);
    return cmp !== 0 ? cmp : a.panelId.localeCompare(b.panelId);
  });

  const seen = new Map<string, number>();
  const panes: PatchbayPaneRow[] = sorted.map((pane) => {
    const bundle = pane.bundleId ? byId.get(pane.bundleId) : undefined;
    const kindTitle = pane.title || pane.panelId;
    const bundleTitle = bundle ? bundle.title || bundle.slug || bundle.id : null;
    const base = bundleTitle !== null ? `${kindTitle}: ${bundleTitle}` : `${kindTitle}:`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const label = count > 1 ? `${base} · ${count}` : base;
    return {
      panelId: pane.panelId,
      component: pane.component,
      kindTitle,
      bundleId: bundle ? bundle.id : null,
      bundleTitle,
      bound: bundle !== undefined,
      label,
      colorKey: pane.component || pane.panelId,
      closedEdgeCount: pane.closedEdgeCount ?? 0,
    };
  });

  return { cards, panes };
}

// --- Drill-down -------------------------------------------------------------

export interface ManifestSummary {
  title: string;
  author: string | null;
  year: string | null;
  kind: string | null;
  rights: string | null;
  version: number | null;
  contentHeld: string | null;
  contentRoot: string | null;
  counts: BundleCounts;
}

export interface LockEntry {
  file: string;
  /** The human note given with the lock, verbatim; null when the lock is just `true`. */
  note: string | null;
}

export type ProjectionClass = "derived" | "versioned";

export interface ProjectionEntry {
  key: string;
  file: string;
  madeBy: string | null;
  madeFrom: string | null;
  projectionClass: ProjectionClass;
}

export interface ContainmentGroupRow {
  edgeId: string;
  containerId: string;
  containerLabel: string;
  groupedBy: string | null;
  memberCount: number;
}

export interface PredicateGroup {
  predicate: string;
  groups: ContainmentGroupRow[];
  memberTotal: number;
}

export interface DrillDown {
  bundleId: string;
  summary: ManifestSummary;
  locks: LockEntry[];
  /** Files listed in manifest.locked with `false`: named, and open. */
  openFiles: string[];
  projections: ProjectionEntry[];
  containment: PredicateGroup[];
  panes: PaneBinding[];
}

function textOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v);
  return s === "" ? null : s;
}

export function manifestSummary(bundle: LoadedBundle): ManifestSummary {
  const m = bundle.manifest ?? {};
  return {
    title: textOrNull(m.title) ?? bundle.title ?? bundle.slug,
    author: textOrNull(m.author),
    year: textOrNull(m.year),
    kind: textOrNull(m.kind),
    rights: textOrNull(m.rights),
    version: typeof m.version === "number" ? m.version : null,
    contentHeld: textOrNull(m.content?.held),
    contentRoot: textOrNull(m.content?.root),
    counts: bundleCounts(bundle),
  };
}

export function lockEntries(bundle: LoadedBundle): { locks: LockEntry[]; openFiles: string[] } {
  const locks: LockEntry[] = [];
  const openFiles: string[] = [];
  for (const [file, value] of Object.entries(bundle.manifest?.locked ?? {})) {
    if (value === false) openFiles.push(file);
    else if (value === true) locks.push({ file, note: null });
    else if (typeof value === "string") locks.push({ file, note: value });
  }
  return { locks, openFiles };
}

export function projectionEntries(bundle: LoadedBundle): ProjectionEntry[] {
  return Object.entries(bundle.manifest?.projections ?? {}).map(([key, p]) => {
    const fileKeys = p.files && typeof p.files === "object" ? Object.keys(p.files) : [];
    const folder = textOrNull(p.folder);
    const file =
      textOrNull(p.file) ??
      (folder
        ? fileKeys.length > 0
          ? `${folder.replace(/\/+$/, "")}/ (${fileKeys.length} ${fileKeys.length === 1 ? "file" : "files"})`
          : `${folder.replace(/\/+$/, "")}/`
        : fileKeys.length > 0
          ? `${fileKeys.length} ${fileKeys.length === 1 ? "file" : "files"}`
          : "(no file)");
    return {
      key,
      file,
      madeBy: textOrNull(p.made_by),
      madeFrom: textOrNull(p.made_from),
      projectionClass: p.versioned === true || p.state === "versioned" ? "versioned" : "derived",
    };
  });
}

/** Containment groups, grouped by predicate in first-seen order. */
export function groupContainment(groups: ContainmentGroup[]): PredicateGroup[] {
  const byPredicate = new Map<string, PredicateGroup>();
  for (const g of groups) {
    let entry = byPredicate.get(g.predicate);
    if (!entry) {
      entry = { predicate: g.predicate, groups: [], memberTotal: 0 };
      byPredicate.set(g.predicate, entry);
    }
    entry.groups.push({
      edgeId: g.edgeId,
      containerId: g.containerId,
      containerLabel: g.containerLabel,
      groupedBy: g.groupedBy ?? null,
      memberCount: g.memberIds.length,
    });
    entry.memberTotal += g.memberIds.length;
  }
  return [...byPredicate.values()];
}

export function buildDrillDown(
  bundle: LoadedBundle,
  groups: ContainmentGroup[],
  bindings: PaneBinding[],
): DrillDown {
  const { locks, openFiles } = lockEntries(bundle);
  return {
    bundleId: bundle.id,
    summary: manifestSummary(bundle),
    locks,
    openFiles,
    projections: projectionEntries(bundle),
    containment: groupContainment(groups),
    panes: bindings.filter((p) => p.bundleId === bundle.id),
  };
}

// --- Small helpers the panel uses -------------------------------------------

/** Closed edge ids after toggling one: closed becomes open, open becomes closed. */
export function toggleClosedEdge(closed: readonly string[], edgeId: string): string[] {
  return closed.includes(edgeId) ? closed.filter((id) => id !== edgeId) : [...closed, edgeId];
}
