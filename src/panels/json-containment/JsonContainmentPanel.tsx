// Containment: the file is the outside of everything. In it are its
// containers, each a shape round what it holds with its name on the top
// edge, and the things that are loose. Every thing starts the same size,
// packed to fill the pane, the way ~/Projects/zero-friction-image-browser
// shows a folder of pictures.
//
// Take hold of a container anywhere and all it holds comes along; what is
// beside it makes room (bodies.ts). Relations that are not containment are
// off until asked for in the pane's Controls (src/chrome/panes).
//
// Which bundle, which containers are closed, and where things were left are
// this pane's own params, so two of these can show one bundle two ways.
import * as d3 from "d3";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type BundleViewParams, useBundleView } from "../../bundle";
import { publishText } from "../../chrome/runtime-options.ts";
import {
  broadcastBundleFocus,
  broadcastBundleSelection,
  getSelectedNodeForBundle,
  onBundleFocus,
  onBundleSelection,
} from "../../osc/channels";
import { onPanelMenu } from "../../panel-menu";
import { useElementSize } from "../../useElementSize";
import { type Body, createField } from "./bodies.ts";
import { edgePoint, type Point } from "./geometry.ts";
import { buildModel, type Container, type Relation } from "./model.ts";
import { OneThing } from "./OneThing.tsx";
import { isPicture, loadThumbs } from "./thumbs.ts";
import { faceOf, nameFace, nameSize, TILE } from "./tiles.ts";
import "./JsonContainmentPanel.css";

export interface JsonContainmentParams extends BundleViewParams {
  showRelations: boolean;
  showAbout: boolean;
  /** Where things were left, and which bundle that was for. */
  arranged?: Record<string, Point>;
  /** Where a thing was from its container's name, for when the container is opened again. */
  offsets?: Record<string, Point>;
  /** Tiles that were made another size. */
  sizes?: Record<string, number>;
  arrangedFor?: string;
  /** Things above which the pane asks before drawing. */
  thingLimit: number;
}

export const jsonContainmentDefaults: JsonContainmentParams = {
  showRelations: false,
  showAbout: true,
  thingLimit: 1200,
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
/** Less movement than this in a step, in tile units, is rest. */
const REST = 0.05;
/** Steps after which a crowded arrangement is left as it is. */
const PATIENCE = 400;
/** Pixels across below which a container goes without its name. */
const NAMED = 40;
/** A pane this much wider or narrower for its height is packed again, if nobody has touched it. */
const RESHAPED = 0.12;
/** Arrangements saved by the layout this one replaced are not taken up. */
const LAYOUT = "packed:";
const NONE: string[] = [];

interface Scene {
  showAll(): void;
  setVisible(visible: boolean): void;
  setRelations(on: boolean): void;
  setAbout(on: boolean): void;
  highlight(nodeId: string | null): void;
  dispose(): void;
}

interface Kept {
  bundleId: string | undefined;
  at: Map<string, Point>;
  offsets: Map<string, Point>;
  sizes: Map<string, number>;
  /** Where each container was when last open, until something is moved by hand. */
  home: Map<string, Point>;
  /** Containers that were closed. */
  folded: Set<string>;
  /** Where the person was looking, and whether that was still all of it. */
  view: d3.ZoomTransform | null;
  following: boolean;
  /** Something was put somewhere by hand. */
  touched: boolean;
}
const nothingKept = (bundleId?: string): Kept => ({
  bundleId,
  at: new Map(),
  offsets: new Map(),
  sizes: new Map(),
  home: new Map(),
  folded: new Set(),
  view: null,
  following: true,
  touched: false,
});

type Tile = d3.Selection<SVGGElement, Body, null, undefined>;

export default function JsonContainmentPanel(props: IDockviewPanelProps<JsonContainmentParams>) {
  const { api } = props;
  const params: JsonContainmentParams = { ...jsonContainmentDefaults, ...(props.params ?? {}) };
  const { bundle, bundleId, closedEdges, setClosedEdges } = useBundleView(api, params, {
    component: "json-containment",
    title: "containment",
  });

  const closedKey = closedEdges.join("\u0000");
  const hypergraph = bundle?.hypergraph;
  const title = bundle?.title ?? "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: closedKey stands for closedEdges by value
  const model = useMemo(
    () => (hypergraph ? buildModel(hypergraph, title, closedEdges) : null),
    [hypergraph, title, closedKey],
  );

  const [bypass, setBypass] = useState(false);
  const blocked = model !== null && model.things.length > params.thingLimit && !bypass;
  // Counts up when a new packing is asked for.
  const [tidied, setTidied] = useState(0);
  const [lookingAt, setLookingAt] = useState<string | null>(null);
  const lookAway = useCallback(() => setLookingAt(null), []);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const size = useElementSize(bodyRef);
  const ready = size.width > 0 && size.height > 0;
  const sceneRef = useRef<Scene | null>(null);
  // Where things are now, carried from one scene to the next so that opening
  // or closing a container leaves the rest alone.
  const kept = useRef<Kept>(nothingKept());
  const pictures = useRef<Map<string, string>>(new Map());
  /** What Controls' buttons do; set below. */
  const menu = useRef<(id: string) => void>(() => {});
  const latest = useRef({ params, closedEdges, bundleId });
  latest.current = { params, closedEdges, bundleId };

  // Pictures belong to one bundle; let them go with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new resolver is a new set of files
  useEffect(() => {
    const made = pictures.current;
    return () => {
      for (const url of made.values()) URL.revokeObjectURL(url);
      made.clear();
    };
  }, [bundle?.resolver]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the scene is rebuilt for a new model or a first size, not for every resize or param write
  useEffect(() => {
    const host = bodyRef.current;
    if (!host || !model || !ready || blocked) return;

    // Start from where things are on screen now, else where they were saved.
    if (kept.current.bundleId !== bundleId) {
      const saved = latest.current.params;
      kept.current = nothingKept(bundleId);
      if (saved.arrangedFor === LAYOUT + bundleId) {
        kept.current.at = new Map(Object.entries(saved.arranged ?? {}));
        kept.current.offsets = new Map(Object.entries(saved.offsets ?? {}));
        kept.current.sizes = new Map(Object.entries(saved.sizes ?? {}));
        kept.current.touched = true;
      }
    }
    const { at, offsets, sizes, home, folded, view, touched } = kept.current;
    const shapeOf = () => {
      const box = host.getBoundingClientRect();
      return box.width / Math.max(1, box.height);
    };
    const packedFor = shapeOf();
    const things = new Map(model.things.map((t) => [t.id, t]));
    const containers = new Map(model.containers.map((c) => [c.id, c]));
    const isFile = (c: Container) => c.id === model.fileId;
    // Closed tiles may have had to make room for each other; a container that
    // nobody moved opens where it was.
    for (const c of model.containers) {
      const was = folded.has(c.id) ? home.get(c.id) : undefined;
      if (was) at.set(c.id, was);
    }
    const field = createField(
      model,
      (id, container) => {
        if (container) return nameSize(containers.get(id)?.label ?? id, id !== model.fileId);
        const s = sizes.get(id) ?? TILE;
        return { w: s, h: s };
      },
      { seed: at, remembered: offsets, aspect: packedFor },
    );

    // A container keeps its colour whatever else is open or closed.
    const colourOf = new Map<string, string>();
    model.closable.forEach((id, i) => {
      colourOf.set(id, COLOURS[i % COLOURS.length]);
    });
    const colour = (edgeId: string | undefined) =>
      (edgeId && colourOf.get(edgeId)) || "var(--accent-json-containment)";

    const svg = d3.select(host).append("svg").attr("class", "json-containment-svg");
    const arrow = `jc-arrow-${api.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    svg
      .append("defs")
      .append("marker")
      .attr("id", arrow)
      .attr("viewBox", "0 0 10 10")
      .attr("refX", 9)
      .attr("refY", 5)
      .attr("markerWidth", 7)
      .attr("markerHeight", 7)
      .attr("orient", "auto-start-reverse")
      .append("path")
      .attr("d", "M0,1 L10,5 L0,9 z")
      .attr("class", "json-containment-arrow");
    const world = svg.append("g").attr("class", "json-containment-world");
    const onThing = (event: Event) =>
      (event.target as Element | null)?.closest?.(
        ".json-containment-tile, .json-containment-name:not(.is-file), .json-containment-shape:not(.is-file)",
      ) != null;
    // Until the person moves the view, it follows the size of the pane.
    let following = kept.current.following;
    let k = 1;
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.03, 8])
      // Wheel, pinch and the middle button work anywhere; one finger or the
      // left button on a thing or a container moves that instead.
      .filter((event: Event) => {
        if (event.type === "wheel") return true;
        if (typeof TouchEvent !== "undefined" && event instanceof TouchEvent)
          return event.touches.length > 1 || !onThing(event);
        const button = (event as MouseEvent).button;
        return button === 1 || (button === 0 && !onThing(event));
      })
      .on("zoom", (event) => {
        if (event.sourceEvent) following = false;
        world.attr("transform", event.transform.toString());
        k = event.transform.k;
        spell();
      });
    svg.call(zoom).on("dblclick.zoom", null);

    // ---- shapes, tiles, names, and relations over them ----
    const shapeSel = world
      .append("g")
      .selectAll<SVGPathElement, Container>("path")
      .data(model.containers, (c) => c.id)
      .join("path")
      .attr("class", (c) => `json-containment-shape${isFile(c) ? " is-file" : ""}`)
      .attr("data-container-id", (c) => c.id)
      .style("fill", (c) => colour(c.edgeIds[0]))
      .style("stroke", (c) => colour(c.edgeIds[0]));

    const tileSel = world
      .append("g")
      .selectAll<SVGGElement, Body>("g")
      .data(
        field.bodies.filter((b) => !containers.has(b.id)),
        (b) => b.id,
      )
      .join("g")
      .attr("class", (b) => `json-containment-tile${b.folded ? " is-folded" : ""}`)
      .attr("data-node-id", (b) => b.id);
    // Type is sized for the screen, so it is set again when the magnification
    // changes, for the tiles that can be seen.
    const probe = svg.append("text").attr("class", "json-containment-probe").text("n".repeat(40));
    const ch = (probe.node()?.getComputedTextLength() ?? 0) / 40 / 100 || 0.6;
    probe.remove();
    const spelt = new Map<string, string>();
    let aboutOn = latest.current.params.showAbout;
    const words = (g: Tile, b: Body) => {
      const thing = things.get(b.id);
      if (!thing) return;
      const inside = thing.closedCount > 0 ? `${thing.closedCount} inside` : "";
      const about = [inside, aboutOn ? thing.about : ""].filter(Boolean).join(" · ");
      const face = faceOf(thing.label, about, b.w * k, ch);
      g.selectAll("text.is-word").remove();
      const labelStep = (face.size * 1.22) / k;
      const aboutStep = (face.aboutSize * 1.22) / k;
      const gap = face.about.length > 0 ? 5 / k : 0;
      let y =
        -(face.label.length * labelStep + gap + face.about.length * aboutStep) / 2 +
        labelStep * 0.78;
      const write = (cls: string, lines: string[], step: number, px: number) => {
        if (lines.length === 0) return;
        const t = g.append("text").attr("class", `is-word ${cls}`);
        t.style("font-size", `${px / k}px`);
        for (const line of lines) {
          t.append("tspan").attr("x", 0).attr("y", y).text(line);
          y += step;
        }
      };
      write("json-containment-label", face.label, labelStep, face.size);
      y += gap;
      write("json-containment-about", face.about, aboutStep, face.aboutSize);
    };
    const nameWords = () => {
      nameSel.each(function (c) {
        const b = field.body(c.id);
        if (!b) return;
        const across = field.widthOf(c.id) * k;
        const g = d3.select(this);
        // too small to be told from its neighbours: zoom in and it is there
        g.style("display", across < NAMED && !isFile(c) ? "none" : "inline");
        const face = nameFace(c.label, across, k, !isFile(c), ch);
        const w = face.w / k;
        const h = face.h / k;
        // grown upward from where it sits, off what the container holds
        const top = Math.min(-h / 2, b.h / 2 - h);
        g.select("rect")
          .attr("x", -w / 2)
          .attr("y", top)
          .attr("width", w)
          .attr("height", h)
          .attr("rx", 5 / k);
        const markRoom = face.mark ? (face.size + 8) / k : 0;
        g.select(".json-containment-title")
          .attr("x", -markRoom / 2)
          .attr("y", top + h / 2)
          .style("font-size", `${face.size / k}px`)
          .text(face.text);
        g.select(".json-containment-mark")
          .style("display", face.mark ? "inline" : "none")
          .attr(
            "transform",
            `translate(${w / 2 - (face.size / 2 + 5) / k},${top + h / 2}) scale(${face.size / 12 / k})`,
          );
      });
    };
    let spelling = 0;
    const spellNow = () => {
      spelling = 0;
      const box = host.getBoundingClientRect();
      const t = d3.zoomTransform(svg.node() as SVGSVGElement);
      tileSel.each(function (b) {
        const x = t.applyX(b.x);
        const y = t.applyY(b.y);
        const r = b.w * k;
        if (x + r < 0 || y + r < 0 || x - r > box.width || y - r > box.height) return;
        const key = `${k.toFixed(3)} ${b.w} ${aboutOn}`;
        if (spelt.get(b.id) === key) return;
        spelt.set(b.id, key);
        words(d3.select<SVGGElement, Body>(this) as unknown as Tile, b);
      });
      nameWords();
    };
    const spell = () => {
      if (!spelling) spelling = requestAnimationFrame(spellNow);
    };
    const draw = (g: Tile, b: Body) => {
      g.select(".json-containment-square")
        .attr("x", -b.w / 2)
        .attr("y", -b.h / 2)
        .attr("width", b.w)
        .attr("height", b.h);
      g.select("image")
        .attr("x", -b.w / 2 + 1)
        .attr("y", -b.h / 2 + 1)
        .attr("width", b.w - 2)
        .attr("height", b.h - 2);
      g.select(".json-containment-grip")
        .attr("cx", b.w / 2 - 3)
        .attr("cy", b.h / 2 - 3);
    };
    tileSel.each(function (b) {
      const g: Tile = d3.select<SVGGElement, Body>(this) as unknown as Tile;
      const thing = things.get(b.id);
      const square = g.append("rect").attr("class", "json-containment-square").attr("rx", 5);
      g.append("title").text([thing?.label, thing?.about].filter(Boolean).join("\n"));
      g.append("circle").attr("class", "json-containment-grip").attr("r", 7);
      if (thing && thing.closed.length > 0) {
        square.style("stroke", colour(thing.closed[0])).style("fill", colour(thing.closed[0]));
      }
      draw(g, b);
    });

    const nameSel = world
      .append("g")
      .selectAll<SVGGElement, Container>("g")
      .data(model.containers, (c) => c.id)
      .join("g")
      .attr("class", (c) => `json-containment-name${isFile(c) ? " is-file" : ""}`)
      .attr("data-node-id", (c) => c.id);
    nameSel.each(function (c) {
      const b = field.body(c.id);
      if (!b) return;
      const g = d3.select(this);
      g.append("rect").style("fill", colour(c.edgeIds[0]));
      g.append("text").attr("class", "json-containment-title").attr("dy", "0.35em");
      g.append("title").text(
        [c.label, c.predicates.join(", "), `${c.memberIds.length} held`]
          .filter(Boolean)
          .join(" · "),
      );
      if (isFile(c)) return;
      const m = g
        .append("g")
        .attr("class", "json-containment-mark")
        .on("mousedown touchstart", (event: Event) => event.stopPropagation())
        .on("click", (event: Event) => {
          event.stopPropagation();
          // it and every container in it, the way a folder closes
          const now = new Set(latest.current.closedEdges);
          for (const id of [c.id, ...c.insideIds])
            for (const e of containers.get(id)?.edgeIds ?? []) now.add(e);
          setClosedEdges([...now]);
        });
      m.append("circle").attr("r", 8);
      m.append("text").attr("dy", "0.35em").text("–");
      m.append("title").text("Close: fold what it holds into one tile");
    });

    const relationLayer = world.append("g").attr("class", "json-containment-relations");
    let relationsOn = false;
    let relationSel = relationLayer.selectAll<SVGGElement, Relation>("g");
    const paintRelations = () => {
      if (!relationsOn) return;
      relationSel.each(function (r) {
        const ends = r.ends.map((id) => field.body(id)).filter((b): b is Body => b !== undefined);
        const mid: Point = [d3.mean(ends, (b) => b.x) ?? 0, d3.mean(ends, (b) => b.y) ?? 0];
        const lines = this.querySelectorAll("line");
        const flip = r.to[0] === r.ends[0] ? 1 : 0;
        lines.forEach((line, i) => {
          const a = r.ends.length === 2 ? ends[flip] : undefined;
          const b = a ? ends[1 - flip] : ends[i];
          const from: Point = a ? edgePoint(a, [b.x, b.y]) : mid;
          const to = edgePoint(b, a ? [a.x, a.y] : mid);
          line.setAttribute("x1", from[0].toFixed(1));
          line.setAttribute("y1", from[1].toFixed(1));
          line.setAttribute("x2", to[0].toFixed(1));
          line.setAttribute("y2", to[1].toFixed(1));
        });
        const hub = this.querySelector("circle");
        hub?.setAttribute("cx", mid[0].toFixed(1));
        hub?.setAttribute("cy", mid[1].toFixed(1));
      });
    };
    const setRelations = (on: boolean) => {
      relationsOn = on;
      relationSel = relationLayer
        .selectAll<SVGGElement, Relation>("g")
        .data(on ? model.relations : [], (r) => r.id)
        .join((enter) => {
          const g = enter.append("g").attr("class", "json-containment-relation");
          g.each(function (r) {
            const s = d3.select(this);
            const two = r.ends.length === 2;
            for (const id of two ? [r.to[0] ?? r.ends[1]] : r.ends)
              s.append("line").attr("marker-end", r.to.includes(id) ? `url(#${arrow})` : null);
            if (!two) s.append("circle").attr("r", 4);
          });
          return g;
        });
      paintRelations();
    };

    // ---- drawing ----
    const paint = () => {
      shapeSel.attr("d", (c) => field.pathOf(c.id));
      tileSel.attr("transform", (b) => `translate(${b.x.toFixed(1)},${b.y.toFixed(1)})`);
      nameSel.attr("transform", (c) => {
        const b = field.body(c.id);
        return b ? `translate(${b.x.toFixed(1)},${b.y.toFixed(1)})` : null;
      });
      paintRelations();
    };
    let hovered: string | null = null;
    let active: string | null = null;
    let held: string | null = null;
    const emphasise = () => {
      const lit = held ?? hovered;
      shapeSel.classed("is-lit", (c) => c.id === lit && !isFile(c));
      const moving = held ? field.carriedBy(held) : null;
      tileSel
        .classed("is-active", (b) => b.id === active || b.id === hovered)
        .classed("is-held", (b) => moving?.has(b.id) ?? false);
      nameSel.classed("is-active", (c) => c.id === active);
      relationSel.classed("is-lit", (r) => lit !== null && r.ends.includes(lit));
      svg.classed("is-moving", held !== null);
    };

    let changed = false;
    // What is folded away keeps the place it had when it was last seen.
    const remember = () => {
      const places = field.places();
      const homes = changed ? new Map<string, Point>() : new Map(home);
      for (const c of model.containers) homes.set(c.id, places.get(c.id) ?? [0, 0]);
      kept.current = {
        bundleId,
        home: homes,
        folded: new Set(model.things.filter((t) => t.closed.length > 0).map((t) => t.id)),
        at: places,
        offsets: new Map([...offsets, ...field.offsets()]),
        sizes,
        view: d3.zoomTransform(svg.node() as SVGSVGElement),
        following,
        touched: touched || changed,
      };
    };
    const round = (all: Map<string, Point>): Record<string, Point> =>
      Object.fromEntries([...all].map(([id, [x, y]]) => [id, [+x.toFixed(1), +y.toFixed(1)]]));
    const save = () => {
      remember();
      api.updateParameters({
        arranged: round(kept.current.at),
        offsets: round(kept.current.offsets),
        sizes: Object.fromEntries(sizes),
        arrangedFor: LAYOUT + bundleId,
      });
    };

    let frame = 0;
    let visible = api.isVisible;
    let quiet = 0;
    // One frame of a drag takes all the pointer has moved since the last.
    let dx = 0;
    let dy = 0;
    const loop = () => {
      frame = 0;
      if (!visible) return;
      if (dx !== 0 || dy !== 0) {
        field.dragBy(dx, dy);
        dx = 0;
        dy = 0;
        quiet = 0;
      }
      const most = field.step();
      paint();
      if (most > REST && quiet++ < PATIENCE) frame = requestAnimationFrame(loop);
      else {
        spell();
        if (!held && changed) save();
      }
    };
    const wake = () => {
      quiet = 0;
      if (!frame && visible) frame = requestAnimationFrame(loop);
    };

    const showAll = () => {
      const box = host.getBoundingClientRect();
      const [x0, y0, x1, y1] = field.extent();
      if (box.width === 0 || x1 <= x0) return;
      const pad = 10;
      const to = Math.min(
        1.6,
        (box.width - pad * 2) / (x1 - x0),
        (box.height - pad * 2) / (y1 - y0),
      );
      svg.call(
        zoom.transform,
        d3.zoomIdentity
          .translate(box.width / 2, box.height / 2)
          .scale(to)
          .translate(-(x0 + x1) / 2, -(y0 + y1) / 2),
      );
      following = true;
    };

    // ---- hands ----
    const tell = (id: string | null, label?: string) => {
      const to = latest.current.bundleId;
      if (to) broadcastBundleSelection(to, id === model.fileId ? null : id, api.id, label);
    };
    const over = (id: string, label: string) => {
      hovered = id;
      emphasise();
      tell(id, label);
    };
    const out = (id: string) => {
      if (hovered === id) hovered = null;
      emphasise();
      tell(null);
    };
    const focus = (id: string) => {
      const to = latest.current.bundleId;
      if (to && id !== model.fileId) broadcastBundleFocus(to, id, api.id);
    };
    tileSel
      .on("pointerenter", (_e, b) => over(b.id, things.get(b.id)?.label ?? b.id))
      .on("pointerleave", (_e, b) => out(b.id))
      .on("click", (_e, b) => {
        focus(b.id);
        const thing = things.get(b.id);
        if (!thing) return;
        if (thing.closed.length === 0) {
          setLookingAt(b.id);
          return;
        }
        // one level: what was closed inside it is still closed
        const now = new Set(latest.current.closedEdges);
        for (const id of thing.closed) now.delete(id);
        setClosedEdges([...now]);
      });
    shapeSel
      .on("pointerenter", (_e, c) => over(c.id, c.label))
      .on("pointerleave", (_e, c) => out(c.id))
      .on("click", (_e, c) => focus(c.id));
    nameSel
      .on("pointerenter", (_e, c) => over(c.id, c.label))
      .on("pointerleave", (_e, c) => out(c.id))
      .on("click", (_e, c) => focus(c.id));

    // A tile moves by itself; a container, taken by its name or anywhere on
    // it, moves with everything in it. The file is the view: dragging it pans.
    const moving = <E extends SVGElement, D extends { id: string }>() =>
      d3
        .drag<E, D>()
        .container(() => world.node() as SVGGElement)
        .subject((event) => ({ x: event.x, y: event.y }))
        .on("drag", (event, d) => {
          if (held !== d.id) {
            held = d.id;
            field.grab(d.id);
            emphasise();
          }
          dx += event.dx;
          dy += event.dy;
          changed = true;
          wake();
        })
        .on("end", () => {
          if (held === null) return;
          if (dx !== 0 || dy !== 0) field.dragBy(dx, dy);
          dx = 0;
          dy = 0;
          held = null;
          field.letGo();
          emphasise();
          wake();
        });
    tileSel.call(moving<SVGGElement, Body>());
    shapeSel.filter((c) => !isFile(c)).call(moving<SVGPathElement, Container>());
    nameSel.filter((c) => !isFile(c)).call(moving<SVGGElement, Container>());

    // The corner makes a thing larger or smaller, and the rest give way.
    tileSel.each(function (b) {
      const g = d3.select<SVGGElement, Body>(this) as unknown as Tile;
      g.select<SVGCircleElement>(".json-containment-grip").call(
        d3
          .drag<SVGCircleElement, Body>()
          .container(() => world.node() as SVGGElement)
          .subject((event) => ({ x: event.x, y: event.y }))
          .on("start", (event) => event.sourceEvent.stopPropagation())
          .on("drag", (event) => {
            const to = Math.max(event.x - b.x, event.y - b.y) * 2;
            const s = Math.round(Math.min(TILE * 6, Math.max(TILE * 0.5, to)));
            field.resize(b.id, s);
            sizes.set(b.id, s);
            draw(g, b);
            spell();
            changed = true;
            wake();
          }),
      );
    });

    // ---- start ----
    setRelations(latest.current.params.showRelations);
    paint();
    // Closing or opening something is not a reason to lose one's place.
    if (view) svg.call(zoom.transform, view);
    else showAll();
    spellNow();
    wake();
    const stopThumbs = loadThumbs(
      bundle?.resolver,
      model.things.flatMap((t) =>
        t.path && t.format && isPicture(t.format)
          ? [{ id: t.id, path: t.path, format: t.format }]
          : [],
      ),
      pictures.current,
      (id, url) => {
        tileSel
          .filter((b) => b.id === id)
          .each(function (b) {
            const g = d3.select<SVGGElement, Body>(this) as unknown as Tile;
            g.classed("has-picture", true)
              .insert("image", ".json-containment-grip")
              .attr("href", url)
              .attr("preserveAspectRatio", "xMidYMid slice");
            draw(g, b);
          });
      },
    );
    let first = true;
    let reshape = 0;
    const watch = new ResizeObserver(() => {
      if (first) {
        first = false; // it reports once on being asked to watch
        return;
      }
      if (!following) return spell();
      showAll();
      if (touched || changed || things.size === 0 || latest.current.closedEdges.length > 0) return;
      window.clearTimeout(reshape);
      reshape = window.setTimeout(() => {
        if (Math.abs(Math.log(shapeOf() / packedFor)) > RESHAPED && following && !changed)
          menu.current("tidy");
      }, 200);
    });
    watch.observe(host);

    const scene: Scene = {
      showAll,
      setVisible(next) {
        visible = next;
        if (visible) wake();
      },
      setRelations,
      setAbout: (on) => {
        aboutOn = on;
        spell();
      },
      highlight(nodeId) {
        active = nodeId;
        emphasise();
      },
      dispose() {
        if (frame) cancelAnimationFrame(frame);
        if (spelling) cancelAnimationFrame(spelling);
        window.clearTimeout(reshape);
        stopThumbs();
        watch.disconnect();
        remember();
        svg.remove();
      },
    };
    sceneRef.current = scene;
    scene.highlight(bundleId ? getSelectedNodeForBundle(bundleId).nodeId : null);
    return () => {
      if (sceneRef.current !== scene) return; // already put away by tidy
      scene.dispose();
      sceneRef.current = null;
    };
  }, [model, ready, blocked, bundleId, api, tidied]);

  useEffect(() => {
    sceneRef.current?.setRelations(params.showRelations);
  }, [params.showRelations]);
  useEffect(() => {
    sceneRef.current?.setAbout(params.showAbout);
  }, [params.showAbout]);
  useEffect(() => {
    const sub = api.onDidVisibilityChange((e) => sceneRef.current?.setVisible(e.isVisible));
    return () => sub.dispose();
  }, [api]);

  // The switches in Controls read the pane's params, so say what they start as.
  const { showRelations, showAbout } = params;
  useEffect(() => {
    const now = api.getParameters<Partial<JsonContainmentParams>>();
    if (now.showRelations === undefined || now.showAbout === undefined)
      api.updateParameters({ showRelations, showAbout });
  }, [api, showRelations, showAbout]);

  // Buttons in the pane's Controls.
  menu.current = (id) => {
    if (id === "fit") sceneRef.current?.showAll();
    else if (id === "closeAll") setClosedEdges(model?.closable ?? NONE);
    else if (id === "openAll") setClosedEdges(NONE);
    else if (id === "tidy") {
      sceneRef.current?.dispose();
      sceneRef.current = null;
      kept.current = nothingKept(bundleId);
      setTidied((n) => n + 1);
    }
  };
  useEffect(() => onPanelMenu(api.id, (id) => menu.current(id)), [api.id]);
  useEffect(() => {
    if (!model) return publishText(api.id, "count", "");
    const inside = model.containers.length - 1;
    const parts = [`${model.things.length - inside} things`, `${inside} containers`];
    publishText(api.id, "count", parts.join(" · "));
  }, [api.id, model]);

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

  const thing = lookingAt ? model?.things.find((t) => t.id === lookingAt) : undefined;

  return (
    <div className="panel-body json-containment-body" ref={bodyRef}>
      {!bundle && (
        <p className="json-containment-note">
          Nothing is open. Open a folder or a bundle from the bundles drawer.
        </p>
      )}
      {blocked && model && (
        <div className="json-containment-note">
          <p>
            <strong>{model.things.length.toLocaleString()}</strong> things (asks first above{" "}
            {params.thingLimit.toLocaleString()}).
          </p>
          <button type="button" className="json-containment-btn" onClick={() => setBypass(true)}>
            Draw anyway
          </button>
        </div>
      )}
      {thing && (
        <OneThing key={thing.id} thing={thing} resolver={bundle?.resolver} onClose={lookAway} />
      )}
    </div>
  );
}
