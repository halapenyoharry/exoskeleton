import assert from "node:assert/strict";
import test from "node:test";
import type {
  DockviewApi,
  DockviewGroupPanel,
  GetTabContextMenuItemsParams,
  IDockviewPanel,
  ReactContextMenuItemConfig,
} from "dockview-react";
import {
  buildTabContextMenuItems,
  extractDuplicateOptions,
  isPanelPinned,
  togglePanelPin,
  type TabContextMenuDeps,
  type TabContextMenuItem,
} from "./tab-context-menu.ts";
import { registerPanelControls, registerPanesVisibility } from "../panes-visibility.ts";
import { DOCUMENT_EDGE_ID } from "../persistence/document-edge.ts";

interface MockPanelState {
  id: string;
  component: string;
  params: Record<string, unknown>;
  closed: boolean;
  isPinned: boolean;
  moves: Array<{ index?: number; skipSetActive?: boolean }>;
}

function makeMockEnv(opts: {
  groupId?: string;
  locationType?: "grid" | "edge" | "floating" | "popout";
  panels: Array<{
    id: string;
    component: string;
    params?: Record<string, unknown>;
    isPinned?: boolean;
  }>;
  activeIndex?: number;
  hasPinnedTabsService?: boolean;
}) {
  const states: MockPanelState[] = opts.panels.map((p) => ({
    id: p.id,
    component: p.component,
    params: { ...(p.params ?? {}) },
    closed: false,
    isPinned: Boolean(p.isPinned),
    moves: [],
  }));

  const groupObj: {
    id: string;
    panels: IDockviewPanel[];
    activePanel: IDockviewPanel | undefined;
    api: { location: { type: string } };
  } = {
    id: opts.groupId ?? "group-1",
    panels: [],
    activePanel: undefined,
    api: { location: { type: opts.locationType ?? "grid" } },
  };

  const mockPanels: IDockviewPanel[] = states.map((s) => {
    const panel = {
      id: s.id,
      get params() {
        return s.params;
      },
      view: { contentComponent: s.component },
      group: groupObj as unknown as DockviewGroupPanel,
      api: {
        get isPinned() {
          return s.isPinned;
        },
        close() {
          s.closed = true;
        },
        updateParameters(patch: Record<string, unknown>) {
          Object.assign(s.params, patch);
          for (const k of Object.keys(patch)) {
            if (patch[k] === undefined) delete s.params[k];
          }
        },
        moveTo(moveOpts: {
          group?: unknown;
          position?: string;
          index?: number;
          skipSetActive?: boolean;
        }) {
          s.moves.push({ index: moveOpts.index, skipSetActive: moveOpts.skipSetActive });
          const curIdx = groupObj.panels.indexOf(panel);
          if (curIdx >= 0 && moveOpts.index !== undefined) {
            groupObj.panels.splice(curIdx, 1);
            groupObj.panels.splice(moveOpts.index, 0, panel);
          }
        },
      },
    } as unknown as IDockviewPanel;
    return panel;
  });

  groupObj.panels = [...mockPanels];
  groupObj.activePanel = mockPanels[opts.activeIndex ?? 0];

  const api = (opts.hasPinnedTabsService
    ? { pinnedTabsService: {} }
    : {}) as unknown as DockviewApi;

  const paramsFor = (idx: number): GetTabContextMenuItemsParams => ({
    panel: mockPanels[idx],
    group: groupObj as unknown as DockviewGroupPanel,
    api,
    event: {} as MouseEvent,
  });

  return { states, groupObj, mockPanels, api, paramsFor };
}

function makeDeps(overrides: Partial<TabContextMenuDeps> = {}): TabContextMenuDeps {
  return {
    bundleDrawerDriver: {
      listBundles: () => [],
      listPaneBindings: () => [],
      rewirePane: () => {},
      disconnectPane: () => {},
    },
    duplicatePanel: () => {},
    copyText: () => {},
    isPhone: false,
    ...overrides,
  };
}

function itemLabel(item: TabContextMenuItem): string {
  return typeof item === "string" ? item : (item.label ?? "");
}

test("edge groups (DOCUMENT_EDGE_ID and location.type === 'edge') only show Copy OSC address", () => {
  const docEdge = makeMockEnv({
    groupId: DOCUMENT_EDGE_ID,
    locationType: "edge",
    panels: [{ id: "bundle-drawer", component: "bundle-drawer" }],
  });
  const docItems = buildTabContextMenuItems(docEdge.paramsFor(0), makeDeps());
  assert.deepEqual(docItems.map(itemLabel), ["Copy OSC address"]);

  const bottomEdge = makeMockEnv({
    groupId: "status-bar-group",
    locationType: "edge",
    panels: [{ id: "status-bar", component: "status-bar-panel" }],
  });
  const bottomItems = buildTabContextMenuItems(bottomEdge.paramsFor(0), makeDeps());
  assert.deepEqual(bottomItems.map(itemLabel), ["Copy OSC address"]);
});

test("desktop grid tab emits built-in close/maximize/float/popout, pin fallback, Duplicate, and Copy OSC", () => {
  const env = makeMockEnv({
    panels: [
      { id: "editor", component: "editor" },
      { id: "tempo-clock", component: "tempo-clock" },
    ],
  });
  const items = buildTabContextMenuItems(env.paramsFor(0), makeDeps({ isPhone: false }));
  assert.deepEqual(items.map(itemLabel), [
    "close",
    "closeOthers",
    "closeLeft",
    "closeRight",
    "separator",
    "maximize",
    "float",
    "popout",
    "Pin tab",
    "separator",
    "Duplicate",
    "Copy OSC address",
  ]);
});

test("phone mode omits float and popout", () => {
  const env = makeMockEnv({
    panels: [{ id: "editor", component: "editor" }],
  });
  const items = buildTabContextMenuItems(env.paramsFor(0), makeDeps({ isPhone: true }));
  const labels = items.map(itemLabel);
  assert.equal(labels.includes("float"), false);
  assert.equal(labels.includes("popout"), false);
  assert.equal(labels.includes("maximize"), true);
});

test("Share This Panel appears on grid tabs when wired and calls sharePanel", () => {
  const env = makeMockEnv({
    panels: [{ id: "editor", component: "editor" }],
  });
  let sharedId: string | null = null;
  const items = buildTabContextMenuItems(
    env.paramsFor(0),
    makeDeps({
      isPhone: false,
      sharePanel: (panel) => {
        sharedId = panel.id;
      },
    }),
  );
  const shareItem = items.find(
    (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Share This Panel",
  );
  assert.ok(shareItem);
  shareItem.action?.();
  assert.equal(sharedId, "editor");
});

test("uses built-in 'pin' when pinnedTabsService exists", () => {
  const env = makeMockEnv({
    panels: [{ id: "editor", component: "editor" }],
    hasPinnedTabsService: true,
  });
  const items = buildTabContextMenuItems(env.paramsFor(0), makeDeps());
  assert.equal(items.includes("pin"), true);
});

test("pinned tabs protect closeOthers, closeLeft, and closeRight and disable when no unpinned targets", () => {
  const env = makeMockEnv({
    panels: [
      { id: "p0", component: "editor", params: { pinned: true } },
      { id: "p1", component: "tempo-clock" },
      { id: "p2", component: "piano", params: { pinned: true } },
      { id: "p3", component: "scope" },
    ],
  });

  // On p1 (index 1): left is only p0 (pinned) -> Close to the Left disabled;
  // right has p2 (pinned) and p3 (unpinned) -> Close to the Right closes ONLY p3;
  // Close Others closes ONLY p3.
  const items = buildTabContextMenuItems(env.paramsFor(1), makeDeps());
  const closeOthers = items.find(
    (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Close Others",
  );
  const closeLeft = items.find(
    (i): i is ReactContextMenuItemConfig =>
      typeof i === "object" && i.label === "Close to the Left",
  );
  const closeRight = items.find(
    (i): i is ReactContextMenuItemConfig =>
      typeof i === "object" && i.label === "Close to the Right",
  );
  assert.ok(closeOthers && closeLeft && closeRight);
  assert.equal(closeLeft.disabled, true);
  assert.equal(closeOthers.disabled, false);
  assert.equal(closeRight.disabled, false);

  closeRight.action?.();
  assert.equal(env.states[0].closed, false);
  assert.equal(env.states[1].closed, false);
  assert.equal(env.states[2].closed, false);
  assert.equal(env.states[3].closed, true);

  // Reset p3 and test Close Others from p0 (pinned): closes p1 and p3, never p2!
  env.states[3].closed = false;
  const itemsFromPinned = buildTabContextMenuItems(env.paramsFor(0), makeDeps());
  const closeOthersFromPinned = itemsFromPinned.find(
    (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Close Others",
  );
  closeOthersFromPinned?.action?.();
  assert.equal(env.states[0].closed, false);
  assert.equal(env.states[1].closed, true);
  assert.equal(env.states[2].closed, false);
  assert.equal(env.states[3].closed, true);
});

test("togglePanelPin sets params.pinned and keeps pinned tabs in left prefix", () => {
  const env = makeMockEnv({
    panels: [
      { id: "a", component: "editor" },
      { id: "b", component: "tempo-clock" },
      { id: "c", component: "scope" },
    ],
    activeIndex: 0,
  });

  // Pin c -> moves to index 0
  togglePanelPin(env.mockPanels[2], env.groupObj as unknown as DockviewGroupPanel);
  assert.equal(isPanelPinned(env.mockPanels[2]), true);
  assert.deepEqual(
    env.groupObj.panels.map((p) => p.id),
    ["c", "a", "b"],
  );

  // Pin b -> moves to index 1 (after c)
  togglePanelPin(env.mockPanels[1], env.groupObj as unknown as DockviewGroupPanel);
  assert.equal(isPanelPinned(env.mockPanels[1]), true);
  assert.deepEqual(
    env.groupObj.panels.map((p) => p.id),
    ["c", "b", "a"],
  );

  // Unpin c -> moves to index 1 (after remaining pinned tab b)
  togglePanelPin(env.mockPanels[2], env.groupObj as unknown as DockviewGroupPanel);
  assert.equal(isPanelPinned(env.mockPanels[2]), false);
  assert.deepEqual(
    env.groupObj.panels.map((p) => p.id),
    ["b", "c", "a"],
  );
});

test("controls seam supports M3 registerPanelControls (all + per-section) and pre-M3 legacy visibility", () => {
  let allToggled = 0;
  const toggledSections: string[] = [];
  const offControls = registerPanelControls("inspect-panel", {
    visible: true,
    toggleAll: () => {
      allToggled += 1;
    },
    sections: [
      { id: "look", label: "look", visible: true },
      { id: "__panel", label: "Panel", visible: false },
    ],
    toggleSection: (id) => toggledSections.push(id),
  });

  const env = makeMockEnv({
    panels: [{ id: "inspect-panel", component: "json-graph3d-inspect" }],
  });
  try {
    const items = buildTabContextMenuItems(env.paramsFor(0), makeDeps());
    const hideAll = items.find(
      (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Hide controls",
    );
    const hideLook = items.find(
      (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Hide look",
    );
    const showPanel = items.find(
      (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Show Panel",
    );
    assert.ok(hideAll && hideLook && showPanel);
    hideAll.action?.();
    hideLook.action?.();
    showPanel.action?.();
    assert.equal(allToggled, 1);
    assert.deepEqual(toggledSections, ["look", "__panel"]);
  } finally {
    offControls();
  }

  let legacyShown = 0;
  const offLegacy = registerPanesVisibility("legacy-panel", {
    visible: false,
    show: () => {
      legacyShown += 1;
    },
  });
  const envLegacy = makeMockEnv({
    panels: [{ id: "legacy-panel", component: "json-tree" }],
  });
  try {
    const items = buildTabContextMenuItems(envLegacy.paramsFor(0), makeDeps());
    const showControls = items.find(
      (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Show controls",
    );
    assert.ok(showControls);
    showControls.action?.();
    assert.equal(legacyShown, 1);
  } finally {
    offLegacy();
  }
});

test("bundle section appears for bundle viewers, switches and unplugs via driver", () => {
  const rewired: Array<[string, string]> = [];
  const disconnected: string[] = [];
  const env = makeMockEnv({
    panels: [
      { id: "json-graph3d-inspect", component: "json-graph3d-inspect" },
      { id: "tempo-clock", component: "tempo-clock" },
    ],
  });
  const deps = makeDeps({
    bundleDrawerDriver: {
      listBundles: () => [
        { id: "berry-thief", title: "Berry Thief" } as never,
        { id: "second-note", title: "Second Note" } as never,
      ],
      listPaneBindings: () => [
        {
          panelId: "json-graph3d-inspect",
          component: "json-graph3d-inspect",
          title: "3D-Inspect",
          bundleId: "berry-thief",
        },
      ],
      rewirePane: (pid, bid) => rewired.push([pid, bid]),
      disconnectPane: (pid) => disconnected.push(pid),
    },
  });

  const bundleItems = buildTabContextMenuItems(env.paramsFor(0), deps);
  const currentItem = bundleItems.find(
    (i): i is ReactContextMenuItemConfig =>
      typeof i === "object" && i.label === "Bundle: ✓ Berry Thief",
  );
  const switchItem = bundleItems.find(
    (i): i is ReactContextMenuItemConfig =>
      typeof i === "object" && i.label === "Switch bundle: Second Note",
  );
  const unplugItem = bundleItems.find(
    (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Unplug bundle",
  );
  assert.ok(currentItem && switchItem && unplugItem);
  assert.equal(currentItem.disabled, true);
  assert.equal(switchItem.disabled, false);
  assert.equal(unplugItem.disabled, false);
  switchItem.action?.();
  unplugItem.action?.();
  assert.deepEqual(rewired, [["json-graph3d-inspect", "second-note"]]);
  assert.deepEqual(disconnected, ["json-graph3d-inspect"]);

  // Non-bundle panel omits bundle section
  const nonBundleItems = buildTabContextMenuItems(env.paramsFor(1), deps);
  assert.equal(
    nonBundleItems.some(
      (i) => typeof i === "object" && (i.label?.includes("bundle") || i.label?.includes("Bundle:")),
    ),
    false,
  );
});

test("extractDuplicateOptions clones params without pinned and preserves bundleId", () => {
  const dup = extractDuplicateOptions(
    {
      id: "json-tree-ab12",
      params: { bundleId: "berry-thief", layout: "cluster", pinned: true, closedEdges: ["e1"] },
      view: { contentComponent: "json-tree" },
    },
    {
      bundleDrawerDriver: {
        listBundles: () => [],
        listPaneBindings: () => [],
        rewirePane: () => {},
        disconnectPane: () => {},
      },
    },
  );
  assert.equal(dup.componentId, "json-tree");
  assert.equal(dup.bundleId, "berry-thief");
  assert.equal("pinned" in dup.params, false);
  assert.equal(dup.params.layout, "cluster");
  assert.deepEqual(dup.params.closedEdges, ["e1"]);
});

test("Copy OSC address encodes panel id and safely handles clipboard rejection", async () => {
  let copied = "";
  const env = makeMockEnv({
    panels: [{ id: "my panel/1", component: "editor" }],
  });
  const items = buildTabContextMenuItems(
    env.paramsFor(0),
    makeDeps({
      copyText: (text) => {
        copied = text;
        return Promise.reject(new Error("clipboard blocked on HTTP"));
      },
    }),
  );
  const copyOsc = items.find(
    (i): i is ReactContextMenuItemConfig => typeof i === "object" && i.label === "Copy OSC address",
  );
  assert.ok(copyOsc);
  copyOsc.action?.();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(copied, "/exo/panel/my-panel-1");
});
