// Saving what a generator hands over. Text goes through the app's own
// file-io; a PNG is a browser download, since file-io saves text only.
import { fileNameFor, saveTextFile } from "../../utils/file-io.ts";
import type { DialValue, GeneratorExport } from "./generator.ts";

/** The settings that reproduce a picture: which generator and every dial. */
export function recipeText(generatorId: string, values: Record<string, DialValue>): string {
  return JSON.stringify({ generator: generatorId, values }, null, 2);
}

export function exportName(generatorId: string, values: Record<string, DialValue>): string {
  return typeof values.seed === "number" ? `${generatorId}-${values.seed}` : generatorId;
}

export async function saveExport(base: string, item: GeneratorExport): Promise<void> {
  const name = fileNameFor(`${base}-${item.label}`, item.ext);
  await saveTextFile(item.text, name, [{ name: item.ext.toUpperCase(), extensions: [item.ext] }]);
}

export function savePng(base: string, dataUrl: string): void {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = fileNameFor(base, "png");
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
