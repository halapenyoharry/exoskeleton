// Procedural image: one panel that loads any generator from ./generators.
//
//   Splitview (horizontal) inside the panel
//   ├ controls cell (snap: drag the sash past the minimum and it is gone)
//   │   generator picker, that generator's dials, channel, copy and save
//   └ view cell (LayoutPriority.High)
//       the element the generator draws into
//
// Everything a pane needs lives in its own params (generator, each
// generator's dial values, channel) and in this component's state, so any
// number of these can be open at once and each is its own thing.
//
// Channel: panes that share a channel name move dials of the same name
// together over OSC (/procedural-image/{channel}/{dial}). An empty channel
// keeps a pane to itself.
import {
  LayoutPriority,
  Orientation,
  SplitviewReact,
  themeGithubDark,
  type IDockviewPanelProps,
  type ISplitviewPanelProps,
  type SplitviewReadyEvent,
} from "dockview-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { type OscArg, sendOsc, subscribeOsc } from "../../osc/index.ts";
import { copyText, errorText } from "../../utils/file-io.ts";
import { exportName, recipeText, saveExport, savePng } from "./export.ts";
import {
  conform,
  defaultsOf,
  type Dial,
  type DialValue,
  type Generator,
  type GeneratorHandle,
} from "./generator.ts";
import { DEFAULT_GENERATOR, findGenerator, generators } from "./generators/index.ts";
import "./ProceduralImagePanel.css";

export interface ProceduralImageParams {
  generator?: string;
  /** Dial values, kept per generator so switching back restores them. */
  values?: Record<string, Record<string, DialValue>>;
  channel?: string;
}

export const proceduralImageDefaults: ProceduralImageParams = {
  generator: DEFAULT_GENERATOR,
  values: {},
  channel: "",
};

const cleanChannel = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .slice(0, 32);

const address = (channel: string, dial: string) => `/procedural-image/${channel}/${dial}`;

function toArg(value: DialValue): OscArg {
  if (typeof value === "number") return { type: "float", value };
  if (typeof value === "boolean") return { type: "bool", value };
  return { type: "string", value };
}

/** Stored values laid over the generator's defaults, each checked against its dial. */
function valuesFor(
  generator: Generator,
  stored: Record<string, DialValue> | undefined,
): Record<string, DialValue> {
  const out = defaultsOf(generator);
  for (const dial of generator.dials) {
    const value = stored ? conform(dial, stored[dial.id]) : undefined;
    if (value !== undefined) out[dial.id] = value;
  }
  return out;
}

interface Harness {
  generator: Generator;
  current: Record<string, DialValue>;
  channel: string;
  caps: { exports: string[]; png: boolean };
  note: string;
  pick(id: string): void;
  change(id: string, raw: unknown): void;
  press(id: string): void;
  setChannel(text: string): void;
  setHost(el: HTMLDivElement | null): void;
  copyRecipe(): void;
  copyExport(label: string): void;
  saveExport(label: string): void;
  savePng(): void;
}

const HarnessCtx = createContext<Harness | null>(null);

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

function DialControl({ dial }: { dial: Dial }) {
  const h = useContext(HarnessCtx);
  if (!h) return null;
  const id = `pi-${dial.id}`;
  const value = h.current[dial.id];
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
            onChange={(e) => h.change(dial.id, Number(e.target.value))}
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
              onChange={(e) => h.change(dial.id, Number(e.target.value))}
            />
            <button
              type="button"
              className="pp-btn"
              onClick={() => h.change(dial.id, Math.floor(Math.random() * 1_000_000))}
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
            onChange={(e) => h.change(dial.id, e.target.value)}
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
            onChange={(e) => h.change(dial.id, e.target.checked)}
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
            onChange={(e) => h.change(dial.id, e.target.value)}
          />
        </div>
      );
    case "text":
      return <TextDial dial={dial} value={String(value)} onApply={(v) => h.change(dial.id, v)} />;
  }
}

function ControlsCell(_props: ISplitviewPanelProps) {
  const h = useContext(HarnessCtx);
  if (!h) return null;
  return (
    <div className="pi-controls">
      <div className="pi-field">
        <label className="pi-label" htmlFor="pi-generator">
          Generator
        </label>
        <select
          id="pi-generator"
          className="pp-select"
          value={h.generator.id}
          onChange={(e) => h.pick(e.target.value)}
        >
          {generators.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
        <p className="pi-summary">{h.generator.summary}</p>
      </div>

      {h.generator.dials.map((dial) => (
        <DialControl key={`${h.generator.id}:${dial.id}`} dial={dial} />
      ))}

      <div className="pi-field pi-section">
        <label
          className="pi-label"
          htmlFor="pi-channel"
          title="Panes with the same channel name move dials of the same name together"
        >
          Channel
        </label>
        <input
          id="pi-channel"
          className="pi-number"
          type="text"
          value={h.channel}
          placeholder="none"
          onChange={(e) => h.setChannel(e.target.value)}
        />
      </div>

      <div className="pi-field pi-section">
        <span className="pi-label">Copy and save</span>
        <div className="pi-row">
          <button type="button" className="pp-btn" onClick={h.copyRecipe}>
            Copy settings
          </button>
          {h.caps.png && (
            <button type="button" className="pp-btn" onClick={h.savePng}>
              Save PNG
            </button>
          )}
        </div>
        {h.caps.exports.map((label) => (
          <div className="pi-row" key={label}>
            <button type="button" className="pp-btn" onClick={() => h.copyExport(label)}>
              Copy {label}
            </button>
            <button type="button" className="pp-btn" onClick={() => h.saveExport(label)}>
              Save {label}
            </button>
          </div>
        ))}
        <span className="pi-note" role="status">
          {h.note}
        </span>
      </div>
    </div>
  );
}

function ViewCell(_props: ISplitviewPanelProps) {
  const h = useContext(HarnessCtx);
  return <div className="pi-view" ref={h?.setHost} />;
}

const cells = { controls: ControlsCell, view: ViewCell };

// In a narrow pane (a phone, a thin column) the controls go above the picture.
const NARROW = 460;

function splitReady(narrow: boolean) {
  return (e: SplitviewReadyEvent) => {
    e.api.addPanel({
      id: "controls",
      component: "controls",
      size: narrow ? 230 : 250,
      minimumSize: narrow ? 120 : 170,
      snap: true,
    });
    e.api.addPanel({ id: "view", component: "view", priority: LayoutPriority.High });
  };
}

export default function ProceduralImagePanel(props: IDockviewPanelProps<ProceduralImageParams>) {
  const { api } = props;
  const [generatorId, setGeneratorId] = useState(() => findGenerator(props.params?.generator).id);
  const [stored, setStored] = useState(() => props.params?.values ?? {});
  const [channel, setChannelState] = useState(() => cleanChannel(props.params?.channel ?? ""));
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(api.isVisible);
  const [caps, setCaps] = useState<{ exports: string[]; png: boolean }>({
    exports: [],
    png: false,
  });
  const [note, setNote] = useState("");
  const [narrow] = useState(() => api.width > 0 && api.width < NARROW);
  const [onSplitReady] = useState(() => splitReady(narrow));

  const generator = findGenerator(generatorId);
  const current = valuesFor(generator, stored[generator.id]);
  const currentRef = useRef(current);
  currentRef.current = current;
  const handleRef = useRef<GeneratorHandle | null>(null);
  const mounted = useRef<{ id: string; host: HTMLElement } | null>(null);

  // Keep this pane's settings in its own params so they persist with the layout.
  useEffect(() => {
    api.updateParameters({ generator: generatorId, values: stored, channel });
  }, [api, generatorId, stored, channel]);

  useEffect(() => {
    const sub = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    return () => sub.dispose();
  }, [api]);

  // Start, stop or swap the generator. A hidden tab draws nothing: a
  // generator that can stop its loop is stopped, one that cannot is taken down.
  useEffect(() => {
    const takeDown = () => {
      handleRef.current?.dispose();
      handleRef.current = null;
      mounted.current = null;
    };
    if (!host) {
      takeDown();
      return;
    }
    if (mounted.current && (mounted.current.id !== generator.id || mounted.current.host !== host)) {
      takeDown();
    }
    if (!visible) {
      if (handleRef.current?.setRunning) handleRef.current.setRunning(false);
      else takeDown();
      return;
    }
    if (handleRef.current) {
      handleRef.current.setRunning?.(true);
    } else {
      const size = { width: Math.max(2, host.clientWidth), height: Math.max(2, host.clientHeight) };
      try {
        handleRef.current = generator.mount(host, currentRef.current, size);
        mounted.current = { id: generator.id, host };
        setNote("");
      } catch (err) {
        setNote(`${generator.title} could not start: ${errorText(err)}`);
      }
    }
    const handle = handleRef.current;
    setCaps({
      exports: handle?.exports?.().map((x) => x.label) ?? [],
      png: typeof handle?.png === "function",
    });
  }, [host, generator, visible]);

  useEffect(
    () => () => {
      handleRef.current?.dispose();
      handleRef.current = null;
      mounted.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!host) return;
    const observer = new ResizeObserver(() => {
      if (host.clientWidth > 1 && host.clientHeight > 1) {
        handleRef.current?.resize(host.clientWidth, host.clientHeight);
      }
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);

  const apply = useCallback(
    (id: string, raw: unknown, fromBus: boolean) => {
      const dial = generator.dials.find((d) => d.id === id);
      if (!dial || dial.type === "trigger") return;
      const value = conform(dial, raw);
      if (value === undefined || currentRef.current[id] === value) return;
      currentRef.current = { ...currentRef.current, [id]: value };
      setStored((prev) => ({
        ...prev,
        [generator.id]: { ...(prev[generator.id] ?? {}), [id]: value },
      }));
      handleRef.current?.set(id, value);
      if (!fromBus && channel) void sendOsc(address(channel, id), [toArg(value)]);
    },
    [generator, channel],
  );

  const press = useCallback(
    (id: string) => {
      // On a channel the bus delivers the press back to this pane as well.
      if (channel) void sendOsc(address(channel, id), []);
      else handleRef.current?.trigger?.(id);
    },
    [channel],
  );

  useEffect(() => {
    if (!channel) return;
    return subscribeOsc(address(channel, "*"), (addr, args) => {
      const id = addr.split("/").pop() ?? "";
      const dial = generator.dials.find((d) => d.id === id);
      if (!dial) return;
      if (dial.type === "trigger") handleRef.current?.trigger?.(id);
      else apply(id, args[0]?.value, true);
    });
  }, [channel, generator, apply]);

  const say = (text: string) => {
    setNote(text);
    window.setTimeout(() => setNote((now) => (now === text ? "" : now)), 2500);
  };
  const attempt = async (done: string, work: () => Promise<void> | void) => {
    try {
      await work();
      say(done);
    } catch (err) {
      setNote(errorText(err));
    }
  };
  const findExport = (label: string) => {
    const item = handleRef.current?.exports?.().find((x) => x.label === label);
    if (!item) throw new Error(`${generator.title} has no ${label} to hand over right now.`);
    return item;
  };
  const base = exportName(generator.id, current);

  const harness: Harness = {
    generator,
    current,
    channel,
    caps,
    note,
    pick: (id) => setGeneratorId(findGenerator(id).id),
    change: (id, raw) => apply(id, raw, false),
    press,
    setChannel: (text) => setChannelState(cleanChannel(text)),
    setHost,
    copyRecipe: () =>
      attempt("Settings copied", () => copyText(recipeText(generator.id, currentRef.current))),
    copyExport: (label) => attempt(`Copied the ${label}`, () => copyText(findExport(label).text)),
    saveExport: (label) => attempt(`Saved the ${label}`, () => saveExport(base, findExport(label))),
    savePng: () =>
      attempt("Saved the PNG", () => {
        const url = handleRef.current?.png?.();
        if (!url) throw new Error(`${generator.title} has no picture to save right now.`);
        savePng(base, url);
      }),
  };

  return (
    <HarnessCtx.Provider value={harness}>
      <div className="pi-root">
        <SplitviewReact
          className={themeGithubDark.className}
          orientation={narrow ? Orientation.VERTICAL : Orientation.HORIZONTAL}
          components={cells}
          onReady={onSplitReady}
        />
      </div>
    </HarnessCtx.Provider>
  );
}
