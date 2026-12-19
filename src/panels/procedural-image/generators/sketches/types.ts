// What a lifted sketch (*.sketch.js) is given in place of its old page, and
// what it hands back.

export interface SketchEnv {
  canvas: HTMLCanvasElement;
  /** The current value of the control the sketch's page called `id`. */
  value(id: string): string;
  width(): number;
  height(): number;
  /** Ask for the next frame. The adapter decides whether one is given. */
  raf(frame: (time: number) => void): void;
  /** The pages deferred their work to show a "working" line first; here it runs at once. */
  defer(work: () => void, ms?: number): void;
  /** Where the page showed a status line. */
  status: { textContent: string };
  /** Where the page showed numbers beside its controls. */
  readout: Record<string, unknown>;
}

export interface SketchApi {
  /** A still sketch: draw the whole picture now. */
  run?(): void;
  /** A moving sketch: draw one frame and ask for the next. */
  frame?(time: number): void;
  resize?(): void;
  reseed?(seed: number): void;
  /** Called before frames start again after a pause. */
  resume?(): void;
}
