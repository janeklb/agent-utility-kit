import { assertEquals, assertMatch, assertNotMatch } from "@std/assert";
import { join } from "node:path";
import { withInstaller } from "../../installer/test_helpers.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

Deno.test("installed oc-perms-check searches whole words offline without changing files", () =>
  withInstaller(async ({ home, bin, checkout, install }) => {
    const installed = await install();
    assertEquals(installed.code, 0, text(installed.stderr));
    await Deno.remove(checkout, { recursive: true });
    const project = join(home, "project");
    await Deno.mkdir(project);
    await Deno.writeTextFile(
      join(project, "deno.json"),
      "invalid caller config",
    );
    const directory = join(home, ".config/opencode");
    await Deno.mkdir(directory, { recursive: true });
    const config = join(directory, "opencode.jsonc");
    const matching = [
      { action: "shell", resource: "yq *", effect: "allow" },
      { action: "*", resource: "mise exec -- yq *", effect: "deny" },
    ];
    const source = JSON.stringify({
      permissions: [
        matching[0],
        { action: "shell", resource: "bayqua *", effect: "allow" },
        { action: "read", resource: "yq *", effect: "allow" },
        matching[1],
      ],
    });
    await Deno.writeTextFile(config, source, { mode: 0o400 });
    const before = Array.from(
      Deno.readDirSync(directory),
      (entry) => entry.name,
    ).sort();
    const launcher = join(bin, "oc-perms-check");
    const launcherText = await Deno.readTextFile(launcher);
    assertNotMatch(launcherText, /--allow-write|--allow-run/);
    const run = (args: string[], xdg?: string) =>
      new Deno.Command("/bin/sh", {
        args: [launcher, ...args],
        cwd: project,
        clearEnv: true,
        env: {
          HOME: home,
          PATH: "/usr/bin:/bin",
          HTTP_PROXY: "http://127.0.0.1:1",
          HTTPS_PROXY: "http://127.0.0.1:1",
          ...(xdg ? { XDG_CONFIG_HOME: xdg } : {}),
        },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
    const help = await run(["--help"]);
    assertEquals(help.code, 0, text(help.stderr));
    assertMatch(text(help.stdout), /Usage: oc-perms-check/);
    for (const args of [["yq"], ["--config", config, "yq"]]) {
      const result = await run(args);
      assertEquals(result.code, 0, text(result.stderr));
      assertEquals(
        text(result.stdout).trim().split("\n").map((line) => JSON.parse(line)),
        matching,
      );
      assertEquals(text(result.stderr), "");
    }
    const xdg = join(home, "xdg");
    await Deno.mkdir(join(xdg, "opencode"), { recursive: true });
    await Deno.writeTextFile(
      join(xdg, "opencode/opencode.jsonc"),
      '{"permissions":[]}',
    );
    const empty = await run(["yq"], xdg);
    assertEquals(empty.code, 0, text(empty.stderr));
    assertMatch(text(empty.stdout), /No matching shell permissions/);
    const missing = await run(["missing"]);
    assertEquals(missing.code, 0, text(missing.stderr));
    assertMatch(text(missing.stdout), /No matching shell permissions/);
    const invalid = await run([]);
    assertEquals(invalid.code, 1);
    assertMatch(text(invalid.stderr), /oc-perms-check: Pass exactly one/);
    const absent = await run(["--config", join(home, "absent.jsonc"), "yq"]);
    assertEquals(absent.code, 1);
    assertMatch(text(absent.stderr), /oc-perms-check:/);
    assertEquals(await Deno.readTextFile(config), source);
    assertEquals(
      Array.from(Deno.readDirSync(directory), (entry) => entry.name).sort(),
      before,
    );
  }));
