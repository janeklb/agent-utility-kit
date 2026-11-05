import { assertEquals, assertMatch, assertRejects } from "@std/assert";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

Deno.test("launcher via symlink: help, literal paths, real find, rejection and exit status", async () => {
  const scratch = await Deno.makeTempDir({ prefix: "safe-find-test-" });
  try {
    const launcher = join(scratch, "safe-find");
    await Deno.symlink(
      fileURLToPath(new URL("./safe-find", import.meta.url)),
      launcher,
    );
    await Deno.writeTextFile(join(scratch, "file with spaces.ts"), "");
    await Deno.writeTextFile(join(scratch, "-exec"), "");
    const run = (...args: string[]) =>
      new Deno.Command("/bin/sh", {
        args: [launcher, ...args],
        cwd: scratch,
        env: { PATH: `${dirname(Deno.execPath())}:/usr/bin:/bin` },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const help = await run("--help");
    assertEquals(help.code, 0, text(help.stderr));
    assertMatch(text(help.stdout), /Usage: safe-find/);
    const found = await run(".", "-name", "*.ts", "-print0");
    assertEquals(found.code, 0, text(found.stderr));
    assertEquals(text(found.stdout), "./file with spaces.ts\0");
    const literal = await run(".", "-name", "-exec");
    assertEquals(literal.code, 0, text(literal.stderr));
    assertEquals(text(literal.stdout), "./-exec\n");
    const rejected = await run(".", "-exec", "/usr/bin/touch", "marker", ";");
    assertEquals(rejected.code, 64, text(rejected.stderr));
    assertMatch(text(rejected.stderr), /Unsupported argument/);
    await assertRejects(
      () => Deno.stat(join(scratch, "marker")),
      Deno.errors.NotFound,
    );
    const missing = await run("./nonexistent");
    assertEquals(missing.code, 1);
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
});
