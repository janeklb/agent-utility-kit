import { assertEquals, assertMatch, assertNotEquals } from "@std/assert";
import { basename, dirname, join } from "node:path";
import { withInstaller } from "../../installer/test_helpers.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

Deno.test("installed idea-backend resolves projects and isolates MCP instances", () =>
  withInstaller(async ({ home, bin, data, checkout, install }) => {
    const root = join(home, "projects");
    const relative = "first/my project";
    const project = join(root, relative);
    const other = join(root, "second/my project");
    await Deno.mkdir(project, { recursive: true });
    await Deno.mkdir(other, { recursive: true });
    const file = join(root, "file");
    await Deno.writeTextFile(file, "");
    const stub = join(home, "stub.sh");
    await Deno.writeTextFile(
      stub,
      `#!/bin/sh
printf '%s\\n' "$@" "\${JAVA_TOOL_OPTIONS-}" "\${REMOTE_DEV_TRUST_PROJECTS-}"
`,
      { mode: 0o700 },
    );
    const runner = join(checkout, "packages/idea-backend/runner.sh");
    await Deno.writeTextFile(
      runner,
      (await Deno.readTextFile(runner)).replace(
        "/Applications/IntelliJ IDEA.app/Contents/bin/remote-dev-server.sh",
        "$HOME/stub.sh",
      ),
    );
    const installed = await install(["--idea-backend-project-root", root]);
    assertEquals(installed.code, 0, text(installed.stderr));
    const policy = join(home, ".config/agent-utility-kit/idea-backend.sh");
    const originalPolicy = await Deno.readTextFile(policy);
    assertEquals((await Deno.stat(policy)).mode! & 0o777, 0o600);
    const run = (...args: string[]) =>
      new Deno.Command("/bin/sh", {
        args: ["-c", 'exec "$@"', "test", join(bin, "idea-backend"), ...args],
        clearEnv: true,
        env: { HOME: home, PATH: "/usr/bin:/bin", JAVA_TOOL_OPTIONS: "-Xmx2g" },
      }).output();
    for (const invalid of [file, join(root, "missing")]) {
      const result = await run(invalid);
      assertEquals(result.code, 1);
      assertMatch(text(result.stderr), /Project is not a directory/);
    }

    const extraArgs = ["--flag", "two words"];
    const results = await Promise.all([
      run(relative, ...extraArgs),
      run(other, ...extraArgs),
    ]);
    const ports = [];
    const files = new Map<string, string>();
    for (const [index, result] of results.entries()) {
      assertEquals(result.code, 0, text(result.stderr));
      const [command, path, flag, value, options, trustProjects] = text(
        result.stdout,
      ).split("\n");
      assertEquals([command, path, flag, value], [
        "run",
        await Deno.realPath([project, other][index]),
        ...extraArgs,
      ]);
      assertEquals(trustProjects, "1");
      const [, quotedProperties] = options.match(
        /-Didea\.properties\.file='(.+)' -Didea\.mcp\.server\.force\.enable=/,
      ) ?? [];
      const properties = quotedProperties.replaceAll(`'"'"'`, "'");
      const instance = dirname(properties);
      assertEquals(
        dirname(instance),
        join(`${await Deno.realPath(data)}-state`, "idea-backends"),
      );
      assertMatch(basename(instance), /^my_project-[a-f0-9]{64}$/);
      assertEquals(
        await Deno.readTextFile(properties),
        `idea.config.path=${instance}/config\nidea.system.path=${instance}/system\nidea.log.path=${instance}/log\n`,
      );
      const metadata = join(instance, "instance.json");
      const { port } = JSON.parse(await Deno.readTextFile(metadata));
      assertEquals(Number.isInteger(port) && port > 0 && port <= 65535, true);
      assertEquals(
        options,
        `-Xmx2g -Didea.properties.file='${quotedProperties}' -Didea.mcp.server.force.enable=true -Didea.mcp.server.force.port=${port}`,
      );
      assertEquals(
        text(result.stderr),
        `IntelliJ MCP endpoint: http://127.0.0.1:${port}/stream\n`,
      );
      ports.push(port);
      files.set(
        properties,
        `${await Deno.readTextFile(properties)}# Keep this\n`,
      );
      files.set(metadata, JSON.stringify({ port }, null, 2) + "\n");
    }
    assertNotEquals(ports[0], ports[1]);
    for (const [path, contents] of files) {
      await Deno.writeTextFile(path, contents);
    }
    const reinstalled = await install();
    assertEquals(reinstalled.code, 0, text(reinstalled.stderr));
    assertEquals(await Deno.readTextFile(policy), originalPolicy);
    await Deno.remove(checkout, { recursive: true });

    // Even when the instance is ready, the launcher still reads OpenCode config.
    const config = join(home, ".config/opencode");
    await Deno.mkdir(config, { recursive: true });
    await Deno.writeTextFile(join(config, "opencode.jsonc"), "{");
    const same = await run(project, ...extraArgs);
    assertEquals(same.code, 0, text(same.stderr));
    assertEquals(text(same.stdout), text(results[0].stdout));
    assertMatch(text(same.stderr), /OpenCode configuration unchanged/);
    for (const [path, contents] of files) {
      assertEquals(await Deno.readTextFile(path), contents);
    }
  }));
