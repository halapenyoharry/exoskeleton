import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildSinglePanelWorkspace,
  decodeShareLink,
  encodeShareLink,
  findPrivateDependencies,
  insertNewWorkspace,
  isShareHash,
  MAX_SHARE_DECOMPRESSED_BYTES,
  SHARE_PANEL_PREFIX,
  SHARE_WORKSPACE_PREFIX,
  stripDefaults,
} from "./share-link.ts";
import { parseWorkspaceDocument } from "./workspace-file.ts";
import type { AppStateV8, Workspace } from "./storage.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function sampleWorkspace(): Workspace {
  return {
    id: "ws-origin",
    name: "Share Test",
    updatedAt: 1700000000000,
    layout: {
      grid: {
        root: {
          type: "branch",
          data: [
            {
              type: "leaf",
              data: { views: ["tempo-clock", "synth"], activeView: "synth" },
              size: 100,
            },
          ],
          size: 100,
        },
        width: 1200,
        height: 800,
        orientation: "HORIZONTAL",
      },
      panels: {
        "tempo-clock": {
          id: "tempo-clock",
          contentComponent: "tempo-clock",
          title: "tempo",
          params: { bpm: 128, playing: false },
        },
        synth: {
          id: "synth",
          contentComponent: "synth",
          title: "synth",
          params: {
            presetId: "warm-pad",
            cutoff: 0.72,
            filePath: "/Users/secret/a.txt",
            apiKey: "sk-123",
          },
        },
      },
    } as unknown as Workspace["layout"],
  };
}

test("stripDefaults omits matching defaults recursively and keeps changed values", () => {
  const out = stripDefaults(
    { a: 1, b: 2, nested: { x: true, y: 5 }, arr: [1, 2], changedArr: [1, 3] },
    { a: 1, b: 9, nested: { x: true, y: 1 }, arr: [1, 2], changedArr: [1, 2] },
  );
  assert.deepEqual(out, { b: 2, nested: { y: 5 }, changedArr: [1, 3] });
});

test("workspace share link round-trips, strips defaults and secrets, and uses #v1:", async () => {
  const encoded = await encodeShareLink(sampleWorkspace(), {
    kind: "workspace",
    origin: "http://lothal.local:3807",
    pathname: "/",
    defaultsByComponent: {
      "tempo-clock": { bpm: 120, playing: false },
    },
  });
  assert.ok(encoded.fragment.startsWith(`#${SHARE_WORKSPACE_PREFIX}`));
  assert.equal(isShareHash(encoded.fragment), true);
  assert.equal(encoded.url.includes("sk-123"), false);
  assert.equal(encoded.url.includes("/Users/secret"), false);

  const decoded = await decodeShareLink(encoded.fragment, {
    knownPanels: new Set(["tempo-clock", "synth"]),
  });
  assert.equal(decoded.kind, "workspace");
  assert.deepEqual(decoded.droppedPanels, []);
  assert.deepEqual(decoded.workspace.layout.panels["tempo-clock"].params, { bpm: 128 });
  assert.deepEqual(decoded.workspace.layout.panels.synth.params, {
    presetId: "warm-pad",
    cutoff: 0.72,
  });
});

test("single-panel share link uses #v1p: and strips filePath, sourcePath, apiKey on encode and decode", async () => {
  const ws = buildSinglePanelWorkspace({
    id: "editor",
    contentComponent: "editor",
    title: "editor",
    params: {
      viewMode: "reading",
      filePath: "/Users/harold/secret.md",
      sourcePath: "/Users/harold/src.md",
      apiKey: "sk-hidden",
    },
  });
  const encoded = await encodeShareLink(ws, { kind: "panel" });
  assert.ok(encoded.fragment.startsWith(`#${SHARE_PANEL_PREFIX}`));

  const decoded = await decodeShareLink(encoded.fragment, {
    knownPanels: new Set(["editor"]),
  });
  assert.equal(decoded.kind, "panel");
  assert.deepEqual(decoded.workspace.layout.panels.editor.params, { viewMode: "reading" });
});

test("look-on-dev workspace compresses under 4,000 chars with deflate-raw + base64url", async () => {
  const filePath = path.join(REPO_ROOT, "local", "look-on-dev", "look-on-dev-2026-12-30.exo.json");
  if (!fs.existsSync(filePath)) return;
  const ws = parseWorkspaceDocument(fs.readFileSync(filePath, "utf8"));
  const encoded = await encodeShareLink(ws, { kind: "workspace" });
  assert.ok(
    encoded.fragment.length < 4000,
    `Expected compact fragment < 4000 chars, got ${encoded.fragment.length}`,
  );
  const decoded = await decodeShareLink(encoded.fragment);
  assert.equal(decoded.workspace.name, ws.name);
});

test("decodeShareLink drops unknown panel types and rejects empty single-panel links", async () => {
  const ws = sampleWorkspace();
  ws.layout.panels["evil-panel"] = {
    id: "evil-panel",
    contentComponent: "not-a-real-panel",
    title: "evil",
  };
  const encoded = await encodeShareLink(ws, { kind: "workspace" });
  const decoded = await decodeShareLink(encoded.fragment, {
    knownPanels: new Set(["tempo-clock", "synth"]),
  });
  assert.deepEqual(decoded.droppedPanels, ["evil-panel"]);
  assert.equal("evil-panel" in decoded.workspace.layout.panels, false);

  const singleBad = buildSinglePanelWorkspace({
    id: "unknown",
    contentComponent: "mystery-box",
  });
  const encodedBad = await encodeShareLink(singleBad, { kind: "panel" });
  await assert.rejects(
    () => decodeShareLink(encodedBad.fragment, { knownPanels: new Set(["editor"]) }),
    /not available/i,
  );
});

test("decodeShareLink rejects broken, truncated, wrong-version, and oversized links", async () => {
  await assert.rejects(() => decodeShareLink("#v99:abc"), /unknown version/i);
  await assert.rejects(() => decodeShareLink("#v1:!!!bad!!!"), /broken or cut off/i);
  const good = await encodeShareLink(sampleWorkspace(), { kind: "workspace" });
  await assert.rejects(
    () => decodeShareLink(good.fragment.slice(0, Math.floor(good.fragment.length / 2))),
    /broken or cut off/i,
  );
  await assert.rejects(
    () => decodeShareLink(good.fragment, { maxDecompressedBytes: 32 }),
    /too large after unpacking/i,
  );
  assert.ok(MAX_SHARE_DECOMPRESSED_BYTES >= 1024 * 1024);
});

test("insertNewWorkspace always creates a fresh id and never overwrites an existing workspace", () => {
  const existing: AppStateV8 = {
    version: 8,
    activeWorkspaceId: "ws-origin",
    workspaces: {
      "ws-origin": { ...sampleWorkspace(), name: "My Original Work" },
    },
    preferences: { textSizePx: 14 },
  };
  const incoming: Workspace = { ...sampleWorkspace(), name: "Shared Copy" };
  const next = insertNewWorkspace(existing, incoming);
  assert.notEqual(next.activeWorkspaceId, "ws-origin");
  assert.equal(next.workspaces["ws-origin"].name, "My Original Work");
  assert.equal(next.workspaces[next.activeWorkspaceId].name, "Shared Copy");
  assert.deepEqual(next.preferences, { textSizePx: 14 });
});

test("findPrivateDependencies flags local files, API keys, LAN URLs, and non-public bundles", () => {
  const ws = sampleWorkspace();
  ws.layout.panels["json-tree"] = {
    id: "json-tree",
    contentComponent: "json-tree",
    title: "tree",
    params: { bundleId: "private-notes" },
  };
  ws.layout.panels.webview = {
    id: "webview",
    contentComponent: "webview",
    title: "webview",
    params: { url: "http://192.168.3.2:2002/" },
  };
  const warnings = findPrivateDependencies(ws);
  assert.ok(warnings.some((w) => w.panelId === "synth" && /local file/i.test(w.reason)));
  assert.ok(warnings.some((w) => w.panelId === "synth" && /API key/i.test(w.reason)));
  assert.ok(warnings.some((w) => w.panelId === "json-tree" && /private-notes/.test(w.reason)));
  assert.ok(warnings.some((w) => w.panelId === "webview" && /private address/i.test(w.reason)));
});
