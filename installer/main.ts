import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { assert } from "@std/assert";
import { registerInstructions } from "./opencode.ts";
import {
  checkSkillDestination,
  copyRuntimeFiles,
  copySkillFiles,
  lstatIfExists,
  skillMarker,
  skillMarkerText,
} from "./fs.ts";
import { commands, launcherMarker, renderIdeaBackendPolicy, renderLauncher, renderPolicy } from "./scripts.ts";

const source = fileURLToPath(new URL("../", import.meta.url));
const usage =
  "Usage: deno task install [--allow-run-secure-js-root PATH ...] [--idea-backend-project-root PATH]\nRoot flags replace their respective policy. Without flags, existing policies are preserved.";

function parseInstallArgs(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        help: { type: "boolean" },
        "allow-run-secure-js-root": { type: "string", multiple: true },
        "idea-backend-project-root": { type: "string", multiple: true },
      },
    }).values;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Error(usage);
  }
}

async function install(args: string[]) {
  const {
    help,
    "allow-run-secure-js-root": allowedRoots = [],
    "idea-backend-project-root": projectRoots = [],
  } = parseInstallArgs(args);
  if (help) {
    console.log(usage);
    return;
  }
  assert(Deno.build.os === "darwin", "agent-utility-kit requires macOS.");
  assert(projectRoots.length <= 1, usage);
  assert([...allowedRoots, ...projectRoots].every((path) => path && !path.startsWith("--")), usage);
  const roots: string[] = [];
  for (const path of allowedRoots) roots.push(await Deno.realPath(resolve(path)));
  const projectRoot = projectRoots.length ? await Deno.realPath(resolve(projectRoots[0])) : undefined;
  if (projectRoot !== undefined) {
    assert(
      (await Deno.stat(projectRoot)).isDirectory,
      `idea-backend project root must be a directory: ${projectRoot}`,
    );
  }
  const requestedHome = Deno.env.get("HOME");
  assert(
    requestedHome && isAbsolute(requestedHome),
    "HOME must name an absolute user directory.",
  );
  const home = await Deno.realPath(requestedHome);
  assert(home !== "/", "HOME must name a user directory.");
  const deno = await Deno.realPath(Deno.execPath());
  const bin = join(home, ".local/bin");
  const data = join(home, ".local/share/agent-utility-kit");
  const policy = join(home, ".config/agent-utility-kit/run-secure-js.sh");
  const ideaPolicy = join(dirname(policy), "idea-backend.sh");
  const skill = join(home, ".agents/skills/run-secure-js");
  const existingSkill = await checkSkillDestination(skill);
  const existingPolicies = new Set<string>();
  for (const path of [policy, ideaPolicy]) {
    const info = await lstatIfExists(path);
    if (info) {
      assert(
        info.isFile && !info.isSymlink,
        `Policy must be a regular file: ${path}`,
      );
      existingPolicies.add(path);
    }
  }
  const existingData = await lstatIfExists(data);
  if (existingData) {
    assert(
      existingData.isDirectory && !existingData.isSymlink,
      `Refusing unrelated installation path: ${data}`,
    );
    let managed = false;
    try {
      const state = JSON.parse(
        await Deno.readTextFile(join(data, "installation.json")),
      );
      managed = state.toolkit === "agent-utility-kit" && state.version === 1;
    } catch (error) {
      if (
        !(error instanceof Deno.errors.NotFound) &&
        !(error instanceof SyntaxError)
      ) throw error;
    }
    assert(managed, `Refusing unrelated installation: ${data}`);
  }

  const files: { path: string; text: string; kind: "launcher" | "policy" }[] = [];
  for (const name of commands) {
    const path = join(bin, name);
    const info = await lstatIfExists(path);
    if (info) {
      assert(
        info.isFile && !info.isSymlink &&
          (await Deno.readTextFile(path)).split("\n").includes(launcherMarker),
        `Refusing to overwrite existing command: ${path}`,
      );
    }
    files.push({
      path,
      text: renderLauncher(
        name,
        deno,
        data,
        name === "idea-backend" ? ideaPolicy : policy,
      ),
      kind: "launcher",
    });
  }
  await Deno.mkdir(dirname(data), { recursive: true });
  const stage = await Deno.makeTempDir({
    dir: dirname(data),
    prefix: ".agent-utility-kit-install-",
  });
  const pending: { temp: string; path: string }[] = [];
  let previous: string | undefined;
  let skillStage: string | undefined;
  try {
    for (const file of ["deno.json", "deno.lock", "instructions.md"]) {
      await Deno.copyFile(join(source, file), join(stage, file));
    }
    await copyRuntimeFiles(join(source, "packages"), join(stage, "packages"));
    const cached = await new Deno.Command(deno, {
      args: [
        "cache",
        "--config",
        join(stage, "deno.json"),
        "--lock",
        join(stage, "deno.lock"),
        "--frozen",
        "--node-modules-dir=none",
        join(stage, "packages/oc-perms/cli.ts"),
        join(stage, "packages/safe-find/cli.ts"),
        join(stage, "packages/idea-backend/prepare.ts"),
      ],
      clearEnv: true,
      env: {
        HOME: home,
        DENO_DIR: join(stage, "cache"),
        DENO_NO_UPDATE_CHECK: "1",
        DENO_TLS_CA_STORE: "mozilla,system",
        PATH: "/usr/bin:/bin",
      },
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).output();
    if (!cached.success) {
      throw new Error(
        `Could not prepare dependencies:\n${new TextDecoder().decode(cached.stderr)}`,
      );
    }
    await Deno.writeTextFile(
      join(stage, "installation.json"),
      JSON.stringify(
        { toolkit: "agent-utility-kit", version: 1, deno },
        null,
        2,
      ) +
        "\n",
    );

    await Deno.mkdir(dirname(skill), { recursive: true });
    skillStage = await Deno.makeTempDir({
      dir: dirname(skill),
      prefix: ".agent-utility-kit-skill-",
    });
    await copySkillFiles(join(source, "skills/run-secure-js"), skillStage);
    await Deno.writeTextFile(join(skillStage, skillMarker), skillMarkerText);

    if (!existingPolicies.has(policy) || roots.length > 0) {
      const allowed = [
        ...new Set([
          home,
          ...roots.length ? roots : [await Deno.realPath(source)],
        ]),
      ];
      files.push({ path: policy, text: renderPolicy(home, allowed), kind: "policy" });
    }
    if (!existingPolicies.has(ideaPolicy) || projectRoot !== undefined) {
      files.push({ path: ideaPolicy, text: renderIdeaBackendPolicy(projectRoot ?? ""), kind: "policy" });
    }
    for (const { path, text, kind } of files) {
      const directory = dirname(path);
      const isPolicy = kind === "policy";
      await Deno.mkdir(directory, { recursive: true, mode: isPolicy ? 0o700 : undefined });
      const temp = await Deno.makeTempFile({
        dir: directory,
        prefix: `.agent-utility-kit-${kind}-`,
      });
      pending.push({ temp, path });
      await Deno.writeTextFile(temp, text);
      await Deno.chmod(temp, isPolicy ? 0o600 : 0o755);
    }
    if (existingData) {
      previous = `${data}.previous-${crypto.randomUUID()}`;
      await Deno.rename(data, previous);
    }
    try {
      await Deno.rename(stage, data);
    } catch (error) {
      if (previous) await Deno.rename(previous, data);
      previous = undefined;
      throw error;
    }
    if (existingSkill) await Deno.remove(skill, { recursive: true });
    await Deno.rename(skillStage, skill);
    for (const { temp, path } of pending) await Deno.rename(temp, path);
    if (previous) await Deno.remove(previous, { recursive: true });
    console.log(
      `Installed ${
        commands.join(", ")
      } in ${bin}\nDeno: ${deno}\nPolicies: ${policy}, ${ideaPolicy}\nSkill: ${skill}\nInstructions: ${
        join(data, "instructions.md")
      }\nEnsure ${bin} is on PATH. Reinstall to update code or runtime paths.`,
    );
  } finally {
    if (await lstatIfExists(stage)) {
      await Deno.remove(stage, { recursive: true });
    }
    if (skillStage && await lstatIfExists(skillStage)) {
      await Deno.remove(skillStage, { recursive: true });
    }
    for (const { temp } of pending) {
      if (await lstatIfExists(temp)) await Deno.remove(temp);
    }
  }
  try {
    await registerInstructions(
      home,
      Deno.env.get("XDG_CONFIG_HOME") || join(home, ".config"),
      join(data, "instructions.md"),
    );
  } catch (error) {
    console.warn(
      `Toolkit installed, but OpenCode config was not updated: ${
        error instanceof Error ? error.message : String(error)
      }\nAdd ${JSON.stringify(join(data, "instructions.md"))} to your OpenCode "instructions" array manually.`,
    );
  }
}

if (import.meta.main) {
  try {
    await install(Deno.args);
  } catch (error) {
    console.error(
      `agent-utility-kit install: ${error instanceof Error ? error.message : String(error)}`,
    );
    Deno.exitCode = 1;
  }
}
