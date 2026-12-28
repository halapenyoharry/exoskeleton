import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { formatTabHoverText, getPanelMeta, PANEL_META, resolvePanelMetaKey } from "./panel-meta.ts";
import { getRegistryEntry, panelRegistry } from "./persistence/default-layout.ts";

const SRC_ROOT = path.dirname(fileURLToPath(import.meta.url));

function listManifestFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listManifestFiles(full));
    } else if (
      entry.name.includes("manifest") &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts")
    ) {
      out.push(full);
    }
  }
  return out.sort();
}

function evalStringExpr(node: ts.Expression | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evalStringExpr(node.left);
    const right = evalStringExpr(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
  return undefined;
}

function extractManifestEntries(filePath: string): {
  id: string;
  title?: string;
  description: string;
}[] {
  const text = fs.readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  const found: { id: string; title?: string; description: string }[] = [];

  function visit(node: ts.Node) {
    if (ts.isObjectLiteralExpression(node)) {
      const props = new Map<string, ts.Expression>();
      for (const prop of node.properties) {
        if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
          props.set(prop.name.text, prop.initializer);
        }
      }
      if (props.has("id") && props.has("component") && props.has("description")) {
        const id = evalStringExpr(props.get("id"));
        const title = evalStringExpr(props.get("title"));
        const description = evalStringExpr(props.get("description"));
        assert.ok(id, `Expected string id in ${filePath}`);
        assert.ok(description !== undefined, `Expected string description in ${filePath}`);
        found.push({ id, title, description });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return found;
}

function extractAppComponentsKeys(appPath: string): string[] {
  const text = fs.readFileSync(appPath, "utf8");
  const sf = ts.createSourceFile(appPath, text, ts.ScriptTarget.Latest, true);
  const keys: string[] = [];

  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "components" &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (ts.isPropertyAssignment(prop)) {
          if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
            keys.push(prop.name.text);
          }
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          keys.push(prop.name.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return keys;
}

test("formatTabHoverText formats bound and unbound titles with optional description", () => {
  assert.equal(
    formatTabHoverText({
      componentTitle: "3D-Inspect",
      bundleTitle: "Berry Thief",
      description: "Reading-oriented sibling of json-graph3d.",
    }),
    "3D-Inspect showing Berry Thief — Reading-oriented sibling of json-graph3d.",
  );

  assert.equal(
    formatTabHoverText({
      componentTitle: "3D-Inspect",
      description: "Reading-oriented sibling of json-graph3d.",
    }),
    "3D-Inspect — Reading-oriented sibling of json-graph3d.",
  );

  assert.equal(
    formatTabHoverText({
      componentTitle: "3D-Inspect",
      bundleTitle: "   ",
      description: "Desc",
    }),
    "3D-Inspect — Desc",
  );

  assert.equal(
    formatTabHoverText({
      componentTitle: "3D-Inspect",
      bundleTitle: "Berry Thief",
    }),
    "3D-Inspect showing Berry Thief",
  );

  assert.equal(
    formatTabHoverText({
      componentTitle: "3D-Inspect",
    }),
    "3D-Inspect",
  );
});

test("getPanelMeta returns metadata for known keys and undefined for unknown keys", () => {
  const inspect = getPanelMeta("json-graph3d-inspect");
  assert.ok(inspect);
  assert.equal(inspect.title, "3D-Inspect");
  assert.ok(inspect.description.length > 0);
  assert.equal(getPanelMeta("does-not-exist"), undefined);
});

test("PANEL_META stays in sync with every manifest under src/ and panelRegistry", () => {
  const manifestFiles = listManifestFiles(SRC_ROOT);
  assert.ok(manifestFiles.length > 0, "Expected manifest files under src/");

  let checkedManifests = 0;
  for (const file of manifestFiles) {
    const entries = extractManifestEntries(file);
    for (const m of entries) {
      checkedManifests += 1;
      const meta = PANEL_META[m.id];
      assert.ok(meta, `PANEL_META is missing manifest id "${m.id}" from ${file}`);
      const reg = getRegistryEntry(m.id);
      const expectedTitle = reg?.title ?? m.title ?? m.id;
      assert.equal(
        meta.title,
        expectedTitle,
        `PANEL_META["${m.id}"].title should match authoritative title "${expectedTitle}"`,
      );
      assert.equal(
        meta.description,
        m.description,
        `PANEL_META["${m.id}"].description is out of sync with ${file}`,
      );
    }
  }
  assert.ok(checkedManifests >= 25, `Expected at least 25 manifests, got ${checkedManifests}`);

  for (const entry of panelRegistry) {
    const meta = PANEL_META[entry.id];
    assert.ok(meta, `PANEL_META is missing panelRegistry id "${entry.id}"`);
    assert.ok(
      PANEL_META[entry.component],
      `PANEL_META is missing panelRegistry component "${entry.component}"`,
    );
    assert.equal(meta.title, entry.title ?? entry.id);
  }
});

test("PANEL_META covers every component key in App.tsx", () => {
  const keys = extractAppComponentsKeys(path.join(SRC_ROOT, "App.tsx"));
  assert.ok(keys.length > 20, `Expected App.tsx components map keys, got ${keys.length}`);
  for (const key of keys) {
    assert.ok(PANEL_META[key], `PANEL_META is missing App.tsx component key "${key}"`);
  }
});

test("resolvePanelMetaKey resolves exact and cloned ids across every PANEL_META key", () => {
  assert.equal(resolvePanelMetaKey("text-viewer"), "text-viewer");
  assert.equal(resolvePanelMetaKey("text-viewer-0ary"), "text-viewer");
  assert.equal(resolvePanelMetaKey("json-graph3d-inspect-x3f9"), "json-graph3d-inspect");
  assert.equal(resolvePanelMetaKey("json-graph3d-x3f9"), "json-graph3d");
  assert.equal(resolvePanelMetaKey("json-graph-x3f9"), "json-graph");
  assert.equal(resolvePanelMetaKey("does-not-exist-0ary"), undefined);

  for (const key of Object.keys(PANEL_META)) {
    assert.equal(resolvePanelMetaKey(key), key);
    assert.equal(resolvePanelMetaKey(`${key}-0ary`), key);
  }
});

test("src/panel-meta.ts has zero import statements so lazy loading stays intact", () => {
  const source = fs.readFileSync(path.join(SRC_ROOT, "panel-meta.ts"), "utf8");
  assert.equal(
    /^\s*import\s+/m.test(source),
    false,
    "src/panel-meta.ts must remain dependency-free",
  );
});
