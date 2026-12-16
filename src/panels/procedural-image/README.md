# procedural image

One panel that loads any generator from `generators/`. The controls sit beside the picture in a Dockview Splitview inside the panel: a generator picker, that generator's own dials, a channel name, and copy and save. In a pane narrower than 460 pixels the controls go above the picture instead.

## Generators

A generator is a file on its own. It exports a name, a list of dials, and a `mount` function that starts drawing into an element and returns a handle (`generator.ts` is the whole contract). It knows nothing about Dockview, OSC or Exoskeleton.

To add one: write the file under `generators/`, then add it to the list in `generators/index.ts`. The panel draws its controls from the dial list.

Present now: greeble fill, greeble graph first, greeble scatter (one part-maker and one renderer under `generators/greeble/`), recursive subdivision, manifold, bouncing balls and fountain. Also orbital packing, concentric packing, growth, crystalline and topological layer, from `~/Projects/procedural_visuals`: their drawing code is under `generators/sketches/*.sketch.js` exactly as it stood in those pages, with only its reads of the page replaced, and `generators/sketches/adapt.ts` turns each into a generator. Crystalline carries one correction, noted at the top of its file: the original page drew nothing, because its clips to the canvas bounds kept the outside. The four before those are the visualizers of `../procedural-visuals-suite/`, which stays as it is; manifold uses that folder's `manifold-scene.ts` directly.

## Panes

Every setting lives in the pane's own params (`generator`, `values` per generator, `channel`), so several panes can be open at once and each is its own thing.

## Channel

Panes with the same channel name move dials of the same name together over OSC at `/procedural-image/{channel}/{dial}`. An empty channel keeps a pane to itself. This is how two panes on different greeble generators share one seed.

## Copy and save

Copy settings gives the generator id and every dial value as JSON. A generator may also hand over text (the greeble description as JSON, the subdivision as SVG) and a PNG of what is on screen.

## Hidden tabs

A hidden tab draws nothing. A generator whose handle has `setRunning` is stopped and restarted; one without it is taken down and started again when the tab shows.
