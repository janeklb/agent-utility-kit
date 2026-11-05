import {
  assert,
  assertEquals,
  assertMatch,
  assertNotEquals,
  assertRejects,
} from "@std/assert";
import { dirname, join } from "node:path";
import { withInstaller } from "../../installer/test_helpers.ts";

Deno.test("installed run-secure-js", async (t) => {
  await withInstaller(async ({ home, bin, install }) => {
    const installed = await install();
    assertEquals(installed.code, 0, new TextDecoder().decode(installed.stderr));
    const launcher = join(bin, "run-secure-js");
    const root = home;

    async function withRunner(
      test: (
        working: string,
        run: (
          source: string,
          options?: { args?: string[]; cwd?: string; executable?: string },
        ) => Promise<
          { code: number; stdout: string; stderr: string; scratch?: string }
        >,
      ) => Promise<void>,
    ) {
      const working = await Deno.makeTempDir({
        dir: root,
        prefix: ".run-secure-js-test-",
      });
      const scratches: string[] = [];
      try {
        const startup = join(working, "startup.sh");
        await Deno.writeTextFile(startup, "exit 99\n");
        await test(working, async (source, options = {}) => {
          // Execute the real shebang, including Bash's -p, with the test task's /bin/sh grant.
          const child = new Deno.Command("/bin/sh", {
            args: [
              "-c",
              'exec "$@"',
              "runner-test",
              options.executable ?? launcher,
              ...options.args ?? [],
            ],
            cwd: options.cwd ?? working,
            clearEnv: true,
            env: {
              PATH: "/nonexistent",
              HOME: "/nonexistent",
              TMPDIR: "/nonexistent",
              DENO_DIR: join(working, "unexpected-cache"),
              BASH_ENV: startup,
              ENV: startup,
              CDPATH: "/nonexistent",
            },
            stdin: "piped",
            stdout: "piped",
            stderr: "piped",
          }).spawn();
          const output = child.output();
          const writer = child.stdin.getWriter();
          try {
            await writer.write(new TextEncoder().encode(source));
          } finally {
            await writer.close();
            writer.releaseLock();
          }
          const result = await output;
          const stdout = new TextDecoder().decode(result.stdout);
          const stderr = new TextDecoder().decode(result.stderr);
          const scratch = stderr.match(
            /^Scratch directory \(retained; Deno.args\[0\]\): (.+)$/m,
          )?.[1];
          if (scratch) scratches.push(scratch);
          return { code: result.code, stdout, stderr, scratch };
        });
      } finally {
        for (const scratch of scratches) {
          assertEquals(dirname(scratch).endsWith("/opencode"), true);
          assertMatch(scratch, /\/run-secure-js\.[^/]+$/);
          await Deno.remove(scratch, { recursive: true });
        }
        await Deno.remove(working, { recursive: true });
      }
    }

    await t.step(
      "symlinked runner ignores caller environment and project config, retaining private outputs",
      () =>
        withRunner(async (working, run) => {
          await Deno.writeTextFile(join(working, "input.txt"), "fixture");
          await Deno.writeTextFile(
            join(working, "deno.json"),
            "invalid configuration",
          );
          const executable = join(working, "runner with spaces");
          await Deno.symlink(launcher, executable);
          const result = await run(
            `
      const input: string = await Deno.readTextFile("input.txt");
      await Deno.writeTextFile(Deno.args[0] + "/output.txt", input);
      console.log(JSON.stringify({ cwd: Deno.cwd(), args: Deno.args, version: Deno.version.deno }));
    `,
            { executable },
          );
          assertEquals(result.code, 0, result.stderr);
          assert(result.scratch);
          assertEquals(JSON.parse(result.stdout), {
            cwd: await Deno.realPath(working),
            args: [result.scratch],
            version: Deno.version.deno,
          });
          assertEquals(
            await Deno.readTextFile(join(result.scratch, "output.txt")),
            "fixture",
          );
          assertEquals((await Deno.stat(result.scratch)).mode! & 0o777, 0o700);
          assertEquals(
            (await Deno.stat(join(result.scratch, "output.txt"))).mode! & 0o777,
            0o600,
          );
          await assertRejects(
            () => Deno.stat(join(working, "unexpected-cache")),
            Deno.errors.NotFound,
          );
          await assertRejects(
            () => Deno.stat(join(working, "deno.lock")),
            Deno.errors.NotFound,
          );
        }),
    );

    await t.step(
      "runner denies writes outside scratch, external reads and privileged capabilities without prompting",
      () =>
        withRunner(async (working, run) => {
          await Deno.writeTextFile(join(working, "protected.txt"), "unchanged");
          const result = await run(`
      const actions = {
        write: () => Deno.writeTextFile("forbidden.txt", "no"),
        read: () => Deno.readTextFile("/etc/hosts"),
        symlinkWrite: async () => {
          const link = Deno.args[0] + "/link";
          await Deno.symlink(Deno.cwd() + "/protected.txt", link);
          await Deno.writeTextFile(link, "changed");
        },
        env: () => Deno.env.get("HOME"),
        net: () => Deno.connect({ hostname: "127.0.0.1", port: 43123 }),
        sys: () => Deno.hostname(),
        run: () => new Deno.Command("/usr/bin/true").output(),
        ffi: () => Deno.dlopen("/usr/lib/libSystem.B.dylib", {}),
      };
      const results = {};
      for (const [name, action] of Object.entries(actions)) {
        try { await action(); results[name] = "allowed"; }
        catch (error) { results[name] = error.name; }
      }
      console.log(JSON.stringify(results));
    `);
          assertEquals(result.code, 0, result.stderr);
          const denied = JSON.parse(result.stdout);
          assertEquals(Object.keys(denied).length, 8);
          for (const [name, error] of Object.entries(denied)) {
            assertMatch(
              String(error),
              /^(NotCapable|PermissionDenied)$/,
              `${name}: ${error}`,
            );
          }
          await assertRejects(
            () => Deno.stat(join(working, "forbidden.txt")),
            Deno.errors.NotFound,
          );
          assertEquals(
            await Deno.readTextFile(join(working, "protected.txt")),
            "unchanged",
          );
        }),
    );

    await t.step(
      "readable symlinks can expose external targets under the reviewed Deno runtime",
      () =>
        withRunner(async (working, run) => {
          await Deno.symlink("/etc/hosts", join(working, "external"));
          const result = await run(
            'console.log(await Deno.readTextFile("external"));',
          );
          assertEquals(result.code, 0, result.stderr);
          assertEquals(
            result.stdout,
            await Deno.readTextFile("/etc/hosts") + "\n",
          );
        }),
    );

    await t.step(
      "runner rejects remote and npm imports",
      () =>
        withRunner(async (_working, run) => {
          for (
            const specifier of [
              "https://127.0.0.1:1/module.ts",
              "npm:jsonc-parser@3.3.1",
            ]
          ) {
            const result = await run(
              `await import(${JSON.stringify(specifier)});`,
            );
            assertNotEquals(result.code, 0);
            assertMatch(
              result.stderr,
              /[Dd]isallowed|[Dd]isabled|--(?:no-remote|no-npm|allow-import)/,
            );
          }
        }),
    );

    await t.step(
      "runner retains scratch outputs on script failure",
      () =>
        withRunner(async (_working, run) => {
          const result = await run(`
      await Deno.writeTextFile(Deno.args[0] + "/partial.txt", "retained");
      throw new Error("expected failure");
    `);
          assertEquals(result.code, 1);
          assertMatch(result.stderr, /expected failure/);
          assert(result.scratch);
          assertEquals(
            await Deno.readTextFile(join(result.scratch, "partial.txt")),
            "retained",
          );
        }),
    );

    await t.step(
      "runner rejects arguments, forbidden working directories and permission-list separators",
      () =>
        withRunner(async (working, run) => {
          const argument = await run("", { args: ["script.ts"] });
          assertEquals(argument.code, 64);
          assertMatch(argument.stderr, /Usage:/);
          assertEquals(argument.scratch, undefined);
          for (const cwd of ["/", dirname(home), home, "/private"]) {
            const result = await run("", { cwd });
            assertEquals(result.code, 77, result.stderr);
            assertMatch(
              result.stderr,
              /Refusing home directory or ancestor|outside allowed locations/,
            );
            assertEquals(result.scratch, undefined);
          }
          const outside = join(working, "outside");
          await Deno.symlink("/etc", outside);
          const symlink = await run("", { cwd: outside });
          assertEquals(symlink.code, 77);
          assertMatch(symlink.stderr, /outside allowed locations/);
          const comma = join(working, "with,comma");
          await Deno.mkdir(comma);
          const result = await run("", { cwd: comma });
          assertEquals(result.code, 77);
          assertMatch(result.stderr, /Comma in working or scratch path/);
          assertEquals(result.scratch, undefined);
        }),
    );
  });
});
