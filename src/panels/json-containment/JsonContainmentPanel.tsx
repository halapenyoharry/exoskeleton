// Containment: one bundle drawn as tiles, with each container as a blob
// round whatever it holds and its name as a tile on the blob's outline.
//
// The tiles are bodies in a field (physics.ts) that began as the physics of
// ~/Projects/zero-friction-image-browser. Nothing overlaps, anything can be
// dragged and stays where it is put, and a blob takes the shape of its
// contents. Relations that are not containment are lines across the blobs.
//
// Which bundle, which containers are closed, and where the tiles were left
// are this pane's own params, so two of these can show one bundle two ways.
import * as d3 from "d3";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type BundleViewParams, useBundleView } from "../../bundle";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  getSelectedNodeForBundle,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import { useElementSize } from "../../useElementSize";
import { blobPath, edgePoint, type Point } from "./geometry.ts";
import { type Blob, buildModel, type Link } from "./model.ts";
import { type Body, createField, type Field, type Placed } from "./physics.ts";
import { faceOf, type TileFace } from "./tiles.ts";
import "./JsonContainmentPanel.css";

export interface JsonContainmentParams extends BundleViewParams {
  /** Where the tiles were left, and which bundle that was for. */
  placed?: Record<string, [number, number, 0 | 1]>;
  placedFor?: string;
  /** Tiles above which the pane asks before drawing. */
  tileThreshold: number;
}

export const jsonContainmentDefaults: JsonContainmentParams = {
  tileThreshold: 700,
};

const COLOURS = [
  "#5ad1f0",
  "#f0b35a",
  "#b98cf5",
  "#6fdc8c",
  "#ff7a9c",
  "#e8e06a",
  "#6f9bff",
  "#f58f5a",
  "#5af0c8",
  "#d98cd0",
];
const REST = 0.02;
const NONE: string[] = [];

interface Scene {
  field: Field;
  showAll(): void;
  release(): void;
  setVisible(visible: boolean): void;
  highlight(nodeId: string | null): void;
  dispose(): void;
}

export default function JsonContainmentPanel(props: IDockviewPanelProps<JsonContainmentParams>) {
  const { api } = props;
  const params: JsonContainmentParams = { ...jsonContainmentDefaults, ...(props.params ?? {}) };
  const { bundle, bundleId, closedEdges, setClosedEdges } = useBundleView(api, params, {
    component: "json-containment",
    title: "containment",
  });

  const closedKey = closedEdges.join("\u0000");
  const hypergraph = bundle?.hypergraph;
  // biome-ignore lint/correctness/useExhaustiveDependencies: closedKey stands for closedEdges by value
  const model = useMemo(
    () => (hypergraph ? buildModel(hypergraph, closedEdges) : null),
    [hypergraph, closedKey],
  );

  const [bypass, setBypass] = useState(false);
  const blocked = model !== null && model.tiles.length > params.tileThreshold && !bypass;
  const [strays, setStrays] = useState(0);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const size = useElementSize(bodyRef);
  const ready = size.width > 0 && size.height > 0;
  const sceneRef = useRef<Scene | null>(null);
  // Where tiles are now, carried from one scene to the next so that opening
  // or closing a container does not throw everything else back to the start.
  const carried = useRef<{ bundleId: string | undefined; at: Map<string, Placed> }>({
    bundleId: undefined,
    at: new Map(),
  });
  const closedRef = useRef(closedEdges);
  closedRef.current = closedEdges;
  const bundleIdRef = useRef(bundleId);
  bundleIdRef.current = bundleId;
  const savedRef = useRef({ placed: params.placed, placedFor: params.placedFor });
  savedRef.current = { placed: params.placed, placedFor: params.placedFor };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the scene is rebuilt for a new model or a first size, not for every resize or param write
  useEffect(() => {
    const host = bodyRef.current;
    if (!host || !model || !ready || blocked) return;

    // Start from: where things are on screen now, else where they were saved.
    let seed = new Map<string, Placed>();
    if (carried.current.bundleId === bundleId && carried.current.at.size > 0) {
      seed = new Map(carried.current.at);
    } else if (savedRef.current.placedFor === bundleId && savedRef.current.placed) {
      for (const [id, [x, y, pinned]] of Object.entries(savedRef.current.placed)) {
        seed.set(id, { x, y, pinned: pinned === 1 });
      }
    }
    const fresh = seed.size === 0;
    // A tile that was folded away comes back beside the tile that stood for it.
    if (!fresh) {
      for (const blob of model.blobs) {
        const c = seed.get(blob.containerId);
        if (!c) continue;
        blob.memberIds.forEach((id, k) => {
          if (seed.has(id)) return;
          seed.set(id, {
            x: c.x + Math.cos(k * 2.4) * (30 + k * 6),
            y: c.y + 30 + Math.sin(k * 2.4) * (20 + k * 6),
          });
        });
      }
    }

    const faces = new Map<string, TileFace>(model.tiles.map((t) => [t.id, faceOf(t)]));
    const field = createField(model, (t) => faces.get(t.id) ?? faceOf(t), seed);
    // Settle most of the way before anything is shown; the rest is watched.
    if (fresh) for (let i = 0; i < 220; i++) field.step();
    else field.heat(0.25);

    // A blob keeps its colour whatever else is open or closed.
    const colourOf = new Map<string, string>();
    model.allEdgeIds.forEach((id, i) => {
      colourOf.set(id, COLOURS[i % COLOURS.length]);
    });

    const svg = d3
      .select(host)
      .append("svg")
      .attr("class", "json-containment-svg")
      .attr("width", "100%")
      .attr("height", "100%");
    const arrowId = `jc-arrow-${api.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    svg
      .append("defs")
      .append("marker")
      .attr("id", arrowId)
      .attr("viewBox", "0 0 10 10")
      .attr("refX", 9)
      .attr("refY", 5)
      .attr("markerWidth", 7)
      .attr("markerHeight", 7)
      .attr("orient", "auto-start-reverse")
      .append("path")
      .attr("d", "M0,1 L10,5 L0,9 z")
      .attr("class", "json-containment-arrow");
    const world = svg.append("g");
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 6])
      .filter(
        (event: Event) => !(event.target as Element | null)?.closest?.(".json-containment-tile"),
      )
      .on("zoom", (event) => {
        world.attr("transform", event.transform.toString());
      });
    svg.call(zoom).on("dblclick.zoom", null);

    const blobSel = world
      .append("g")
      .selectAll<SVGPathElement, Blob>("path")
      .data(model.blobs, (b) => b.id)
      .join("path")
      .attr("class", (b) => `json-containment-blob${b.secondary ? " is-secondary" : ""}`)
      .attr("fill", (b) => colourOf.get(b.id) ?? COLOURS[0])
      .attr("stroke", (b) => colourOf.get(b.id) ?? COLOURS[0]);
    blobSel
      .append("title")
      .text((b) => `${b.label} · ${b.predicate || "contains"} · ${b.memberIds.length} held`);

    const drawnLinks = model.links.filter((l) => field.body(l.source) && field.body(l.target));
    const linkSel = world
      .append("g")
      .selectAll<SVGLineElement, Link>("line")
      .data(drawnLinks, (l) => l.id)
      .join("line")
      .attr("class", "json-containment-link")
      .attr("marker-end", (l) => (l.directed ? `url(#${arrowId})` : null));
    linkSel.append("title").text((l) => l.label);

    const tileSel = world
      .append("g")
      .selectAll<SVGGElement, Body>("g")
      .data(field.bodies, (b) => b.id)
      .join("g")
      .attr("class", (b) => {
        const t = b.tile;
        const name = t.names.length > 0 ? " is-name" : "";
        const closed = t.closed.length > 0 ? " is-closed" : "";
        return `json-containment-tile is-${t.kind}${name}${closed}`;
      })
      .attr("data-node-id", (b) => (b.tile.kind === "node" ? b.id : null));
    tileSel
      .append("rect")
      .attr("x", (b) => -b.w / 2)
      .attr("y", (b) => -b.h / 2)
      .attr("width", (b) => b.w)
      .attr("height", (b) => b.h)
      .attr("rx", (b) => (b.tile.kind === "relation" ? b.h / 2 : 5))
      .attr("style", (b) => {
        const colour = b.tile.names.length > 0 ? colourOf.get(b.tile.names[0]) : undefined;
        return colour ? `fill:${colour}` : null;
      });
    tileSel.each(function (b) {
      const face = faces.get(b.id);
      if (!face) return;
      const text = d3
        .select(this)
        .append("text")
        .attr("font-size", face.font)
        .attr("y", -((face.lines.length - 1) * (face.font + 3)) / 2);
      face.lines.forEach((line, i) => {
        text
          .append("tspan")
          .attr("x", -face.mark / 2)
          .attr("dy", i === 0 ? "0.35em" : face.font + 3)
          .text(line);
      });
    });
    tileSel
      .append("title")
      .text((b) => (b.tile.label === b.id ? b.id : `${b.tile.label}\n${b.id}`));

    // The open / close mark on anything that is or was a container.
    const marked = tileSel.filter((b) => b.tile.names.length > 0 || b.tile.closed.length > 0);
    const mark = marked
      .append("g")
      .attr("class", "json-containment-mark")
      .attr("transform", (b) => `translate(${b.w / 2 - 11},0)`)
      .on("pointerdown mousedown touchstart", (event: Event) => event.stopPropagation())
      .on("click", (event: Event, b) => {
        event.stopPropagation();
        const now = new Set(closedRef.current);
        if (b.tile.closed.length > 0) {
          // open one level: what it holds comes back, still closed if it was
          for (const id of b.tile.closed) now.delete(id);
        } else {
          // close it and every container inside it, the way a folder closes
          const within = new Set<string>();
          for (const blob of model.blobs) {
            if (!b.tile.names.includes(blob.id)) continue;
            now.add(blob.id);
            for (const id of blob.insideIds) within.add(id);
          }
          for (const blob of model.blobs) if (within.has(blob.containerId)) now.add(blob.id);
        }
        setClosedEdges([...now]);
      });
    mark.append("circle").attr("r", 8);
    mark
      .append("text")
      .attr("dy", "0.35em")
      .text((b) => (b.tile.closed.length > 0 ? `+${b.tile.closedCount}` : "–"));
    mark
      .append("title")
      .text((b) =>
        b.tile.closed.length > 0
          ? `Open: bring back the ${b.tile.closedCount} it holds`
          : "Close: fold what it holds into this tile",
      );

    const touching = new Map<string, Link[]>();
    for (const l of drawnLinks) {
      for (const end of [l.source, l.target]) {
        const list = touching.get(end);
        if (list) list.push(l);
        else touching.set(end, [l]);
      }
    }
    let hovered: string | null = null;
    let active: string | null = null;
    const paintEmphasis = () => {
      const near = new Set<Link>(hovered ? touching.get(hovered) : undefined);
      linkSel.classed("is-lit", (l) => near.has(l));
      tileSel.classed("is-active", (b) => b.id === active || b.id === hovered);
    };

    // Runs while there is motion left and the tab can be seen.
    let frame = 0;
    let visible = api.isVisible;
    let quiet = 0;

    const paint = () => {
      blobSel.attr("d", (b) => {
        const poly = field.outlines.get(b.id);
        if (!poly) return "";
        // The outline reaches out to its name, so the name is always on it.
        const c = b.secondary ? undefined : field.body(b.containerId);
        const withName: Point[] = c ? [...poly, [c.x, c.y]] : poly;
        return blobPath(d3.polygonHull(withName) ?? poly);
      });
      linkSel.each(function (l) {
        const a = field.body(l.source);
        const b = field.body(l.target);
        if (!a || !b) return;
        const from = edgePoint(a, [b.x, b.y]);
        const to = edgePoint(b, [a.x, a.y]);
        this.setAttribute("x1", from[0].toFixed(1));
        this.setAttribute("y1", from[1].toFixed(1));
        this.setAttribute("x2", to[0].toFixed(1));
        this.setAttribute("y2", to[1].toFixed(1));
      });
      tileSel
        .attr("transform", (b) => `translate(${b.x.toFixed(1)},${b.y.toFixed(1)})`)
        .classed("is-pinned", (b) => b.fx != null);
    };

    const positions = () => {
      const at = new Map<string, Placed>();
      for (const b of field.bodies) at.set(b.id, { x: b.x, y: b.y, pinned: b.fx != null });
      return at;
    };
    const save = () => {
      carried.current = { bundleId, at: positions() };
      const placed: Record<string, [number, number, 0 | 1]> = {};
      for (const b of field.bodies) {
        placed[b.id] = [Math.round(b.x), Math.round(b.y), b.fx != null ? 1 : 0];
      }
      api.updateParameters({ placed, placedFor: bundleId });
      setStrays(field.strays().length);
    };

    const loop = () => {
      frame = 0;
      if (!visible) return;
      const left = field.step();
      paint();
      if (left > REST) {
        quiet = 0;
        frame = requestAnimationFrame(loop);
        return;
      }
      // a few more steps so the position rules finish, then rest and remember
      if (quiet++ < 40) frame = requestAnimationFrame(loop);
      else save();
    };
    const wake = (amount: number) => {
      field.heat(amount);
      quiet = 0;
      if (!frame && visible) frame = requestAnimationFrame(loop);
    };

    tileSel
      .on("pointerenter", (_e, b) => {
        hovered = b.id;
        paintEmphasis();
        const id = bundleIdRef.current;
        if (id && b.tile.kind === "node") broadcastBundleSelection(id, b.id, api.id, b.tile.label);
      })
      .on("pointerleave", (_e, b) => {
        if (hovered === b.id) hovered = null;
        paintEmphasis();
        const id = bundleIdRef.current;
        if (id && b.tile.kind === "node") broadcastBundleSelection(id, null, api.id);
      })
      .on("click", (_e, b) => {
        const id = bundleIdRef.current;
        if (id && b.tile.kind === "node") broadcastBundleFocus(id, b.id, api.id);
      })
      .on("dblclick", (_e, b) => {
        field.free(b.id);
        wake(0.2);
      });

    let moved = false;
    tileSel.call(
      d3
        .drag<SVGGElement, Body>()
        .on("start", () => {
          moved = false;
        })
        .on("drag", (event, b) => {
          moved = true;
          field.hold(b.id, event.x, event.y);
          wake(0.3);
        })
        .on("end", (_event, b) => {
          if (!moved) return;
          field.drop(b.id);
          wake(0.2);
        }),
    );

    const showAll = () => {
      const box = host.getBoundingClientRect();
      if (field.bodies.length === 0 || box.width === 0) return;
      let x0 = Number.POSITIVE_INFINITY;
      let y0 = Number.POSITIVE_INFINITY;
      let x1 = Number.NEGATIVE_INFINITY;
      let y1 = Number.NEGATIVE_INFINITY;
      for (const b of field.bodies) {
        x0 = Math.min(x0, b.x - b.w / 2);
        x1 = Math.max(x1, b.x + b.w / 2);
        y0 = Math.min(y0, b.y - b.h / 2);
        y1 = Math.max(y1, b.y + b.h / 2);
      }
      const pad = 70;
      const k = Math.min(1.4, box.width / (x1 - x0 + pad * 2), box.height / (y1 - y0 + pad * 2));
      const t = d3.zoomIdentity
        .translate(box.width / 2, box.height / 2)
        .scale(k)
        .translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
      svg.call(zoom.transform, t);
    };

    paint();
    showAll();
    frame = requestAnimationFrame(loop);
    setStrays(field.strays().length);

    const scene: Scene = {
      field,
      showAll,
      release() {
        field.freeAll();
        wake(0.5);
      },
      setVisible(next) {
        visible = next;
        if (visible && !frame) frame = requestAnimationFrame(loop);
      },
      highlight(nodeId) {
        active = nodeId;
        paintEmphasis();
      },
      dispose() {
        if (frame) cancelAnimationFrame(frame);
        carried.current = { bundleId, at: positions() };
        svg.remove();
      },
    };
    sceneRef.current = scene;
    scene.highlight(bundleId ? getSelectedNodeForBundle(bundleId).nodeId : null);
    return () => {
      scene.dispose();
      if (sceneRef.current === scene) sceneRef.current = null;
    };
  }, [model, ready, blocked, bundleId, api]);

  useEffect(() => {
    const sub = api.onDidVisibilityChange((e) => sceneRef.current?.setVisible(e.isVisible));
    return () => sub.dispose();
  }, [api]);

  // What the other viewers of this bundle have the pointer on.
  useEffect(() => {
    if (!bundleId) return;
    const offSelect = onBundleSelection((e) => {
      if (e.sourcePanelId !== api.id) sceneRef.current?.highlight(e.nodeId);
    }, bundleId);
    const offFocus = onBundleFocus((e) => {
      if (e.sourcePanelId !== api.id) sceneRef.current?.highlight(e.nodeId);
    }, bundleId);
    return () => {
      offSelect();
      offFocus();
    };
  }, [bundleId, api.id]);

  const parts: string[] = [];
  if (model) {
    parts.push(
      `${model.tiles.length} tiles`,
      `${model.blobs.length} open`,
      `${closedEdges.length} closed`,
    );
    if (model.shared > 0) parts.push(`${model.shared} held by more than one`);
    if (strays > 0) parts.push(`${strays} inside an outline they are not in`);
  }

  return (
    <>
      <div className="panel-header json-containment-header">
        <button
          type="button"
          className="json-containment-btn"
          onClick={() => sceneRef.current?.showAll()}
          title="Bring everything into view"
        >
          Fit
        </button>
        <button
          type="button"
          className="json-containment-btn"
          onClick={() => sceneRef.current?.release()}
          title="Let go of every tile you placed and let them settle"
        >
          Release
        </button>
        <button
          type="button"
          className="json-containment-btn"
          onClick={() => setClosedEdges(model?.allEdgeIds ?? NONE)}
          disabled={!model || model.allEdgeIds.length === 0}
        >
          Close all
        </button>
        <button
          type="button"
          className="json-containment-btn"
          onClick={() => setClosedEdges(NONE)}
          disabled={closedEdges.length === 0}
        >
          Open all
        </button>
        <span className="json-containment-count" role="status">
          {parts.join(" · ")}
        </span>
      </div>
      <div className="panel-body json-containment-body" ref={bodyRef}>
        {!bundle && (
          <p className="json-containment-note">
            Waiting for a bundle. Load one from the bundles drawer.
          </p>
        )}
        {model &&
          model.blobs.length === 0 &&
          closedEdges.length === 0 &&
          model.tiles.length > 0 && (
            <p className="json-containment-note json-containment-note--corner">
              This bundle has no containment. Its tiles and relations are drawn without blobs.
            </p>
          )}
        {blocked && model && (
          <div className="json-containment-note">
            <p>
              <strong>{model.tiles.length.toLocaleString()}</strong> tiles (asks first above{" "}
              {params.tileThreshold.toLocaleString()}). Closing containers makes fewer.
            </p>
            <button type="button" className="json-containment-btn" onClick={() => setBypass(true)}>
              Draw anyway
            </button>
          </div>
        )}
      </div>
    </>
  );
}
