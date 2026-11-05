import { join } from "node:path";
import { assert } from "@std/assert";

export async function lstatIfExists(path: string) {
  try {
    return await Deno.lstat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
}

export async function copyRuntimeFiles(from: string, to: string) {
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const destination = join(to, entry.name);
    if (entry.isDirectory) {
      await copyRuntimeFiles(source, destination);
    } else if (
      (entry.name.endsWith(".ts") && !entry.name.endsWith("_test.ts")) ||
      entry.name.endsWith(".sh") ||
      ["deno.json", "deno.jsonc", "deno.lock"].includes(entry.name)
    ) {
      assert(entry.isFile, `Cannot install non-regular source: ${source}`);
      await Deno.mkdir(to, { recursive: true, mode: 0o700 });
      await Deno.copyFile(source, destination);
    }
  }
}
