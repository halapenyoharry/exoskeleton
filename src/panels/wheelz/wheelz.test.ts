import assert from "node:assert/strict";
import { test } from "node:test";
import type { AudioNodeLike, GainNodeLike, OscillatorNodeLike } from "../../audio/host-audio.ts";
import {
  createWheelzAudioRouter,
  getOrCreateMediaElementSource,
  prepareCorsMediaElement,
  type WheelzAudioContextLike,
} from "./wheelz-audio.ts";
import {
  BUILT_IN_TRACKS,
  builtInPlayableItems,
  clampNumber,
  fetchBook,
  fetchLibrary,
  formatTime,
  normalizeAudioChannel,
  normalizeLoop,
  prefixWheelzUrl,
  probeWheelzStatus,
  resolveActiveChapterIndex,
  resolveActiveSegmentAndOffset,
  shouldAutoProbeWheelz,
  stepTrackIndex,
  wheelzAudioUrl,
  wheelzCoverUrl,
} from "./wheelz-client.ts";
import { describeWheelzPanel, parseWheelzOscCommand } from "./wheelz-osc.ts";

interface MockGain extends GainNodeLike {
  connections: AudioNodeLike[];
  disconnectCalls: Array<AudioNodeLike | undefined>;
}

function createMockNode(label: string): AudioNodeLike & {
  label: string;
  connections: AudioNodeLike[];
  disconnectCalls: Array<AudioNodeLike | undefined>;
} {
  const connections: AudioNodeLike[] = [];
  const disconnectCalls: Array<AudioNodeLike | undefined> = [];
  return {
    label,
    connections,
    disconnectCalls,
    connect(dest: AudioNodeLike) {
      if (!connections.includes(dest)) connections.push(dest);
      return dest;
    },
    disconnect(dest?: AudioNodeLike) {
      disconnectCalls.push(dest);
      if (dest === undefined) {
        connections.length = 0;
      } else {
        const idx = connections.indexOf(dest);
        if (idx >= 0) connections.splice(idx, 1);
      }
    },
  };
}

function createMockGain(initialValue = 1): MockGain {
  const base = createMockNode("gain");
  const gainParam = {
    value: initialValue,
    setValueAtTime(v: number) {
      gainParam.value = v;
    },
    linearRampToValueAtTime(v: number) {
      gainParam.value = v;
    },
    exponentialRampToValueAtTime(v: number) {
      gainParam.value = v;
    },
    cancelScheduledValues() {},
  };
  return Object.assign(base, { gain: gainParam });
}

function createMockAudioContext() {
  const destination = createMockNode("destination");
  const createdGains: MockGain[] = [];
  const createdOscs: Array<OscillatorNodeLike & { stopped: boolean; started: boolean }> = [];
  let mediaCreateCount = 0;
  let closeCalls = 0;
  let resumeCalls = 0;
  let state: AudioContextState = "suspended";

  const ctx: WheelzAudioContextLike = {
    get state() {
      return state;
    },
    currentTime: 0,
    destination,
    async resume() {
      resumeCalls += 1;
      state = "running";
    },
    async close() {
      closeCalls += 1;
    },
    createGain() {
      const g = createMockGain(1);
      createdGains.push(g);
      return g;
    },
    createOscillator() {
      const base = createMockNode("osc");
      const freq = {
        value: 440,
        setValueAtTime(v: number) {
          freq.value = v;
        },
        linearRampToValueAtTime(v: number) {
          freq.value = v;
        },
        exponentialRampToValueAtTime(v: number) {
          freq.value = v;
        },
        cancelScheduledValues() {},
      };
      const osc: OscillatorNodeLike & { stopped: boolean; started: boolean } = Object.assign(base, {
        type: "sine" as OscillatorType,
        frequency: freq,
        onended: null as (() => void) | null,
        started: false,
        stopped: false,
        start() {
          osc.started = true;
        },
        stop() {
          osc.stopped = true;
          osc.onended?.();
        },
      });
      createdOscs.push(osc);
      return osc;
    },
    createMediaElementSource(_el: HTMLMediaElement) {
      mediaCreateCount += 1;
      return createMockNode("media-source") as unknown as MediaElementAudioSourceNode;
    },
  };

  return {
    ctx,
    destination,
    createdGains,
    createdOscs,
    getMediaCreateCount: () => mediaCreateCount,
    getCloseCalls: () => closeCalls,
    getResumeCalls: () => resumeCalls,
  };
}

test("wheelz-audio caches MediaElementAudioSourceNode per element and wires CORS + two-branch gains", () => {
  const mock = createMockAudioContext();
  const mainBus = createMockGain(1);
  const auxBus = createMockGain(1);
  const fakeEl = { crossOrigin: null } as unknown as HTMLMediaElement;

  prepareCorsMediaElement(fakeEl);
  assert.equal(fakeEl.crossOrigin, "anonymous");

  const s1 = getOrCreateMediaElementSource(mock.ctx, fakeEl);
  const s2 = getOrCreateMediaElementSource(mock.ctx, fakeEl);
  assert.ok(s1);
  assert.equal(s1, s2, "StrictMode remount must reuse cached MediaElementAudioSourceNode");
  assert.equal(mock.getMediaCreateCount(), 1);

  const router = createWheelzAudioRouter(
    { audioChannel: "main", braneDrive: 1.2, monitor: true, volume: 0.7 },
    {
      ensureContext: () => mock.ctx,
      getBraneInput: (ch) => (ch === "aux" ? auxBus : mainBus),
    },
  );

  assert.equal(router.attachMediaElement(fakeEl), true);
  assert.equal(mock.getMediaCreateCount(), 1, "Router reuses WeakMap-cached MediaElementSource");

  const [braneSendGain, monitorGain] = mock.createdGains;
  assert.equal(braneSendGain.gain.value, 1.2);
  assert.equal(monitorGain.gain.value, 0.7);
  assert.ok(braneSendGain.connections.includes(mainBus));
  assert.ok(monitorGain.connections.includes(mock.destination));

  // Mute monitor and increase braneDrive
  router.updateSettings({ monitor: false, braneDrive: 1.75 });
  assert.equal(monitorGain.gain.value, 0);
  assert.equal(braneSendGain.gain.value, 1.75);

  // Switch channel: main -> aux without disconnecting mainBus itself
  router.updateSettings({ audioChannel: "aux" });
  assert.ok(!braneSendGain.connections.includes(mainBus));
  assert.ok(braneSendGain.connections.includes(auxBus));
  assert.equal(mainBus.disconnectCalls.length, 0);

  // Teardown must NEVER close shared AudioContext or disconnect shared brane input
  router.dispose();
  assert.equal(mock.getCloseCalls(), 0);
  assert.equal(mainBus.disconnectCalls.length, 0);
  assert.equal(auxBus.disconnectCalls.length, 0);
});

test("wheelz-audio built-in synth routes through braneSendGain + monitorGain and resumes suspended context", async () => {
  const mock = createMockAudioContext();
  const mainBus = createMockGain(1);
  const router = createWheelzAudioRouter(
    { audioChannel: "main", braneDrive: 1.1, monitor: true, volume: 0.6 },
    {
      ensureContext: () => mock.ctx,
      getBraneInput: () => mainBus,
    },
  );

  await router.resume();
  assert.equal(mock.getResumeCalls(), 1);
  assert.equal(mock.ctx.state, "running");

  assert.equal(router.startBuiltInSynth(BUILT_IN_TRACKS[0]), true);
  assert.equal(router.getState().synthActive, true);
  assert.ok(mock.createdOscs.length >= 3);
  assert.ok(mock.createdOscs.every((o) => o.started));

  const braneSendGain = mock.createdGains[0];
  assert.ok(braneSendGain.connections.includes(mainBus));

  router.stopBuiltInSynth();
  assert.equal(router.getState().synthActive, false);
  assert.ok(mock.createdOscs.every((o) => o.stopped));

  router.dispose();
  assert.equal(mock.getCloseCalls(), 0);
});

test("wheelz-client URLs, DEV probe guard, JSON content-type guard, and honest player helpers", async () => {
  assert.equal(prefixWheelzUrl("/api/library?scope=all"), "/__wheelz/api/library?scope=all");
  assert.equal(prefixWheelzUrl("http://127.0.0.1:2002/api/audio/seg1"), "/__wheelz/api/audio/seg1");
  assert.equal(prefixWheelzUrl("blob:http://localhost:3807/123"), "blob:http://localhost:3807/123");
  assert.equal(wheelzAudioUrl("seg 1"), "/__wheelz/api/audio/seg%201");
  assert.equal(wheelzCoverUrl("book/1"), "/__wheelz/api/cover/book%2F1");

  assert.equal(shouldAutoProbeWheelz({ DEV: true }), true);
  assert.equal(shouldAutoProbeWheelz({ DEV: false }), false);

  assert.equal(normalizeLoop(undefined), false);
  assert.equal(normalizeLoop(false), false);
  assert.equal(normalizeLoop(true), true);
  assert.equal(normalizeLoop("true"), false);
  assert.equal(normalizeAudioChannel(undefined), "main");
  assert.equal(normalizeAudioChannel("  aux "), "aux");
  assert.equal(clampNumber(5, 0, 2, 1), 2);
  assert.equal(clampNumber(Number.NaN, 0, 2, 1), 1);

  const items = builtInPlayableItems();
  assert.equal(items.length, BUILT_IN_TRACKS.length);
  assert.equal(items[0]?.kind, "synth");
  assert.equal(items[0]?.title, "Harmonic Chime (C)");

  assert.equal(stepTrackIndex(0, -1, 3), 2);
  assert.equal(stepTrackIndex(2, 1, 3), 0);
  assert.equal(formatTime(75), "1:15");
  assert.equal(formatTime(3661), "1:01:01");

  // HTML fallback on status returns { online: false } cleanly
  const htmlStatus = await probeWheelzStatus({
    fetchFn: async () =>
      new Response("<!doctype html><html></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  });
  assert.deepEqual(htmlStatus, { online: false });

  // Valid JSON status returns online: true
  const okStatus = await probeWheelzStatus({
    fetchFn: async () =>
      new Response(JSON.stringify({ online: true, bookCount: 42 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  assert.deepEqual(okStatus, { online: true, bookCount: 42 });

  // fetchLibrary rejects non-JSON and HTTP errors with honest "Local audio server :2002" messaging
  await assert.rejects(
    () =>
      fetchLibrary("audiobooks", {
        fetchFn: async () =>
          new Response("<html>SPA</html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      }),
    /Local audio server :2002 library response was not JSON/,
  );
  await assert.rejects(
    () =>
      fetchBook("b1", {
        fetchFn: async () => new Response("err", { status: 503 }),
      }),
    /Local audio server :2002 book b1 returned HTTP 503/,
  );

  const lib = await fetchLibrary("audiobooks", {
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          books: [
            {
              id: "b1",
              title: "Book One",
              authors: ["Author"],
              narrators: [],
              durationSeconds: 120,
              chapterCount: 2,
              hasCover: true,
              coverUrl: "/api/cover/b1",
              sourceGroup: "audiobooks",
            },
          ],
          positions: {},
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(lib.books[0].coverUrl, "/__wheelz/api/cover/b1");

  const detail = await fetchBook("b1", {
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          id: "b1",
          title: "Book One",
          authors: ["Author"],
          narrators: [],
          durationSeconds: 120,
          chapterCount: 2,
          hasCover: true,
          coverUrl: "/api/cover/b1",
          sourceGroup: "audiobooks",
          chapters: [
            { index: 0, title: "Ch 1", startSeconds: 0, endSeconds: 60 },
            { index: 1, title: "Ch 2", startSeconds: 60, endSeconds: 120 },
          ],
          segments: [
            {
              id: "s1",
              index: 0,
              durationSeconds: 60,
              startSeconds: 0,
              mimeType: "audio/mpeg",
              url: "/api/audio/s1",
            },
            {
              id: "s2",
              index: 1,
              durationSeconds: 60,
              startSeconds: 60,
              mimeType: "audio/mpeg",
              url: "/api/audio/s2",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(detail.segments[1].url, "/__wheelz/api/audio/s2");
  assert.deepEqual(resolveActiveSegmentAndOffset(detail.segments, 75), {
    segment: detail.segments[1],
    offsetSeconds: 15,
  });
  assert.equal(resolveActiveChapterIndex(detail.chapters, 75), 1);
});

test("wheelz-osc publishes OSCQuery controls and parses incoming commands", () => {
  const root = describeWheelzPanel("/exo/panel/wheelz", {
    playing: false,
    volume: 0.85,
    braneDrive: 1,
    monitor: true,
    loop: false,
    audioChannel: "main",
    trackIndex: 0,
    trackCount: 3,
    positionSeconds: 12,
    durationSeconds: 180,
  });

  assert.equal(root.FULL_PATH, "/exo/panel/wheelz");
  assert.equal(root.CONTENTS?.playing?.TYPE, "T");
  assert.equal(root.CONTENTS?.loop?.TYPE, "T");
  assert.equal(root.CONTENTS?.view, undefined);
  assert.deepEqual(root.CONTENTS?.audioChannel?.RANGE, [{ VALS: ["main", "aux", "voice"] }]);
  assert.equal(root.CONTENTS?.next?.TYPE, "N");

  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/playing", [{ type: "bool", value: true }]),
    { type: "playing", value: true },
  );
  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/loop", [{ type: "bool", value: true }]),
    { type: "loop", value: true },
  );
  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/volume", [{ type: "float", value: 0.5 }]),
    { type: "volume", value: 0.5 },
  );
  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/braneDrive", [{ type: "float", value: 99 }]),
    { type: "braneDrive", value: 2 },
  );
  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/monitor", [{ type: "bool", value: false }]),
    { type: "monitor", value: false },
  );
  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/audioChannel", [
      { type: "string", value: " aux " },
    ]),
    { type: "audioChannel", value: "aux" },
  );
  assert.equal(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/audioChannel", [
      { type: "string", value: "bogusBus" },
    ]),
    null,
  );
  assert.equal(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/audioChannel", [{ type: "string", value: "" }]),
    null,
  );
  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/trackIndex", [{ type: "int", value: 2 }]),
    { type: "trackIndex", value: 2 },
  );
  assert.deepEqual(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/position", [{ type: "float", value: 42.5 }]),
    { type: "position", value: 42.5 },
  );
  assert.equal(
    parseWheelzOscCommand(root, "/exo/panel/wheelz/view", [{ type: "string", value: "compact" }]),
    null,
  );
  assert.deepEqual(parseWheelzOscCommand(root, "/exo/panel/wheelz/next", []), { type: "next" });
  assert.deepEqual(parseWheelzOscCommand(root, "/exo/panel/wheelz/prev", []), { type: "prev" });
});

test("wheelz spawns rmix-bae companion in a visible side-by-side group with a center actuator", async () => {
  const { buildDefaultLayout, panelRegistry, spawnPanelInstance } = await import(
    "../../persistence/default-layout.ts"
  );
  const wheelzEntry = panelRegistry.find((e) => e.id === "wheelz");
  assert.ok(wheelzEntry);
  assert.equal(wheelzEntry.title, "audio player");
  assert.deepEqual(wheelzEntry.companions, ["rmix-bae"]);

  const panels = new Map<string, any>();
  const edges = new Map<string, any>();
  const addedPositions: Array<{ id: string; position: any }> = [];
  let activeId: string | undefined;

  const fakeApi: any = {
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
    addPanel: (opts: any) => {
      const isEdge =
        opts.position &&
        "referenceGroup" in opts.position &&
        [...edges.values()].some((e) => e.id === opts.position.referenceGroup);
      if (!isEdge) {
        addedPositions.push({ id: opts.id, position: opts.position });
      }
      const panel = {
        id: opts.id,
        title: opts.title ?? opts.id,
        params: opts.params ? { ...opts.params } : undefined,
        view: { contentComponent: opts.component },
        group: {
          id: isEdge ? "edge" : `g-${opts.id}`,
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
  };

  buildDefaultLayout(fakeApi, { web: false, phone: false });
  const spawned = spawnPanelInstance(fakeApi, "wheelz");
  assert.equal(spawned?.id, "wheelz");
  const rmixPanel = fakeApi.getPanel("rmix-bae");
  assert.ok(rmixPanel, "rmix-bae companion must mount when wheelz opens");
  const rmixPlacement = addedPositions.find((p) => p.id === "rmix-bae");
  assert.deepEqual(rmixPlacement?.position, { referencePanel: "wheelz", direction: "right" });
  assert.deepEqual(rmixPanel.params?.actuators, [{ x: 0, y: 0, channel: "mono" }]);
});
