import { assert, assertEquals, assertMatch } from "@std/assert";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "jsonc-parser";
import { withInstaller } from "../../installer/test_helpers.ts";

const pattern = "gh run view *";
const original = '{\n  "permissions": [], // keep\n}\n';

Deno.test("installed oc-perms: help, default config, diff, dry-run and apply", () =>
  withInstaller(async ({ home, bin, checkout, install }) => {
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    await Deno.remove(checkout, { recursive: true });
    const scratch = join(home, "project");
    await Deno.mkdir(scratch);
    const directory = join(scratch, "opencode");
    await Deno.mkdir(directory);
    const config = join(directory, "opencode.jsonc");
    await writeFile(config, original);
    const launcher = join(bin, "oc-perms");
    const run = (...args: string[]) =>
      new Deno.Command("/bin/sh", {
        args: [launcher, ...args],
        cwd: scratch,
        clearEnv: true,
        env: {
          HOME: home,
          PATH: "/usr/bin:/bin",
          XDG_CONFIG_HOME: scratch,
        },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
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
          clearEnv: true,
          env: { HOME: home, PATH: "/usr/bin:/bin" },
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
    const rule = { action: "shell", resource: pattern, effect: "allow" };
    const earlierDuplicate = JSON.stringify({
      permissions: [rule, { action: "read", resource: "*", effect: "deny" }],
    });
    await writeFile(config, earlierDuplicate);
    const beforeDuplicate = (await readdir(directory)).sort();
    const skipped = await run("allow", pattern);
    assertEquals(skipped.code, 0, text(skipped.stderr));
    assertMatch(text(skipped.stdout), /identical rule already exists/);
    assertMatch(text(skipped.stdout), /no changes made/);
    assertEquals(await readFile(config, "utf8"), earlierDuplicate);
    assertEquals((await readdir(directory)).sort(), beforeDuplicate);
    const overridden = JSON.stringify({
      permissions: [rule, { action: "shell", resource: "*", effect: "deny" }],
    });
    await writeFile(config, overridden);
    const overridePreview = await run("--dry-run", "allow", pattern);
    assertEquals(overridePreview.code, 0, text(overridePreview.stderr));
    assertMatch(
      text(overridePreview.stderr),
      /Identical rule already exists.*later rules may override it/,
    );
    assertMatch(text(overridePreview.stdout), /\+.*"effect": "allow"/);
    assertEquals(await readFile(config, "utf8"), overridden);
  }));
