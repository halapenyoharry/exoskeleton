import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { editorPanes } from "../../chrome/panes/editor.panes.ts";
import {
  DEFAULT_EDITOR_FONT,
  EDITOR_FONT_STORAGE_KEY,
  EDITOR_FONTS,
  editorFontFrom,
  type FontStorageLike,
  initialEditorFont,
  readStoredEditorFont,
  writeStoredEditorFont,
} from "./font-choice.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

test("editor components and styles carry zero hardcoded hex or rgb colors outside editor-tokens.css", () => {
  const auditedFiles = [
    "src/panels/EditorPanel.tsx",
    "src/panels/EditorPanel.css",
    "src/panels/editor/editor-theme.ts",
    "src/panels/editor/editor-state.ts",
    "src/panels/editor/markdown-surface.ts",
  ];

  for (const rel of auditedFiles) {
    const code = stripComments(readRepoFile(rel));
    const hexMatches = code.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    assert.deepStrictEqual(
      hexMatches,
      [],
      `${rel} must not contain hardcoded hex colors (found: ${hexMatches.join(", ")})`,
    );
    const rgbMatches = code.match(/\b(?:rgb|rgba|hsl|hsla)\s*\(/g) ?? [];
    assert.deepStrictEqual(
      rgbMatches,
      [],
      `${rel} must not contain hardcoded rgb/hsl colors (found: ${rgbMatches.join(", ")})`,
    );
  }
});

test("editor styles and CodeMirror theme carry zero one-off pixel sizes", () => {
  for (const rel of ["src/panels/EditorPanel.css", "src/panels/editor/editor-theme.ts"]) {
    const code = stripComments(readRepoFile(rel));
    const pxMatches = code.match(/\b\d+(?:\.\d+)?px\b/g) ?? [];
    assert.deepStrictEqual(
      pxMatches,
      [],
      `${rel} must read sizes from editor-tokens.css instead of raw px values (found: ${pxMatches.join(", ")})`,
    );
  }
});

test("editor-tokens.css defines the complete single set of named values alongside app theme tokens", () => {
  const appTheme = readRepoFile("src/theme.css");
  for (const appVar of [
    "--exo-bg",
    "--exo-text",
    "--exo-text-muted",
    "--exo-font-mono",
    "--exo-font-size",
  ]) {
    assert.ok(appTheme.includes(`${appVar}:`), `src/theme.css should declare ${appVar}`);
  }

  const tokens = readRepoFile("src/panels/editor/editor-tokens.css");
  const requiredTokens = [
    "--ed-font-sans",
    "--ed-font-serif",
    "--ed-font-dyslexic",
    "--ed-font-mono",
    "--ed-font-body",
    "--ed-font-size",
    "--ed-line-height",
    "--ed-line-length",
    "--ed-h1-size",
    "--ed-h2-size",
    "--ed-h3-size",
    "--ed-h4-size",
    "--ed-h5-size",
    "--ed-h6-size",
    "--ed-block-gap",
    "--ed-bg",
    "--ed-color-text",
    "--ed-color-heading",
    "--ed-color-markup",
    "--ed-color-link",
    "--ed-color-tag",
  ];
  for (const token of requiredTokens) {
    assert.ok(tokens.includes(`${token}:`), `editor-tokens.css should define ${token}`);
  }

  // Uses existing app theme variables where they exist.
  assert.match(tokens, /var\(\s*--exo-bg\b/);
  assert.match(tokens, /var\(\s*--exo-text\b/);
  assert.match(tokens, /var\(\s*--exo-text-muted\b/);
  assert.match(tokens, /var\(\s*--exo-font-mono\b/);
  assert.match(tokens, /var\(\s*--panel-accent\b/);

  // Switches --ed-font-body for all three font choices.
  for (const choice of ["sans", "serif", "dyslexic"] as const) {
    assert.ok(
      tokens.includes(`.exo-editor[data-ed-font="${choice}"]`),
      `editor-tokens.css should handle data-ed-font="${choice}"`,
    );
  }
});

test("OpenDyslexic fonts are bundled locally in public/fonts with zero external URLs", () => {
  const tokens = readRepoFile("src/panels/editor/editor-tokens.css");
  assert.ok(!/https?:\/\//i.test(tokens), "editor-tokens.css must never load fonts from a CDN");

  const urls = [...tokens.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.strictEqual(urls.length, 4, "expected 4 @font-face files for OpenDyslexic");
  for (const u of urls) {
    assert.ok(u.startsWith("/fonts/OpenDyslexic-"), `unexpected font url: ${u}`);
    const diskPath = path.join(repoRoot, "public", u);
    assert.ok(fs.existsSync(diskPath), `missing bundled font file: ${diskPath}`);
    assert.ok(fs.statSync(diskPath).size > 1000, `bundled font file looks empty: ${diskPath}`);
  }

  const licensePath = path.join(repoRoot, "public/fonts/OpenDyslexic-OFL.txt");
  assert.ok(fs.existsSync(licensePath), "OpenDyslexic OFL license should ship alongside the fonts");
});

function memoryStorage(initial: Record<string, string> = {}): FontStorageLike {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test("font choice defaults to sans, persists across restarts, and honors valid panel params", () => {
  const store = memoryStorage();
  assert.strictEqual(DEFAULT_EDITOR_FONT, "sans");
  assert.strictEqual(readStoredEditorFont(store), "sans");
  assert.strictEqual(initialEditorFont(undefined, store), "sans");

  writeStoredEditorFont("dyslexic", store);
  assert.strictEqual(store.getItem(EDITOR_FONT_STORAGE_KEY), "dyslexic");
  assert.strictEqual(readStoredEditorFont(store), "dyslexic");
  assert.strictEqual(initialEditorFont(undefined, store), "dyslexic");

  // A panel's own persisted param overrides global storage when valid, and falls back when stale.
  assert.strictEqual(initialEditorFont("serif", store), "serif");
  assert.strictEqual(initialEditorFont("comic-sans", store), "dyslexic");
  assert.strictEqual(editorFontFrom("bogus"), "sans");

  // Missing or throwing storage degrades cleanly without throwing.
  assert.strictEqual(readStoredEditorFont(null), "sans");
  const broken: FontStorageLike = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.doesNotThrow(() => writeStoredEditorFont("serif", broken));
  assert.strictEqual(readStoredEditorFont(broken), "sans");
});

test("editor Controls pane exposes sans, serif and OpenDyslexic font choices", () => {
  const look = editorPanes.find((p) => p.id === "look");
  assert.ok(look, "editorPanes should declare a 'look' pane");
  const fontCell = look.body?.cells.find((c) => c.param === "font");
  assert.ok(fontCell, "look pane should declare a 'font' cell");
  assert.deepStrictEqual(
    fontCell.options?.map((o) => o.value),
    EDITOR_FONTS.map((f) => f.id),
  );
  assert.ok(fontCell.options?.some((o) => o.value === "dyslexic" && o.label === "OpenDyslexic"));
});
