import { test } from "node:test";
import assert from "node:assert";
import type { DockviewApi } from "dockview-react";
import {
  DEFAULT_PRESET_ID,
  WEB_DEFAULT_PRESET_ID,
  defaultPresetId,
  presets,
  resolvePresetPanelIds,
  resolvePresetPlacements,
  shouldSeedPresetDocument,
  webDefaultPresetId,
} from "./presets.ts";
import {
  buildDefaultLayout,
  isPanelOffered,
  isPanelSupported,
  offeredPanelIds,
  panelRegistry,
  resetLayout,
  spawnPanelInstance,
} from "./default-layout.ts";

test("presets have unique ids", () => {
  const ids = presets.map((p) => p.id);
  const uniqueIds = new Set(ids);
  assert.strictEqual(ids.length, uniqueIds.size);
});

test("minimal preset is removed and DEFAULT_PRESET_ID is blank, while founding panels stay in registry", () => {
  assert.strictEqual(DEFAULT_PRESET_ID, "blank");
  assert.strictEqual(
    presets.find((p) => p.id === "minimal"),
    undefined,
  );
  const validIds = new Set(panelRegistry.map((p) => p.id));
  for (const id of ["editor", "terminal", "webview"]) {
    assert.ok(validIds.has(id), `${id} remains in panelRegistry`);
  }
});

test("all preset panelIds and layouts entries name real panelRegistry ids", () => {
  const validIds = new Set(panelRegistry.map((p) => p.id));
  for (const preset of presets) {
    for (const id of preset.panelIds) {
      assert.ok(validIds.has(id), `preset "${preset.id}" contains unknown panel id "${id}"`);
    }
    for (const platform of ["desktop", "phone"] as const) {
      const layout = preset.layouts?.[platform];
      for (const step of layout === "tabs" ? [] : (layout ?? [])) {
        assert.ok(
          validIds.has(step.id),
          `preset "${preset.id}" ${platform} layout contains unknown panel id "${step.id}"`,
        );
        if (step.reference) {
          assert.ok(
            validIds.has(step.reference),
            `preset "${preset.id}" ${platform} layout references unknown panel id "${step.reference}"`,
          );
        }
      }
    }
  }
});

test("resolvePresetPanelIds resolves empty array to every registry id but the bundle drawer for everything preset", () => {
  const allRegistryIds = panelRegistry.map((p) => p.id);
  const resolved = resolvePresetPanelIds("everything", allRegistryIds);
  // bundle-drawer lives in the left edge, never in a preset's grid.
  assert.deepStrictEqual(
    resolved,
    allRegistryIds.filter((id) => id !== "bundle-drawer"),
  );
});

test("no preset puts bundle-drawer or json-edit in its grid or platform layouts (the left edge always has the drawer)", () => {
  const allRegistryIds = panelRegistry.map((p) => p.id);
  for (const preset of presets) {
    for (const edgeId of ["bundle-drawer", "json-edit"]) {
      assert.ok(!preset.panelIds.includes(edgeId), `preset "${preset.id}" lists ${edgeId}`);
      assert.ok(
        !resolvePresetPanelIds(preset.id, allRegistryIds).includes(edgeId),
        `preset "${preset.id}" resolves to a grid containing ${edgeId}`,
      );
      for (const platform of ["desktop", "phone"] as const) {
        const steps = resolvePresetPlacements(preset.id, platform, allRegistryIds) ?? [];
        assert.ok(
          !steps.some((s) => s.id === edgeId),
          `preset "${preset.id}" ${platform} layout contains ${edgeId}`,
        );
      }
    }
  }
  assert.ok(!resolvePresetPanelIds("no-such-preset", allRegistryIds).includes("bundle-drawer"));
});

test("json-lab and everything open the document edge and seed Berry Thief; the rest do not", () => {
  const open = presets
    .filter((p) => p.documentOpen)
    .map((p) => p.id)
    .sort();
  assert.deepStrictEqual(open, ["everything", "json-lab"]);
  const seeded = presets
    .filter((p) => shouldSeedPresetDocument(p.id))
    .map((p) => p.id)
    .sort();
  assert.deepStrictEqual(seeded, ["everything", "json-lab"]);
});

test("phone layouts match preferred one-column arrangements", () => {
  assert.deepStrictEqual(resolvePresetPlacements("json-lab", "phone"), [
    { id: "text-viewer", direction: "right" },
    { id: "json-graph3d-inspect", reference: "text-viewer", direction: "below" },
  ]);
  assert.deepStrictEqual(resolvePresetPlacements("av-lab", "phone"), [
    { id: "tempo-clock", direction: "right" },
    { id: "clip-sequencer", reference: "tempo-clock", direction: "within" },
    { id: "expressive-player", reference: "tempo-clock", direction: "within" },
    { id: "synth", reference: "tempo-clock", direction: "within" },
    { id: "instrument", reference: "tempo-clock", direction: "within" },
    { id: "rmix-bae", reference: "tempo-clock", direction: "within" },
    { id: "scope", reference: "tempo-clock", direction: "within" },
    { id: "signal-patchbay", reference: "tempo-clock", direction: "within" },
  ]);
  const soundSuite = presets.find((p) => p.id === "av-lab");
  assert.strictEqual(soundSuite?.name, "Sound Suite");
  assert.deepStrictEqual(soundSuite?.panelIds, [
    "tempo-clock",
    "clip-sequencer",
    "expressive-player",
    "synth",
    "instrument",
    "rmix-bae",
    "scope",
    "signal-patchbay",
  ]);
  assert.deepStrictEqual(
    resolvePresetPlacements("av-lab", "desktop")?.map((p) => [
      p.id,
      p.reference ?? null,
      p.direction,
    ]),
    [
      ["tempo-clock", null, "right"],
      ["expressive-player", "tempo-clock", "right"],
      ["rmix-bae", "expressive-player", "right"],
      ["signal-patchbay", "tempo-clock", "below"],
      ["clip-sequencer", "expressive-player", "within"],
      ["synth", "expressive-player", "below"],
      ["instrument", "synth", "within"],
      ["scope", "rmix-bae", "below"],
    ],
  );
  assert.deepStrictEqual(resolvePresetPlacements("procedural-lab", "phone"), [
    { id: "procedural-image", direction: "right" },
  ]);
  // "tabs": every panel of the preset, in registry order, in one group.
  const ids = panelRegistry.map((p) => p.id);
  const everythingPhone = resolvePresetPlacements("everything", "phone", ids) ?? [];
  assert.deepStrictEqual(
    everythingPhone.map((s) => s.id),
    resolvePresetPanelIds("everything", ids),
  );
  assert.strictEqual(everythingPhone[0]?.direction, "right");
  assert.ok(
    everythingPhone
      .slice(1)
      .every((s) => s.reference === everythingPhone[0].id && s.direction === "within"),
  );
});

test("resolvePresetPanelIds falls back to DEFAULT_PRESET_ID (blank) for unknown preset id", () => {
  const allRegistryIds = panelRegistry.map((p) => p.id);
  const resolved = resolvePresetPanelIds("non-existent-preset", allRegistryIds);
  assert.deepStrictEqual(resolved, []);
  assert.strictEqual(resolvePresetPlacements("non-existent-preset", "desktop"), undefined);
});

test("isPanelSupported omits pty-requiring terminal on web and keeps it on desktop", () => {
  assert.strictEqual(isPanelSupported("terminal", true), false);
  assert.strictEqual(isPanelSupported("terminal", false), true);
  assert.strictEqual(isPanelSupported("editor", true), true);
  assert.strictEqual(isPanelSupported("webview", true), true);
});

function createFakeDockviewApi() {
  const panels = new Map<string, any>();
  const edges = new Map<string, any>();
  let activeId: string | undefined;

  const api = {
    get panels() {
      return [...panels.values()];
    },
    get activePanel() {
      return activeId ? panels.get(activeId) : undefined;
    },
    getPanel: (id: string) => panels.get(id),
    getEdgeGroup: (pos: string) => edges.get(pos),
    addEdgeGroup: (pos: string, opts: { id: string; collapsed?: boolean }) => {
      let collapsed = Boolean(opts.collapsed);
      let headerPosition = "top";
      const edge = {
        id: opts.id,
        isCollapsed: () => collapsed,
        expand: () => {
          collapsed = false;
        },
        collapse: () => {
          collapsed = true;
        },
        getHeaderPosition: () => headerPosition,
        setHeaderPosition: (p: string) => {
          headerPosition = p;
        },
      };
      edges.set(pos, edge);
      return edge;
    },
    addPanel: (opts: {
      id: string;
      component: string;
      title?: string;
      params?: Record<string, unknown>;
      position?: any;
    }) => {
      const isEdge =
        opts.position &&
        "referenceGroup" in opts.position &&
        [...edges.values()].some((e) => e.id === opts.position.referenceGroup);
      const panel = {
        id: opts.id,
        title: opts.title ?? opts.id,
        params: opts.params ? { ...opts.params } : undefined,
        view: { contentComponent: opts.component },
        group: {
          header: { hidden: false },
          api: { setSize: () => {} },
        },
        api: {
          location: { type: isEdge ? "edge" : "grid" },
          setActive: () => {
            activeId = opts.id;
          },
          setTitle: (t: string) => {
            panel.title = t;
          },
          updateParameters: (next: Record<string, unknown>) => {
            panel.params = { ...(panel.params ?? {}), ...next };
          },
        },
      };
      panels.set(opts.id, panel);
      activeId = opts.id;
      return panel;
    },
    clear: () => {
      panels.clear();
      edges.clear();
      activeId = undefined;
    },
    gridPanelIds: () =>
      [...panels.values()].filter((p) => p.api.location.type === "grid").map((p) => p.id),
  };

  return api as unknown as DockviewApi & {
    gridPanelIds: () => string[];
  };
}

test("first visit in a browser defaults to json-lab (which seeds Berry Thief) on desktop and phone; desktop Tauri stays blank", () => {
  assert.strictEqual(WEB_DEFAULT_PRESET_ID, "json-lab");
  assert.strictEqual(DEFAULT_PRESET_ID, "blank");
  assert.strictEqual(defaultPresetId(true), "json-lab");
  assert.strictEqual(defaultPresetId(false), "blank");
  assert.strictEqual(shouldSeedPresetDocument(defaultPresetId(true)), true);

  // Web desktop first visit: JSON Lab desktop grid panels + expanded document edge
  const webDesktop = createFakeDockviewApi();
  buildDefaultLayout(webDesktop, { web: true, phone: false });
  assert.deepStrictEqual(webDesktop.gridPanelIds(), [
    "json-tree",
    "json-graph",
    "json-graph3d",
    "json-cytoscape",
  ]);
  assert.strictEqual(webDesktop.getEdgeGroup("left")?.isCollapsed(), false);

  // Web phone first visit: JSON Lab phone arrangement + collapsed document edge
  const webPhone = createFakeDockviewApi();
  buildDefaultLayout(webPhone, { web: true, phone: true });
  assert.deepStrictEqual(webPhone.gridPanelIds(), ["text-viewer", "json-graph3d-inspect"]);
  assert.strictEqual(webPhone.getEdgeGroup("left")?.isCollapsed(), true);

  // Desktop (Tauri) first visit: empty grid (Watermark)
  const tauriDesktop = createFakeDockviewApi();
  buildDefaultLayout(tauriDesktop, { web: false, phone: false });
  assert.deepStrictEqual(tauriDesktop.gridPanelIds(), []);
  assert.strictEqual(tauriDesktop.getEdgeGroup("left")?.isCollapsed(), true);
});

test("resetLayout returns to the empty grid (Watermark) on web and desktop", () => {
  for (const [web, phone] of [
    [true, false],
    [true, true],
    [false, false],
  ] as const) {
    const api = createFakeDockviewApi();
    buildDefaultLayout(api, { web, phone });
    resetLayout(api, { web, phone });
    assert.deepStrictEqual(
      api.gridPanelIds(),
      [],
      `resetLayout should leave an empty grid for Watermark (web=${web}, phone=${phone})`,
    );
    assert.strictEqual(api.getEdgeGroup("left")?.isCollapsed(), true);
    assert.ok(api.getPanel("status-bar"), "status bar stays mounted after reset");
  }
});

test("VITE_WEB_DEFAULT_PRESET still overrides the first-visit web preset when set", () => {
  const prev = process.env.VITE_WEB_DEFAULT_PRESET;
  try {
    process.env.VITE_WEB_DEFAULT_PRESET = "av-lab";
    assert.strictEqual(webDefaultPresetId(), "av-lab");
    assert.strictEqual(defaultPresetId(true), "av-lab");
    assert.strictEqual(defaultPresetId(false), "blank");

    const api = createFakeDockviewApi();
    buildDefaultLayout(api, { web: true, phone: false });
    assert.deepStrictEqual(api.gridPanelIds(), [
      "tempo-clock",
      "expressive-player",
      "rmix-bae",
      "signal-patchbay",
      "clip-sequencer",
      "synth",
      "instrument",
      "scope",
    ]);

    process.env.VITE_WEB_DEFAULT_PRESET = "blank";
    assert.strictEqual(defaultPresetId(true), "blank");

    process.env.VITE_WEB_DEFAULT_PRESET = "unknown-preset-id";
    assert.strictEqual(defaultPresetId(true), "json-lab");

    delete process.env.VITE_WEB_DEFAULT_PRESET;
    assert.strictEqual(defaultPresetId(true), "json-lab");
  } finally {
    if (prev === undefined) delete process.env.VITE_WEB_DEFAULT_PRESET;
    else process.env.VITE_WEB_DEFAULT_PRESET = prev;
  }
});

test("inspect-text puts the text viewer, text only, to the right of 3D Inspect on desktop and below it on a phone", () => {
  const desktop = resolvePresetPlacements("inspect-text", "desktop");
  assert.deepStrictEqual(
    desktop?.map((p) => [p.id, p.reference ?? null, p.direction]),
    [
      ["json-graph3d-inspect", null, "right"],
      ["text-viewer", "json-graph3d-inspect", "right"],
    ],
  );
  assert.deepStrictEqual(desktop?.[1].params, { textOnly: true });
  const phone = resolvePresetPlacements("inspect-text", "phone");
  assert.strictEqual(phone?.[1].direction, "below");
  assert.deepStrictEqual(phone?.[1].params, { textOnly: true });
  assert.strictEqual(webDefaultPresetId("inspect-text"), "inspect-text");
});

test("spawnPanelInstance opens canonical id first, then mints independent instances with bundleId; edge singletons do not duplicate", () => {
  const api = createFakeDockviewApi();
  buildDefaultLayout(api, { web: false, phone: false });

  const first = spawnPanelInstance(api, "json-graph3d-inspect", { bundleId: "berry-thief" });
  assert.strictEqual(first?.id, "json-graph3d-inspect");
  assert.deepStrictEqual(first?.params, { bundleId: "berry-thief" });

  const second = spawnPanelInstance(api, "json-graph3d-inspect", {
    bundleId: "state-chain",
    params: { showLabels: true },
  });
  assert.ok(second && second.id.startsWith("json-graph3d-inspect-"));
  assert.notStrictEqual(second.id, first.id);
  assert.deepStrictEqual(second.params, { bundleId: "state-chain", showLabels: true });

  // Edge singletons focus/expand the edge instead of spawning grid copies
  const drawer1 = spawnPanelInstance(api, "bundle-drawer");
  const drawer2 = spawnPanelInstance(api, "bundle-drawer");
  assert.strictEqual(drawer1?.id, "bundle-drawer");
  assert.strictEqual(drawer2?.id, "bundle-drawer");
  assert.strictEqual(api.getEdgeGroup("left")?.isCollapsed(), false);
  assert.ok(!api.gridPanelIds().includes("bundle-drawer"));
});

const OLD_PROCEDURAL_IDS = [
  "procedural-visuals-control",
  "procedural-visuals-manifold",
  "procedural-visuals-balls",
  "procedural-visuals-fountain",
  "procedural-visuals-recursive",
];

test("the five old procedural panels are deprecated but stay registered so saved workspaces restore them", () => {
  for (const id of OLD_PROCEDURAL_IDS) {
    const entry = panelRegistry.find((e) => e.id === id);
    assert.ok(entry, `${id} stays in panelRegistry`);
    assert.strictEqual(entry.deprecated, true, `${id} is deprecated`);
    assert.strictEqual(isPanelOffered(entry), false);
  }
  const image = panelRegistry.find((e) => e.id === "procedural-image");
  assert.ok(image && isPanelOffered(image), "procedural-image is offered");
});

test("deprecated entries are left out of what the pickers and the Everything preset list", () => {
  for (const web of [true, false]) {
    const offered = offeredPanelIds(web);
    for (const id of OLD_PROCEDURAL_IDS) assert.ok(!offered.includes(id), `${id} not offered`);
    assert.ok(offered.includes("procedural-image") || !isPanelSupported("procedural-image", web));
    const everything = resolvePresetPanelIds("everything", offered);
    for (const id of OLD_PROCEDURAL_IDS)
      assert.ok(!everything.includes(id), `${id} not in everything`);
    const tabs = resolvePresetPlacements("everything", "phone", offered) ?? [];
    for (const id of OLD_PROCEDURAL_IDS) assert.ok(!tabs.some((t) => t.id === id));
  }
  assert.ok(offeredPanelIds(true).includes("procedural-image"));
});

test("the Procedural Lab preset opens the procedural image panel and none of the five old ones", () => {
  const lab = presets.find((p) => p.id === "procedural-lab");
  assert.ok(lab);
  assert.strictEqual(lab.name, "Procedural Lab");
  assert.deepStrictEqual(lab.panelIds, ["procedural-image"]);
  const offered = offeredPanelIds(true);
  assert.deepStrictEqual(resolvePresetPanelIds("procedural-lab", offered), ["procedural-image"]);
  for (const platform of ["phone", "desktop"] as const) {
    const placed = (resolvePresetPlacements("procedural-lab", platform, offered) ?? []).map(
      (p) => p.id,
    );
    for (const id of OLD_PROCEDURAL_IDS) assert.ok(!placed.includes(id));
  }
  assert.match(lab.description, /deprecated/);
});

test("rmix-bae is registered, offered on web and desktop, included in Everything, and spawns independent instances", () => {
  const entry = panelRegistry.find((e) => e.id === "rmix-bae");
  assert.ok(entry, "rmix-bae exists in panelRegistry");
  assert.strictEqual(entry.title, "rmix-BAE");
  assert.strictEqual(isPanelOffered(entry), true);
  assert.strictEqual(isPanelSupported(entry, true), true);
  assert.strictEqual(isPanelSupported(entry, false), true);

  for (const web of [true, false]) {
    const offered = offeredPanelIds(web);
    assert.ok(offered.includes("rmix-bae"));
    assert.ok(resolvePresetPanelIds("everything", offered).includes("rmix-bae"));
  }

  const api = createFakeDockviewApi();
  buildDefaultLayout(api, { web: true, phone: false });
  const first = spawnPanelInstance(api, "rmix-bae", { params: { palette: "viridis" } });
  const second = spawnPanelInstance(api, "rmix-bae", { params: { palette: "heat" } });
  assert.strictEqual(first?.id, "rmix-bae");
  assert.ok(second && second.id.startsWith("rmix-bae-"));
  assert.notStrictEqual(second.id, first.id);
  assert.deepStrictEqual(first?.params, { palette: "viridis" });
  assert.deepStrictEqual(second?.params, { palette: "heat" });
});
