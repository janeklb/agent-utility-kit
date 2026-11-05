import { join } from "node:path";

export async function lstatIfExists(path: string) {
  try {
    return await Deno.lstat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
}

export async function copyTree(from: string, to: string, excludeTests = false) {
  await Deno.mkdir(to, { recursive: true, mode: 0o700 });
  for await (const entry of Deno.readDir(from)) {
    if (excludeTests && entry.name.endsWith("_test.ts")) continue;
    if (entry.isDirectory) {
      await copyTree(
        join(from, entry.name),
        join(to, entry.name),
        excludeTests,
      );
    } else if (entry.isFile) {
      await Deno.copyFile(join(from, entry.name), join(to, entry.name));
    } else {
      throw new Error(
        `Cannot install non-regular source: ${join(from, entry.name)}`,
      );
    }
  }
}
