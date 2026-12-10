import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

type RunOptions = { cwd?: string; env?: Record<string, string> };

type Fixture = {
  home: string;
  bin: string;
  data: string;
  policy: string;
  checkout: string;
  install: (args?: string[], runtime?: string) => Promise<Deno.CommandOutput>;
  runLauncher: (name: string, args: string[], options?: RunOptions) => Promise<Deno.CommandOutput>;
};

async function copyTree(from: string, to: string) {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    if (entry.name.endsWith("_test.ts")) continue;
    if (entry.isDirectory) {
      await copyTree(join(from, entry.name), join(to, entry.name));
    } else if (entry.isFile) {
      await Deno.copyFile(join(from, entry.name), join(to, entry.name));
    }
  }
}

export async function withInstaller(test: (fixture: Fixture) => Promise<void>) {
  const scratch = await Deno.makeTempDir({
    prefix: "agent-utility-kit-install-test-",
  });
  try {
    const home = join(scratch, "home with ' quotes");
    const checkout = join(scratch, "checkout");
    const bin = join(home, ".local/bin");
    await Deno.mkdir(home);
    await Deno.mkdir(checkout);
    for (const file of ["deno.json", "deno.lock", "instructions.md"]) {
      await Deno.copyFile(join(root, file), join(checkout, file));
    }
    await copyTree(join(root, "installer"), join(checkout, "installer"));
    await copyTree(join(root, "packages"), join(checkout, "packages"));
    await copyTree(join(root, "skills"), join(checkout, "skills"));
    const run = (args: string[], { cwd, env }: RunOptions = {}) =>
      new Deno.Command("/bin/sh", {
        args: ["-c", 'exec "$@"', "installer-test", ...args],
        cwd,
        clearEnv: true,
        env: { HOME: home, PATH: "/usr/bin:/bin", ...env },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
    await test({
      home,
      bin,
      data: join(home, ".local/share/agent-utility-kit"),
      policy: join(home, ".config/agent-utility-kit/run-secure-js.sh"),
      checkout,
      runLauncher: (name, args, options) => run([join(bin, name), ...args], options),
      install: async (args = [], runtime = Deno.execPath()) => {
        runtime = await Deno.realPath(runtime);
        return await run(
          [
            runtime,
            "run",
            "--config",
            join(checkout, "deno.json"),
            "--lock",
            join(checkout, "deno.lock"),
            "--frozen",
            "--node-modules-dir=none",
            "--no-prompt",
            "--allow-read",
            "--allow-write",
            "--allow-env=HOME,XDG_CONFIG_HOME",
            `--allow-run=${runtime}`,
            join(checkout, "installer/main.ts"),
            ...args,
          ],
          { env: { DENO_TLS_CA_STORE: "mozilla,system" } },
        );
      },
    });
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}
