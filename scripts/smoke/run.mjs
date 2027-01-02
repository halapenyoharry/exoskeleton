import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = process.env.PORT ?? process.argv[2] ?? "3807";

const scripts = [
  "smoke-bundles-editor-phone.mjs",
  "smoke-tab-context-menu.mjs",
  "smoke-tab-hover.mjs",
  "smoke-controls-panels.mjs",
  "smoke-procedural-webview.mjs",
  "smoke-rmix-bae.mjs",
  "smoke-wheelz-rmix.mjs",
  "smoke-synth.mjs",
  "smoke-instrument.mjs",
  "smoke-expressive-player.mjs",
  "smoke-clip-sequencer.mjs",
  "smoke-sound-suite.mjs",
  "smoke-pipeline-graph.mjs",
  "smoke-settings-preferences.mjs",
  "smoke-shell.mjs",
  "smoke-import-workspace.mjs",
  "smoke-share-links.mjs",
];

function runOne(script) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(here, script), port], {
      stdio: "inherit",
      env: { ...process.env, PORT: port },
    });
    child.on("close", (code, signal) => {
      resolve(signal ? 1 : (code ?? 1));
    });
    child.on("error", (err) => {
      console.error(`Failed to launch ${script}:`, err);
      resolve(1);
    });
  });
}

for (const script of scripts) {
  console.log(`\n=== Running ${script} (port ${port}) ===`);
  const code = await runOne(script);
  if (code !== 0) {
    console.error(`Smoke script failed: ${script} (exit ${code})`);
    process.exit(code);
  }
}
console.log(`\nALL_SMOKE_SUITES_PASSED: true (port ${port})`);
