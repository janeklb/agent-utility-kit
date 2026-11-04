import { strict as assert } from "node:assert";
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
    assert.equal(help.code, 0, text(help.stderr));
    assert.match(text(help.stdout), /Usage: safe-find/);
    const found = await run(".", "-name", "*.ts", "-print0");
    assert.equal(found.code, 0, text(found.stderr));
    assert.equal(text(found.stdout), "./file with spaces.ts\0");
    const literal = await run(".", "-name", "-exec");
    assert.equal(literal.code, 0, text(literal.stderr));
    assert.equal(text(literal.stdout), "./-exec\n");
    const rejected = await run(".", "-exec", "/usr/bin/touch", "marker", ";");
    assert.equal(rejected.code, 64, text(rejected.stderr));
    assert.match(text(rejected.stderr), /Unsupported argument/);
    await assert.rejects(
      () => Deno.stat(join(scratch, "marker")),
      Deno.errors.NotFound,
    );
    const missing = await run("./nonexistent");
    assert.equal(missing.code, 1);
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
});
