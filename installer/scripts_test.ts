import { assertEquals } from "@std/assert";
import { join } from "node:path";
import { renderLauncher } from "./scripts.ts";

Deno.test("launchers pass the expected flags and preserve quoted paths and arguments", async () => {
  const scratch = await Deno.makeTempDir({ prefix: "launcher with ' quotes-" });
  try {
    const deno = join(scratch, "fake deno");
    await Deno.writeTextFile(deno, '#!/bin/sh\nprintf "%s\\n" "$@"\n');
    await Deno.chmod(deno, 0o755);
    const permissionsFlags = [
      "--config",
      join(scratch, "deno.json"),
      "--lock",
      join(scratch, "deno.lock"),
      "--frozen",
      "--cached-only",
      "--node-modules-dir=none",
      "--allow-read",
      "--allow-env=HOME,XDG_CONFIG_HOME",
      "--allow-sys=homedir",
    ];
    const cases = [
      {
        name: "oc-perms",
        flags: [
          ...permissionsFlags,
          "--allow-write",
          "--allow-run=/usr/bin/diff",
        ],
        entrypoint: "packages/oc-perms/cli.ts",
      },
      {
        name: "oc-perms-check",
        flags: permissionsFlags,
        entrypoint: "packages/oc-perms/check-cli.ts",
      },
      {
        name: "safe-find",
        flags: [
          "--no-config",
          "--no-lock",
          "--no-npm",
          "--allow-run=/usr/bin/find",
        ],
        entrypoint: "packages/safe-find/cli.ts",
      },
    ] as const;
    for (const { name, flags, entrypoint } of cases) {
      const launcher = join(scratch, name);
      await Deno.writeTextFile(
        launcher,
        renderLauncher(name, deno, scratch, "unused policy"),
      );
      const result = await new Deno.Command("/bin/sh", {
        args: [launcher, "a ' quoted argument", "*"],
        clearEnv: true,
        env: { PATH: "/usr/bin:/bin" },
        stdout: "piped",
        stderr: "piped",
      }).output();
      assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
      assertEquals(
        new TextDecoder().decode(result.stdout).trimEnd().split("\n"),
        [
          "run",
          "--no-prompt",
          "--no-code-cache",
          ...flags,
          join(scratch, entrypoint),
          "a ' quoted argument",
          "*",
        ],
      );
    }
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
});
