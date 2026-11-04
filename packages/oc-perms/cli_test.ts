import { strict as assert } from "node:assert";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "jsonc-parser";

const pattern = "gh run view *";
const original = '{\n  "permissions": [], // keep\n}\n';

Deno.test("launcher works outside workspace: help, default config, diff, dry-run and apply", async () => {
  const scratch = await Deno.makeTempDir({ prefix: "oc-perms-test-" });
  try {
    const directory = join(scratch, "opencode");
    await Deno.mkdir(directory);
    const config = join(directory, "opencode.jsonc");
    await writeFile(config, original);
    const launcher = fileURLToPath(new URL("./oc-perms", import.meta.url));
    const run = (...args: string[]) =>
      new Deno.Command("/bin/sh", {
        args: [launcher, ...args],
        cwd: scratch,
        env: {
          PATH: `${dirname(Deno.execPath())}:/usr/bin:/bin`,
          XDG_CONFIG_HOME: scratch,
        },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const help = await run("--help");
    assert.equal(help.code, 0, text(help.stderr));
    assert.match(text(help.stdout), /Usage: oc-perms/);
    const preview = await run("--dry-run", "allow", pattern);
    assert.equal(preview.code, 0, text(preview.stderr));
    assert.match(text(preview.stdout), /\+.*"effect": "allow"/);
    assert.equal(await readFile(config, "utf8"), original);
    const applied = await run("--yes", "allow", pattern);
    assert.equal(applied.code, 0, text(applied.stderr));
    assert.deepEqual(parse(await readFile(config, "utf8")).permissions, [{
      action: "shell",
      resource: pattern,
      effect: "allow",
    }]);
    const invalid = await run("block", pattern);
    assert.equal(invalid.code, 1);
    assert.match(text(invalid.stderr), /Effect must be/);
    for (const answer of ["n", "y"]) {
      await writeFile(config, original);
      const beforeConfirmation = (await readdir(directory)).sort();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        // macOS script(1) supplies the terminal required by interactive mode.
        const child = new Deno.Command("/bin/sh", {
          args: [
            "-c",
            'exec /usr/bin/script -q /dev/null "$@"',
            "confirmation-test",
            launcher,
            "--config",
            config,
            "allow",
            pattern,
          ],
          cwd: scratch,
          env: { PATH: `${dirname(Deno.execPath())}:/usr/bin:/bin` },
          stdin: "piped",
          stdout: "piped",
          stderr: "piped",
          signal: controller.signal,
        }).spawn();
        const writer = child.stdin.getWriter();
        const stderr = new Response(child.stderr).text();
        let output = "";
        let answered = false;
        try {
          for await (const chunk of child.stdout) {
            output += text(chunk);
            if (!answered && output.includes("Apply this global permission")) {
              await writer.write(new TextEncoder().encode(`${answer}\n`));
              answered = true;
            }
          }
        } finally {
          await writer.close();
          writer.releaseLock();
        }
        const status = await child.status;
        assert.equal(status.code, 0, output + await stderr);
        assert(answered, output);
        const afterConfirmation = (await readdir(directory)).sort();
        assert(
          !afterConfirmation.some((name) => name.startsWith(".oc-perms-")),
        );
        if (answer === "n") {
          assert.match(output, /Cancelled/);
          assert.equal(await readFile(config, "utf8"), original);
          assert.deepEqual(afterConfirmation, beforeConfirmation);
        } else {
          assert.match(output, /Updated/);
          assert.equal(
            parse(await readFile(config, "utf8")).permissions[0].effect,
            "allow",
          );
        }
      } finally {
        clearTimeout(timeout);
      }
    }
    await writeFile(config, original);
    for (const effect of ["deny", "allow", "deny"]) {
      const result = await run("--yes", effect, pattern);
      assert.equal(result.code, 0, text(result.stderr));
      assert.match(text(result.stdout), /Updated/);
    }
    const restored = await readFile(config, "utf8");
    assert.deepEqual(
      parse(restored).permissions.map(
        (rule: { effect: string }) => rule.effect,
      ),
      ["deny", "allow", "deny"],
    );
    const repeated = await run("--yes", "deny", pattern);
    assert.equal(repeated.code, 0, text(repeated.stderr));
    assert.match(text(repeated.stdout), /no changes made/);
    assert.equal(await readFile(config, "utf8"), restored);
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
});
