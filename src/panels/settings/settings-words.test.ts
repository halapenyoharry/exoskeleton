import { test } from "node:test";
import assert from "node:assert";
import type { SerializedDockview } from "dockview-react";
import type { AppStateV8, Workspace } from "../../persistence/storage.ts";
import {
  CHROME_PANEL_IDS,
  clockWords,
  openWorkspaceId,
  panelSummary,
  panelsWords,
  preferencesWords,
  savedWords,
  workspaceWords,
  workspacesWords,
} from "./settings-words.ts";

const panel = (id: string, title?: string) => ({ id, contentComponent: id, title });

/** The default layout as the app saves it: four viewers in four groups, the
 *  document edge on the left (bundles, settings, menu), the status bar below. */
function defaultLayout(): SerializedDockview {
  return {
    grid: {
      root: {
        type: "branch",
        data: [
          {
            type: "branch",
            data: [
              { type: "leaf", data: { id: "1", views: ["json-tree"], activeView: "json-tree" } },
              { type: "leaf", data: { id: "2", views: ["json-graph"], activeView: "json-graph" } },
            ],
          },
          {
            type: "branch",
            data: [
              { type: "leaf", data: { id: "3", views: ["json-graph3d"] } },
              { type: "leaf", data: { id: "4", views: ["json-cytoscape"] } },
            ],
          },
        ],
      },
      width: 1440,
      height: 900,
      orientation: "VERTICAL",
    },
    panels: {
      "json-tree": panel("json-tree", "tree"),
      "json-graph": panel("json-graph", "graph"),
      "json-graph3d": panel("json-graph3d", "3d"),
      "json-cytoscape": panel("json-cytoscape", "cyto"),
      "bundle-drawer": panel("bundle-drawer", "bundles"),
      settings: panel("settings", "Settings"),
      menu: panel("menu", "Exo-skeleton"),
      "status-bar": panel("status-bar", "status-bar"),
    },
    edgeGroups: {
      left: {
        size: 360,
        visible: true,
        group: { id: "document-edge", views: ["bundle-drawer", "settings", "menu"] },
      },
      bottom: { size: 40, visible: true, group: { id: "status-bar-group", views: ["status-bar"] } },
    },
  } as unknown as SerializedDockview;
}

function ws(id: string, name: string, updatedAt: number, layout = defaultLayout()): Workspace {
  return { id, name, layout, updatedAt };
}

test("chrome panels are the document, the settings and menu tabs, and the status bar", () => {
  for (const id of ["bundle-drawer", "json-edit", "settings", "menu", "status-bar"]) {
    assert.ok(CHROME_PANEL_IDS.has(id), id);
  }
  assert.ok(!CHROME_PANEL_IDS.has("json-graph"));
});

test("the default layout holds 4 panels in 4 groups; chrome is not counted", () => {
  const s = panelSummary(defaultLayout());
  assert.deepStrictEqual(s.titles, ["tree", "graph", "3d", "cyto"]);
  assert.strictEqual(s.groups, 4);
  assert.strictEqual(panelsWords(s), "4 panels in 4 groups");
});

test("tabs sharing a group count as one group", () => {
  const l = defaultLayout();
  const root = l.grid.root as unknown as { data: Array<{ data: Array<{ data: unknown }> }> };
  root.data[0].data[0].data = { id: "1", views: ["json-tree", "json-graph"] };
  root.data[0].data[1].data = { id: "2", views: [] };
  assert.strictEqual(panelsWords(panelSummary(l)), "4 panels in 3 groups");
});

test("floating, popout and non-chrome edge panels are counted with their groups", () => {
  const l = defaultLayout();
  l.panels.piano = panel("piano", "piano") as never;
  l.panels.scope = panel("scope", "scope") as never;
  l.panels.editor = panel("editor", "editor") as never;
  l.panels.webview = panel("webview") as never;
  l.floatingGroups = [{ data: { id: "f1", views: ["piano"] }, position: {} }] as never;
  // a floating window holding a nested grid of two groups
  l.popoutGroups = [
    {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { id: "p1", views: ["scope"] } },
            { type: "leaf", data: { id: "p2", views: ["editor"] } },
          ],
        },
      },
    },
  ] as never;
  const edges = l.edgeGroups as unknown as Record<string, { group: { views: string[] } }>;
  edges.left.group.views.push("webview");
  const s = panelSummary(l);
  assert.deepStrictEqual(s.titles, [
    "tree",
    "graph",
    "3d",
    "cyto",
    "piano",
    "scope",
    "editor",
    "webview",
  ]);
  // 4 grid + 1 floating + 2 popout + the left edge group (webview)
  assert.strictEqual(s.groups, 8);
});

test("a panel without a title is named by its id; views with no panel entry are skipped", () => {
  const l = defaultLayout();
  delete (l.panels["json-graph"] as { title?: string }).title;
  delete l.panels["json-cytoscape"];
  const s = panelSummary(l);
  assert.deepStrictEqual(s.titles, ["tree", "json-graph", "3d"]);
  assert.strictEqual(s.groups, 3);
});

test("an empty or missing layout reads as no panels", () => {
  assert.strictEqual(panelsWords(panelSummary(undefined)), "No panels");
  const empty = {
    grid: { root: { type: "branch", data: [] }, width: 0, height: 0, orientation: "HORIZONTAL" },
    panels: {},
  } as unknown as SerializedDockview;
  assert.strictEqual(panelsWords(panelSummary(empty)), "No panels");
});

test("one panel reads in the singular", () => {
  assert.strictEqual(panelsWords({ titles: ["graph"], groups: 1 }), "1 panel in 1 group");
});

test("clock words use a 12-hour clock", () => {
  assert.strictEqual(clockWords(new Date(2026, 11, 16, 0, 5)), "12:05 am");
  assert.strictEqual(clockWords(new Date(2026, 11, 16, 9, 10)), "9:10 am");
  assert.strictEqual(clockWords(new Date(2026, 11, 16, 12, 0)), "12:00 pm");
  assert.strictEqual(clockWords(new Date(2026, 11, 16, 14, 2)), "2:02 pm");
});

test("saved words: just now, minutes, today, yesterday, a date", () => {
  const now = new Date(2026, 11, 16, 15, 30).getTime();
  assert.strictEqual(savedWords(now - 10_000, now), "Saved just now");
  assert.strictEqual(savedWords(now + 5_000, now), "Saved just now");
  assert.strictEqual(savedWords(now - 60_000, now), "Saved 1 minute ago");
  assert.strictEqual(savedWords(now - 59 * 60_000, now), "Saved 59 minutes ago");
  assert.strictEqual(
    savedWords(new Date(2026, 11, 16, 14, 2).getTime(), now),
    "Saved today at 2:02 pm",
  );
  assert.strictEqual(
    savedWords(new Date(2026, 11, 15, 9, 10).getTime(), now),
    "Saved yesterday at 9:10 am",
  );
  assert.strictEqual(
    savedWords(new Date(2026, 11, 1, 8, 0).getTime(), now),
    "Saved on December 1, 2026",
  );
  assert.strictEqual(
    savedWords(new Date(2025, 0, 31, 8, 0).getTime(), now),
    "Saved on January 31, 2025",
  );
});

test("yesterday across a month boundary", () => {
  const now = new Date(2026, 11, 1, 0, 30).getTime();
  assert.strictEqual(
    savedWords(new Date(2026, 10, 30, 23, 0).getTime(), now),
    "Saved yesterday at 11:00 pm",
  );
});

test("a missing or broken save time says so", () => {
  const now = Date.now();
  assert.strictEqual(savedWords(undefined, now), "Save time unknown");
  assert.strictEqual(savedWords(Number.NaN, now), "Save time unknown");
  assert.strictEqual(savedWords(0, now), "Save time unknown");
  assert.strictEqual(savedWords("yesterday", now), "Save time unknown");
});

function state(): AppStateV8 {
  const now = new Date(2026, 11, 16, 15, 30).getTime();
  return {
    version: 8,
    activeWorkspaceId: "default",
    workspaces: {
      default: ws("default", "Default Workspace", now - 2 * 60_000),
      ws_2: {
        ...ws("ws_2", "Research", new Date(2026, 11, 15, 9, 10).getTime()),
        mobileLayout: defaultLayout(),
      },
    },
    preferences: {},
  };
}

test("the open workspace: the app's live choice when it is saved, else the saved one", () => {
  const s = state();
  assert.strictEqual(openWorkspaceId(s), "default");
  assert.strictEqual(openWorkspaceId(s, "ws_2"), "ws_2");
  assert.strictEqual(openWorkspaceId(s, "ws_gone"), "default");
  assert.strictEqual(openWorkspaceId(s, ""), "default");
});

test("workspaces in words, most recently saved first, one marked open", () => {
  const now = new Date(2026, 11, 16, 15, 30).getTime();
  const words = workspacesWords(state(), now);
  assert.deepStrictEqual(
    words.map((w) => [w.name, w.open, w.panels, w.saved, w.hasPhoneLayout]),
    [
      ["Default Workspace", true, "4 panels in 4 groups", "Saved 2 minutes ago", false],
      ["Research", false, "4 panels in 4 groups", "Saved yesterday at 9:10 am", true],
    ],
  );
  const live = workspacesWords(state(), now, "ws_2");
  assert.deepStrictEqual(
    live.map((w) => [w.id, w.open]),
    [
      ["default", false],
      ["ws_2", true],
    ],
  );
});

test("a workspace with a blank name still reads as something", () => {
  const w = workspaceWords(ws("x", "   ", 1), false, 2);
  assert.strictEqual(w.name, "Untitled workspace");
});

test("preferences in words: empty today, known keys map to human labels without camelCase", () => {
  assert.deepStrictEqual(preferencesWords({}), []);
  assert.deepStrictEqual(preferencesWords(undefined), []);
  assert.deepStrictEqual(
    preferencesWords({
      onePaneAtATime: true,
      statusBarVisible: false,
      textSizePx: 15,
    }),
    [
      ["One pane at a time", "On"],
      ["Status bar", "Hidden"],
      ["Text size", "15px"],
    ],
  );
  assert.deepStrictEqual(
    preferencesWords({
      onePaneAtATime: false,
      statusBarVisible: true,
      textSizePx: 999,
    }),
    [
      ["One pane at a time", "Off"],
      ["Status bar", "Shown"],
      ["Text size", "13px"],
    ],
  );
  assert.deepStrictEqual(preferencesWords({ theme: "dark", tabs: { position: "top" }, n: 3 }), [
    ["theme", "dark"],
    ["tabs", '{"position":"top"}'],
    ["n", "3"],
  ]);
});
