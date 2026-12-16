// Manifold: the scene in ../../procedural-visuals-suite/manifold-scene.ts,
// used as it is. That scene has no way to stop its own frame loop, so this
// generator leaves setRunning out and is taken down while its tab is hidden.
import {
  initManifoldScene,
  type ManifoldSurface,
} from "../../procedural-visuals-suite/manifold-scene.ts";
import type { Generator } from "../generator.ts";
import { addCanvas } from "../generator.ts";

const numbered = (labels: string[]) => labels.map((label, i) => ({ value: String(i), label }));

export const manifold: Generator = {
  id: "manifold",
  title: "Manifold",
  summary: "A sphere, torus, Möbius strip, Klein bottle or trefoil knot under moving shaders.",
  dials: [
    {
      id: "surface",
      label: "Surface",
      type: "choice",
      default: "klein",
      options: [
        { value: "sphere", label: "Sphere" },
        { value: "torus", label: "Torus" },
        { value: "mobius", label: "Möbius" },
        { value: "klein", label: "Klein" },
        { value: "trefoil", label: "Trefoil" },
      ],
    },
    {
      id: "shaderMode",
      label: "Shader",
      type: "choice",
      default: "0",
      options: numbered(["Wave", "UV grid", "Voronoi", "Flow"]),
    },
    {
      id: "colorPalette",
      label: "Palette",
      type: "choice",
      default: "0",
      options: numbered(["Cyberpunk", "Ocean", "Solar", "Holographic", "Void"]),
    },
    {
      id: "speed",
      label: "Speed",
      type: "range",
      min: 0,
      max: 3,
      step: 0.1,
      default: 1,
      unit: "×",
    },
    {
      id: "frequency",
      label: "Frequency",
      type: "range",
      min: 1,
      max: 12,
      step: 0.5,
      default: 5.5,
    },
    { id: "intensity", label: "Intensity", type: "range", min: 0, max: 2, step: 0.1, default: 1 },
    { id: "wireframe", label: "Wireframe", type: "toggle", default: false },
    { id: "resetView", label: "Reset view", type: "trigger" },
  ],
  mount(host, initial, size) {
    const canvas = addCanvas(host);
    const scene = initManifoldScene(canvas, size.width, size.height);
    const apply = (id: string, value: unknown) => {
      if (id === "surface") scene.setSurface(String(value) as ManifoldSurface);
      else if (id === "shaderMode") scene.setShaderMode(Number(value));
      else if (id === "colorPalette") scene.setColorPalette(Number(value));
      else if (id === "speed") scene.setSpeed(Number(value));
      else if (id === "frequency") scene.setFrequency(Number(value));
      else if (id === "intensity") scene.setIntensity(Number(value));
      else if (id === "wireframe") scene.setWireframe(Boolean(value));
    };
    for (const [id, value] of Object.entries(initial)) apply(id, value);
    return {
      set: apply,
      trigger(id) {
        if (id === "resetView") scene.resetCamera();
      },
      resize: (w, h) => scene.resize(w, h),
      dispose() {
        scene.dispose();
        canvas.remove();
      },
    };
  },
};
