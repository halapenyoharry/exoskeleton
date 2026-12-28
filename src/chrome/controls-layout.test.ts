import assert from "node:assert/strict";
import test from "node:test";
import type { SerializedDockview } from "dockview-react";
import { armTouchReleaseGhostClickGuard, isTouchOpeningEvent } from "./tab-context-menu.ts";
import {
  arrangeDefaultControlsLayout,
  buildControlSectionsState,
  hideSingleControlPanel,
  isNarrowControlsViewport,
  narrowControlInitialHeight,
  restoreControlsLayout,
  SETTINGS_PANEL_ID,
  SETTINGS_PANEL_TITLE,
  shouldPersistControlsLayout,
  showSingleControlPanel,
  stripNonViewPanels,
  VIEW_PANEL_ID,
  type DockviewLike,
  type DockviewPanelLike,
} from "./controls-layout.ts";

interface MockPanelRecord {
  id: string;
  component: string;
  title?: string;
  params?: Record<string, unknown>;
  groupId: string;
  position?: {
    referencePanel: string;
    direction: "left" | "right" | "above" | "below" | "within";
  };
  initialWidth?: number;
  initialHeight?: number;
}

function makeMockDockview(): {
  api: DockviewLike;
  records: MockPanelRecord[];
  tabGroups: Array<{ groupId: string; label: string; panels: string[] }>;
  activeId: () => string | undefined;
} {
  let records: MockPanelRecord[] = [];
  let activePanelId: string | undefined;
  let nextGroupIdx = 1;
  const tabGroups: Array<{ groupId: string; label: string; panels: string[] }> = [];

  const toPanelLike = (rec: MockPanelRecord): DockviewPanelLike => ({
    id: rec.id,
    group: { id: rec.groupId },
    api: {
      setActive: () => {
        activePanelId = rec.id;
      },
    },
  });

  const api: DockviewLike = {
    get panels() {
      return records.map(toPanelLike);
    },
    getPanel(id: string) {
      const rec = records.find((r) => r.id === id);
      return rec ? toPanelLike(rec) : undefined;
    },
    addPanel(options) {
      let groupId: string;
      if (options.position?.direction === "within") {
        const ref = records.find((r) => r.id === options.position?.referencePanel);
        groupId = ref?.groupId ?? `g-${nextGroupIdx++}`;
      } else {
        groupId = `g-${nextGroupIdx++}`;
      }
      const rec: MockPanelRecord = {
        id: options.id,
        component: options.component,
        title: options.title,
        params: options.params,
        groupId,
        position: options.position,
        initialWidth: options.initialWidth,
        initialHeight: options.initialHeight,
      };
      records.push(rec);
      activePanelId = rec.id;
      return toPanelLike(rec);
    },
    removePanel(panel) {
      records = records.filter((r) => r.id !== panel.id);
      if (activePanelId === panel.id) activePanelId = records[0]?.id;
    },
    clear() {
      records = [];
      activePanelId = undefined;
    },
    toJSON(): SerializedDockview {
      const panels: Record<string, unknown> = {};
      for (const rec of records) {
        panels[rec.id] = {
          id: rec.id,
          contentComponent: rec.component,
          title: rec.title,
          params: rec.params,
          groupId: rec.groupId,
          position: rec.position,
        };
      }
      return {
        grid: {
          root: { type: "branch", data: [] },
          width: 1000,
          height: 700,
          orientation: "HORIZONTAL",
        },
        panels: panels as SerializedDockview["panels"],
        activeGroup: records[0]?.groupId,
      } as unknown as SerializedDockview;
    },
    fromJSON(data: SerializedDockview) {
      if (!data?.panels || typeof data.panels !== "object") {
        throw new Error("Invalid serialized layout");
      }
      records = [];
      for (const [id, raw] of Object.entries(data.panels)) {
        const r = raw as unknown as MockPanelRecord;
        records.push({
          id,
          component: r.component ?? (id === VIEW_PANEL_ID ? "view" : "controls"),
          title: r.title,
          params: r.params,
          groupId: r.groupId ?? `g-${nextGroupIdx++}`,
          position: r.position,
        });
      }
    },
    createTabGroup({ groupId, label }) {
      const tg = { id: `tg-${tabGroups.length + 1}`, groupId, label, panels: [] as string[] };
      tabGroups.push(tg);
      return { id: tg.id };
    },
    addPanelToTabGroup({ tabGroupId, panelId }) {
      const idx = Number(tabGroupId.replace("tg-", "")) - 1;
      tabGroups[idx]?.panels.push(panelId);
    },
  };

  return {
    api,
    get records() {
      return records;
    },
    tabGroups,
    activeId: () => activePanelId,
  };
}

test("isNarrowControlsViewport guards width === 0 and height === 0 for background tabs", () => {
  assert.equal(isNarrowControlsViewport(0, 0), false);
  assert.equal(isNarrowControlsViewport(0, 700), false);
  assert.equal(isNarrowControlsViewport(800, 0), false);
  assert.equal(isNarrowControlsViewport(390, 700), true);
  assert.equal(isNarrowControlsViewport(559, 700), true);
  assert.equal(isNarrowControlsViewport(560, 360), false);
  assert.equal(isNarrowControlsViewport(900, 359), true);
  assert.equal(narrowControlInitialHeight(400), 168);
  assert.equal(narrowControlInitialHeight(800), 200);
  assert.equal(narrowControlInitialHeight(0), 200);
});

test("arrangeDefaultControlsLayout places controls left on wide, below on narrow, with Panel title", () => {
  const wide = makeMockDockview();
  arrangeDefaultControlsLayout(wide.api, {
    width: 1100,
    height: 780,
    sections: [
      { id: "look", label: "look", tabGroup: "display" },
      { id: "structure", label: "structure", tabGroup: "display" },
      { id: "motion", label: "motion" },
    ],
    hasSettings: true,
  });

  assert.deepEqual(
    wide.records.map((r) => ({ id: r.id, title: r.title, pos: r.position, w: r.initialWidth })),
    [
      { id: VIEW_PANEL_ID, title: "view", pos: undefined, w: undefined },
      {
        id: "look",
        title: "look",
        pos: { referencePanel: VIEW_PANEL_ID, direction: "left" },
        w: 260,
      },
      {
        id: "structure",
        title: "structure",
        pos: { referencePanel: "look", direction: "within" },
        w: undefined,
      },
      {
        id: "motion",
        title: "motion",
        pos: { referencePanel: "look", direction: "within" },
        w: undefined,
      },
      {
        id: SETTINGS_PANEL_ID,
        title: SETTINGS_PANEL_TITLE,
        pos: { referencePanel: "look", direction: "within" },
        w: undefined,
      },
    ],
  );
  assert.equal(wide.tabGroups.length, 1);
  assert.deepEqual(wide.tabGroups[0].panels, ["look", "structure"]);
  assert.equal(wide.activeId(), "look");

  const narrow = makeMockDockview();
  arrangeDefaultControlsLayout(narrow.api, {
    width: 390,
    height: 700,
    sections: [{ id: "layout", label: "layout" }],
    hasSettings: true,
  });
  const firstCtrl = narrow.records.find((r) => r.id === "layout");
  assert.deepEqual(firstCtrl?.position, { referencePanel: VIEW_PANEL_ID, direction: "below" });
  assert.equal(firstCtrl?.initialHeight, 200);
});

test("shouldPersistControlsLayout enforces Snapshot Overwrite Guard", () => {
  const dv = makeMockDockview();
  arrangeDefaultControlsLayout(dv.api, {
    width: 1000,
    height: 700,
    sections: [{ id: "look", label: "look" }],
    hasSettings: true,
  });

  assert.equal(
    shouldPersistControlsLayout({ isToggling: false, controlsVisible: true, innerApi: dv.api }),
    true,
  );
  assert.equal(
    shouldPersistControlsLayout({ isToggling: true, controlsVisible: true, innerApi: dv.api }),
    false,
  );
  assert.equal(
    shouldPersistControlsLayout({ isToggling: false, controlsVisible: false, innerApi: dv.api }),
    false,
  );

  stripNonViewPanels(dv.api);
  assert.deepEqual(
    dv.api.panels.map((p) => p.id),
    [VIEW_PANEL_ID],
  );
  assert.equal(
    shouldPersistControlsLayout({ isToggling: false, controlsVisible: true, innerApi: dv.api }),
    false,
    "View-only layout must never overwrite saved controlsLayout",
  );
});

test("restoreControlsLayout restores saved arrangement, prunes unknown ids, and falls back on view-only", () => {
  const dv = makeMockDockview();
  arrangeDefaultControlsLayout(dv.api, {
    width: 1000,
    height: 700,
    sections: [
      { id: "look", label: "look" },
      { id: "motion", label: "motion" },
    ],
    hasSettings: true,
  });
  const saved = dv.api.toJSON();
  // Remove motion before saving to simulate user hiding one section
  const motion = dv.api.getPanel("motion");
  assert.ok(motion);
  dv.api.removePanel(motion);
  const savedWithLookOnly = dv.api.toJSON();

  // Strip to view-only, then restore savedWithLookOnly -> look & __panel return, motion stays hidden
  stripNonViewPanels(dv.api);
  const ok = restoreControlsLayout(dv.api, savedWithLookOnly, {
    width: 1000,
    height: 700,
    sections: [
      { id: "look", label: "look" },
      { id: "motion", label: "motion" },
    ],
    hasSettings: true,
  });
  assert.equal(ok, true);
  assert.deepEqual(
    dv.api.panels.map((p) => p.id),
    [VIEW_PANEL_ID, "look", SETTINGS_PANEL_ID],
  );

  // View-only saved snapshot triggers clean default fallback
  stripNonViewPanels(dv.api);
  const viewOnlySnapshot = dv.api.toJSON();
  const fellBack = restoreControlsLayout(dv.api, viewOnlySnapshot, {
    width: 1000,
    height: 700,
    sections: [
      { id: "look", label: "look" },
      { id: "motion", label: "motion" },
    ],
    hasSettings: true,
  });
  assert.equal(fellBack, false);
  assert.deepEqual(
    dv.api.panels.map((p) => p.id),
    [VIEW_PANEL_ID, "look", "motion", SETTINGS_PANEL_ID],
  );
  assert.ok(saved);
});

test("hideSingleControlPanel snapshots BEFORE removing the last control panel", () => {
  const dv = makeMockDockview();
  arrangeDefaultControlsLayout(dv.api, {
    width: 1000,
    height: 700,
    sections: [{ id: "look", label: "look" }],
    hasSettings: true,
  });

  const firstHide = hideSingleControlPanel(dv.api, SETTINGS_PANEL_ID);
  assert.equal(firstHide.becameEmpty, false);
  assert.equal(firstHide.snapshotBeforeRemove, undefined);
  assert.equal(dv.api.getPanel("look") !== undefined, true);

  const lastHide = hideSingleControlPanel(dv.api, "look");
  assert.equal(lastHide.becameEmpty, true);
  assert.ok(lastHide.snapshotBeforeRemove, "Must snapshot before removing last control panel");
  assert.ok(
    "look" in (lastHide.snapshotBeforeRemove.panels ?? {}),
    "Snapshot captured before last removal must still include 'look'",
  );
  assert.deepEqual(
    dv.api.panels.map((p) => p.id),
    [VIEW_PANEL_ID],
  );

  // Showing single panel from saved snapshot restores it without bringing back other panels
  showSingleControlPanel(dv.api, "look", {
    savedLayout: lastHide.snapshotBeforeRemove,
    width: 1000,
    height: 700,
    sections: [{ id: "look", label: "look" }],
    hasSettings: true,
  });
  assert.deepEqual(
    dv.api.panels.map((p) => p.id),
    [VIEW_PANEL_ID, "look"],
  );
  assert.deepEqual(buildControlSectionsState(dv.api, [{ id: "look", label: "look" }], true), [
    { id: "look", label: "look", visible: true },
    { id: SETTINGS_PANEL_ID, label: SETTINGS_PANEL_TITLE, visible: false },
  ]);
});

test("armTouchReleaseGhostClickGuard swallows opening touch-release click but allows subsequent tap", () => {
  const listeners = new Map<string, Set<(ev: Event) => void>>();
  let t = 500;
  const fakeWin = {
    addEventListener(type: string, fn: (ev: Event) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (ev: Event) => void) {
      listeners.get(type)?.delete(fn);
    },
    setTimeout,
    clearTimeout,
  };

  assert.equal(isTouchOpeningEvent({ type: "pointerdown", pointerType: "touch" }), true);
  assert.equal(isTouchOpeningEvent({ type: "contextmenu", pointerType: "mouse" }), false);

  const disarm = armTouchReleaseGhostClickGuard(fakeWin, () => t);
  const dispatch = (type: string, inMenu: boolean) => {
    let stopped = false;
    let prevented = false;
    const ev = {
      type,
      target: {
        closest: (sel: string) => (inMenu && sel === ".dv-context-menu" ? {} : null),
      },
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = true;
      },
    } as unknown as Event;
    for (const fn of [...(listeners.get(type) ?? [])]) {
      fn(ev);
    }
    return { stopped, prevented };
  };

  // Finger lifts at t = 700ms -> synthetic mouseup + click on menu item MUST be swallowed
  t = 700;
  dispatch("touchend", false);
  const ghostUp = dispatch("mouseup", true);
  const ghostClick = dispatch("click", true);
  assert.equal(ghostUp.stopped, true);
  assert.equal(ghostUp.prevented, true);
  assert.equal(ghostClick.stopped, true);
  assert.equal(ghostClick.prevented, true);

  // Subsequent real tap (pointerdown -> touchend -> click) MUST NOT be swallowed
  const disarm2 = armTouchReleaseGhostClickGuard(fakeWin, () => t);
  t = 700;
  dispatch("touchend", false);
  t = 750;
  dispatch("pointerdown", true);
  dispatch("touchend", true);
  const realClick = dispatch("click", true);
  assert.equal(realClick.stopped, false);
  assert.equal(realClick.prevented, false);

  disarm();
  disarm2();
});
