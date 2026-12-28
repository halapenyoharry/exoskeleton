import {
  type ClipboardEvent,
  type DragEvent,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { panelAccent, panelGlyph } from "../../ColoredTab";
import { collectDroppedEntries, type DropEntry, type DropFile } from "../../bundle/drop-entries";
import { BundleDrawerContext } from "./context";
import {
  buildDrillDown,
  buildPatchbayView,
  type BundleCard,
  type BundleCounts,
  type DrillDown,
  type PatchbayPaneRow,
  toggleClosedEdge,
} from "./drawer-model";
import type { BundleDrawerDriver, LoadedBundle, PaneBinding } from "./types";
import SignalPatchbayView from "../signal-patchbay/SignalPatchbayView";
import "./BundleDrawerPanel.css";

export { BundleDrawerContext } from "./context";

/**
 * The bundle drawer: a panel in the left edge group showing a two-column
 * patch bay of loaded bundles (left) and live viewer panes (right) in the
 * top view, and one bundle's manifest, locks, projections and containment
 * groups (drill-down).
 *
 * It holds no bundle state of its own. Everything comes from the
 * BundleDrawerDriver in BundleDrawerContext.
 */
export default function BundleDrawerPanel(_props: Partial<IDockviewPanelProps> = {}) {
  const driver = useContext(BundleDrawerContext);
  if (!driver) {
    return (
      <div className="bundle-drawer">
        <div className="bundle-drawer__scroll">
          <p className="bundle-drawer__empty">No bundle bus connected.</p>
        </div>
      </div>
    );
  }
  return <DrawerBody driver={driver} />;
}

/** Re-render whenever the bundle list or the pane bindings change. */
function useDriverSnapshot(driver: BundleDrawerDriver) {
  const read = useCallback(
    () => ({ bundles: driver.listBundles(), bindings: driver.listPaneBindings() }),
    [driver],
  );
  const [snap, setSnap] = useState(read);
  useEffect(() => {
    const refresh = () => setSnap(read());
    refresh();
    const offList = driver.onBundleListChange(refresh);
    const offPanes = driver.onPaneBindingsChange(refresh);
    return () => {
      offList();
      offPanes();
    };
  }, [driver, read]);
  return snap;
}

function DrawerBody({ driver }: { driver: BundleDrawerDriver }) {
  const { bundles, bindings } = useDriverSnapshot(driver);
  const [mode, setMode] = useState<"bundles" | "signals">("bundles");
  const [openBundleId, setOpenBundleId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [statusOk, setStatusOk] = useState(false);
  const [dragging, setDragging] = useState(false);

  const run = useCallback(async (what: string, fn: () => Promise<void>) => {
    setStatus(null);
    setStatusOk(false);
    try {
      await fn();
    } catch (err) {
      setStatus(`${what} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const say = (text: string, ok: boolean) => {
    setStatus(text);
    setStatusOk(ok);
  };

  const reportBatch = (added: string[], problems: string[], total: number) => {
    if (problems.length > 0) {
      const lead = added.length > 0 ? `Added ${added.length} of ${total}. ` : "";
      say(`${lead}${problems.join(" ")}`, false);
    } else if (added.length === 1) {
      say(`Added "${added[0]}".`, true);
    } else if (added.length > 1) {
      say(`Added ${added.length} bundles.`, true);
    }
  };

  /** Each piece of JSON text becomes a bundle, or says why not. */
  const addTexts = (items: { text: string; name?: string }[], skipped: string[] = []) => {
    const added: string[] = [];
    const problems: string[] = [...skipped];
    for (const { text, name } of items) {
      const r = driver.addJsonText(text, name);
      if (r.ok) added.push(r.title);
      else problems.push(r.reason);
    }
    reportBatch(added, problems, items.length + skipped.length);
  };

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };

  const onDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
  };

  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragging(false);

    // Collect FileSystemEntry handles synchronously before any await; the
    // DataTransferItemList clears once the drop event returns.
    const dtItems = Array.from(e.dataTransfer.items ?? []);
    const rawEntries: DropEntry[] = [];
    let sawItemsApi = false;
    for (const item of dtItems) {
      if (typeof item.webkitGetAsEntry === "function") {
        sawItemsApi = true;
        const entry = item.webkitGetAsEntry() as unknown as DropEntry | null;
        if (entry) rawEntries.push(entry);
      }
    }
    const fallbackFiles = Array.from(e.dataTransfer.files ?? []);
    if (rawEntries.length === 0 && fallbackFiles.length === 0) return;

    void (async () => {
      const added: string[] = [];
      const problems: string[] = [];
      let total = 0;

      let files: DropFile[] = fallbackFiles;
      if (sawItemsApi && rawEntries.length > 0) {
        const collected = await collectDroppedEntries(rawEntries);
        problems.push(...collected.errors);
        total += collected.errors.length;
        for (const folder of collected.folders) {
          total++;
          const r = await driver.addFolder(folder.name, folder.entries);
          if (r.ok) added.push(r.title);
          else problems.push(r.reason);
        }
        files = collected.files;
      }

      for (const file of files) {
        total++;
        if (!/\.json$/i.test(file.name)) {
          problems.push(`${file.name} is not a .src-bundle folder or a .json file.`);
          continue;
        }
        try {
          const text = await file.text();
          const r = driver.addJsonText(text, file.name);
          if (r.ok) added.push(r.title);
          else problems.push(r.reason);
        } catch {
          problems.push(`${file.name} could not be read.`);
        }
      }

      reportBatch(added, problems, total);
    })();
  };

  const onPaste = (e: ClipboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    const text = e.clipboardData.getData("text/plain");
    e.preventDefault();
    addTexts([{ text }]);
  };

  const openBundle = openBundleId ? bundles.find((b) => b.id === openBundleId) : undefined;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the drawer is the drop and paste target
    <div
      className={`bundle-drawer${dragging ? " bundle-drawer--drop" : ""}`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the drawer must hold focus so a paste lands on it
      tabIndex={0}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onPaste={onPaste}
    >
      <div className="bundle-drawer__scroll">
        <div className="bundle-drawer__mode-switch" role="tablist" aria-label="Drawer view mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bundles"}
            data-testid="bundle-drawer-mode-bundles"
            className={`bundle-drawer__mode-btn${mode === "bundles" ? " is-active" : ""}`}
            onClick={() => setMode("bundles")}
          >
            Bundles
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signals"}
            data-testid="bundle-drawer-mode-signals"
            className={`bundle-drawer__mode-btn${mode === "signals" ? " is-active" : ""}`}
            onClick={() => setMode("signals")}
          >
            Signals
          </button>
        </div>

        {mode === "signals" ? (
          <SignalPatchbayView compact onFocusPanel={(panelId) => driver.focusPane(panelId)} />
        ) : (
          <>
            {dragging && <p className="bundle-drawer__drop-note">Drop to add as bundles</p>}
            {status && (
              <p
                className={`bundle-drawer__status${statusOk ? " bundle-drawer__status--ok" : ""}`}
                role="status"
              >
                {status}
              </p>
            )}
            {openBundle ? (
              <DrillDownView
                driver={driver}
                bundle={openBundle}
                bindings={bindings}
                onBack={() => setOpenBundleId(null)}
                run={run}
              />
            ) : (
              <PatchbayViewPanel
                driver={driver}
                bundles={bundles}
                bindings={bindings}
                onOpen={setOpenBundleId}
                run={run}
                say={say}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

type Run = (what: string, fn: () => Promise<void>) => Promise<void>;

// --- Top view: two-column patch bay -----------------------------------------

function PatchbayViewPanel({
  driver,
  bundles,
  bindings,
  onOpen,
  run,
  say,
}: {
  driver: BundleDrawerDriver;
  bundles: LoadedBundle[];
  bindings: PaneBinding[];
  onOpen: (bundleId: string) => void;
  run: Run;
  say: (text: string, ok: boolean) => void;
}) {
  const view = useMemo(() => buildPatchbayView(bundles, bindings), [bundles, bindings]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hoveredBundleId, setHoveredBundleId] = useState<string | null>(null);

  const loadedSet = useMemo(() => new Set(bundles.map((b) => b.id)), [bundles]);
  const activeSelected = useMemo(
    () => selectedIds.filter((id) => loadedSet.has(id)),
    [selectedIds, loadedSet],
  );
  const selectedSet = useMemo(() => new Set(activeSelected), [activeSelected]);
  const highlightedBundleId =
    hoveredBundleId && loadedSet.has(hoveredBundleId)
      ? hoveredBundleId
      : activeSelected.length === 1
        ? activeSelected[0]
        : null;

  const toggleSelected = (bundleId: string) => {
    setSelectedIds((prev) =>
      prev.includes(bundleId) ? prev.filter((id) => id !== bundleId) : [...prev, bundleId],
    );
  };

  const onCombine = () => {
    const res = driver.combineBundles(activeSelected);
    if (res.ok) {
      setSelectedIds([]);
      say(`Combined into "${res.title}".`, true);
    } else {
      say(res.reason, false);
    }
  };

  const samples = driver.sampleSlugs();
  const served = driver.servedBundles?.() ?? [];
  const views = driver.viewComponents();

  return (
    <>
      <div className="bundle-drawer__toolbar">
        <button
          type="button"
          className="bundle-drawer__button"
          onClick={() => void run("Open folder", () => driver.openFolder())}
        >
          Open folder…
        </button>
        {(samples.length > 0 || served.length > 0) && (
          <select
            className="bundle-drawer__select bundle-drawer__toolbar-select"
            aria-label="Load sample"
            value=""
            onChange={(e) => {
              const choice = e.target.value;
              if (!choice) return;
              if (choice.startsWith("url:")) {
                const url = choice.slice(4);
                void run("Open bundle", async () => {
                  await driver.openServedBundle?.(url);
                });
              } else {
                void run("Load sample", () => driver.openSample(choice));
              }
            }}
          >
            <option value="">Load sample…</option>
            {samples.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.title}
              </option>
            ))}
            {served.length > 0 && (
              <optgroup label="Local src-bundles">
                {served.map((b) => (
                  <option key={b.manifestUrl} value={`url:${b.manifestUrl}`}>
                    {b.title}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        {activeSelected.length >= 2 && (
          <button
            type="button"
            className="bundle-drawer__button bundle-drawer__button--combine"
            onClick={onCombine}
            title="Combine selected bundles into one graph"
          >
            Combine ({activeSelected.length})
          </button>
        )}
      </div>

      <p className="bundle-drawer__hint">
        Drop .src-bundle folders or graph .json files here, or paste graph JSON.
      </p>

      <div className="bundle-drawer__patchbay">
        <div className="bundle-drawer__col bundle-drawer__col--bundles" data-col="bundles">
          <h3 className="bundle-drawer__col-heading">Bundles</h3>
          {view.cards.length === 0 ? (
            <p className="bundle-drawer__empty">No bundles loaded.</p>
          ) : (
            view.cards.map((card) => {
              const linked = highlightedBundleId === card.bundleId;
              const checked = selectedSet.has(card.bundleId);
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: hover highlights connected panes in the right column
                <section
                  key={card.bundleId}
                  data-bundle-id={card.bundleId}
                  className={`bundle-drawer__card${linked ? " bundle-drawer__card--linked" : ""}`}
                  onMouseEnter={() => setHoveredBundleId(card.bundleId)}
                  onMouseLeave={() =>
                    setHoveredBundleId((prev) => (prev === card.bundleId ? null : prev))
                  }
                >
                  <div className="bundle-drawer__card-head">
                    <input
                      type="checkbox"
                      className="bundle-drawer__check"
                      checked={checked}
                      onChange={() => toggleSelected(card.bundleId)}
                      aria-label={`Select ${card.title} to combine`}
                    />
                    <button
                      type="button"
                      className="bundle-drawer__card-title"
                      onClick={() => onOpen(card.bundleId)}
                      title="Show this bundle"
                    >
                      <span className="bundle-drawer__title-text">{card.title}</span>
                    </button>
                    <span
                      className={`bundle-drawer__port${card.panes.length > 0 ? " bundle-drawer__port--bound" : ""}`}
                      title={
                        card.panes.length > 0
                          ? `${card.panes.length} connected pane${card.panes.length === 1 ? "" : "s"}`
                          : "No connected panes"
                      }
                      aria-hidden="true"
                    />
                  </div>
                  <div className="bundle-drawer__card-meta">
                    <span className="bundle-drawer__badge">{card.kindBadge}</span>
                    <span className="bundle-drawer__counts">{countsText(card.counts)}</span>
                  </div>
                  {views.length > 0 && <NewViewSelect driver={driver} card={card} views={views} />}
                </section>
              );
            })
          )}
        </div>

        <div className="bundle-drawer__col bundle-drawer__col--panes" data-col="panes">
          <h3 className="bundle-drawer__col-heading">Panes</h3>
          <PatchbayPaneList
            driver={driver}
            panes={view.panes}
            bundles={bundles}
            highlightedBundleId={highlightedBundleId}
            onHoverBundle={setHoveredBundleId}
          />
        </div>
      </div>
    </>
  );
}

function PatchbayPaneList({
  driver,
  panes,
  bundles,
  highlightedBundleId,
  onHoverBundle,
}: {
  driver: BundleDrawerDriver;
  panes: PatchbayPaneRow[];
  bundles: LoadedBundle[];
  highlightedBundleId: string | null;
  onHoverBundle: (bundleId: string | null) => void;
}) {
  if (panes.length === 0) {
    return <p className="bundle-drawer__muted">No viewer panes open.</p>;
  }
  return (
    <ul className="bundle-drawer__list">
      {panes.map((row) => {
        const linked = row.bound && row.bundleId === highlightedBundleId;
        const accent = panelAccent(row.colorKey);
        const portColor = accent !== "inherit" ? accent : undefined;
        return (
          <li
            key={row.panelId}
            data-panel-id={row.panelId}
            data-bound={row.bound ? "true" : "false"}
            data-bundle-id={row.bundleId ?? ""}
            className={`bundle-drawer__pane${linked ? " bundle-drawer__pane--linked" : ""}`}
            onMouseEnter={() => {
              if (row.bundleId) onHoverBundle(row.bundleId);
            }}
            onMouseLeave={() => {
              if (row.bundleId) onHoverBundle(null);
            }}
          >
            <div className="bundle-drawer__pane-name" title={row.panelId}>
              <span
                className={`bundle-drawer__port${row.bound ? " bundle-drawer__port--bound" : ""}`}
                aria-hidden="true"
                style={
                  row.bound && portColor
                    ? { background: portColor, borderColor: portColor }
                    : undefined
                }
              />
              <span
                className="bundle-drawer__pane-glyph"
                aria-hidden="true"
                style={{ color: accent }}
              >
                {panelGlyph(row.colorKey)}
              </span>
              <span className="bundle-drawer__pane-label">{row.label}</span>
            </div>
            <select
              className="bundle-drawer__select bundle-drawer__pane-select"
              aria-label={`Bundle for ${row.label}`}
              value={row.bound && row.bundleId ? row.bundleId : ""}
              onChange={(e) => {
                if (e.target.value === "") driver.disconnectPane(row.panelId);
                else driver.rewirePane(row.panelId, e.target.value);
              }}
            >
              <option value="">— unbound —</option>
              {bundles.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title || b.slug || b.id}
                </option>
              ))}
            </select>
            <div className="bundle-drawer__pane-actions">
              {row.bound && (
                <button
                  type="button"
                  className="bundle-drawer__button bundle-drawer__button--compact"
                  onClick={() => driver.disconnectPane(row.panelId)}
                >
                  Unplug
                </button>
              )}
              <button
                type="button"
                className="bundle-drawer__button bundle-drawer__button--compact"
                onClick={() => driver.focusPane(row.panelId)}
              >
                Focus
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function NewViewSelect({
  driver,
  card,
  views,
}: {
  driver: BundleDrawerDriver;
  card: BundleCard;
  views: { id: string; title: string }[];
}) {
  return (
    <select
      className="bundle-drawer__select bundle-drawer__new-view"
      aria-label={`New view of ${card.title}`}
      value=""
      onChange={(e) => {
        if (e.target.value) driver.spawnView(e.target.value, card.bundleId);
      }}
    >
      <option value="">New view…</option>
      {views.map((v) => (
        <option key={v.id} value={v.id}>
          {v.title}
        </option>
      ))}
    </select>
  );
}

function countsText(c: BundleCounts): string {
  const parts = [`${c.nodes}n`, `${c.edges}e`, `${c.incidences}i`];
  if (c.shards > 0) parts.push(`${c.shards}s`);
  return parts.join(" · ");
}

// --- Drill-down -------------------------------------------------------------

function DrillDownView({
  driver,
  bundle,
  bindings,
  onBack,
  run,
}: {
  driver: BundleDrawerDriver;
  bundle: LoadedBundle;
  bindings: PaneBinding[];
  onBack: () => void;
  run: Run;
}) {
  const groups = useMemo(() => driver.listContainmentGroups(bundle.id), [driver, bundle]);
  const d: DrillDown = useMemo(
    () => buildDrillDown(bundle, groups, bindings),
    [bundle, groups, bindings],
  );
  // Closed edges have no change event; re-read them after each toggle.
  const [, setTick] = useState(0);
  const s = d.summary;

  const rows: [string, string | number | null][] = [
    ["Title", s.title],
    ["Author", s.author],
    ["Year", s.year],
    ["Kind", s.kind],
    ["Rights", s.rights],
    ["Version", s.version],
    ["Content held", s.contentHeld],
    ["Content root", s.contentRoot],
    ["Nodes", s.counts.nodes],
    ["Edges", s.counts.edges],
    ["Incidences", s.counts.incidences],
  ];
  if (s.counts.shards > 0) rows.push(["Shards", s.counts.shards]);

  return (
    <>
      <div className="bundle-drawer__toolbar">
        <button type="button" className="bundle-drawer__button" onClick={onBack}>
          ← All bundles
        </button>
      </div>

      <section className="bundle-drawer__card">
        <h3 className="bundle-drawer__heading">Manifest</h3>
        <dl className="bundle-drawer__summary">
          {rows.map(([label, value]) => (
            <div key={label} className="bundle-drawer__row">
              <dt>{label}</dt>
              <dd>{value === null ? "not given" : String(value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="bundle-drawer__card">
        <h3 className="bundle-drawer__heading">Locked files</h3>
        {d.locks.length === 0 ? (
          <p className="bundle-drawer__muted">No locked files.</p>
        ) : (
          <ul className="bundle-drawer__list">
            {d.locks.map((lock) => (
              <li key={lock.file} className="bundle-drawer__item">
                <span className="bundle-drawer__file">{lock.file}</span>
                <span className="bundle-drawer__note">
                  {lock.note === null ? "locked, no note" : lock.note}
                </span>
              </li>
            ))}
          </ul>
        )}
        {d.openFiles.length > 0 && (
          <>
            <h4 className="bundle-drawer__subheading">Open files</h4>
            <ul className="bundle-drawer__list">
              {d.openFiles.map((file) => (
                <li key={file} className="bundle-drawer__item">
                  <span className="bundle-drawer__file">{file}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="bundle-drawer__card">
        <h3 className="bundle-drawer__heading">Projections</h3>
        {d.projections.length === 0 ? (
          <p className="bundle-drawer__muted">No projections.</p>
        ) : (
          <ul className="bundle-drawer__list">
            {d.projections.map((p) => (
              <li key={p.key} className="bundle-drawer__item">
                <span className="bundle-drawer__file">
                  {p.key}: {p.file}
                </span>
                <span className="bundle-drawer__badge">{p.projectionClass}</span>
                {p.madeBy && <span className="bundle-drawer__note">made by {p.madeBy}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="bundle-drawer__card">
        <h3 className="bundle-drawer__heading">Containment groups</h3>
        {d.containment.length === 0 && (
          <p className="bundle-drawer__muted">No containment groups.</p>
        )}
        {d.containment.length > 0 && d.panes.length === 0 && (
          <p className="bundle-drawer__muted">Connect a pane to open or close groups.</p>
        )}
        {d.containment.map((pg) => (
          <div key={pg.predicate} className="bundle-drawer__predicate">
            <h4 className="bundle-drawer__subheading">
              {pg.predicate} ({pg.groups.length} groups, {pg.memberTotal} members)
            </h4>
            <ul className="bundle-drawer__list">
              {pg.groups.map((g) => (
                <li key={g.edgeId} className="bundle-drawer__item">
                  <span className="bundle-drawer__file">
                    {g.containerLabel} ({g.memberCount} members)
                    {g.groupedBy ? `, grouped by ${g.groupedBy}` : ""}
                  </span>
                  {d.panes.map((pane) => {
                    const closed = driver.getPaneClosedEdges(pane.panelId);
                    const isClosed = closed.includes(g.edgeId);
                    const name = pane.title || pane.panelId;
                    return (
                      <button
                        key={pane.panelId}
                        type="button"
                        className="bundle-drawer__button bundle-drawer__toggle"
                        aria-pressed={isClosed}
                        title={
                          isClosed ? `Open this group in ${name}` : `Close this group in ${name}`
                        }
                        onClick={() => {
                          driver.setPaneClosedEdges(
                            pane.panelId,
                            toggleClosedEdge(closed, g.edgeId),
                          );
                          setTick((t) => t + 1);
                        }}
                      >
                        {name}: {isClosed ? "closed" : "open"}
                      </button>
                    );
                  })}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <div className="bundle-drawer__toolbar">
        <button
          type="button"
          className="bundle-drawer__button"
          onClick={() => void run("Export", () => driver.exportBundle(bundle.id))}
        >
          Export
        </button>
        <button
          type="button"
          className="bundle-drawer__button bundle-drawer__button--danger"
          onClick={() => {
            driver.removeBundle(bundle.id);
            onBack();
          }}
        >
          Remove
        </button>
      </div>
    </>
  );
}
