import { strict as assert } from "node:assert";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const launcher = fileURLToPath(new URL("./run-secure-js", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));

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
  // The runner deliberately rejects the system temp directory as a working directory.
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
      assert.equal(dirname(scratch).endsWith("/opencode"), true);
      assert.match(scratch, /\/run-secure-js\.[^/]+$/);
      await Deno.remove(scratch, { recursive: true });
    }
    await Deno.remove(working, { recursive: true });
  }
}

Deno.test("symlinked runner ignores caller environment and project config, retaining private outputs", () =>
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
    assert.equal(result.code, 0, result.stderr);
    assert(result.scratch);
    assert.deepEqual(JSON.parse(result.stdout), {
      cwd: await Deno.realPath(working),
      args: [result.scratch],
      version: "2.9.5",
    });
    assert.equal(
      await Deno.readTextFile(join(result.scratch, "output.txt")),
      "fixture",
    );
    assert.equal((await Deno.stat(result.scratch)).mode! & 0o777, 0o700);
    assert.equal(
      (await Deno.stat(join(result.scratch, "output.txt"))).mode! & 0o777,
      0o600,
    );
    await assert.rejects(
      () => Deno.stat(join(working, "unexpected-cache")),
      Deno.errors.NotFound,
    );
    await assert.rejects(
      () => Deno.stat(join(working, "deno.lock")),
      Deno.errors.NotFound,
    );
  }));

Deno.test("runner denies writes outside scratch, external reads and privileged capabilities without prompting", () =>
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
    assert.equal(result.code, 0, result.stderr);
    const denied = JSON.parse(result.stdout);
    assert.equal(Object.keys(denied).length, 8);
    for (const [name, error] of Object.entries(denied)) {
      assert.match(
        String(error),
        /^(NotCapable|PermissionDenied)$/,
        `${name}: ${error}`,
      );
    }
    await assert.rejects(
      () => Deno.stat(join(working, "forbidden.txt")),
      Deno.errors.NotFound,
    );
    assert.equal(
      await Deno.readTextFile(join(working, "protected.txt")),
      "unchanged",
    );
  }));

Deno.test("readable symlinks can expose external targets under the reviewed Deno runtime", () =>
  withRunner(async (working, run) => {
    await Deno.symlink("/etc/hosts", join(working, "external"));
    const result = await run(
      'console.log(await Deno.readTextFile("external"));',
    );
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, await Deno.readTextFile("/etc/hosts") + "\n");
  }));

Deno.test("runner rejects remote and npm imports", () =>
  withRunner(async (_working, run) => {
    for (
      const specifier of [
        "https://127.0.0.1:1/module.ts",
        "npm:jsonc-parser@3.3.1",
      ]
    ) {
      const result = await run(`await import(${JSON.stringify(specifier)});`);
      assert.notEqual(result.code, 0);
      assert.match(
        result.stderr,
        /[Dd]isallowed|[Dd]isabled|--(?:no-remote|no-npm|allow-import)/,
      );
    }
  }));

Deno.test("runner retains scratch outputs on script failure", () =>
  withRunner(async (_working, run) => {
    const result = await run(`
      await Deno.writeTextFile(Deno.args[0] + "/partial.txt", "retained");
      throw new Error("expected failure");
    `);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /expected failure/);
    assert(result.scratch);
    assert.equal(
      await Deno.readTextFile(join(result.scratch, "partial.txt")),
      "retained",
    );
  }));

Deno.test("runner rejects arguments, forbidden working directories and permission-list separators", () =>
  withRunner(async (working, run) => {
    const argument = await run("", { args: ["script.ts"] });
    assert.equal(argument.code, 64);
    assert.match(argument.stderr, /Usage:/);
    assert.equal(argument.scratch, undefined);
    for (const cwd of ["/", "/Users", "/Users/janek", "/private"]) {
      const result = await run("", { cwd });
      assert.equal(result.code, 77, result.stderr);
      assert.match(
        result.stderr,
        /Refusing home directory or ancestor|outside allowed locations/,
      );
      assert.equal(result.scratch, undefined);
    }
    const outside = join(working, "outside");
    await Deno.symlink("/private", outside);
    const symlink = await run("", { cwd: outside });
    assert.equal(symlink.code, 77);
    assert.match(symlink.stderr, /outside allowed locations/);
    const comma = join(working, "with,comma");
    await Deno.mkdir(comma);
    const result = await run("", { cwd: comma });
    assert.equal(result.code, 77);
    assert.match(result.stderr, /Comma in working or scratch path/);
    assert.equal(result.scratch, undefined);
  }));
