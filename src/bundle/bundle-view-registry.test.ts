import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { panelRegistry } from "../persistence/default-layout.ts";
import { createBundleDrawerDriver } from "./drawer-driver.ts";

const SRC_PANELS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../panels");

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test("panelRegistry bundleView flags match every panel calling useBundleView", () => {
  const callers = new Set<string>();
  for (const file of listSourceFiles(SRC_PANELS)) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/useBundleView\([^;]*?component:\s*"([^"]+)"/g)) {
      callers.add(match[1]);
    }
  }

  const flagged = new Set(
    panelRegistry.filter((entry) => entry.bundleView === true).map((entry) => entry.id),
  );

  assert.ok(callers.size > 0, "Expected to find at least one useBundleView caller in src/panels");
  assert.deepStrictEqual(
    [...flagged].sort(),
    [...callers].sort(),
    "panelRegistry entries with bundleView: true must match panels calling useBundleView",
  );
});

test("bundle drawer viewComponents reflects bundleView entries including json-containment", () => {
  const driver = createBundleDrawerDriver(() => null);
  const views = driver.viewComponents();
  assert.ok(views.some((v) => v.id === "json-containment"));
  assert.ok(views.some((v) => v.id === "pipeline-graph"));
  assert.ok(!views.some((v) => v.id === "bundle-drawer"));
});
