// Saving. The recipe goes through the app's own file-io as text; the picture
// is a browser download, since file-io saves text only.
import { fileNameFor, openTextFiles, saveTextFile } from "../../utils/file-io.ts";
import { fromHypergraph, type Recipe, toHypergraph } from "./recipe.ts";

const JSON_FILES = [{ name: "JSON", extensions: ["json"] }];

export function recipeText(recipe: Recipe): string {
  return JSON.stringify(toHypergraph(recipe), null, 2);
}

export function recipeName(recipe: Recipe): string {
  const top = recipe.layers[recipe.layers.length - 1]?.pattern ?? "bare";
  return `procedural-image-${recipe.surface}-${top}`;
}

export async function saveRecipe(recipe: Recipe): Promise<boolean> {
  const name = fileNameFor(recipeName(recipe), "json");
  return (await saveTextFile(recipeText(recipe), name, JSON_FILES)) !== null;
}

/** Ask for a recipe file and read it. Null when the person picked nothing. */
export async function openRecipe(): Promise<Recipe | null> {
  const [file] = await openTextFiles(JSON_FILES);
  if (!file) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.text);
  } catch {
    throw new Error(`${file.name} is not valid JSON.`);
  }
  return fromHypergraph(parsed);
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
