# containment

One file, folder or bundle, as what it contains.

## What is on screen

- **The file** is the outside of everything. When a node of the graph is the source itself (`source-text`), or one container holds all the rest, that is the file; otherwise the bundle's title goes round it.
- **Containers** are in the file, or in each other: a shape round what they hold, the name on the middle of the top edge. Several containment edges with one container are one shape. An edge that puts the file inside one of its own parts (the narrator frames the chapter) is not drawn; that part is in the file.
- **Things** are everything else, all the same size to start with. A picture shows as the picture. Type is sized for the screen and not the magnification: a name is as large as its tile allows and never too small to read, and zooming in brings more words.
- **Relations** that are not containment are off. Turn them on in Controls; nothing moves. A relation of three or more meets at a dot.

It starts packed to fill the pane, containers first and then the loose things in the file's order. This is `~/Projects/zero-friction-image-browser` with containers in it.

## What can be done

Drag a container by its name or anywhere on it and all it holds comes along; the rest makes room. Drag a thing and only it moves, and its container reaches to it, up to a point; past that the rest of the container follows. Drag the corner of a thing to make it larger. Click a thing to look at it: the picture, the opening of the text, or what the graph says of it.

The mark on a name closes the container into one tile and nothing else moves. Click the tile and it opens with everything where it was.

Wheel, pinch and the middle button move the view from anywhere; dragging an empty spot moves it too. Closing, opening and moving things leave the view where it is. A pane that changes shape is packed again to fill it, unless something was arranged by hand or the view was moved. Fit is in the tab bar. Tidy, close all and open all are in Controls (`src/chrome/panes/json-containment.panes.ts`).

## What an overlap means

Containers that share nothing never overlap. Where a thing is held by two containers their shapes overlap round it and nowhere else.

## Files

- `model.ts`: the file, its containers, things and relations, from a hypergraph and a list of closed edges. Pure.
- `pack.ts`: rectangles into a width. Pure.
- `bodies.ts`: containers and tiles as solid things. Pure.
- `geometry.ts`, `tiles.ts`: outlines and the shortest way apart; what a tile says. Pure.
- `thumbs.ts`: pictures made small, a few at a time.
- `OneThing.tsx`: one thing looked at by itself.
- `JsonContainmentPanel.tsx`: drawing, hands, the pane's params.

An ordinary folder becomes a bundle in `src/bundle/folder-bundle.ts`, which takes a listing and a reader and does not care where they come from.

## Not here yet

Folders on a server or behind a sign-in. Saving the arrangement into the bundle as a projection. A bundle of Exoskeleton's own panels and groups read from its code. More than about a thousand things without asking.
