# procedural image

A surface, with patterns applied to it in layers.

## The three things

**Surface** (`surfaces.ts`): a mapping from two coordinates, u and v, to a point in space, plus how its edges are joined. Flat, cylinder, torus, sphere, Möbius strip, Klein bottle. The joining rule is per edge: open, wrap, or flip (wrap with the other coordinate reversed).

**Pattern** (`patterns.ts`): something computed over u and v that knows nothing about the surface. Each pattern says how it can be applied:

- as **colour**, a picture laid on the surface;
- as **height**, the same picture read as relief along the surface normal;
- as **parts**, objects standing on the surface, each placed by its own u and v and turned to the normal there.

Present now: greeble fill, greeble graph first and greeble scatter (parts; they lay out on a rectangle matching the surface's proportion while keeping area constant, and smoothly bound standing height to the surface's local radius on curved surfaces without shrinking footprints); life (colour or height; its neighbours follow the surface's joining rule, and a click on the surface adds cells); Langton's ant (`turmite`, colour or height; a walker with a list of lefts and rights, one letter per colour, presets from classic RL to wide roads and fills, mirrors its turns across a flip join, and a click adds a walker); Fractals (`fractals`, colour or height; Mandelbrot, Julia, Burning Ship, Tricorn, and Multibrot escape-time sets plus Sierpiński triangle, Barnsley fern, and Heighway dragon chaos-game shapes, with cosine palettes, slow drift, and click-to-zoom); the manifold shaders (colour only, used directly from `../procedural-visuals-suite/manifold-scene.ts`); recursive subdivision, orbital packing, concentric packing, growth, crystalline and topological layer (colour or height).

**Layer** (`recipe.ts`): one pattern applied to the surface one way, with an amount and an on/off switch. Layers are ordered, bottom first. Colour layers are composited in order; height layers add; parts stand on the relief. When the top colour layer is the manifold shaders, their material replaces the composite.

The recipe's `inside` switch turns parts and relief to the other side of the surface: inside the sphere or cylinder, under the flat square. Look in through an open end, or through the small opening left at each pole of the sphere. On surfaces with a flip join (Möbius strip, Klein bottle), a **Parts and relief on one-sided surfaces** switch offers **Both faces** (default, closing the relief with a double cover and capping open edges, and placing parts on both laps of the flip join), **Flips across the join** (multiplying height by a smooth sign field that reverses across the join, and standing parts on the side where relief rises), or **One way (keeps the gap)**.

Picture patterns without their own `setJoins` hook have a narrow symmetric band (8% of each side) blended across every joined edge in `joins-blend.ts` before being used as colour or height, so opposite edges meet exactly without repeating the pattern.

## The panes

Inside the panel is a small Dockview with five panes: view, surface (the surface, its clock, and the layers), pattern (the selected layer's pattern and dials), camera (light and camera controls) and save. They can be dragged, stacked as tabs and resized within the panel; the arrangement is kept in the pane's params. Surface, layer, light and camera controls (including pattern dials) are also described and controllable over OSC under `/exo/panel/<id>/surface/*`, `/exo/panel/<id>/layer/<layerKey>/*`, `/exo/panel/<id>/light/*` and `/exo/panel/<id>/camera/*`.

## Light and camera

The stage lights the surface and parts with a neutral room environment (`PMREMGenerator` + `RoomEnvironment`, scaled by ambient fill), a soft hemisphere fill, a rim light, and one directional key lamp aimed at the camera target. A small sphere and faint line mark the lamp in the scene (toggleable with the marker switch) and the manifold shaders read the same lamp position every frame (`uLightPos`). Shift-drag anywhere in the view moves the lamp around the target, and turning on headlamp mode keeps the lamp slightly above and left of the camera as you orbit. The camera pane holds view presets (Three-quarter, Front, Side, Top, Below), field of view, exposure, auto-turn speed and Reset view; light and camera settings (including the last orbit) save inside the recipe hypergraph as `pi:light` and `pi:camera` metadata.

## The recipe

The recipe is the whole state: surface, clock, layers. It lives in the pane's own params, so several panes can be open at once and each is its own thing.

Saved to a file it is a TopoThink hypergraph: a node for the surface, a node per pattern in use, and one directed edge per layer (`i2t:predicate` `applied_to`, `i2t:edge_category` `reference`) with the pattern as source and the surface as target. Layers have an order and a hypergraph has none, so each layer edge carries `pi:order`. Keys of this panel's own are prefixed `pi:`. `recipe.test.ts` checks that a recipe survives the round trip.

A recipe redraws the same picture when every pattern in it is driven by its seed. Life is, until someone clicks the surface: painted cells are not in the recipe. Each pattern carries a version number for the day its code changes what a recipe draws.

## Adding things

A pattern: write it in `patterns.ts` (or write a canvas generator under `generators/`, see `generator.ts`) and add it to the list at the bottom of `patterns.ts`. A surface: add an entry to the list in `surfaces.ts` with its `point` function and joining rule; `surfaces.test.ts` checks the two agree.

The sketches under `generators/sketches/*.sketch.js` are the drawing code of `~/Projects/procedural_visuals` exactly as it stood, with only its reads of the page replaced. Crystalline carries one correction, noted at the top of its file.

## Hidden tabs

A hidden tab draws nothing: the stage stops its frames and tells every pattern to stop.

## Not here yet

One pattern controlling where another applies. Native join-aware generators (life uses `setJoins`; picture generators currently blend at joined edges via `joins-blend.ts`). Painted life cells in the recipe. An animation export. A Tauri save path for the picture (`src/utils/file-io.ts` saves text only).
