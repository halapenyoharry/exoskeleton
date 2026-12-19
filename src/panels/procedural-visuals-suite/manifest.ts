// DEPRECATED 2026-12-16 (Harold: the procedural image panel replaces all of
// these, maintain only the one). The five panels stay registered so a saved
// workspace that holds one still restores and works, but no picker, menu or
// preset offers them. Do not move or delete this folder: the procedural image
// panel still imports manifold-scene.ts and other pieces from it.
import type { PanelManifest } from "../../panel-manifest";
import type { ProceduralSuiteParams } from "./types";
import ControlPanel from "./ControlPanel";
import BouncingBallsPanel from "./BouncingBallsPanel";
import FountainPanel from "./FountainPanel";
import RecursiveSubdivisionPanel from "./RecursiveSubdivisionPanel";
import ManifoldPanel from "./ManifoldPanel";

export const controlManifest: PanelManifest<ProceduralSuiteParams> = {
  id: "procedural-visuals-control",
  title: "Procedural Suite Control",
  component: ControlPanel,
  description:
    "Deprecated 2026-12-16 in favour of the procedural image panel. Centralized control hub for the procedural visuals suite, emitting real-time OSC parameters.",
  accent: "#f5a623",
  glyph: "▦",
  capabilities: ["persistence"],
  paramsDefault: {
    documentId: "default",
  },
  osc: {
    emits: [
      {
        address: "/procedural-suite/{doc}/*/control/*",
        args: ["float"],
        description: "Emits control changes to visualizations",
      },
      {
        address: "/procedural-suite/{doc}/ping",
        args: [],
        description: "Pings visualizations for availability",
      },
    ],
    listens: [
      {
        address: "/procedural-suite/{doc}/*/available",
        args: ["bool"],
        description: "Listens for available visualizations",
      },
    ],
  },
};

export const bouncingBallsManifest: PanelManifest<ProceduralSuiteParams> = {
  id: "procedural-visuals-balls",
  title: "Bouncing Balls",
  component: BouncingBallsPanel,
  description:
    "Deprecated 2026-12-16 in favour of the procedural image panel. 2D canvas physics simulation with gravity, elastic restitution, and real-time ball count modulation.",
  accent: "#7c6af5",
  glyph: "○",
  capabilities: ["persistence"],
  paramsDefault: { documentId: "default" },
  osc: {
    emits: [
      {
        address: "/procedural-suite/{doc}/bouncing-balls/available",
        args: ["bool"],
        description: "Reports availability",
      },
    ],
    listens: [
      {
        address: "/procedural-suite/{doc}/bouncing-balls/control/*",
        args: ["float"],
        description: "Receives control updates",
      },
    ],
  },
};

export const fountainManifest: PanelManifest<ProceduralSuiteParams> = {
  id: "procedural-visuals-fountain",
  title: "Configurable Fountain",
  component: FountainPanel,
  description:
    "Deprecated 2026-12-16 in favour of the procedural image panel. High-performance procedural particle fountain with trail fade, multi-source emission, and color maps.",
  accent: "#4ecca3",
  glyph: "≈",
  capabilities: ["persistence"],
  paramsDefault: { documentId: "default" },
  osc: {
    emits: [
      {
        address: "/procedural-suite/{doc}/fountain/available",
        args: ["bool"],
        description: "Reports availability",
      },
    ],
    listens: [
      {
        address: "/procedural-suite/{doc}/fountain/control/*",
        args: ["float"],
        description: "Receives control updates",
      },
    ],
  },
};

export const recursiveManifest: PanelManifest<ProceduralSuiteParams> = {
  id: "procedural-visuals-recursive",
  title: "Recursive Subdivision",
  component: RecursiveSubdivisionPanel,
  description:
    "Deprecated 2026-12-16 in favour of the procedural image panel. SVG recursive quadrant subdivision generator with probabilistic split thresholds and palette shifts.",
  accent: "#f26d85",
  glyph: "▣",
  capabilities: ["persistence"],
  paramsDefault: { documentId: "default" },
  osc: {
    emits: [
      {
        address: "/procedural-suite/{doc}/recursive-subdivision/available",
        args: ["bool"],
        description: "Reports availability",
      },
    ],
    listens: [
      {
        address: "/procedural-suite/{doc}/recursive-subdivision/control/*",
        args: ["int"],
        description: "Receives control updates",
      },
    ],
  },
};

export const manifoldManifest: PanelManifest<ProceduralSuiteParams> = {
  id: "procedural-visuals-manifold",
  title: "Manifold",
  component: ManifoldPanel,
  description:
    "Deprecated 2026-12-16 in favour of the procedural image panel. Interactive 3D manifold visualizer (Klein bottle, Torus, Möbius, Trefoil) with procedural GLSL shaders.",
  accent: "#61c0ff",
  glyph: "◎",
  capabilities: ["persistence"],
  paramsDefault: { documentId: "default" },
  osc: {
    emits: [
      {
        address: "/procedural-suite/{doc}/manifold/available",
        args: ["bool"],
        description: "Reports availability",
      },
    ],
    listens: [
      {
        address: "/procedural-suite/{doc}/manifold/control/*",
        args: ["float"],
        description: "Receives control updates",
      },
    ],
  },
};
