import { assertEquals, assertMatch, assertRejects } from "@std/assert";
import { join } from "node:path";
import { withInstaller } from "../../installer/test_helpers.ts";

Deno.test("installed safe-find: help, literal paths, real find, rejection and exit status", () =>
  withInstaller(async ({ home, bin, checkout, install }) => {
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    await Deno.remove(checkout, { recursive: true });
    const scratch = join(home, "project");
    await Deno.mkdir(scratch);
    const launcher = join(bin, "safe-find");
    await Deno.writeTextFile(join(scratch, "file with spaces.ts"), "");
    await Deno.writeTextFile(join(scratch, "-exec"), "");
    const run = (...args: string[]) =>
      new Deno.Command("/bin/sh", {
        args: [launcher, ...args],
        cwd: scratch,
        clearEnv: true,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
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
  }));
