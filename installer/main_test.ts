import { assert, assertEquals, assertMatch, assertNotMatch, assertRejects } from "@std/assert";
import { dirname, join } from "node:path";
import { renderPolicy } from "./scripts.ts";
import { withInstaller } from "./test_helpers.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

Deno.test("installation preserves settings, works offline and refreshes runtime", () =>
  withInstaller(async ({ home, bin, data, policy, checkout, install }) => {
    const skill = join(home, ".agents/skills/run-secure-js/SKILL.md");
    const originalSkill = await Deno.readTextFile(
      join(checkout, "skills/run-secure-js/SKILL.md"),
    );
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    assertMatch(text(installed.stdout), /OpenCode config unchanged/);
    await assertRejects(
      () => Deno.lstat(join(home, ".config/opencode/opencode.jsonc")),
      Deno.errors.NotFound,
    );
    assertEquals((await Deno.lstat(join(bin, "oc-perms"))).isSymlink, false);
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
    const commandBefore = await Deno.readTextFile(join(bin, "oc-perms"));
    const stateBefore = await Deno.readTextFile(
      join(data, "installation.json"),
    );
    await Deno.writeTextFile(
      join(checkout, "skills/run-secure-js/SKILL.md"),
      "skill update that must not be installed after dependency failure\n",
    );
    await Deno.writeTextFile(
      join(checkout, "packages/oc-perms/cli.ts"),
      "invalid TypeScript source!",
    );
    const failedUpdate = await install(["--allow-run-secure-js-root", home]);
    assertEquals(failedUpdate.code, 1);
    assertMatch(text(failedUpdate.stderr), /Could not prepare dependencies/);
    assertEquals(await Deno.readTextFile(join(bin, "oc-perms")), commandBefore);
    assertEquals(
      await Deno.readTextFile(join(data, "installation.json")),
      stateBefore,
    );
    assertEquals(await Deno.readTextFile(policy), preserved);
    assertEquals(await Deno.readTextFile(skill), originalSkill);

    const project = join(home, "project");
    await Deno.mkdir(project);
    await Deno.writeTextFile(
      join(project, "deno.json"),
      "invalid caller config",
    );
    const config = join(project, "config.jsonc");
    await Deno.writeTextFile(config, '{"permissions":[]}\n');
    await Deno.remove(checkout, { recursive: true });
    assertEquals(await Deno.readTextFile(skill), originalSkill);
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

Deno.test("installation filters package files, refreshes the skill and removes obsolete files", () =>
  withInstaller(async ({ home, data, checkout, install }) => {
    const sourceSkill = join(checkout, "skills/run-secure-js");
    const skill = join(home, ".agents/skills/run-secure-js");
    const originalSkill = await Deno.readTextFile(
      join(sourceSkill, "SKILL.md"),
    );
    const sourceInstructions = join(checkout, "instructions.md");
    const installedInstructions = join(data, "instructions.md");
    const originalInstructions = await Deno.readTextFile(sourceInstructions);
    for (
      const [file, contents] of Object.entries({
        "packages/oc-perms/extra.ts": "export {};\n",
        "packages/oc-perms/extra_test.ts": "not needed at runtime\n",
        "packages/oc-perms/fixtures/example.json": "{}\n",
        "packages/oc-perms/nested/helper.ts": "export {};\n",
        "packages/oc-perms/nested/helper_test.ts": "not needed at runtime\n",
        "packages/oc-perms/nested/deno.jsonc": "{}\n",
        "packages/oc-perms/nested/deno.lock": "{}\n",
        "skills/run-secure-js/references/usage.md": "reference\n",
      })
    ) {
      const path = join(checkout, file);
      await Deno.mkdir(dirname(path), { recursive: true });
      await Deno.writeTextFile(path, contents);
    }
    const assertLayout = async () => {
      for (
        const [directory, expected] of Object.entries({
          "": [
            "cache",
            "deno.json",
            "deno.lock",
            "installation.json",
            "instructions.md",
            "packages",
          ],
          packages: [
            "idea-backend",
            "oc-perms",
            "opencode-config",
            "run-secure-js",
            "safe-find",
          ],
          "packages/idea-backend": [
            "deno.json",
            "opencode.ts",
            "prepare.ts",
            "runner.sh",
          ],
          "packages/oc-perms": [
            "cli.ts",
            "deno.json",
            "edit.ts",
            "extra.ts",
            "mod.ts",
            "nested",
          ],
          "packages/oc-perms/nested": ["deno.jsonc", "deno.lock", "helper.ts"],
          "packages/opencode-config": ["deno.json", "file.ts", "jsonc.ts"],
          "packages/run-secure-js": ["deno.json", "runner.sh"],
          "packages/safe-find": ["cli.ts", "deno.json", "mod.ts"],
        })
      ) {
        const actual = [];
        for await (const entry of Deno.readDir(join(data, directory))) {
          actual.push(entry.name);
        }
        assertEquals(actual.sort(), expected, directory || "installation root");
      }
    };
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    await assertLayout();
    assertEquals(
      await Deno.readTextFile(installedInstructions),
      originalInstructions,
    );
    assertEquals((await Deno.lstat(skill)).isSymlink, false);
    assertEquals((await Deno.lstat(join(skill, "SKILL.md"))).isSymlink, false);
    assertEquals(
      await Deno.readTextFile(join(skill, "SKILL.md")),
      originalSkill,
    );
    assertEquals(
      await Deno.readTextFile(join(skill, "references/usage.md")),
      "reference\n",
    );
    assertEquals(
      await Deno.readTextFile(join(skill, ".agent-utility-kit-managed")),
      "agent-utility-kit skill: run-secure-js\n",
    );

    await Deno.writeTextFile(
      join(data, "packages/oc-perms/README.md"),
      "old docs",
    );
    await Deno.writeTextFile(join(data, "obsolete.txt"), "old payload");
    await Deno.writeTextFile(
      join(sourceSkill, "SKILL.md"),
      originalSkill + "\nUpdated.\n",
    );
    await Deno.writeTextFile(
      sourceInstructions,
      originalInstructions + "\nUpdated.\n",
    );
    await Deno.remove(join(sourceSkill, "references"), { recursive: true });
    await Deno.writeTextFile(
      join(skill, "obsolete.md"),
      "old skill artifact\n",
    );
    const updated = await install();
    assertEquals(updated.code, 0, text(updated.stderr));
    await assertLayout();
    assertEquals(
      await Deno.readTextFile(installedInstructions),
      originalInstructions + "\nUpdated.\n",
    );
    assertEquals(
      await Deno.readTextFile(join(skill, "SKILL.md")),
      originalSkill + "\nUpdated.\n",
    );
    await assertRejects(
      () => Deno.lstat(join(skill, "references")),
      Deno.errors.NotFound,
    );
    await assertRejects(
      () => Deno.lstat(join(skill, "obsolete.md")),
      Deno.errors.NotFound,
    );
  }));

Deno.test("installer rejects symlinked runtime files", () =>
  withInstaller(async ({ checkout, data, install }) => {
    const source = join(checkout, "packages/oc-perms/mod.ts");
    const target = join(checkout, "linked-mod.ts");
    await Deno.rename(source, target);
    await Deno.symlink(target, source);
    const result = await install();
    assertEquals(result.code, 1);
    assertMatch(text(result.stderr), /Cannot install non-regular source:/);
    await assertRejects(() => Deno.lstat(data), Deno.errors.NotFound);
  }));

Deno.test("explicit roots replace policy while flagless reinstalls preserve it", () =>
  withInstaller(async ({ home, policy, install }) => {
    const physicalHome = await Deno.realPath(home);
    const oldRoot = join(home, "..", "old root");
    const firstRoot = join(home, "..", "first ' root");
    const secondRoot = join(home, "..", "second root");
    for (const root of [oldRoot, firstRoot, secondRoot]) {
      await Deno.mkdir(root);
    }
    const alias = join(home, "root link");
    await Deno.symlink(firstRoot, alias);
    const initial = await install(["--allow-run-secure-js-root", oldRoot]);
    assertEquals(initial.code, 0, text(initial.stderr));
    const initialPolicy = renderPolicy(physicalHome, [
      physicalHome,
      await Deno.realPath(oldRoot),
    ]);
    assertEquals(await Deno.readTextFile(policy), initialPolicy);

    const customized = initialPolicy + "# keep this customization\n";
    await Deno.writeTextFile(policy, customized);
    const preserved = await install();
    assertEquals(preserved.code, 0, text(preserved.stderr));
    assertEquals(await Deno.readTextFile(policy), customized);

    const args = [
      "--allow-run-secure-js-root",
      alias,
      `--allow-run-secure-js-root=${secondRoot}`,
      "--allow-run-secure-js-root",
      firstRoot,
    ];
    const updated = await install(args);
    assertEquals(updated.code, 0, text(updated.stderr));
    const expected = renderPolicy(physicalHome, [
      physicalHome,
      await Deno.realPath(firstRoot),
      await Deno.realPath(secondRoot),
    ]);
    assertEquals(await Deno.readTextFile(policy), expected);
    assertEquals((await Deno.stat(policy)).mode! & 0o777, 0o600);

    const repeated = await install(args);
    assertEquals(repeated.code, 0, text(repeated.stderr));
    assertEquals(await Deno.readTextFile(policy), expected);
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
  withInstaller(async ({ data, home, install }) => {
    const help = await install(["--help"]);
    assertEquals(help.code, 0, text(help.stderr));
    assertMatch(text(help.stdout), /Usage: deno task install/);
    for (
      const args of [
        ["--unexpected"],
        ["--allow-run-secure-js-root"],
        ["--allow-run-secure-js-root", "--unexpected"],
        ["--idea-backend-project-root="],
        ["--idea-backend-project-root", home, `--idea-backend-project-root=${home}`],
      ]
    ) {
      const result = await install(args);
      assertEquals(result.code, 1);
      assertMatch(
        text(result.stderr),
        /agent-utility-kit install: Usage: deno task install/,
      );
      assertNotMatch(text(result.stderr), /AssertionError/);
    }
    await assertRejects(() => Deno.stat(data), Deno.errors.NotFound);
  }));

Deno.test("installer refuses unrelated command, skill and installation paths", () =>
  withInstaller(async ({ home, bin, data, install }) => {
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
    const skill = join(home, ".agents/skills/run-secure-js");
    await Deno.mkdir(skill, { recursive: true });
    await Deno.writeTextFile(join(skill, "SKILL.md"), "user skill\n");
    const skillConflict = await install();
    assertEquals(skillConflict.code, 1);
    assertMatch(
      text(skillConflict.stderr),
      /Refusing to overwrite unrelated skill:/,
    );
    assertEquals(
      await Deno.readTextFile(join(skill, "SKILL.md")),
      "user skill\n",
    );
    await assertRejects(() => Deno.lstat(data), Deno.errors.NotFound);
    await assertRejects(
      () => Deno.lstat(join(bin, "oc-perms")),
      Deno.errors.NotFound,
    );
    await Deno.remove(skill, { recursive: true });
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
