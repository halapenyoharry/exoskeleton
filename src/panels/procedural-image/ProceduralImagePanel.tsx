// Procedural image: a surface, and patterns applied to it in layers.
//
// Inside the panel is a small Dockview of its own with four panes that can be
// dragged, stacked as tabs and resized:
//
//   view      the picture
//   surface   which surface, its clock, and the layers on it
//   pattern   the selected layer: which pattern, how it is applied, its dials
//   save      the recipe to a file and back, and a picture of the view
//
// The recipe (recipe.ts) is the whole state. It lives in this pane's own
// params beside the pane arrangement, so any number of these can be open at
// once and each is its own thing.
import {
  DockviewDefaultTab,
  DockviewReact,
  themeGithubDark,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from "dockview-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { copyText, errorText } from "../../utils/file-io.ts";
import { openRecipe, recipeName, recipeText, savePng, saveRecipe } from "./export.ts";
import type { Dial } from "./generator.ts";
import { conform } from "./generator.ts";
import { type Applied, DEFAULT_PATTERN, findPattern, patterns, patternValues } from "./patterns.ts";
import { defaultRecipe, type Layer, newLayer, type Recipe, tidy } from "./recipe.ts";
import { hasFlipJoin, type OneSidedRelief } from "./relief-geometry.ts";
import { createStage, type Stage } from "./stage.ts";
import { findSurface, surfaces } from "./surfaces.ts";
import "./ProceduralImagePanel.css";

export interface ProceduralImageParams {
  recipe?: Recipe;
  /** Key of the layer the pattern pane shows. */
  selected?: string;
  /** The arrangement of the four panes, as Dockview saves it. */
  layout?: unknown;
}

export const proceduralImageDefaults: ProceduralImageParams = {};

const AMOUNT: Record<Applied, { label: string; max: number }> = {
  colour: { label: "Opacity", max: 100 },
  height: { label: "Relief", max: 200 },
  parts: { label: "Part height", max: 200 },
};

interface Harness {
  recipe: Recipe;
  layer: Layer | undefined;
  notes: Record<string, string>;
  note: string;
  edit(change: (recipe: Recipe) => Recipe): void;
  editLayer(key: string, change: (layer: Layer) => Layer): void;
  select(key: string): void;
  press(id: string): void;
  resetView(): void;
  setCanvas(el: HTMLCanvasElement | null): void;
  save(): void;
  open(): void;
  copy(): void;
  picture(): void;
}

const HarnessCtx = createContext<Harness | null>(null);
const useHarness = () => useContext(HarnessCtx);

function TextDial({
  dial,
  value,
  onApply,
}: {
  dial: Dial;
  value: string;
  onApply: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="pi-field">
      <label className="pi-label" htmlFor={`pi-${dial.id}`}>
        {dial.label}
      </label>
      <textarea
        id={`pi-${dial.id}`}
        className="pi-text"
        spellCheck={false}
        value={draft}
        placeholder={dial.type === "text" ? dial.hint : undefined}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="pi-row">
        <button type="button" className="pp-btn" onClick={() => onApply(draft)}>
          Use it
        </button>
        <button type="button" className="pp-btn" onClick={() => onApply("")}>
          Clear
        </button>
      </div>
    </div>
  );
}

function DialControl({ dial, layer }: { dial: Dial; layer: Layer }) {
  const h = useHarness();
  if (!h) return null;
  const id = `pi-${dial.id}`;
  const value = layer.values[dial.id];
  const change = (raw: unknown) => {
    const next = conform(dial, raw);
    if (next === undefined || next === value) return;
    h.editLayer(layer.key, (l) => ({ ...l, values: { ...l.values, [dial.id]: next } }));
  };
  switch (dial.type) {
    case "trigger":
      return (
        <button type="button" className="pp-btn" onClick={() => h.press(dial.id)}>
          {dial.label}
        </button>
      );
    case "range":
      return (
        <div className="pi-field">
          <label className="pi-label" htmlFor={id}>
            <span>{dial.label}</span>
            <span className="pi-value">
              {String(value)}
              {dial.unit ?? ""}
            </span>
          </label>
          <input
            id={id}
            className="pp-dial"
            type="range"
            min={dial.min}
            max={dial.max}
            step={dial.step}
            value={Number(value)}
            onChange={(e) => change(Number(e.target.value))}
          />
        </div>
      );
    case "seed":
      return (
        <div className="pi-field">
          <label className="pi-label" htmlFor={id}>
            {dial.label}
          </label>
          <div className="pi-row">
            <input
              id={id}
              className="pi-number"
              type="number"
              min={0}
              step={1}
              value={Number(value)}
              onChange={(e) => change(Number(e.target.value))}
            />
            <button
              type="button"
              className="pp-btn"
              onClick={() => change(Math.floor(Math.random() * 1_000_000))}
            >
              New
            </button>
          </div>
        </div>
      );
    case "choice":
      return (
        <div className="pi-field">
          <label className="pi-label" htmlFor={id}>
            {dial.label}
          </label>
          <select
            id={id}
            className="pp-select"
            value={String(value)}
            onChange={(e) => change(e.target.value)}
          >
            {dial.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      );
    case "toggle":
      return (
        <label className="pi-check" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => change(e.target.checked)}
          />
          {dial.label}
        </label>
      );
    case "color":
      return (
        <div className="pi-field">
          <label className="pi-label" htmlFor={id}>
            {dial.label}
          </label>
          <input
            id={id}
            className="pi-color"
            type="color"
            value={String(value)}
            onChange={(e) => change(e.target.value)}
          />
        </div>
      );
    case "text":
      return <TextDial dial={dial} value={String(value)} onApply={change} />;
  }
}

function layerName(layer: Layer): string {
  return `${findPattern(layer.pattern).title} as ${layer.as}`;
}

function SurfacePane() {
  const h = useHarness();
  if (!h) return null;
  const { recipe } = h;
  const surface = findSurface(recipe.surface);
  const move = (key: string, by: number) =>
    h.edit((r) => {
      const at = r.layers.findIndex((l) => l.key === key);
      const to = at + by;
      if (at < 0 || to < 0 || to >= r.layers.length) return r;
      const layers = [...r.layers];
      [layers[at], layers[to]] = [layers[to], layers[at]];
      return { ...r, layers };
    });
  return (
    <div className="pi-pane">
      <div className="pi-field">
        <label className="pi-label" htmlFor="pi-surface">
          Surface
        </label>
        <select
          id="pi-surface"
          className="pp-select"
          value={surface.id}
          onChange={(e) => h.edit((r) => ({ ...r, surface: e.target.value }))}
        >
          {surfaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <p className="pi-summary">{surface.summary}</p>
      </div>
      <label className="pi-check" htmlFor="pi-turning">
        <input
          id="pi-turning"
          type="checkbox"
          checked={recipe.turning}
          onChange={(e) => h.edit((r) => ({ ...r, turning: e.target.checked }))}
        />
        Turn slowly
      </label>
      <label className="pi-check" htmlFor="pi-inside">
        <input
          id="pi-inside"
          type="checkbox"
          checked={recipe.inside}
          onChange={(e) => h.edit((r) => ({ ...r, inside: e.target.checked }))}
        />
        Parts on the inside
      </label>
      {hasFlipJoin(surface.joins) && (
        <div className="pi-field">
          <label className="pi-label" htmlFor="pi-one-sided-relief">
            Parts and relief on one-sided surfaces
          </label>
          <select
            id="pi-one-sided-relief"
            className="pp-select"
            value={recipe.oneSidedRelief}
            onChange={(e) =>
              h.edit((r) => ({ ...r, oneSidedRelief: e.target.value as OneSidedRelief }))
            }
          >
            <option value="both">Both faces</option>
            <option value="flip">Flips across the join</option>
            <option value="one-way">One way (keeps the gap)</option>
          </select>
        </div>
      )}
      <label className="pi-check" htmlFor="pi-running">
        <input
          id="pi-running"
          type="checkbox"
          checked={recipe.running}
          onChange={(e) => h.edit((r) => ({ ...r, running: e.target.checked }))}
        />
        Clock running
      </label>
      <div className="pi-field">
        <label className="pi-label" htmlFor="pi-speed">
          <span>Clock speed</span>
          <span className="pi-value">{recipe.speed}×</span>
        </label>
        <input
          id="pi-speed"
          className="pp-dial"
          type="range"
          min={0}
          max={3}
          step={0.1}
          value={recipe.speed}
          onChange={(e) => h.edit((r) => ({ ...r, speed: Number(e.target.value) }))}
        />
      </div>
      <button type="button" className="pp-btn" onClick={h.resetView}>
        Reset view
      </button>

      <div className="pi-field pi-section">
        <span className="pi-label">Layers, top first</span>
        {recipe.layers.length === 0 && <p className="pi-summary">No layers: the bare surface.</p>}
        {[...recipe.layers].reverse().map((layer) => (
          <div
            key={layer.key}
            className={`pi-layer${h.layer?.key === layer.key ? " pi-layer--on" : ""}`}
          >
            <input
              type="checkbox"
              aria-label={`Show ${layerName(layer)}`}
              checked={layer.on}
              onChange={(e) => h.editLayer(layer.key, (l) => ({ ...l, on: e.target.checked }))}
            />
            <button type="button" className="pi-layer-name" onClick={() => h.select(layer.key)}>
              {layerName(layer)}
            </button>
            <button
              type="button"
              className="pi-mini"
              aria-label="Move up"
              onClick={() => move(layer.key, 1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="pi-mini"
              aria-label="Move down"
              onClick={() => move(layer.key, -1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="pi-mini"
              aria-label={`Remove ${layerName(layer)}`}
              onClick={() =>
                h.edit((r) => ({ ...r, layers: r.layers.filter((l) => l.key !== layer.key) }))
              }
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="pp-btn"
          onClick={() => {
            const layer = newLayer(DEFAULT_PATTERN);
            h.edit((r) => ({ ...r, layers: [...r.layers, layer] }));
            h.select(layer.key);
          }}
        >
          Add a layer
        </button>
      </div>
    </div>
  );
}

function PatternPane() {
  const h = useHarness();
  if (!h) return null;
  const layer = h.layer;
  if (!layer) {
    return (
      <div className="pi-pane">
        <p className="pi-summary">Add a layer in the surface pane to give the surface a pattern.</p>
      </div>
    );
  }
  const pattern = findPattern(layer.pattern);
  const amount = AMOUNT[layer.as];
  return (
    <div className="pi-pane">
      <div className="pi-field">
        <label className="pi-label" htmlFor="pi-pattern">
          Pattern
        </label>
        <select
          id="pi-pattern"
          className="pp-select"
          value={pattern.id}
          onChange={(e) => {
            const next = findPattern(e.target.value);
            h.editLayer(layer.key, (l) => ({
              ...l,
              pattern: next.id,
              as: next.applies.includes(l.as) ? l.as : next.applies[0],
              values: patternValues(next, undefined),
            }));
          }}
        >
          {patterns.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <p className="pi-summary">{pattern.summary}</p>
      </div>
      {pattern.applies.length > 1 && (
        <div className="pi-field">
          <label className="pi-label" htmlFor="pi-as">
            Applied as
          </label>
          <select
            id="pi-as"
            className="pp-select"
            value={layer.as}
            onChange={(e) =>
              h.editLayer(layer.key, (l) => ({ ...l, as: e.target.value as Applied }))
            }
          >
            {pattern.applies.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="pi-field">
        <label className="pi-label" htmlFor="pi-amount">
          <span>{amount.label}</span>
          <span className="pi-value">{Math.min(layer.amount, amount.max)}%</span>
        </label>
        <input
          id="pi-amount"
          className="pp-dial"
          type="range"
          min={0}
          max={amount.max}
          step={1}
          value={Math.min(layer.amount, amount.max)}
          onChange={(e) =>
            h.editLayer(layer.key, (l) => ({ ...l, amount: Number(e.target.value) }))
          }
        />
      </div>
      <div className="pi-field pi-section">
        {pattern.dials.map((dial) => (
          <DialControl key={`${layer.key}:${pattern.id}:${dial.id}`} dial={dial} layer={layer} />
        ))}
        <span className="pi-note" role="status">
          {h.notes[layer.key] ?? ""}
        </span>
      </div>
    </div>
  );
}

function SavePane() {
  const h = useHarness();
  if (!h) return null;
  return (
    <div className="pi-pane">
      <div className="pi-row">
        <button type="button" className="pp-btn" onClick={h.save}>
          Save recipe
        </button>
        <button type="button" className="pp-btn" onClick={h.open}>
          Open recipe
        </button>
        <button type="button" className="pp-btn" onClick={h.copy}>
          Copy recipe
        </button>
        <button type="button" className="pp-btn" onClick={h.picture}>
          Save picture
        </button>
      </div>
      <span className="pi-note" role="status">
        {h.note}
      </span>
    </div>
  );
}

function ViewPane() {
  const h = useHarness();
  return (
    <div className="pi-view">
      <canvas ref={h?.setCanvas} />
    </div>
  );
}

const panes = { view: ViewPane, surface: SurfacePane, pattern: PatternPane, save: SavePane };
const PANE_IDS = Object.keys(panes);

/** The four panes are not closable: there is no menu here to bring one back. */
function PaneTab(props: IDockviewPanelHeaderProps) {
  return <DockviewDefaultTab {...props} hideClose />;
}

/**
 * First arrangement. With room, the three control panes stack beside the
 * view. In a short pane they share one column as tabs; in a narrow one they
 * sit above the view as tabs.
 */
function arrange(api: DockviewApi, width: number, height: number) {
  const narrow = width > 0 && width < 560;
  const tabbed = narrow || (height > 0 && height < 640);
  api.addPanel({ id: "view", component: "view", title: "view" });
  api.addPanel({
    id: "surface",
    component: "surface",
    title: "surface",
    position: { referencePanel: "view", direction: narrow ? "above" : "left" },
    ...(narrow ? { initialHeight: 230 } : { initialWidth: 270 }),
  });
  api.addPanel({
    id: "pattern",
    component: "pattern",
    title: "pattern",
    position: { referencePanel: "surface", direction: tabbed ? "within" : "below" },
  });
  api.addPanel({
    id: "save",
    component: "save",
    title: "save",
    position: { referencePanel: "pattern", direction: tabbed ? "within" : "below" },
    ...(tabbed ? {} : { initialHeight: 130 }),
  });
  if (tabbed) api.getPanel("surface")?.api.setActive();
}

export default function ProceduralImagePanel(props: IDockviewPanelProps<ProceduralImageParams>) {
  const { api } = props;
  const [recipe, setRecipe] = useState<Recipe>(() =>
    props.params?.recipe ? tidy(props.params.recipe) : defaultRecipe(),
  );
  const [selected, setSelected] = useState<string | undefined>(props.params?.selected);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(api.isVisible);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const stageRef = useRef<Stage | null>(null);
  const layoutRef = useRef<unknown>(props.params?.layout);
  const recipeRef = useRef(recipe);
  recipeRef.current = recipe;

  const layer =
    recipe.layers.find((l) => l.key === selected) ?? recipe.layers[recipe.layers.length - 1];

  useEffect(() => {
    api.updateParameters({ recipe, selected: layer?.key, layout: layoutRef.current });
  }, [api, recipe, layer?.key]);

  useEffect(() => {
    const sub = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    return () => sub.dispose();
  }, [api]);

  // The stage lives as long as its canvas does.
  useEffect(() => {
    if (!canvas) return;
    const box = canvas.parentElement;
    let stage: Stage;
    try {
      stage = createStage(
        canvas,
        Math.max(2, box?.clientWidth ?? 2),
        Math.max(2, box?.clientHeight ?? 2),
      );
    } catch (err) {
      setNote(`The view could not start: ${errorText(err)}`);
      return;
    }
    stageRef.current = stage;
    stage.show(recipeRef.current);
    const observer = new ResizeObserver(() => {
      if (box) stage.resize(box.clientWidth, box.clientHeight);
    });
    if (box) observer.observe(box);
    const ticker = window.setInterval(() => {
      const next = stage.notes();
      setNotes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, 500);
    return () => {
      window.clearInterval(ticker);
      observer.disconnect();
      stage.dispose();
      stageRef.current = null;
    };
  }, [canvas]);

  useEffect(() => {
    stageRef.current?.show(recipe);
  }, [recipe]);

  useEffect(() => {
    stageRef.current?.setVisible(visible);
  }, [visible]);

  const edit = useCallback((change: (r: Recipe) => Recipe) => setRecipe((r) => change(r)), []);
  const editLayer = useCallback(
    (key: string, change: (l: Layer) => Layer) =>
      setRecipe((r) => ({ ...r, layers: r.layers.map((l) => (l.key === key ? change(l) : l)) })),
    [],
  );

  const say = (text: string) => {
    setNote(text);
    window.setTimeout(() => setNote((now) => (now === text ? "" : now)), 2500);
  };
  const attempt = async (done: string, work: () => Promise<boolean | void> | boolean | void) => {
    try {
      if ((await work()) !== false) say(done);
    } catch (err) {
      setNote(errorText(err));
    }
  };

  const harness: Harness = {
    recipe,
    layer,
    notes,
    note,
    edit,
    editLayer,
    select: setSelected,
    press: (id) => {
      if (layer) stageRef.current?.trigger(layer.key, id);
    },
    resetView: () => stageRef.current?.resetView(),
    setCanvas,
    save: () => attempt("Recipe saved", () => saveRecipe(recipeRef.current)),
    open: () =>
      attempt("Recipe opened", async () => {
        const opened = await openRecipe();
        if (!opened) return false;
        setRecipe(opened);
        setSelected(opened.layers[opened.layers.length - 1]?.key);
      }),
    copy: () => attempt("Recipe copied", () => copyText(recipeText(recipeRef.current))),
    picture: () =>
      attempt("Picture saved", () => {
        const url = stageRef.current?.png();
        if (!url) throw new Error("There is no picture to save yet.");
        savePng(recipeName(recipeRef.current), url);
      }),
  };

  const [onReady] = useState(() => (e: DockviewReadyEvent) => {
    let restored = false;
    if (layoutRef.current) {
      try {
        e.api.fromJSON(layoutRef.current as Parameters<DockviewApi["fromJSON"]>[0]);
        restored = PANE_IDS.every((id) => e.api.getPanel(id));
      } catch {
        restored = false;
      }
      if (!restored) e.api.clear();
    }
    if (!restored) arrange(e.api, api.width, api.height);
    let timer = 0;
    e.api.onDidLayoutChange(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        layoutRef.current = e.api.toJSON();
        api.updateParameters({ layout: layoutRef.current });
      }, 300);
    });
  });

  return (
    <HarnessCtx.Provider value={harness}>
      <div className="pi-root">
        <DockviewReact
          theme={themeGithubDark}
          components={panes}
          defaultTabComponent={PaneTab}
          onReady={onReady}
          disableFloatingGroups
          hideBorders
        />
      </div>
    </HarnessCtx.Provider>
  );
}
