# containment

One bundle drawn as tiles, with every container as a blob round whatever it holds.

## What is on screen

- **Tile**: one node of the graph. A dashed, rounded tile is a relation that joins three or more nodes, with a line to each.
- **Blob**: one open containment edge. Its outline is worked out from where its contents are, every step; it is not a thing that is placed.
- **Name tile**: the container's own tile, filled with its blob's colour and held against the outline. A line to the name is a relation with the container; a line that crosses the outline is a relation with something inside.
- **Line**: a relation that is not containment. An arrow when the relation has a direction.

Blobs nest: an outer outline wraps the inner ones. Where a node is held by two containers the two blobs overlap round it; nothing is hidden or chosen for it. A container with two containment edges gets two blobs, the second dashed.

The mark on a name tile closes the container into that one tile (`+7` says it is holding seven); the mark opens it again. Closing uses the same view every bundle viewer uses (`src/bundle/groupings.ts`), so relations of folded members move onto the container.

## The physics

`physics.ts` began as the physics of `~/Projects/zero-friction-image-browser`: tiles push apart until none overlap, and a dragged tile stays where it is put. Added: members pull toward the middle of their blob, a tile that is not in a blob is moved out of its outline, and a name tile is seated on its blob's outline at the nearest place that is not inside another blob. Tiles start from a packing of circles, so settling is short.

Double-click a tile to let go of it. Release lets go of all of them.

The count line says how many tiles sit inside an outline they are not in. It is not always zero: overlapping blobs and long relations can leave some.

## Files

- `model.ts`: tiles, blobs and links from a hypergraph and a list of closed edges. Pure.
- `geometry.ts`: outlines, nearest point on an outline, where a line meets a tile. Pure.
- `tiles.ts`: label wrapping and tile size. Pure.
- `physics.ts`: the field. No DOM.
- `JsonContainmentPanel.tsx`: drawing, dragging, zoom, the pane's params.

Which bundle, which edges are closed, and where the tiles were left are the pane's own params. Hover and click are sent to the other viewers of the same bundle, and theirs are shown here.

## Not here yet

Tiles that show content (a thumbnail, the opening of a text). Resizing a tile. Saving the arrangement into the bundle as a projection. Making a bundle from a dropped folder. A bundle of Exoskeleton's own panels and groups read from its code. More than about 700 tiles (the no-overlap rule compares every pair).
