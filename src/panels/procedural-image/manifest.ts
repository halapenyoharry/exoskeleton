import type { PanelManifest } from "../../panel-manifest";
import ProceduralImagePanel, {
  proceduralImageDefaults,
  type ProceduralImageParams,
} from "./ProceduralImagePanel";

const manifest: PanelManifest<ProceduralImageParams> = {
  id: "procedural-image",
  title: "procedural image",
  component: ProceduralImagePanel,
  description:
    "A surface (flat, cylinder, torus, sphere, Möbius strip, Klein bottle) with patterns applied to it in layers, as colour, as height or as parts: the greebles, life that follows how the surface's edges are joined, Langton's ant, fractals, the manifold shaders, and the sketches from procedural_visuals. Five movable panes inside the panel: view, surface, pattern, camera and save. The recipe saves as a TopoThink hypergraph.",

  accent: "#f0b35a",
  glyph: "▚",

  // Needs nothing from the host beyond a place to keep its params.
  capabilities: ["persistence"],
  paramsDefault: proceduralImageDefaults,
};

export default manifest;
