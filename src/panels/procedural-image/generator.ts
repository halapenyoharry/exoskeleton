// The generator contract. A generator is a file on its own: a name, a list of
// its dials, and one function that starts drawing into an element and hands
// back a handle. It knows nothing about Dockview, OSC or Exoskeleton; the
// panel beside this file (ProceduralImagePanel.tsx) draws the controls from
// the dial list and passes changes through.
//
// To add a generator: write the file, then add it to generators/index.ts.

export type DialValue = number | string | boolean;

interface DialBase {
  /** Also the key the value is stored under, and the last part of its OSC address. */
  id: string;
  label: string;
}

export type Dial =
  | (DialBase & {
      type: "range";
      min: number;
      max: number;
      step: number;
      default: number;
      unit?: string;
    })
  /** A whole number with a button that rolls a new one. */
  | (DialBase & { type: "seed"; default: number })
  | (DialBase & {
      type: "choice";
      options: Array<{ value: string; label: string }>;
      default: string;
    })
  | (DialBase & { type: "toggle"; default: boolean })
  | (DialBase & { type: "color"; default: string })
  /** Free text, e.g. a graph pasted as JSON. */
  | (DialBase & { type: "text"; default: string; hint?: string })
  /** A button. It holds no value; pressing it calls handle.trigger(id). */
  | (DialBase & { type: "trigger" });

/** Something the generator can hand over as text right now. */
export interface GeneratorExport {
  label: string;
  ext: "json" | "svg";
  text: string;
}

export interface GeneratorHandle {
  set(id: string, value: DialValue): void;
  trigger?(id: string): void;
  resize(width: number, height: number): void;
  /** Stop or restart the draw loop. A generator without this is taken down
   *  while its tab is hidden and started again when it shows. */
  setRunning?(running: boolean): void;
  /** Text exports: a description, an SVG. */
  exports?(): GeneratorExport[];
  /** The picture as a PNG data URL. */
  png?(): string | null;
  dispose(): void;
}

export interface Generator {
  id: string;
  title: string;
  summary: string;
  dials: Dial[];
  mount(
    host: HTMLElement,
    values: Record<string, DialValue>,
    size: { width: number; height: number },
  ): GeneratorHandle;
}

export function defaultsOf(generator: Generator): Record<string, DialValue> {
  const out: Record<string, DialValue> = {};
  for (const dial of generator.dials) {
    if (dial.type !== "trigger") out[dial.id] = dial.default;
  }
  return out;
}

/** Bring a stored or received value back inside what its dial allows. */
export function conform(dial: Dial, value: unknown): DialValue | undefined {
  switch (dial.type) {
    case "range": {
      const n = Number(value);
      if (!Number.isFinite(n)) return undefined;
      return Math.max(dial.min, Math.min(dial.max, n));
    }
    case "seed": {
      const n = Number(value);
      return Number.isFinite(n) ? Math.floor(Math.abs(n)) : undefined;
    }
    case "choice":
      return dial.options.some((o) => o.value === String(value)) ? String(value) : undefined;
    case "toggle":
      return typeof value === "boolean" ? value : value === 1 || value === "true";
    case "color":
      return /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : undefined;
    case "text":
      return typeof value === "string" ? value : undefined;
    case "trigger":
      return undefined;
  }
}

/** Make the element a generator draws on, sized to its host. */
export function addCanvas(host: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  host.appendChild(canvas);
  return canvas;
}
