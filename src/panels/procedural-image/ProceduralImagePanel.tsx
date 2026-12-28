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
import {
  argsToValue,
  describeDials,
  encodeSegment,
  findNode,
  mergeNodes,
  panelBase,
  type OscNode,
} from "../../osc/describe.ts";
import { publishDescription, withdrawDescription } from "../../osc/described.ts";
import { subscribeOsc, type OscArg } from "../../osc/index.ts";
import { registerPanelControls, updatePanelControls } from "../../panes-visibility.ts";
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
  /** Whether control panels ("surface", "pattern", "save") are shown. */
  controlsVisible?: boolean;
}

export const proceduralImageDefaults: ProceduralImageParams = {};

const AMOUNT: Record<Applied, { label: string; max: number }> = {
  colour: { label: "Opacity", max: 100 },
  height: { label: "Relief", max: 200 },
  parts: { label: "Part height", max: 200 },
};

const ONE_SIDED_RELIEF_OPTIONS: { value: OneSidedRelief; label: string }[] = [
  { value: "both", label: "Both faces" },
  { value: "flip", label: "Flips across the join" },
  { value: "one-way", label: "One way (keeps the gap)" },
];

function describeRecipePanel(base: string, recipe: Recipe): OscNode {
  const surface = findSurface(recipe.surface);
  const surfaceBase = `${base}/surface`;
  const surfaceContents: Record<string, OscNode> = {
    surface: {
      FULL_PATH: `${surfaceBase}/surface`,
      DESCRIPTION: "Surface",
      TYPE: "s",
      RANGE: [{ VALS: surfaces.map((s) => s.id) }],
      EXO_LABELS: surfaces.map((s) => s.title),
      VALUE: [surface.id],
      ACCESS: 3,
    },
    turning: {
      FULL_PATH: `${surfaceBase}/turning`,
      DESCRIPTION: "Turn slowly",
      TYPE: "T",
      VALUE: [recipe.turning],
      ACCESS: 3,
    },
    inside: {
      FULL_PATH: `${surfaceBase}/inside`,
      DESCRIPTION: "Parts on the inside",
      TYPE: "T",
      VALUE: [recipe.inside],
      ACCESS: 3,
    },
    running: {
      FULL_PATH: `${surfaceBase}/running`,
      DESCRIPTION: "Clock running",
      TYPE: "T",
      VALUE: [recipe.running],
      ACCESS: 3,
    },
    speed: {
      FULL_PATH: `${surfaceBase}/speed`,
      DESCRIPTION: "Clock speed",
      TYPE: "f",
      RANGE: [{ MIN: 0, MAX: 3 }],
      EXO_STEP: 0.1,
      VALUE: [recipe.speed],
      ACCESS: 3,
    },
  };
  if (hasFlipJoin(surface.joins)) {
    surfaceContents.one_sided_relief = {
      FULL_PATH: `${surfaceBase}/one_sided_relief`,
      DESCRIPTION: "Parts and relief on one-sided surfaces",
      TYPE: "s",
      RANGE: [{ VALS: ONE_SIDED_RELIEF_OPTIONS.map((o) => o.value) }],
      EXO_LABELS: ONE_SIDED_RELIEF_OPTIONS.map((o) => o.label),
      VALUE: [recipe.oneSidedRelief],
      ACCESS: 3,
    };
  }

  const layerContents: Record<string, OscNode> = {};
  for (const layer of recipe.layers) {
    const layerSeg = encodeSegment(layer.key);
    const layerBase = `${base}/layer/${layerSeg}`;
    const pattern = findPattern(layer.pattern);
    const amount = AMOUNT[layer.as];
    const dialsNode = describeDials(layerBase, pattern.dials, layer.values);
    const layerMeta: OscNode = {
      FULL_PATH: layerBase,
      CONTENTS: {
        on: {
          FULL_PATH: `${layerBase}/on`,
          DESCRIPTION: "Show layer",
          TYPE: "T",
          VALUE: [layer.on],
          ACCESS: 3,
        },
        amount: {
          FULL_PATH: `${layerBase}/amount`,
          DESCRIPTION: amount.label,
          TYPE: "f",
          RANGE: [{ MIN: 0, MAX: amount.max }],
          EXO_STEP: 1,
          VALUE: [Math.min(layer.amount, amount.max)],
          ACCESS: 3,
        },
      },
    };
    layerContents[layerSeg] = mergeNodes(dialsNode, layerMeta);
  }

  return {
    FULL_PATH: base,
    CONTENTS: {
      surface: {
        FULL_PATH: surfaceBase,
        CONTENTS: surfaceContents,
      },
      layer: {
        FULL_PATH: `${base}/layer`,
        CONTENTS: layerContents,
      },
    },
  };
}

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
const PI_CONTROL_IDS = ["surface", "pattern", "save"] as const;

/** Keep "view" permanent; individual control panels can be closed and restored. */
function PaneTab(props: IDockviewPanelHeaderProps) {
  return <DockviewDefaultTab {...props} hideClose={props.api.id === "view"} />;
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
  const controlsVisibleRef = useRef<boolean>(props.params?.controlsVisible !== false);
  const togglingRef = useRef<boolean>(false);
  const disposedRef = useRef<boolean>(false);
  const layoutTimerRef = useRef<number>(0);
  const innerApiRef = useRef<DockviewApi | null>(null);
  const [innerApi, setInnerApi] = useState<DockviewApi | null>(null);
  const recipeRef = useRef(recipe);
  recipeRef.current = recipe;

  const layer =
    recipe.layers.find((l) => l.key === selected) ?? recipe.layers[recipe.layers.length - 1];

  useEffect(() => {
    api.updateParameters({
      recipe,
      selected: layer?.key,
      layout: layoutRef.current,
      controlsVisible: controlsVisibleRef.current,
    });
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

  // Publish surface and layer controls over OSCQuery-shaped descriptions and apply incoming OSC writes.
  const panelId = api.id;
  const panelNodeRef = useRef<OscNode | null>(null);

  useEffect(() => {
    const node = describeRecipePanel(panelBase(panelId), recipe);
    panelNodeRef.current = node;
    publishDescription(panelId, "panel", node);
  }, [panelId, recipe]);

  useEffect(() => {
    const base = panelBase(panelId);
    const surfacePrefix = `${base}/surface/`;
    const layerPrefix = `${base}/layer/`;

    const handleSurface = (address: string, args: OscArg[]) => {
      const root = panelNodeRef.current;
      if (!root || !address.startsWith(surfacePrefix)) return;
      const target = findNode(root, address);
      if (!target) return;
      const val = argsToValue(target, args);
      if (val === undefined) return;
      const key = address.slice(surfacePrefix.length);
      switch (key) {
        case "surface":
          edit((r) => ({ ...r, surface: String(val) }));
          break;
        case "turning":
          edit((r) => ({ ...r, turning: Boolean(val) }));
          break;
        case "inside":
          edit((r) => ({ ...r, inside: Boolean(val) }));
          break;
        case "one_sided_relief":
          edit((r) => ({ ...r, oneSidedRelief: val as OneSidedRelief }));
          break;
        case "running":
          edit((r) => ({ ...r, running: Boolean(val) }));
          break;
        case "speed":
          edit((r) => ({ ...r, speed: Number(val) }));
          break;
      }
    };

    const handleLayer = (address: string, args: OscArg[]) => {
      const root = panelNodeRef.current;
      if (!root || !address.startsWith(layerPrefix)) return;
      const parts = address.slice(layerPrefix.length).split("/");
      if (parts.length !== 2) return;
      const [layerSeg, itemSeg] = parts;
      const targetLayer = recipeRef.current.layers.find((l) => encodeSegment(l.key) === layerSeg);
      if (!targetLayer) return;
      const target = findNode(root, address);
      if (!target) return;
      if (itemSeg === "on") {
        const val = argsToValue(target, args);
        if (val === undefined) return;
        editLayer(targetLayer.key, (l) => ({ ...l, on: Boolean(val) }));
        return;
      }
      if (itemSeg === "amount") {
        const val = argsToValue(target, args);
        if (val === undefined) return;
        editLayer(targetLayer.key, (l) => ({ ...l, amount: Number(val) }));
        return;
      }
      const dial = findPattern(targetLayer.pattern).dials.find(
        (d) => encodeSegment(d.id) === itemSeg,
      );
      if (!dial) return;
      if (dial.type === "trigger") {
        stageRef.current?.trigger(targetLayer.key, dial.id);
        return;
      }
      const decoded = argsToValue(target, args);
      if (decoded === undefined) return;
      const next = conform(dial, decoded);
      if (next === undefined || next === targetLayer.values[dial.id]) return;
      editLayer(targetLayer.key, (l) => ({
        ...l,
        values: { ...l.values, [dial.id]: next },
      }));
    };

    const u1 = subscribeOsc(`${base}/surface/*`, handleSurface);
    const u2 = subscribeOsc(`${base}/layer/*/*`, handleLayer);
    return () => {
      u1();
      u2();
      withdrawDescription(panelId, "panel");
    };
  }, [panelId, edit, editLayer]);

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

  const syncControlsRegistry = useCallback(() => {
    const dock = innerApiRef.current;
    updatePanelControls(api.id, {
      visible: controlsVisibleRef.current,
      sections: PI_CONTROL_IDS.map((id) => ({
        id,
        label: id,
        visible: Boolean(dock?.getPanel(id)),
      })),
    });
  }, [api.id]);

  const restoreOrArrange = useCallback(
    (dock: DockviewApi): boolean => {
      let restored = false;
      if (layoutRef.current) {
        try {
          dock.fromJSON(layoutRef.current as Parameters<DockviewApi["fromJSON"]>[0]);
          restored =
            Boolean(dock.getPanel("view")) &&
            PI_CONTROL_IDS.some((id) => Boolean(dock.getPanel(id)));
        } catch {
          restored = false;
        }
        if (!restored) dock.clear();
      }
      if (!restored) arrange(dock, api.width, api.height);
      return restored;
    },
    [api],
  );

  const toggleAllControls = useCallback(() => {
    const dock = innerApiRef.current;
    if (!dock) return;
    window.clearTimeout(layoutTimerRef.current);

    if (controlsVisibleRef.current) {
      if (PI_CONTROL_IDS.some((id) => Boolean(dock.getPanel(id)))) {
        layoutRef.current = dock.toJSON();
      }
      togglingRef.current = true;
      controlsVisibleRef.current = false;
      try {
        for (const p of [...dock.panels]) {
          if (p.id !== "view") dock.removePanel(p);
        }
        api.updateParameters({
          controlsVisible: false,
          ...(layoutRef.current ? { layout: layoutRef.current } : {}),
        });
      } finally {
        queueMicrotask(() => {
          togglingRef.current = false;
        });
      }
    } else {
      togglingRef.current = true;
      controlsVisibleRef.current = true;
      try {
        const restored = restoreOrArrange(dock);
        if (!restored || !layoutRef.current) {
          layoutRef.current = dock.toJSON();
        }
        api.updateParameters({ controlsVisible: true, layout: layoutRef.current });
      } finally {
        queueMicrotask(() => {
          togglingRef.current = false;
        });
      }
    }
    syncControlsRegistry();
  }, [api, restoreOrArrange, syncControlsRegistry]);

  const toggleControlSection = useCallback(
    (sectionId: string) => {
      if (!PI_CONTROL_IDS.includes(sectionId as (typeof PI_CONTROL_IDS)[number])) return;
      const dock = innerApiRef.current;
      if (!dock) return;
      window.clearTimeout(layoutTimerRef.current);
      const existing = dock.getPanel(sectionId);

      togglingRef.current = true;
      try {
        if (existing) {
          const remaining = PI_CONTROL_IDS.filter(
            (id) => id !== sectionId && Boolean(dock.getPanel(id)),
          );
          const becameEmpty = remaining.length === 0;
          if (becameEmpty) {
            layoutRef.current = dock.toJSON();
            dock.removePanel(existing);
            controlsVisibleRef.current = false;
            api.updateParameters({ controlsVisible: false, layout: layoutRef.current });
          } else {
            dock.removePanel(existing);
            layoutRef.current = dock.toJSON();
            api.updateParameters({ layout: layoutRef.current });
          }
        } else {
          controlsVisibleRef.current = true;
          const existingCtrl = PI_CONTROL_IDS.map((id) => dock.getPanel(id)).find(Boolean);
          if (
            !existingCtrl &&
            layoutRef.current &&
            typeof layoutRef.current === "object" &&
            "panels" in layoutRef.current &&
            sectionId in ((layoutRef.current as { panels?: Record<string, unknown> }).panels ?? {})
          ) {
            try {
              dock.fromJSON(layoutRef.current as Parameters<DockviewApi["fromJSON"]>[0]);
              for (const p of [...dock.panels]) {
                if (p.id !== "view" && p.id !== sectionId) dock.removePanel(p);
              }
            } catch {
              dock.clear();
            }
          }
          if (!dock.getPanel("view")) {
            dock.addPanel({ id: "view", component: "view", title: "view" });
          }
          if (!dock.getPanel(sectionId)) {
            const firstCtrl = PI_CONTROL_IDS.map((id) => dock.getPanel(id)).find(Boolean);
            const narrow = api.width > 0 && api.width < 560;
            dock.addPanel({
              id: sectionId,
              component: sectionId,
              title: sectionId,
              position: firstCtrl
                ? { referencePanel: firstCtrl.id, direction: "within" }
                : { referencePanel: "view", direction: narrow ? "above" : "left" },
              ...(!firstCtrl && (narrow ? { initialHeight: 230 } : { initialWidth: 270 })),
            });
          }
          dock.getPanel(sectionId)?.api.setActive();
          layoutRef.current = dock.toJSON();
          api.updateParameters({ controlsVisible: true, layout: layoutRef.current });
        }
      } finally {
        queueMicrotask(() => {
          togglingRef.current = false;
        });
      }
      syncControlsRegistry();
    },
    [api, syncControlsRegistry],
  );

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      window.clearTimeout(layoutTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const unregister = registerPanelControls(api.id, {
      visible: controlsVisibleRef.current,
      toggleAll: toggleAllControls,
      sections: PI_CONTROL_IDS.map((id) => ({
        id,
        label: id,
        visible: Boolean(innerApi?.getPanel(id)),
      })),
      toggleSection: toggleControlSection,
    });
    return () => unregister();
  }, [api.id, innerApi, toggleAllControls, toggleControlSection]);

  useEffect(() => {
    if (!innerApi) return;
    const d1 = innerApi.onDidLayoutChange(() => {
      if (disposedRef.current || togglingRef.current || !controlsVisibleRef.current) return;
      if (!PI_CONTROL_IDS.some((id) => Boolean(innerApi.getPanel(id)))) return;
      window.clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = window.setTimeout(() => {
        if (disposedRef.current || togglingRef.current || !controlsVisibleRef.current) return;
        if (!PI_CONTROL_IDS.some((id) => Boolean(innerApi.getPanel(id)))) return;
        layoutRef.current = innerApi.toJSON();
        api.updateParameters({ layout: layoutRef.current });
      }, 300);
    });
    const d2 = innerApi.onDidAddPanel(() => {
      if (!disposedRef.current) syncControlsRegistry();
    });
    const d3 = innerApi.onDidRemovePanel(() => {
      if (disposedRef.current) return;
      if (
        !togglingRef.current &&
        controlsVisibleRef.current &&
        !PI_CONTROL_IDS.some((id) => Boolean(innerApi.getPanel(id)))
      ) {
        window.clearTimeout(layoutTimerRef.current);
        controlsVisibleRef.current = false;
        api.updateParameters({
          controlsVisible: false,
          ...(layoutRef.current ? { layout: layoutRef.current } : {}),
        });
      }
      syncControlsRegistry();
    });
    return () => {
      d1.dispose();
      d2.dispose();
      d3.dispose();
    };
  }, [innerApi, api, syncControlsRegistry]);

  const [onReady] = useState(() => (e: DockviewReadyEvent) => {
    innerApiRef.current = e.api;
    togglingRef.current = true;
    try {
      const restored = restoreOrArrange(e.api);
      if (!restored) {
        layoutRef.current = e.api.toJSON();
      }
      if (!controlsVisibleRef.current) {
        for (const p of [...e.api.panels]) {
          if (p.id !== "view") e.api.removePanel(p);
        }
      }
    } finally {
      queueMicrotask(() => {
        togglingRef.current = false;
      });
    }
    setInnerApi(e.api);
  });

  return (
    <HarnessCtx.Provider value={harness}>
      <div className="pi-root">
        <DockviewReact
          theme={themeGithubDark}
          components={panes}
          defaultTabComponent={PaneTab}
          getTabContextMenuItems={({ panel }) => (panel.id === "view" ? [] : ["close", "float"])}
          onReady={onReady}
          floatingGroupBounds="boundedWithinViewport"
          hideBorders
        />
      </div>
    </HarnessCtx.Provider>
  );
}
