import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createWebStorage } from "../persistence/web-storage.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../..");
const SRC_ROOT = path.join(REPO_ROOT, "src");

const SELF_SIMILAR_SHA256 = "561174b47efcf7dd25ff9573cc81c999e666af5c091354132dc82ff670ff7e6c";

const ALLOWED_PANEL_FILES = new Set([
  "src/panels/BlankPanel.tsx",
  "src/panels/MenuPanel.tsx",
  "src/panels/menu-context.ts",
  "src/panels/settings/SettingsPanel.tsx",
  "src/panels/settings/SettingsReadableView.tsx",
  "src/panels/settings/SettingsJsonView.tsx",
  "src/panels/settings/settings-words.ts",
  "src/panels/bundle-drawer/context.ts",
  "src/panels/bundle-drawer/types.ts",
]);

const FORBIDDEN_PACKAGES = [
  "three",
  "react-force-graph-3d",
  "three-spritetext",
  "d3",
  "cytoscape",
  "cytoscape-fcose",
  "@cosmos.gl/graph",
  "@luma.gl/",
  "@dimforge/rapier2d-compat",
  "codemirror",
  "@codemirror/",
  "@lezer/",
  "react-markdown",
  "@xterm/",
  "tauri-pty",
  "rmix-brane-audio-environment",
];

function resolveLocalModule(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

function collectSpecifiers(filePath: string): string[] {
  const text = fs.readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(
    filePath,
    text,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.importClause?.isTypeOnly) {
        out.push(node.moduleSpecifier.text);
      }
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      if (!node.isTypeOnly) {
        out.push(node.moduleSpecifier.text);
      }
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      out.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return out;
}

function walkModuleGraph(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue: string[] = [entry];

  while (queue.length > 0) {
    const current = queue.pop()!;
    if (files.has(current)) continue;
    files.add(current);
    for (const spec of collectSpecifiers(current)) {
      if (spec.endsWith(".css") || spec.endsWith(".json")) continue;
      if (spec.startsWith(".")) {
        const resolved = resolveLocalModule(current, spec);
        if (resolved && (resolved.endsWith(".ts") || resolved.endsWith(".tsx"))) {
          queue.push(resolved);
        }
      } else {
        packages.add(spec);
      }
    }
  }
  return { files, packages };
}

test("package.json exports expose shell, osc, bundle, and panel-manifest targets", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
    exports?: Record<string, string>;
  };
  assert.ok(pkg.exports, "package.json must define exports");
  for (const [key, rel] of Object.entries({
    ".": "./src/shell/index.ts",
    "./shell": "./src/shell/index.ts",
    "./shell.css": "./src/shell/shell.css",
    "./osc": "./src/osc/index.ts",
    "./bundle": "./src/bundle/index.ts",
    "./panel-manifest": "./src/panel-manifest.ts",
    "./package.json": "./package.json",
  })) {
    assert.equal(pkg.exports[key], rel, `exports["${key}"] should point to ${rel}`);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, rel)), `export target ${rel} must exist on disk`);
  }
});

test("exoskeleton/shell transitive import graph stays free of domain panels, fixtures, and heavy engines", () => {
  const entry = path.join(SRC_ROOT, "shell", "index.ts");
  const { files, packages } = walkModuleGraph(entry);
  assert.ok(files.size >= 15, `Expected full shell graph, got ${files.size} files`);

  const badPanels: string[] = [];
  const badFixtures: string[] = [];
  for (const file of files) {
    const rel = path.relative(REPO_ROOT, file).split(path.sep).join("/");
    if (rel.startsWith("src/panels/") && !ALLOWED_PANEL_FILES.has(rel)) {
      badPanels.push(rel);
    }
    if (rel === "src/bundle/sample-bundles.ts" || rel.startsWith("src/fixtures/")) {
      badFixtures.push(rel);
    }
    if (rel === "src/persistence/default-layout.ts") {
      badPanels.push(rel);
    }
  }
  assert.deepEqual(
    badPanels,
    [],
    `Shell must not import domain panels or default-layout: ${badPanels.join(", ")}`,
  );
  assert.deepEqual(
    badFixtures,
    [],
    `Shell must not import sample fixtures: ${badFixtures.join(", ")}`,
  );

  const badPackages: string[] = [];
  for (const pkg of packages) {
    for (const forbidden of FORBIDDEN_PACKAGES) {
      if (pkg === forbidden || pkg.startsWith(forbidden)) {
        badPackages.push(pkg);
      }
    }
  }
  assert.deepEqual(badPackages, [], `Shell must not pull heavy engines: ${badPackages.join(", ")}`);
});

test("exoskeleton/shell barrel exports the documented runtime API", async () => {
  const src = fs.readFileSync(path.join(SRC_ROOT, "shell", "index.ts"), "utf8");
  for (const name of [
    "ExoskeletonShell",
    "useShellConfig",
    "exoPanel",
    "PanelRoot",
    "PanelErrorBoundary",
    "registerPanes",
    "registerPanelMenu",
    "registerPanelChrome",
    "registerPanelMeta",
    "createWebStorage",
  ]) {
    assert.ok(src.includes(name), `src/shell/index.ts must export ${name}`);
  }
  const osc = await import("../osc/index.ts");
  assert.equal(typeof osc.sendOsc, "function");
  assert.equal(typeof osc.subscribeOsc, "function");
  const panelMeta = await import("../panel-meta.ts");
  assert.equal(typeof panelMeta.registerPanelMeta, "function");
});

test("createWebStorage isolates custom storage keys from Exoskeleton default key", async () => {
  const map = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    },
  };
  try {
    map.set("exoskeleton_web_state_v8_1", JSON.stringify({ sentinel: true }));
    const custom = createWebStorage("custom_app_v8");
    await custom.save({
      version: 8,
      activeWorkspaceId: "main",
      workspaces: {
        main: {
          id: "main",
          name: "Main",
          layout: {
            grid: {
              root: { type: "branch", data: [], size: 0 },
              width: 0,
              height: 0,
              orientation: 0,
            },
            panels: {},
          } as never,
          updatedAt: 1,
        },
      },
      preferences: {},
    });
    assert.ok(map.has("custom_app_v8"));
    const loaded = await custom.load();
    assert.equal(loaded?.activeWorkspaceId, "main");
    assert.ok(map.has("exoskeleton_web_state_v8_1"), "Default Exoskeleton key must be untouched");
    await custom.clear();
    assert.equal(map.has("custom_app_v8"), false);
    assert.ok(
      map.has("exoskeleton_web_state_v8_1"),
      "Clearing custom key must not touch default key",
    );
  } finally {
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test("README keeps '# Forking Exoskeleton', documents exoskeleton/shell, and leaves 'The structure is self-similar' verbatim", () => {
  const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
  assert.ok(readme.includes("# Forking Exoskeleton"), "README must keep '# Forking Exoskeleton'");
  assert.ok(readme.includes("exoskeleton/shell"), "README must document exoskeleton/shell");
  const start = readme.indexOf("### The structure is self-similar");
  assert.ok(start >= 0, "README must keep '### The structure is self-similar'");
  const end = readme.indexOf("\n## Known caveats", start);
  assert.ok(end > start, "README must keep '## Known caveats' after self-similar section");
  const section = readme.slice(start, end);
  const sha = crypto.createHash("sha256").update(section).digest("hex");
  assert.equal(
    sha,
    SELF_SIMILAR_SHA256,
    "The section 'The structure is self-similar' in README.md must stay verbatim",
  );
});
