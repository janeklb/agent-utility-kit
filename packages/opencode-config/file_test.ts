import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "node:path";
import { openConfig } from "./file.ts";

const source = '{\n  // personal\n  "model": "x",\n}\n';
const updated = '{\n  // personal\n  "model": "y",\n}\n';

async function withConfig(
  test: (path: string, directory: string) => Promise<void>,
) {
  const directory = await Deno.makeTempDir({ prefix: "opencode-config-test-" });
  const path = join(directory, "config with spaces.jsonc");
  try {
    await Deno.writeTextFile(path, source, { mode: 0o640 });
    await test(path, directory);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
}

async function names(directory: string) {
  return (await Array.fromAsync(Deno.readDir(directory)))
    .map((entry) => entry.name).sort();
}

Deno.test("config updates stage privately, preserve mode and back up exact bytes", () =>
  withConfig(async (path, directory) => {
    const config = await openConfig(path);
    assertEquals(config.source, source);
    let reviews = 0;
    const result = await config.update(updated, async (files) => {
      reviews++;
      assertEquals(files.path, path);
      assertEquals(await Deno.readTextFile(path), source);
      assertEquals(await Deno.readTextFile(files.candidate), updated);
      assertEquals((await Deno.stat(files.candidate)).mode! & 0o777, 0o600);
      assertEquals(
        (await Deno.stat(join(files.candidate, ".."))).mode! & 0o777,
        0o700,
      );
      return true;
    });
    assertEquals(reviews, 1);
    assertEquals(result.applied, true);
    assert(result.backup);
    assertEquals(
      await Deno.readFile(result.backup),
      new TextEncoder().encode(source),
    );
    assertEquals((await Deno.stat(result.backup)).mode! & 0o777, 0o600);
    assertEquals((await Deno.stat(path)).mode! & 0o777, 0o640);
    assertEquals(await Deno.readTextFile(path), updated);
    assertEquals((await names(directory)).length, 2);
  }));

Deno.test("unchanged, declined and failed reviews leave no staged files or backups", () =>
  withConfig(async (path, directory) => {
    const config = await openConfig(path);
    const before = await names(directory);
    assertEquals(
      await config.update(source, () => {
        throw new Error("Unexpected review");
      }),
      { applied: false },
    );
    assertEquals(await config.update(updated, () => false), { applied: false });
    await assertRejects(
      () =>
        config.update(updated, () => {
          throw new Error("Review failed");
        }),
      Error,
      "Review failed",
    );
    assertEquals(await Deno.readTextFile(path), source);
    assertEquals(await names(directory), before);
  }));

Deno.test("missing configs require explicit initial content and are created privately", () =>
  withConfig(async (_path, directory) => {
    const path = join(directory, "new/opencode.jsonc");
    await assertRejects(() => openConfig(path), Error, "does not exist");
    const config = await openConfig(path, source);
    assertEquals(config.source, source);
    await assertRejects(
      () => Deno.stat(join(directory, "new")),
      Deno.errors.NotFound,
    );
    assertEquals(await config.update(updated), {
      applied: true,
      backup: undefined,
    });
    assertEquals(await Deno.readTextFile(path), updated);
    assertEquals((await Deno.stat(path)).mode! & 0o777, 0o600);
    assertEquals(await names(join(directory, "new")), ["opencode.jsonc"]);
  }));

Deno.test("config reads refuse links, directories and invalid UTF-8 even with initial content", () =>
  withConfig(async (path, directory) => {
    const other = join(directory, "other.jsonc");
    await Deno.symlink(path, other);
    await assertRejects(() => openConfig(other, "{}"), Error, "regular file");
    await Deno.remove(other);
    await Deno.link(path, other);
    await assertRejects(() => openConfig(path, "{}"), Error, "regular file");
    await Deno.remove(other);
    await assertRejects(
      () => openConfig(directory, "{}"),
      Error,
      "regular file",
    );
    await Deno.writeFile(path, new Uint8Array([0xff]));
    await assertRejects(() => openConfig(path, "{}"), Error, "UTF-8");
    assertEquals(await Deno.readFile(path), new Uint8Array([0xff]));
  }));

Deno.test("updates refuse source content, mode, identity and link changes and deletion", async () => {
  for (
    const change of [
      "content",
      "mode",
      "identity",
      "symlink",
      "hardlink",
      "delete",
    ]
  ) {
    await withConfig(async (path, directory) => {
      const config = await openConfig(path);
      const other = join(directory, "other.jsonc");
      await Deno.writeTextFile(other, source);
      await assertRejects(
        () =>
          config.update(updated, async () => {
            if (change === "content") await Deno.writeTextFile(path, "{}");
            if (change === "mode") await Deno.chmod(path, 0o600);
            if (change === "identity") await Deno.rename(other, path);
            if (["symlink", "hardlink", "delete"].includes(change)) {
              await Deno.remove(path);
              if (change === "symlink") await Deno.symlink(other, path);
              if (change === "hardlink") await Deno.link(other, path);
            }
            return true;
          }),
        Error,
        "Config changed",
      );
      assert(
        !(await names(directory)).some((name) =>
          name.startsWith(".opencode-config-") || name.includes(".backup-")
        ),
      );
      if (change === "content") {
        assertEquals(await Deno.readTextFile(path), "{}");
      }
      if (change === "delete") {
        await assertRejects(() => Deno.stat(path), Deno.errors.NotFound);
      }
    });
  }
});

Deno.test("updates refuse source changes made before staging", () =>
  withConfig(async (path, directory) => {
    const config = await openConfig(path);
    await Deno.writeTextFile(path, "{}");
    await assertRejects(() => config.update(updated), Error, "Config changed");
    assertEquals(await names(directory), ["config with spaces.jsonc"]);
    assertEquals(await Deno.readTextFile(path), "{}");
  }));

Deno.test("updates refuse changed or linked candidates and clean staging", async () => {
  for (const change of ["content", "symlink", "hardlink"]) {
    await withConfig(async (path, directory) => {
      const config = await openConfig(path);
      const other = join(directory, "other.jsonc");
      await Deno.writeTextFile(other, updated);
      const before = await names(directory);
      await assertRejects(
        () =>
          config.update(updated, async ({ candidate }) => {
            if (change === "content") await Deno.writeTextFile(candidate, "{}");
            else {
              await Deno.remove(candidate);
              if (change === "symlink") await Deno.symlink(other, candidate);
              else await Deno.link(other, candidate);
            }
            return true;
          }),
        Error,
        "Candidate changed",
      );
      assertEquals(await Deno.readTextFile(path), source);
      assertEquals(await names(directory), before);
    });
  }
});

Deno.test("creating a config refuses a file that appeared after the snapshot", () =>
  withConfig(async (_path, directory) => {
    const path = join(directory, "new.jsonc");
    const config = await openConfig(path, "{}");
    await assertRejects(
      () =>
        config.update(updated, async () => {
          await Deno.writeTextFile(path, source);
          return true;
        }),
      Error,
      "Config changed",
    );
    assertEquals(await Deno.readTextFile(path), source);
    assertEquals((await names(directory)).length, 2);
  }));
