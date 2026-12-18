import { test } from "node:test";
import assert from "node:assert";
import type { SerializedDockview } from "dockview-react";
import {
  DOCUMENT_COLLAPSED_SIZE,
  DOCUMENT_COLLAPSED_SIZE_PHONE,
  DOCUMENT_EDGE_ID,
  DOCUMENT_PANEL_ID,
  documentEdgeOptions,
  migrateEdgeLayout,
  openDocument,
  toggleDocument,
} from "./document-edge.ts";
import { buildDeckLayout, edgeViewIds, layoutPanelOrder, reconcileLayouts } from "./deck.ts";
import { applyWorkspaceState, migrateSavedLayout } from "./default-layout.ts";

/** The pre-2026-10-12 Cmd+B settings group id, as old saved layouts carry it. */
const SETTINGS_EDGE_ID = "side-grid";

const p = (id: string, params?: Record<string, unknown>, component: string = id) => ({
  id,
  contentComponent: component,
  title: id,
  ...(params ? { params } : {}),
});

// A layout with bundle-drawer misplaced in the grid and settings in the legacy left-edge group.
function misplacedDrawer(): SerializedDockview {
  return {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 800,
        data: [
          {
            type: "leaf",
            size: 400,
            data: { id: "g1", views: ["bundle-drawer"], activeView: "bundle-drawer" },
          },
          {
            type: "branch",
            size: 800,
            data: [
              {
                type: "leaf",
                size: 400,
                data: { id: "g2", views: ["json-tree"], activeView: "json-tree" },
              },
              {
                type: "leaf",
                size: 400,
                data: { id: "g3", views: ["editor"], activeView: "editor" },
              },
            ],
          },
        ],
      },
    },
    panels: {
      "bundle-drawer": p("bundle-drawer", { openBundleId: "berry-thief" }),
      "json-tree": p("json-tree"),
      editor: p("editor"),
      settings: p("settings"),
      "status-bar": p("status-bar"),
    },
    activeGroup: "g1",
    edgeGroups: {
      left: {
        size: 320,
        visible: true,
        group: { id: SETTINGS_EDGE_ID, views: ["settings"], activeView: "settings" },
      },
      bottom: {
        size: 85,
        visible: true,
        group: {
          id: "status-bar-group",
          views: ["status-bar"],
          activeView: "status-bar",
          hideHeader: true,
        },
      },
    },
  } as unknown as SerializedDockview;
}

const edges = (l: SerializedDockview) => l.edgeGroups as any;
const gridIds = (l: SerializedDockview) => {
  const out: string[] = [];
  const walk = (n: any) => (n.type === "leaf" ? out.push(...n.data.views) : n.data.forEach(walk));
  walk(l.grid.root);
  return out;
};

test("DOCUMENT_PANEL_ID is bundle-drawer", () => {
  assert.strictEqual(DOCUMENT_PANEL_ID, "bundle-drawer");
});

test("bundle-drawer in the grid moves to the document edge; empty grid group is removed", () => {
  const next = migrateEdgeLayout(misplacedDrawer());
  assert.deepStrictEqual(gridIds(next).sort(), ["editor", "json-tree"]);
  assert.ok(!JSON.stringify(next.grid.root).includes('"g1"'), "the emptied grid group is gone");
  const left = edges(next).left;
  assert.strictEqual(left.group.id, DOCUMENT_EDGE_ID);
  assert.deepStrictEqual(left.group.views, [DOCUMENT_PANEL_ID, "settings"]);
  assert.strictEqual(left.group.activeView, DOCUMENT_PANEL_ID);
  assert.strictEqual(left.visible, true);
  assert.ok(!left.collapsed, "desktop: a migrated drawer is expanded, it was on screen before");
  assert.deepStrictEqual(next.panels["bundle-drawer"].params, { openBundleId: "berry-thief" });
  assert.ok(["g2", "g3"].includes(next.activeGroup as string));
  assert.deepStrictEqual(gridIds(misplacedDrawer()).sort(), [
    "bundle-drawer",
    "editor",
    "json-tree",
  ]);
});

test("a saved v8 layout carrying json-edit on the left edge migrates cleanly to bundle-drawer", () => {
  const savedV8: SerializedDockview = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 800,
        data: [
          {
            type: "leaf",
            size: 800,
            data: { id: "g1", views: ["json-tree"], activeView: "json-tree" },
          },
        ],
      },
    },
    panels: {
      "json-edit": {
        id: "json-edit",
        contentComponent: "json-edit",
        title: "JSON Edit",
        params: { documentId: "doc-7", followActive: true },
        view: { content: { id: "json-edit" }, tab: { id: "default" } },
      },
      settings: p("settings"),
      menu: p("menu"),
      "json-tree": p("json-tree"),
      "status-bar": p("status-bar", undefined, "status-bar-panel"),
    },
    activeGroup: "g1",
    edgeGroups: {
      left: {
        size: 410,
        visible: true,
        collapsed: false,
        group: {
          id: DOCUMENT_EDGE_ID,
          views: ["json-edit", "settings", "menu"],
          activeView: "json-edit",
        },
      },
    },
  } as unknown as SerializedDockview;

  const next = migrateSavedLayout(savedV8, 8);
  assert.strictEqual(next.panels["json-edit"], undefined);
  assert.ok(next.panels["bundle-drawer"], "bundle-drawer panel entry is created");
  assert.strictEqual((next.panels["bundle-drawer"] as any).contentComponent, "bundle-drawer");
  assert.strictEqual((next.panels["bundle-drawer"] as any).view.content.id, "bundle-drawer");
  assert.strictEqual((next.panels["bundle-drawer"] as any).title, "bundles");
  assert.deepStrictEqual(edges(next).left.group.views, ["bundle-drawer", "settings", "menu"]);
  assert.strictEqual(edges(next).left.group.activeView, "bundle-drawer");
  assert.strictEqual(edges(next).left.size, 410);
  assert.strictEqual(edges(next).left.collapsed, false);
});

test("a pre-edge layout with json-edit in the grid upgrades to bundle-drawer on the left edge", () => {
  const preEdge = misplacedDrawer();
  (preEdge.grid.root as any).data[0].data = {
    id: "g1",
    views: ["json-edit"],
    activeView: "json-edit",
  };
  delete (preEdge.panels as any)["bundle-drawer"];
  (preEdge.panels as any)["json-edit"] = p("json-edit", { documentId: "default" });

  const next = migrateSavedLayout(preEdge, 8);
  assert.ok(!gridIds(next).includes("json-edit"));
  assert.strictEqual(next.panels["json-edit"], undefined);
  assert.ok(next.panels["bundle-drawer"]);
  assert.deepStrictEqual(edges(next).left.group.views, ["bundle-drawer", "settings"]);
  assert.strictEqual(edges(next).left.group.activeView, "bundle-drawer");
});

test("a legacy left-edge settings group folds into the document edge; status bar untouched", () => {
  const next = migrateEdgeLayout(misplacedDrawer());
  const e = edges(next);
  assert.ok(!e.right, "no right edge group any more");
  assert.strictEqual(e.left.group.id, DOCUMENT_EDGE_ID);
  assert.deepStrictEqual(e.left.group.views, ["bundle-drawer", "settings"]);
  assert.strictEqual(e.left.size, 360);
  assert.deepStrictEqual(e.bottom, edges(misplacedDrawer()).bottom);
});

test("settings alone on the left (no bundle-drawer anywhere): the group becomes the document edge holding settings", () => {
  const l = misplacedDrawer();
  l.grid = {
    ...l.grid,
    root: {
      type: "branch",
      size: 800,
      data: [
        { type: "leaf", size: 400, data: { id: "g3", views: ["editor"], activeView: "editor" } },
      ],
    },
  } as unknown as SerializedDockview["grid"];
  delete (l.panels as any)["bundle-drawer"];
  delete (l.panels as any)["json-tree"];
  const next = migrateEdgeLayout(l);
  assert.strictEqual(edges(next).left.group.id, DOCUMENT_EDGE_ID);
  assert.deepStrictEqual(edges(next).left.group.views, ["settings"]);
  assert.ok(!edges(next).right);
});

test("on a phone the migrated document edge starts collapsed", () => {
  assert.strictEqual(
    edges(migrateEdgeLayout(misplacedDrawer(), { phone: true })).left.collapsed,
    true,
  );
  assert.ok(!edges(migrateEdgeLayout(misplacedDrawer(), { phone: false })).left.collapsed);
});

test("phone forces an already-migrated, expanded document edge to start collapsed; size is kept", () => {
  const migrated = migrateEdgeLayout(misplacedDrawer());
  edges(migrated).left.size = 410;
  const phone = migrateEdgeLayout(migrated, { phone: true });
  assert.strictEqual(edges(phone).left.collapsed, true);
  assert.strictEqual(edges(phone).left.size, 410);
  assert.notStrictEqual(phone, migrated);
});

test("migration is idempotent and returns the same object when nothing changes", () => {
  const once = migrateEdgeLayout(misplacedDrawer());
  assert.strictEqual(migrateEdgeLayout(once), once);
  const phoneOnce = migrateEdgeLayout(misplacedDrawer(), { phone: true });
  assert.strictEqual(migrateEdgeLayout(phoneOnce, { phone: true }), phoneOnce);
});

test("spawned viewer instances (json-tree-xxxx) stay in the grid; only canonical edge ids move", () => {
  const l = misplacedDrawer();
  (l.grid.root as any).data[1].data[0].data.views = ["json-tree", "json-tree-ab12"];
  l.panels["json-tree-ab12"] = p("json-tree-ab12", { bundleId: "state-chain" }, "json-tree") as any;
  const next = migrateEdgeLayout(l);
  assert.ok(gridIds(next).includes("json-tree-ab12"));
  assert.ok(!gridIds(next).includes("bundle-drawer"));
});

test("bundle-drawer in a floating group moves too; an emptied floating group is dropped", () => {
  const l = misplacedDrawer();
  (l.grid.root as any).data[0].data.views = ["editor"];
  l.floatingGroups = [
    {
      data: { id: "f1", views: ["bundle-drawer"], activeView: "bundle-drawer" },
      position: { left: 10, top: 10, width: 300, height: 300 },
    },
  ] as any;
  const next = migrateEdgeLayout(l);
  assert.ok(!next.floatingGroups || next.floatingGroups.length === 0);
  assert.deepStrictEqual(edges(next).left.group.views, [DOCUMENT_PANEL_ID, "settings"]);
});

test("a grid copy next to an existing document edge is dropped; the edge entry wins", () => {
  const migrated = migrateEdgeLayout(misplacedDrawer());
  edges(migrated).left.size = 500;
  edges(migrated).left.collapsed = true;
  (migrated.grid.root as any).data[0].data.views.push("bundle-drawer");
  const next = migrateEdgeLayout(migrated);
  assert.ok(!gridIds(next).includes("bundle-drawer"));
  assert.strictEqual(edges(next).left.size, 500);
  assert.strictEqual(edges(next).left.collapsed, true);
  assert.deepStrictEqual(edges(next).left.group.views, [DOCUMENT_PANEL_ID, "settings"]);
});

test("a bundle-drawer-only grid migrates to an empty grid with the drawer on the edge", () => {
  const l = misplacedDrawer();
  l.grid = {
    ...l.grid,
    root: {
      type: "branch",
      size: 800,
      data: [
        {
          type: "leaf",
          size: 400,
          data: { id: "g1", views: ["bundle-drawer"], activeView: "bundle-drawer" },
        },
      ],
    },
  } as unknown as SerializedDockview["grid"];
  const next = migrateEdgeLayout(l);
  assert.deepStrictEqual((next.grid.root as any).data, []);
  assert.strictEqual(next.activeGroup, undefined);
  assert.deepStrictEqual(edges(next).left.group.views, [DOCUMENT_PANEL_ID, "settings"]);
});

test("migrateSavedLayout runs the edge migration (every load path goes through it)", () => {
  const next = migrateSavedLayout(misplacedDrawer(), 11, { phone: true });
  assert.strictEqual(edges(next).left.group.id, DOCUMENT_EDGE_ID);
  assert.strictEqual(edges(next).left.collapsed, true);
  assert.ok(!edges(next).right);
});

// ---- deck / reconcile leave edge groups alone ------------------------------

test("edgeViewIds lists every panel living in an edge group", () => {
  const next = migrateEdgeLayout(misplacedDrawer());
  assert.deepStrictEqual(edgeViewIds(next).sort(), ["bundle-drawer", "settings", "status-bar"]);
});

test("deck: the drawer stays on its edge, is not a deck tab, and its state is kept", () => {
  const grid = migrateEdgeLayout(misplacedDrawer());
  const deck = buildDeckLayout(grid);
  assert.deepStrictEqual(layoutPanelOrder(deck), ["json-tree", "editor"]);
  assert.deepStrictEqual(deck.edgeGroups, grid.edgeGroups);
  assert.deepStrictEqual(deck.panels["bundle-drawer"].params, { openBundleId: "berry-thief" });
  assert.ok(deck.panels["settings"] && deck.panels["status-bar"]);
});

test("reconcile never folds the drawer into the grid, either way", () => {
  const grid = migrateEdgeLayout(misplacedDrawer());
  const deck = buildDeckLayout(grid);
  edges(deck).left.collapsed = true;
  const backToGrid = reconcileLayouts(grid, deck);
  assert.ok(!gridIds(backToGrid).includes("bundle-drawer"));
  assert.deepStrictEqual(
    backToGrid.edgeGroups,
    grid.edgeGroups,
    "the grid keeps its own edge state",
  );
  const backToDeck = reconcileLayouts(deck, grid);
  assert.ok(!gridIds(backToDeck).includes("bundle-drawer"));
  assert.strictEqual(edges(backToDeck).left.collapsed, true, "the deck keeps its own edge state");
});

test("collapsed edge strip size is 26px on desktop and phone", () => {
  assert.strictEqual(DOCUMENT_COLLAPSED_SIZE, 26);
  assert.strictEqual(DOCUMENT_COLLAPSED_SIZE_PHONE, 26);
  assert.strictEqual(documentEdgeOptions({ phone: false, collapsed: true }).collapsedSize, 26);
  assert.strictEqual(documentEdgeOptions({ phone: true, collapsed: true }).collapsedSize, 26);
});

test("toggleDocument switches to bundle-drawer and keeps edge expanded when menu/settings is active", () => {
  let collapsed = false;
  let activeId = "menu";
  const docPanel = {
    id: DOCUMENT_PANEL_ID,
    group: {
      get activePanel() {
        return { id: activeId };
      },
    },
    api: {
      location: { type: "edge" },
      setActive: () => {
        activeId = DOCUMENT_PANEL_ID;
      },
    },
  };
  const edge = {
    id: DOCUMENT_EDGE_ID,
    isCollapsed: () => collapsed,
    expand: () => {
      collapsed = false;
    },
    collapse: () => {
      collapsed = true;
    },
  };
  const fakeApi = {
    get activePanel() {
      return { id: activeId };
    },
    getPanel: (id: string) => (id === DOCUMENT_PANEL_ID ? docPanel : undefined),
    getEdgeGroup: () => edge,
  } as any;

  toggleDocument(fakeApi, true);
  assert.strictEqual(collapsed, false);
  assert.strictEqual(activeId, DOCUMENT_PANEL_ID);

  toggleDocument(fakeApi, true);
  assert.strictEqual(collapsed, true);

  activeId = "menu";
  openDocument(fakeApi, true);
  assert.strictEqual(collapsed, false);
  assert.strictEqual(activeId, DOCUMENT_PANEL_ID);
});

test("phone migration moves activeGroup off document-edge when the menu sheet was open at capture time", () => {
  const capturedFromMenu = migrateEdgeLayout(misplacedDrawer());
  edges(capturedFromMenu).left.collapsed = false;
  edges(capturedFromMenu).left.group.views = [DOCUMENT_PANEL_ID, "settings", "menu"];
  edges(capturedFromMenu).left.group.activeView = "menu";
  capturedFromMenu.activeGroup = DOCUMENT_EDGE_ID;
  capturedFromMenu.panels.menu = p("menu") as any;

  // Desktop keeps the open document-edge and activeGroup as captured.
  assert.strictEqual(migrateEdgeLayout(capturedFromMenu, { phone: false }), capturedFromMenu);

  // Phone collapses the sheet and shifts activeGroup to the first main grid leaf group.
  const onPhone = migrateEdgeLayout(capturedFromMenu, { phone: true });
  assert.strictEqual(edges(onPhone).left.collapsed, true);
  assert.strictEqual(onPhone.activeGroup, "g2");
  assert.strictEqual(migrateEdgeLayout(onPhone, { phone: true }), onPhone);

  // Even if collapsed was already true, an activeGroup of document-edge on phone moves to the grid.
  const alreadyCollapsedWithEdgeActive: SerializedDockview = {
    ...onPhone,
    activeGroup: DOCUMENT_EDGE_ID,
  };
  const fixedActive = migrateEdgeLayout(alreadyCollapsedWithEdgeActive, { phone: true });
  assert.strictEqual(fixedActive.activeGroup, "g2");

  // Blank grid on phone: activeGroup is cleared rather than pointing at the collapsed sheet.
  const blankWithOpenMenu: SerializedDockview = {
    ...capturedFromMenu,
    grid: {
      ...capturedFromMenu.grid,
      root: { type: "branch", size: 800, data: [] } as any,
    },
  };
  const blankOnPhone = migrateEdgeLayout(blankWithOpenMenu, { phone: true });
  assert.strictEqual(edges(blankOnPhone).left.collapsed, true);
  assert.strictEqual(blankOnPhone.activeGroup, undefined);
});

test("applyWorkspaceState on phone collapses the document-edge sheet and syncs its header to left", () => {
  const capturedFromMenu = migrateEdgeLayout(misplacedDrawer());
  edges(capturedFromMenu).left.collapsed = false;
  edges(capturedFromMenu).left.group.views = [DOCUMENT_PANEL_ID, "settings", "menu"];
  edges(capturedFromMenu).left.group.activeView = "menu";
  capturedFromMenu.activeGroup = DOCUMENT_EDGE_ID;
  capturedFromMenu.panels.menu = p("menu") as any;

  let collapsed = false;
  let headerPos: "left" | "top" = "top";
  let restoredJson: SerializedDockview | null = null;
  const panelMap = new Map<string, any>();

  const makePanel = (id: string, loc: "edge" | "grid") => ({
    id,
    title: id === "settings" ? "Settings" : id === "menu" ? "Exo-skeleton" : id,
    api: {
      location: { type: loc },
      setActive: () => {},
      setTitle: () => {},
    },
  });

  const edgeGroup = {
    id: DOCUMENT_EDGE_ID,
    isCollapsed: () => collapsed,
    collapse: () => {
      collapsed = true;
    },
    expand: () => {
      collapsed = false;
    },
    getHeaderPosition: () => headerPos,
    setHeaderPosition: (pos: "left" | "top") => {
      headerPos = pos;
    },
  };

  let hasLeftEdge = false;
  const fakeApi = {
    get panels() {
      return [...panelMap.values()];
    },
    get activePanel() {
      return panelMap.get("json-tree");
    },
    clear: () => {
      panelMap.clear();
      hasLeftEdge = false;
    },
    getEdgeGroup: (pos: string) => (pos === "left" && hasLeftEdge ? edgeGroup : undefined),
    addEdgeGroup: (_pos: string, opts: { collapsed: boolean }) => {
      hasLeftEdge = true;
      collapsed = opts.collapsed;
      return edgeGroup;
    },
    getPanel: (id: string) => panelMap.get(id),
    addPanel: (opts: { id: string; position?: { referenceGroup?: string } }) => {
      const isEdge = opts.position?.referenceGroup === DOCUMENT_EDGE_ID;
      const created = makePanel(opts.id, isEdge ? "edge" : "grid");
      panelMap.set(opts.id, created);
      return created;
    },
    fromJSON: (json: SerializedDockview) => {
      restoredJson = json;
      hasLeftEdge = true;
      // Simulate Dockview expanding the edge or resetting header position during fromJSON.
      collapsed = false;
      headerPos = "top";
      panelMap.set(DOCUMENT_PANEL_ID, makePanel(DOCUMENT_PANEL_ID, "edge"));
      panelMap.set("settings", makePanel("settings", "edge"));
      panelMap.set("menu", makePanel("menu", "edge"));
      panelMap.set("json-tree", makePanel("json-tree", "grid"));
    },
  } as any;

  applyWorkspaceState(fakeApi, capturedFromMenu, 11, true);
  assert.ok(restoredJson);
  assert.strictEqual((restoredJson as SerializedDockview).activeGroup, "g2");
  assert.strictEqual(edges(restoredJson as SerializedDockview).left.collapsed, true);
  assert.strictEqual(collapsed, true, "phone workspace apply always collapses the left sheet");
  assert.strictEqual(headerPos, "left", "document-edge header position is synced to left");
});

test("saved workspaces keep JsonTreeParams with cluster layout and RL, TB, and BT directions", () => {
  for (const direction of ["RL", "TB", "BT"] as const) {
    const layout = migrateEdgeLayout(misplacedDrawer());
    layout.panels["json-tree"] = p("json-tree", {
      bundleId: "state-chain",
      layout: "cluster",
      direction,
      spacingX: 18,
      spacingY: 220,
    }) as any;
    (layout.grid.root as any).data[0].data.views.push("json-tree-c1");
    layout.panels["json-tree-c1"] = p(
      "json-tree-c1",
      { bundleId: "berry-thief", layout: "cluster", direction },
      "json-tree",
    ) as any;

    const desktop = migrateSavedLayout(layout, 11, { phone: false });
    assert.deepStrictEqual((desktop.panels["json-tree"] as any).params, {
      bundleId: "state-chain",
      layout: "cluster",
      direction,
      spacingX: 18,
      spacingY: 220,
    });
    assert.deepStrictEqual((desktop.panels["json-tree-c1"] as any).params, {
      bundleId: "berry-thief",
      layout: "cluster",
      direction,
    });

    const phone = migrateSavedLayout(layout, 11, { phone: true });
    assert.strictEqual((phone.panels["json-tree"] as any).params.layout, "cluster");
    assert.strictEqual((phone.panels["json-tree"] as any).params.direction, direction);

    const deck = buildDeckLayout(desktop);
    assert.strictEqual((deck.panels["json-tree"] as any).params.layout, "cluster");
    assert.strictEqual((deck.panels["json-tree"] as any).params.direction, direction);
    const reconciled = reconcileLayouts(desktop, deck);
    assert.strictEqual((reconciled.panels["json-tree"] as any).params.layout, "cluster");
    assert.strictEqual((reconciled.panels["json-tree"] as any).params.direction, direction);
  }
});
