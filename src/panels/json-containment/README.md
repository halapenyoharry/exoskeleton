# containment

One bundle drawn as tiles, with every container as a shape round whatever it holds.

## What is on screen

- **Tile**: one node of the graph. A dashed, rounded tile is a relation that joins three or more nodes, with a line to each.
- **Container**: a shape round everything one node holds, with that node's own tile, its name, on the middle of the top edge. The shape is worked out from its contents. Several containment edges with one container make one shape; hover says which predicates.
- **Line**: a relation that is not containment. An arrow when the relation has a direction. A line to a name is a relation with the container; a line that crosses the outline is a relation with something inside.

Drag a container by its name or anywhere on it and everything in it comes along. Drag a tile and only the tile moves, and its container reaches to it. Wheel, pinch and the middle button move the view from anywhere; an empty spot drags it.

The mark on a name closes the container into that one tile (`+7` says it is holding seven). Nothing else moves. The mark opens it again with everything where it was. Closing uses the same view every bundle viewer uses (`src/bundle/groupings.ts`), so relations of folded members move onto the container.

## What an overlap means

Containers that share nothing never overlap. Where a node is held by two containers their shapes overlap round it, so an overlap always says something is shared. Two containers with the same contents have the same shape, one name above the other. If a crowded arrangement cannot be cleared the count line says how many overlap and share nothing.

## The bodies

`bodies.ts`. A tile is a body, and so is a container: moving it moves what it holds. Bodies side by side in the same container are kept clear of each other by the shortest move, and the lighter gives way. Relations pull only during the first layout, which starts from a packing of circles; Tidy runs it again. After that nothing moves unless it is dragged or something dragged needs the room, the way tiles make room in `~/Projects/zero-friction-image-browser`.

## Files

- `model.ts`: tiles, blobs and links from a hypergraph and a list of closed edges. Pure.
- `geometry.ts`: outlines, the shortest way apart, where a line meets a tile. Pure.
- `tiles.ts`: label wrapping and tile size. Pure.
- `bodies.ts`: containers and tiles as bodies. No DOM.
- `JsonContainmentPanel.tsx`: drawing, dragging, zoom, the pane's params.

Which bundle, which edges are closed, and where the tiles were left are the pane's own params. Hover and click are sent to the other viewers of the same bundle, and theirs are shown here.

## Not here yet

Tiles that show content (a thumbnail, the opening of a text). Resizing a tile. Saving the arrangement into the bundle as a projection. Making a bundle from a dropped folder. A bundle of Exoskeleton's own panels and groups read from its code. More than about 700 tiles (every pair side by side is compared).
