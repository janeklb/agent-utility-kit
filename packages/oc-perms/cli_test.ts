import { assert, assertEquals, assertMatch } from "@std/assert";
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
    assertEquals(help.code, 0, text(help.stderr));
    assertMatch(text(help.stdout), /Usage: oc-perms/);
    const preview = await run("--dry-run", "allow", pattern);
    assertEquals(preview.code, 0, text(preview.stderr));
    assertMatch(text(preview.stdout), /\+.*"effect": "allow"/);
    assertEquals(await readFile(config, "utf8"), original);
    const applied = await run("--yes", "allow", pattern);
    assertEquals(applied.code, 0, text(applied.stderr));
    assertEquals(parse(await readFile(config, "utf8")).permissions, [{
      action: "shell",
      resource: pattern,
      effect: "allow",
    }]);
    const invalid = await run("block", pattern);
    assertEquals(invalid.code, 1);
    assertMatch(text(invalid.stderr), /Effect must be/);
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
        assertEquals(status.code, 0, output + await stderr);
        assert(answered, output);
        const afterConfirmation = (await readdir(directory)).sort();
        assert(
          !afterConfirmation.some((name) => name.startsWith(".oc-perms-")),
        );
        if (answer === "n") {
          assertMatch(output, /Cancelled/);
          assertEquals(await readFile(config, "utf8"), original);
          assertEquals(afterConfirmation, beforeConfirmation);
        } else {
          assertMatch(output, /Updated/);
          assertEquals(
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
      assertEquals(result.code, 0, text(result.stderr));
      assertMatch(text(result.stdout), /Updated/);
    }
    const restored = await readFile(config, "utf8");
    assertEquals(
      parse(restored).permissions.map(
        (rule: { effect: string }) => rule.effect,
      ),
      ["deny", "allow", "deny"],
    );
    const repeated = await run("--yes", "deny", pattern);
    assertEquals(repeated.code, 0, text(repeated.stderr));
    assertMatch(text(repeated.stdout), /no changes made/);
    assertEquals(await readFile(config, "utf8"), restored);
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
});
