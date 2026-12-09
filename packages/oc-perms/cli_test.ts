import { assert, assertEquals, assertMatch } from "@std/assert";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "jsonc-parser";
import { registerInstructions } from "../../installer/opencode.ts";
import { withInstaller } from "../../installer/test_helpers.ts";

const pattern = "gh run view *";
const original = '{\n  "permissions": [], // keep\n}\n';

Deno.test("installed oc-perms handles a fresh installer config and JSON-only configs", () =>
  withInstaller(async ({ home, bin, data, install }) => {
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    const configHome = join(home, ".config");
    const directory = join(configHome, "opencode");
    const jsonc = join(directory, "opencode.jsonc");
    const json = join(directory, "opencode.json");
    const instructions = join(data, "instructions.md");
    await registerInstructions(home, configHome, instructions, () => true);

    const run = async (...args: string[]) => {
      const result = await new Deno.Command("/bin/sh", {
        args: [join(bin, "oc-perms"), ...args],
        clearEnv: true,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
      assertEquals(result.code, 0, text(result.stderr));
      return text(result.stdout);
    };

    const fresh = await readFile(jsonc, "utf8");
    assertMatch(await run("check", "gh"), /No matching shell permissions/);
    assertMatch(await run("--yes", "cleanup"), /no changes made/);
    assertMatch(await run("--dry-run", "allow", pattern), /\+.*"permissions"/);
    assertEquals(await readFile(jsonc, "utf8"), fresh);
    assertEquals(await readdir(directory), ["opencode.jsonc"]);

    const rule = { action: "shell", resource: pattern, effect: "allow" };
    const jsonSource = '{"model":"example"}\n';
    await writeFile(json, jsonSource);
    await run("--yes", "allow", pattern);
    assertEquals(JSON.parse(await readFile(jsonc, "utf8")), {
      ...JSON.parse(fresh),
      permissions: [rule],
    });
    assertEquals(await readFile(json, "utf8"), jsonSource);
    assertMatch(
      await run("--config", json, "check", "gh"),
      /No matching shell permissions/,
    );

    await Deno.remove(jsonc);
    assertMatch(
      await run("--yes", "allow", pattern),
      /Updated .*opencode\.json/,
    );
    assertEquals(JSON.parse(await readFile(json, "utf8")), {
      model: "example",
      permissions: [rule],
    });
    assertEquals(JSON.parse(await run("check", "gh")), rule);
  }));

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
    assertMatch(text(invalid.stderr), /Command must be/);
    const confirmationRule = {
      action: "shell",
      resource: pattern,
      effect: "allow",
    };
    const duplicates = JSON.stringify({
      permissions: [confirmationRule, confirmationRule],
    });
    for (
      const [command, answer, backupAnswer] of [
        ["allow", "n"],
        ["allow", "y", ""],
        ["cleanup", "n"],
        ["cleanup", "y", "y"],
      ]
    ) {
      const initial = command === "cleanup" ? duplicates : original;
      await writeFile(config, initial);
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
            command,
            ...command === "cleanup" ? [] : [pattern],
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
        let answeredBackup = false;
        try {
          for await (const chunk of child.stdout) {
            output += text(chunk);
            if (!answered && output.includes("Apply this ")) {
              if (command === "cleanup") {
                assertMatch(
                  output,
                  /Found 1 duplicate or redundant shell rule\(s\) to remove:/,
                );
                assertMatch(
                  output,
                  /permissions\[0\] \(duplicate\):.*gh run view/,
                );
                assertMatch(output, /Covered by later permissions\[1\]:/);
                assert(
                  output.indexOf("Found 1") < output.indexOf("--- "),
                  output,
                );
                assert(
                  output.indexOf("Covered by later") <
                    output.indexOf("Apply this "),
                  output,
                );
              }
              await writer.write(new TextEncoder().encode(`${answer}\n`));
              answered = true;
            }
            if (!answeredBackup && output.includes("Create a backup? [y/N]")) {
              assert(backupAnswer !== undefined, output);
              await writer.write(new TextEncoder().encode(`${backupAnswer}\n`));
              answeredBackup = true;
            }
          }
        } finally {
          await writer.close();
          writer.releaseLock();
        }
        const status = await child.status;
        assertEquals(status.code, 0, output + await stderr);
        assert(answered, output);
        assertEquals(answeredBackup, answer === "y");
        const afterConfirmation = (await readdir(directory)).sort();
        assert(
          !afterConfirmation.some((name) => name.startsWith(".oc-perms-")),
        );
        if (answer === "n") {
          assertMatch(output, /Cancelled/);
          assertEquals(await readFile(config, "utf8"), initial);
          assertEquals(afterConfirmation, beforeConfirmation);
        } else {
          assertMatch(output, /Updated/);
          assertEquals(
            parse(await readFile(config, "utf8")).permissions,
            [confirmationRule],
          );
          if (backupAnswer === "y") {
            assertMatch(output, /Backup:/);
            const added = afterConfirmation.filter((name) =>
              !beforeConfirmation.includes(name)
            );
            assertEquals(added.length, 1);
            assertEquals(
              await readFile(join(directory, added[0]), "utf8"),
              initial,
            );
          } else {
            assertEquals(afterConfirmation, beforeConfirmation);
          }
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
    const beforeCleanup = (await readdir(directory)).sort();
    const cleanupPreview = await run("--dry-run", "cleanup");
    assertEquals(cleanupPreview.code, 0, text(cleanupPreview.stderr));
    assertMatch(
      text(cleanupPreview.stdout),
      /Found 1 duplicate or redundant shell rule\(s\) to remove:/,
    );
    assertMatch(
      text(cleanupPreview.stdout),
      /permissions\[0\] \(redundant\):.*"effect":"allow"/,
    );
    assertMatch(
      text(cleanupPreview.stdout),
      /Covered by later permissions\[1\]:.*"resource":"\*","effect":"deny"/,
    );
    assertMatch(text(cleanupPreview.stdout), /-.*"effect":"allow"/);
    assertEquals(await readFile(config, "utf8"), overridden);
    assertEquals((await readdir(directory)).sort(), beforeCleanup);
    const cleaned = await run("--yes", "cleanup");
    assertEquals(cleaned.code, 0, text(cleaned.stderr));
    assertMatch(
      text(cleaned.stdout),
      /Found 1 duplicate or redundant shell rule\(s\) to remove:/,
    );
    assertMatch(text(cleaned.stdout), /Updated/);
    assertEquals(parse(await readFile(config, "utf8")).permissions, [
      { action: "shell", resource: "*", effect: "deny" },
    ]);
    assertEquals((await readdir(directory)).sort(), beforeCleanup);
    const alreadyClean = await run("cleanup");
    assertEquals(alreadyClean.code, 0, text(alreadyClean.stderr));
    assertMatch(
      text(alreadyClean.stdout),
      /No duplicate or redundant shell rules/,
    );
    assertEquals(text(alreadyClean.stdout).includes("to remove:"), false);
    assertEquals((await readdir(directory)).sort(), beforeCleanup);
  }));
