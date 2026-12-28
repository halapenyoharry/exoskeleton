import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addBraneModRoute,
  buildPatchbayModel,
  buildTrackDestinationChoices,
  describeSoundKind,
  formatModTargetLabel,
  removeBraneModRoute,
  rewireClipTrackDestination,
  rewireExpressiveDestination,
  rewireNodeAudioChannel,
  toggleNodeMonitor,
  updateBraneModRoute,
} from "../../audio/patchbay-model.ts";
import {
  createSignalRegistry,
  defaultModulatableParamsForKind,
  defaultOutputsForKind,
  defaultSoundNodeTitle,
  isSoundNodeKind,
  type SoundNodeDescriptor,
  type SoundNodeKind,
} from "../../audio/signal-registry.ts";

function makeNode(
  panelId: string,
  kind: SoundNodeKind,
  initialParams: Record<string, unknown> = {},
  extra: Partial<SoundNodeDescriptor> = {},
): SoundNodeDescriptor & { paramHistory: Record<string, unknown>[] } {
  const paramHistory: Record<string, unknown>[] = [];
  const node: SoundNodeDescriptor & { paramHistory: Record<string, unknown>[] } = {
    panelId,
    kind,
    title: extra.title ?? defaultSoundNodeTitle(kind),
    params: { ...initialParams },
    updateParams: (patch) => {
      paramHistory.push(patch);
      node.params = { ...node.params, ...patch };
    },
    ...(extra.outputs ? { outputs: extra.outputs } : {}),
    ...(extra.modulatableParams ? { modulatableParams: extra.modulatableParams } : {}),
    paramHistory,
  };
  return node;
}

test("signal-registry preserves Dockview layer on React unmount (onlyWhenVisible) and enriches defaults", () => {
  const reg = createSignalRegistry();
  const seen: SoundNodeDescriptor[][] = [];
  const unsub = reg.subscribeSoundNodes((nodes) => seen.push(nodes));

  const dockSynth = makeNode("synth", "synth", { audioChannel: "main" });
  const dockBrane = makeNode("rmix-bae", "rmix-bae", { audioChannel: "aux" });
  reg.registerDockviewSoundNode(dockSynth);
  reg.registerDockviewSoundNode(dockBrane);

  // Dockview-only nodes inherit default outputs and modulatableParams.
  const synthBefore = reg.getSoundNode("synth");
  assert.ok(synthBefore);
  assert.strictEqual(synthBefore.modulatableParams?.length, 6);
  assert.strictEqual(
    synthBefore.modulatableParams?.[1]?.address,
    "/exo/panel/synth/macro/brightness",
  );
  assert.strictEqual(synthBefore.outputs, undefined);

  const braneBefore = reg.getSoundNode("rmix-bae");
  assert.deepStrictEqual(braneBefore?.outputs, ["energy", "peak"]);
  assert.strictEqual(braneBefore?.modulatableParams, undefined);

  // Mounting React enriches live state and merges params on top of Dockview layer.
  const customOutputs = ["energy"] as const;
  const reactCleanup = reg.registerSoundNode({
    ...makeNode("rmix-bae", "rmix-bae", { palette: "viridis" }),
    outputs: customOutputs,
  });
  assert.deepStrictEqual(reg.getSoundNode("rmix-bae")?.outputs, ["energy"]);
  assert.strictEqual(reg.getSoundNode("rmix-bae")?.params.audioChannel, "aux");
  assert.strictEqual(reg.getSoundNode("rmix-bae")?.params.palette, "viridis");

  // Simulating Dockview hiding a tab (`onlyWhenVisible` unmount): React calls cleanup / unregisterSoundNode,
  // but the Dockview layer keeps the node discoverable with default outputs restored.
  reactCleanup();
  const afterHide = reg.getSoundNode("rmix-bae");
  assert.ok(afterHide, "Dockview node must remain registered when React unmounts");
  assert.deepStrictEqual(afterHide.outputs, ["energy", "peak"]);
  assert.strictEqual(afterHide.params.audioChannel, "aux");

  // Explicit unregisterSoundNode also preserves Dockview node.
  const reactSynth = makeNode("synth", "synth", { presetId: "warm-pad" });
  reg.registerSoundNode(reactSynth);
  reg.unregisterSoundNode("synth");
  assert.ok(reg.getSoundNode("synth"));

  // External Dockview param change updates React-cached params too.
  const reMountedCleanup = reg.registerSoundNode(
    makeNode("synth", "synth", { audioChannel: "main" }),
  );
  reg.registerDockviewSoundNode(makeNode("synth", "synth", { audioChannel: "voice" }));
  assert.strictEqual(reg.getSoundNode("synth")?.params.audioChannel, "voice");

  // Removing Dockview layer while React is still mounted leaves React layer; removing both deletes node.
  reg.removeDockviewSoundNode("synth");
  assert.ok(reg.getSoundNode("synth"));
  reMountedCleanup();
  assert.strictEqual(reg.getSoundNode("synth"), undefined);

  // Removing Dockview layer when React is absent removes node completely.
  reg.removeDockviewSoundNode("rmix-bae");
  assert.strictEqual(reg.getSoundNode("rmix-bae"), undefined);
  assert.deepStrictEqual(reg.listSoundNodes(), []);

  // Late cleanup from an older React mount token must not clobber a newer mount.
  const oldCleanup = reg.registerSoundNode(makeNode("instrument", "instrument", { presetId: "a" }));
  const newCleanup = reg.registerSoundNode(makeNode("instrument", "instrument", { presetId: "b" }));
  oldCleanup();
  assert.strictEqual(reg.getSoundNode("instrument")?.params.presetId, "b");
  newCleanup();
  assert.strictEqual(reg.getSoundNode("instrument"), undefined);

  unsub();
  assert.ok(seen.length > 0);
});

test("signal-registry syncDockviewSoundNodes reconciles additions, updates, removals, and kind helpers", () => {
  const reg = createSignalRegistry();
  reg.syncDockviewSoundNodes([
    makeNode("tempo-clock", "tempo-clock", { bpm: 120, playing: false }),
    makeNode("instrument-2", "instrument", { audioChannel: "main" }),
  ]);
  assert.strictEqual(reg.listSoundNodes().length, 2);

  // Re-sync dropping tempo-clock and adding scope
  reg.syncDockviewSoundNodes([
    makeNode("instrument-2", "instrument", { audioChannel: "aux" }),
    makeNode("scope", "scope", { audioChannel: "aux" }),
  ]);
  assert.strictEqual(reg.getSoundNode("tempo-clock"), undefined);
  assert.strictEqual(reg.getSoundNode("instrument-2")?.params.audioChannel, "aux");
  assert.strictEqual(
    reg.getSoundNode("instrument-2")?.modulatableParams?.[2]?.address,
    "/exo/panel/instrument-2/macro/brightness",
  );

  assert.strictEqual(isSoundNodeKind("instrument"), true);
  assert.strictEqual(isSoundNodeKind("editor"), false);
  assert.deepStrictEqual(defaultOutputsForKind("rmix-bae"), ["energy", "peak"]);
  assert.strictEqual(defaultOutputsForKind("synth"), undefined);
  assert.strictEqual(
    defaultModulatableParamsForKind("synth a", "synth")?.[0]?.address,
    "/exo/panel/synth-a/macro/tone",
  );
  assert.strictEqual(defaultModulatableParamsForKind("scope", "scope"), undefined);
});

test("buildPatchbayModel handles empty state cleanly", () => {
  const model = buildPatchbayModel([]);
  assert.deepStrictEqual(model.playersAndClocks, []);
  assert.deepStrictEqual(model.soundMakers, []);
  assert.deepStrictEqual(model.busListeners, []);
  assert.deepStrictEqual(model.braneModulations, []);
  assert.deepStrictEqual(model.modTargets, []);
  assert.deepStrictEqual(
    model.buses.map((b) => ({
      channel: b.channel,
      sources: b.sources.length,
      listeners: b.listeners.length,
    })),
    [
      { channel: "main", sources: 0, listeners: 0 },
      { channel: "aux", sources: 0, listeners: 0 },
      { channel: "voice", sources: 0, listeners: 0 },
    ],
  );
  assert.deepStrictEqual(
    model.trackDestinations.map((d) => d.value),
    ["synth", "instrument", "rmix-bae", "osc"],
  );
});

test("buildPatchbayModel groups all 4 sections and preserves duplicate cloned panels", () => {
  const nodes: SoundNodeDescriptor[] = [
    makeNode("tempo-clock", "tempo-clock", { bpm: 132, playing: true }),
    makeNode("piano", "piano", {}),
    makeNode("expressive-player", "expressive-player", {
      destination: "synth",
      audioChannel: "voice",
    }),
    makeNode("clip-sequencer", "clip-sequencer", {
      tracks: [
        { id: "t0", name: "Synth Lead", destination: "synth", channel: "main" },
        { id: "t1", name: "Keys", destination: "panel:instrument", channel: "main" },
      ],
    }),
    makeNode("synth", "synth", { audioChannel: "main", monitor: true, presetId: "warm-pad" }),
    makeNode(
      "synth-2",
      "synth",
      { audioChannel: "fx-bus", monitor: false, presetId: "acid" },
      { title: "synth 2" },
    ),
    makeNode("instrument", "instrument", {
      audioChannel: "aux",
      monitor: true,
      presetId: "grand-piano",
    }),
    makeNode("wheelz", "wheelz", { audioChannel: "voice", monitor: false }),
    makeNode("rmix-bae", "rmix-bae", {
      audioChannel: "main",
      modRoutes: [
        {
          id: "r1",
          source: "energy",
          targetAddress: "/exo/panel/synth/macro/brightness",
          amount: 0.6,
          base: 0.2,
          enabled: true,
        },
      ],
    }),
    makeNode("rmix-bae-2", "rmix-bae", { audioChannel: "aux" }, { title: "rmix-BAE 2" }),
    makeNode("scope", "scope", { audioChannel: "aux" }),
  ];

  // Populate default modulatable params like the registry does.
  for (const n of nodes) {
    n.modulatableParams ??= defaultModulatableParamsForKind(n.panelId, n.kind);
    n.outputs ??= defaultOutputsForKind(n.kind);
  }

  const model = buildPatchbayModel(nodes);

  // Section 1: Players & Clocks
  assert.deepStrictEqual(
    model.playersAndClocks.map((p) => p.panelId),
    ["tempo-clock", "piano", "expressive-player", "clip-sequencer"],
  );
  assert.strictEqual(model.playersAndClocks[0]?.bpm, 132);
  assert.strictEqual(model.playersAndClocks[0]?.playing, true);
  assert.strictEqual(model.playersAndClocks[2]?.destination, "synth");
  assert.strictEqual(model.playersAndClocks[3]?.tracks?.length, 2);

  // Section 2: Sound Makers (including cloned synth-2)
  assert.deepStrictEqual(
    model.soundMakers.map((m) => [m.panelId, m.audioChannel, m.monitor]),
    [
      ["synth", "main", true],
      ["synth-2", "fx-bus", false],
      ["instrument", "aux", true],
      ["wheelz", "voice", false],
    ],
  );

  // Section 3: Audio Buses & Nodes (including custom "fx-bus")
  assert.deepStrictEqual(
    model.buses.map((b) => b.channel),
    ["main", "aux", "voice", "fx-bus"],
  );
  const mainBus = model.buses.find((b) => b.channel === "main");
  assert.deepStrictEqual(
    mainBus?.sources.map((s) => s.panelId),
    ["synth"],
  );
  assert.deepStrictEqual(
    mainBus?.listeners.map((l) => l.panelId),
    ["rmix-bae"],
  );

  const auxBus = model.buses.find((b) => b.channel === "aux");
  assert.deepStrictEqual(
    auxBus?.sources.map((s) => s.panelId),
    ["instrument"],
  );
  assert.deepStrictEqual(
    auxBus?.listeners.map((l) => l.panelId),
    ["rmix-bae-2", "scope"],
  );

  // Section 4: Brane Modulations + targets for both synths and instrument
  assert.deepStrictEqual(
    model.braneModulations.map((b) => [b.panelId, b.routes.length]),
    [
      ["rmix-bae", 1],
      ["rmix-bae-2", 0],
    ],
  );
  assert.strictEqual(model.modTargets.length, 18); // 6 * (synth + synth-2 + instrument)
  assert.ok(model.modTargets.some((t) => t.address === "/exo/panel/synth-2/macro/brightness"));

  // Per-panel track destinations cover all synth, instrument, and rmix-bae instances
  const destValues = model.trackDestinations.map((d) => d.value);
  for (const expected of [
    "panel:synth",
    "panel:synth-2",
    "panel:instrument",
    "panel:rmix-bae",
    "panel:rmix-bae-2",
  ]) {
    assert.ok(destValues.includes(expected), `expected ${expected} in trackDestinations`);
  }

  // Offline panel fallback choice preserved when requested
  const withOffline = buildTrackDestinationChoices(nodes, "panel:synth-offline");
  assert.ok(
    withOffline.some((d) => d.value === "panel:synth-offline" && d.label.includes("offline")),
  );

  assert.strictEqual(describeSoundKind("wheelz"), "Audio Player");
  assert.strictEqual(formatModTargetLabel(model.modTargets[0]), "synth (synth) · Tone");
});

test("patchbay routing mutations update params cleanly for channels, monitor, destinations, and modRoutes", () => {
  const synth = makeNode("synth", "synth", { audioChannel: "main", monitor: true });
  synth.modulatableParams = defaultModulatableParamsForKind("synth", "synth");
  const player = makeNode("expressive-player", "expressive-player", { destination: "synth" });
  const clips = makeNode("clip-sequencer", "clip-sequencer", {
    tracks: [
      { id: "t0", name: "Lead", destination: "synth", channel: "main" },
      { id: "t1", name: "Bass", destination: "synth", channel: "main" },
    ],
  });
  const brane = makeNode("rmix-bae", "rmix-bae", { audioChannel: "main", modRoutes: [] });

  rewireNodeAudioChannel(synth, " aux ");
  assert.strictEqual(synth.params.audioChannel, "aux");
  rewireNodeAudioChannel(synth, "   ");
  assert.strictEqual(synth.params.audioChannel, "main");

  toggleNodeMonitor(synth, false);
  assert.strictEqual(synth.params.monitor, false);

  rewireExpressiveDestination(player, "rmix-bae");
  assert.strictEqual(player.params.destination, "rmix-bae");
  rewireExpressiveDestination(player, "invalid-dest");
  assert.strictEqual(player.params.destination, "synth");

  rewireClipTrackDestination(clips, 0, "panel:synth");
  assert.deepStrictEqual(clips.params.tracks, [
    { id: "t0", name: "Lead", destination: "panel:synth", channel: "main" },
    { id: "t1", name: "Bass", destination: "synth", channel: "main" },
  ]);
  rewireClipTrackDestination(clips, 9, "osc");
  assert.strictEqual((clips.params.tracks as unknown[]).length, 2);

  const model = buildPatchbayModel([synth, brane]);
  const added = addBraneModRoute(brane, model.modTargets);
  assert.ok(added);
  assert.strictEqual(added.id, "route-1");
  assert.strictEqual(added.targetAddress, "/exo/panel/synth/macro/tone");

  // Second route targeting synth brightness explicitly
  const added2 = addBraneModRoute(brane, model.modTargets, {
    source: "peak",
    targetAddress: "/exo/panel/synth/macro/brightness",
    amount: 0.75,
    base: 0.1,
  });
  assert.ok(added2);
  assert.strictEqual(added2.id, "route-2");

  updateBraneModRoute(brane, "route-2", { amount: -0.4, base: 0.8, enabled: false });
  let routes = brane.params.modRoutes as Array<{
    id: string;
    targetAddress: string;
    amount: number;
    base: number;
    enabled?: boolean;
  }>;
  assert.strictEqual(routes[1]?.amount, -0.4);
  assert.strictEqual(routes[1]?.base, 0.8);
  assert.strictEqual(routes[1]?.enabled, false);

  // Disallowed target (self / out / mod) leaves route untouched
  updateBraneModRoute(brane, "route-2", { targetAddress: "/exo/panel/rmix-bae/waveSpeed" });
  routes = brane.params.modRoutes as typeof routes;
  assert.strictEqual(routes[1]?.targetAddress, "/exo/panel/synth/macro/brightness");

  removeBraneModRoute(brane, "route-1");
  routes = brane.params.modRoutes as typeof routes;
  assert.strictEqual(routes.length, 1);
  assert.strictEqual(routes[0]?.id, "route-2");

  // Adding a route with no valid targets returns null without throwing
  assert.strictEqual(addBraneModRoute(brane, []), null);
});
