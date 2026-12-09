import { join } from "node:path";
import { assert } from "@std/assert";

export const skillMarker = ".agent-utility-kit-managed";
export const skillMarkerText = "agent-utility-kit skill: run-secure-js\n";

export async function lstatIfExists(path: string) {
  try {
    return await Deno.lstat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
}

export async function checkSkillDestination(path: string) {
  const existing = await lstatIfExists(path);
  if (!existing) return false;
  assert(
    existing.isDirectory && !existing.isSymlink,
    `Refusing unrelated skill path: ${path}`,
  );
  const marker = join(path, skillMarker);
  const info = await lstatIfExists(marker);
  assert(
    info?.isFile && !info.isSymlink &&
      await Deno.readTextFile(marker) === skillMarkerText,
    `Refusing to overwrite unrelated skill: ${path}`,
  );
  return true;
}

export async function copySkillFiles(from: string, to: string) {
  const info = await Deno.lstat(from);
  assert(
    info.isDirectory && !info.isSymlink,
    `Cannot install non-directory skill source: ${from}`,
  );
  await Deno.mkdir(to, { recursive: true, mode: 0o700 });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const destination = join(to, entry.name);
    if (entry.isDirectory) {
      await copySkillFiles(source, destination);
    } else {
      assert(
        entry.isFile,
        `Cannot install non-regular skill source: ${source}`,
      );
      await Deno.copyFile(source, destination);
    }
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
