import {
  assert,
  assertEquals,
  assertMatch,
  assertNotMatch,
  assertRejects,
} from "@std/assert";
import { join } from "node:path";
import { withInstaller } from "./test_helpers.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

Deno.test("installation preserves legacy commands and settings, works offline and refreshes runtime", () =>
  withInstaller(async ({ home, bin, data, policy, checkout, install }) => {
    const oldBin = join(home, "bin");
    await Deno.mkdir(oldBin);
    await Deno.symlink(
      join(checkout, "packages/safe-find/safe-find"),
      join(oldBin, "safe-find"),
    );
    const scripts = join(home, ".config/opencode/scripts");
    await Deno.mkdir(scripts, { recursive: true });
    const legacyLauncher = `#!/bin/bash -p\nexec ${
      join(checkout, "packages/run-secure-js/run-secure-js")
    } "$@"\n`;
    await Deno.writeTextFile(
      join(scripts, "run-secure-js"),
      legacyLauncher,
      { mode: 0o755 },
    );
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    assertEquals((await Deno.lstat(join(bin, "oc-perms"))).isSymlink, false);
    assertEquals(
      (await Deno.lstat(join(oldBin, "safe-find"))).isSymlink,
      true,
    );
    assertEquals(
      await Deno.readLink(join(oldBin, "safe-find")),
      join(checkout, "packages/safe-find/safe-find"),
    );
    assertEquals(
      await Deno.readTextFile(join(scripts, "run-secure-js")),
      legacyLauncher,
    );
    assertEquals((await Deno.stat(policy)).mode! & 0o777, 0o600);
    const initialPolicy = await Deno.readTextFile(policy);
    assert(
      initialPolicy.split("\n").includes(
        `  '${await Deno.realPath(checkout)}'`,
      ),
    );
    const preserved = initialPolicy + "# keep this customization\n";
    await Deno.writeTextFile(policy, preserved);

    const relocated = join(home, "relocated deno");
    await Deno.copyFile(Deno.execPath(), relocated);
    await Deno.chmod(relocated, 0o755);
    const updated = await install([], relocated);
    assertEquals(updated.code, 0, text(updated.stderr));
    assertEquals(await Deno.readTextFile(policy), preserved);
    assertEquals(
      JSON.parse(await Deno.readTextFile(join(data, "installation.json"))).deno,
      await Deno.realPath(relocated),
    );
    const explicitRoots = await install([
      "--allow-run-secure-js-root",
      checkout,
    ]);
    assertEquals(explicitRoots.code, 1);
    assertMatch(text(explicitRoots.stderr), /Policy already exists/);
    assertEquals(await Deno.readTextFile(policy), preserved);

    const commandBefore = await Deno.readTextFile(join(bin, "oc-perms"));
    const stateBefore = await Deno.readTextFile(
      join(data, "installation.json"),
    );
    await Deno.writeTextFile(
      join(checkout, "packages/oc-perms/cli.ts"),
      "invalid TypeScript source!",
    );
    const failedUpdate = await install();
    assertEquals(failedUpdate.code, 1);
    assertMatch(text(failedUpdate.stderr), /Could not prepare dependencies/);
    assertEquals(await Deno.readTextFile(join(bin, "oc-perms")), commandBefore);
    assertEquals(
      await Deno.readTextFile(join(data, "installation.json")),
      stateBefore,
    );
    assertEquals(await Deno.readTextFile(policy), preserved);

    const project = join(home, "project");
    await Deno.mkdir(project);
    await Deno.writeTextFile(
      join(project, "deno.json"),
      "invalid caller config",
    );
    const config = join(project, "config.jsonc");
    await Deno.writeTextFile(config, '{"permissions":[]}\n');
    await Deno.remove(checkout, { recursive: true });
    const run = (command: string, args: string[]) =>
      new Deno.Command("/bin/sh", {
        args: ["-c", 'exec "$@"', "installed-test", command, ...args],
        cwd: project,
        clearEnv: true,
        // A dead proxy makes an accidental download fail; Deno is absent from PATH.
        env: {
          HOME: home,
          PATH: "/usr/bin:/bin",
          HTTP_PROXY: "http://127.0.0.1:1",
          HTTPS_PROXY: "http://127.0.0.1:1",
          DENO_DIR: "/nonexistent",
        },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
    const permissions = await run(join(bin, "oc-perms"), [
      "--yes",
      "--config",
      config,
      "allow",
      "test *",
    ]);
    assertEquals(permissions.code, 0, text(permissions.stderr));
    assertEquals(
      JSON.parse(await Deno.readTextFile(config)).permissions[0].resource,
      "test *",
    );
    const found = await run(join(bin, "safe-find"), [
      ".",
      "-name",
      "config.jsonc",
    ]);
    assertEquals(found.code, 0, text(found.stderr));
    assertEquals(text(found.stdout), "./config.jsonc\n");
    const runner = await run(join(bin, "run-secure-js"), ["unexpected"]);
    assertEquals(runner.code, 64, text(runner.stderr));
    assertMatch(text(runner.stderr), /Usage:/);

    await Deno.remove(relocated);
    const missing = await run(join(bin, "safe-find"), ["--help"]);
    assertEquals(missing.code, 77);
    assertMatch(
      text(missing.stderr),
      /runtime is missing; rerun mise exec -- deno task install/,
    );
  }));

Deno.test("installed oc-perms finds its default config using homedir", () =>
  withInstaller(async ({ home, bin, install }) => {
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    const directory = join(home, ".config/opencode");
    await Deno.mkdir(directory, { recursive: true });
    const config = join(directory, "opencode.jsonc");
    const original = '{"permissions":[]}\n';
    await Deno.writeTextFile(config, original);

    const result = await new Deno.Command("/bin/sh", {
      args: [join(bin, "oc-perms"), "--dry-run", "allow", "test *"],
      cwd: home,
      clearEnv: true,
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(result.code, 0, text(result.stderr));
    assertMatch(text(result.stdout), /\+.*"effect": "allow"/);
    assertEquals(await Deno.readTextFile(config), original);
  }));

Deno.test("reinstallation rebuilds dependencies without copying the old cache", () =>
  withInstaller(async ({ data, install }) => {
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    const directory = join(data, "cache/node_compat_bin");
    await Deno.mkdir(directory, { recursive: true });
    await Deno.symlink(Deno.execPath(), join(directory, "node"));
    const unrelated = join(data, "cache/unrelated.txt");
    await Deno.writeTextFile(unrelated, "old runtime cache artifact\n");

    const updated = await install();
    assertEquals(updated.code, 0, text(updated.stderr));
    await assertRejects(() => Deno.lstat(unrelated), Deno.errors.NotFound);
  }));

Deno.test("installer reports guard failures without assertion internals", () =>
  withInstaller(async ({ data, install }) => {
    for (
      const args of [
        ["--unexpected"],
        ["--allow-run-secure-js-root"],
        ["--allow-run-secure-js-root", "--unexpected"],
      ]
    ) {
      const result = await install(args);
      assertEquals(result.code, 1);
      assertMatch(
        text(result.stderr),
        /ai-toolkit install: Usage: deno task install/,
      );
      assertNotMatch(text(result.stderr), /AssertionError/);
    }
    await assertRejects(() => Deno.stat(data), Deno.errors.NotFound);
  }));

Deno.test("installer refuses unrelated command and installation paths", () =>
  withInstaller(async ({ bin, data, install }) => {
    await Deno.mkdir(bin, { recursive: true });
    const command = join(bin, "safe-find");
    await Deno.writeTextFile(command, "user command\n");
    const conflict = await install();
    assertEquals(conflict.code, 1);
    assertMatch(
      text(conflict.stderr),
      /Refusing to overwrite existing command/,
    );
    assertEquals(await Deno.readTextFile(command), "user command\n");
    await Deno.remove(command);
    await Deno.mkdir(data, { recursive: true });
    await Deno.writeTextFile(join(data, "unrelated"), "keep");
    const directory = await install();
    assertEquals(directory.code, 1);
    assertMatch(text(directory.stderr), /Refusing unrelated installation/);
    assertEquals(await Deno.readTextFile(join(data, "unrelated")), "keep");
    await assertRejects(
      () => Deno.stat(join(bin, "oc-perms")),
      Deno.errors.NotFound,
    );
  }));
