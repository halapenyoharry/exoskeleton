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
  buildTopView,
  type BundleCard,
  type BundleCounts,
  type DrillDown,
  toggleClosedEdge,
} from "./drawer-model";
import type { BundleDrawerDriver, LoadedBundle, PaneBinding } from "./types";
import "./BundleDrawerPanel.css";

export { BundleDrawerContext } from "./context";

/**
 * The bundle drawer: a panel in the left edge group showing every loaded
 * bundle and the panes wired to each (top view), and one bundle's manifest,
 * locks, projections and containment groups (drill-down).
 *
 * It holds no bundle state of its own. Everything comes from the
 * BundleDrawerDriver in BundleDrawerContext.
 */
export default function BundleDrawerPanel(_props: Partial<IDockviewPanelProps> = {}) {
  const driver = useContext(BundleDrawerContext);
  if (!driver) {
    return (
      <div className="bundle-drawer">
        <p className="bundle-drawer__empty">No bundle bus connected.</p>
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
        <TopViewList
          driver={driver}
          bundles={bundles}
          bindings={bindings}
          onOpen={setOpenBundleId}
          run={run}
        />
      )}
    </div>
  );
}

type Run = (what: string, fn: () => Promise<void>) => Promise<void>;

// --- Top view ---------------------------------------------------------------

function TopViewList({
  driver,
  bundles,
  bindings,
  onOpen,
  run,
}: {
  driver: BundleDrawerDriver;
  bundles: LoadedBundle[];
  bindings: PaneBinding[];
  onOpen: (bundleId: string) => void;
  run: Run;
}) {
  const view = useMemo(() => buildTopView(bundles, bindings), [bundles, bindings]);
  const samples = driver.sampleSlugs();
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
        {samples.length > 0 && (
          <select
            className="bundle-drawer__select"
            aria-label="Load sample"
            value=""
            onChange={(e) => {
              const slug = e.target.value;
              if (slug) void run("Load sample", () => driver.openSample(slug));
            }}
          >
            <option value="">Load sample…</option>
            {samples.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {view.cards.length === 0 && (
        <p className="bundle-drawer__empty">No bundles loaded. Open a folder or load a sample.</p>
      )}
      <p className="bundle-drawer__hint">
        Drop .src-bundle folders or graph .json files here, or click here and paste graph JSON.
      </p>

      {view.cards.map((card) => (
        <section key={card.bundleId} className="bundle-drawer__card">
          <button
            type="button"
            className="bundle-drawer__card-title"
            onClick={() => onOpen(card.bundleId)}
            title="Show this bundle"
          >
            <span className="bundle-drawer__title-text">{card.title}</span>
            <span className="bundle-drawer__badge">{card.kindBadge}</span>
          </button>
          <p className="bundle-drawer__counts">{countsText(card.counts)}</p>
          <PaneList driver={driver} panes={card.panes} bundles={bundles} />
          {views.length > 0 && <NewViewSelect driver={driver} card={card} views={views} />}
        </section>
      ))}

      {view.unboundPanes.length > 0 && (
        <section className="bundle-drawer__card">
          <h3 className="bundle-drawer__heading">Panes on no loaded bundle</h3>
          <PaneList driver={driver} panes={view.unboundPanes} bundles={bundles} />
        </section>
      )}
    </>
  );
}

function PaneList({
  driver,
  panes,
  bundles,
}: {
  driver: BundleDrawerDriver;
  panes: PaneBinding[];
  bundles: LoadedBundle[];
}) {
  if (panes.length === 0) {
    return <p className="bundle-drawer__muted">No panes on this bundle.</p>;
  }
  const seen = new Map<string, number>();
  const rows = panes.map((pane) => {
    const bundle = bundles.find((b) => b.id === pane.bundleId);
    const kindTitle = pane.title || pane.panelId;
    const base = bundle
      ? `${kindTitle}: ${bundle.title || bundle.slug || bundle.id}`
      : `${kindTitle}:`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const label = count > 1 ? `${base} · ${count}` : base;
    const colorKey = pane.component || pane.panelId;
    return { pane, bound: bundle !== undefined, label, colorKey };
  });
  return (
    <ul className="bundle-drawer__list">
      {rows.map(({ pane, bound, label, colorKey }) => (
        <li key={pane.panelId} className="bundle-drawer__pane">
          <span className="bundle-drawer__pane-name" title={pane.panelId}>
            <span
              className="bundle-drawer__pane-glyph"
              aria-hidden="true"
              style={{ color: panelAccent(colorKey) }}
            >
              {panelGlyph(colorKey)}
            </span>{" "}
            {label}
          </span>
          <select
            className="bundle-drawer__select"
            aria-label={`Bundle for ${label}`}
            value={bound ? pane.bundleId : ""}
            onChange={(e) => {
              if (e.target.value) driver.rewirePane(pane.panelId, e.target.value);
            }}
          >
            {!bound && <option value="">Choose bundle…</option>}
            {bundles.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title || b.slug || b.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="bundle-drawer__button"
            onClick={() => driver.focusPane(pane.panelId)}
          >
            Focus
          </button>
        </li>
      ))}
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
  const parts = [`${c.nodes} nodes`, `${c.edges} edges`, `${c.incidences} incidences`];
  if (c.shards > 0) parts.push(`${c.shards} shards`);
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
