// Turns a lifted sketch into a generator. `still` sketches draw one picture
// at their own fixed size and are shown scaled to fit; `moving` sketches fill
// the view and draw every frame until stopped.
import type { Dial, DialValue, Generator } from "../../generator.ts";
import { addCanvas } from "../../generator.ts";
import type { SketchApi, SketchEnv } from "./types.ts";

type Create = (env: SketchEnv) => SketchApi;
/** Dial id → the name the sketch's own page used for that control. */
type Alias = Record<string, string>;

function reader(values: Record<string, DialValue>, alias: Alias) {
  const back = Object.fromEntries(Object.entries(alias).map(([dial, page]) => [page, dial]));
  return (id: string) => String(values[back[id] ?? id] ?? "");
}

export function still(
  id: string,
  title: string,
  summary: string,
  dials: Dial[],
  create: Create,
  alias: Alias = {},
): Generator {
  return {
    id,
    title,
    summary,
    dials,
    mount(host, initial) {
      const canvas = document.createElement("canvas");
      canvas.style.cssText = "display:block;width:100%;height:100%;object-fit:contain";
      host.appendChild(canvas);
      const values = { ...initial };
      const api = create({
        canvas,
        value: reader(values, alias),
        width: () => canvas.width,
        height: () => canvas.height,
        raf: () => {},
        defer: (work) => work(),
        status: { textContent: "" },
        readout: {},
      });
      // A dragged dial sends many values; draw once they settle.
      let timer = 0;
      const draw = () => {
        timer = 0;
        api.run?.();
      };
      draw();
      return {
        set(dial, value) {
          values[dial] = value;
          if (!timer) timer = window.setTimeout(draw, 90);
        },
        resize() {},
        setRunning() {},
        png: () => canvas.toDataURL("image/png"),
        dispose() {
          window.clearTimeout(timer);
          canvas.remove();
        },
      };
    },
  };
}

export function moving(
  id: string,
  title: string,
  summary: string,
  dials: Dial[],
  create: Create,
  alias: Alias = {},
): Generator {
  return {
    id,
    title,
    summary,
    dials,
    mount(host, initial, size) {
      const canvas = addCanvas(host);
      const values = { ...initial };
      let width = size.width;
      let height = size.height;
      let running = true;
      let handle = 0;
      let next: ((time: number) => void) | null = null;
      const api = create({
        canvas,
        value: reader(values, alias),
        width: () => width,
        height: () => height,
        raf(frame) {
          next = frame;
          if (running) handle = requestAnimationFrame(frame);
        },
        defer: (work) => work(),
        status: { textContent: "" },
        readout: {},
      });
      api.reseed?.(Number(values.seed));
      if (api.frame) {
        next = api.frame;
        handle = requestAnimationFrame(api.frame);
      }
      return {
        set(dial, value) {
          values[dial] = value;
          if (dial === "seed") api.reseed?.(Number(value));
        },
        resize(w, h) {
          width = w;
          height = h;
          api.resize?.();
        },
        setRunning(on) {
          if (on === running) return;
          running = on;
          cancelAnimationFrame(handle);
          if (running && next) {
            api.resume?.();
            handle = requestAnimationFrame(next);
          }
        },
        png: () => canvas.toDataURL("image/png"),
        dispose() {
          running = false;
          cancelAnimationFrame(handle);
          canvas.remove();
        },
      };
    },
  };
}
