import {
  chmod,
  lstat,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { Buffer } from "node:buffer";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import {
  addPermission,
  cleanupPermissions,
  findShellPermissions,
} from "./edit.ts";

export const usage =
  `Usage: oc-perms [--dry-run | --yes] [--config PATH] <ask|allow|deny> 'shell pattern'
       oc-perms [--config PATH] check 'search term'
       oc-perms [--dry-run | --yes] [--config PATH] cleanup

Manage global shell permissions, preserving existing JSONC text.
  ask|allow|deny Append a shell rule. Quote wildcards.
  check          List whole-word, case-sensitive literal matches as JSON lines
  cleanup        Remove duplicate and provably shadowed shell rules
Changes preview a diff, then ask before saving. Check never writes files and
searches configured patterns, not effective permissions.
  --dry-run      Preview only; never change the configuration
  --yes          Apply without interactive confirmation (still shows the diff)
  --config PATH  Use another existing JSONC file
  --help         Show this help
`;

export function parseArgs(args: string[]) {
  const options: {
    dryRun: boolean;
    yes: boolean;
    help?: boolean;
    config?: string;
  } = { dryRun: false, yes: false };
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--yes") options.yes = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--config") {
      if (!args[i + 1] || args[i + 1].startsWith("--")) {
        throw new Error("--config requires a path.");
      }
      options.config = args[++i];
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else positionals.push(arg);
  }
  const command = positionals[0];
  if (!options.help) {
    if (!["ask", "allow", "deny", "check", "cleanup"].includes(command)) {
      throw new Error("Command must be ask, allow, deny, check, or cleanup.");
    }
    if (positionals.length !== (command === "cleanup" ? 1 : 2)) {
      throw new Error(
        command === "cleanup"
          ? "cleanup does not accept positional arguments."
          : "Pass a command and exactly one quoted shell pattern or search term.",
      );
    }
    if (command === "check" && (options.yes || options.dryRun)) {
      throw new Error("check is read-only; --yes and --dry-run do not apply.");
    }
  }
  if (options.yes && options.dryRun) {
    throw new Error("Choose --yes or --dry-run, not both.");
  }
  return { ...options, command, resource: positionals[1] };
}

function defaultConfigPath() {
  return join(
    process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
    "opencode",
    "opencode.jsonc",
  );
}

async function prepareCandidate(
  path: string,
  transform: (source: string) => ReturnType<
    typeof addPermission | typeof cleanupPermissions
  >,
) {
  path = resolve(path);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new Error(
      "Config must be a regular file, not a symlink or hard link.",
    );
  }
  const original = await readFile(path);
  const source = original.toString("utf8");
  if (!Buffer.from(source).equals(original)) {
    throw new Error("Config is not valid UTF-8.");
  }
  const edit = transform(source);
  if (!edit.changed) return { ...edit, path };
  const directory = await mkdtemp(join(dirname(path), ".oc-perms-"));
  const candidate = join(directory, "opencode.jsonc");
  try {
    await writeFile(candidate, edit.text, { mode: 0o600, flag: "wx" });
    if (await readFile(candidate, "utf8") !== edit.text) {
      throw new Error("Candidate verification failed.");
    }
    return { ...edit, path, original, stat, directory, candidate };
  } catch (error) {
    await rm(directory, { recursive: true });
    throw error;
  }
}

type Prepared = Awaited<ReturnType<typeof prepareCandidate>>;
type Changed = Extract<Prepared, { candidate: string }>;
type Preview = Readonly<Pick<Changed, "path" | "candidate">>;

async function applyCandidate(prepared: Changed) {
  const checkOriginal = async () => {
    const now = await lstat(prepared.path);
    if (
      !now.isFile() || now.nlink !== 1 || now.ino !== prepared.stat.ino ||
      now.dev !== prepared.stat.dev || now.mode !== prepared.stat.mode ||
      now.mtimeMs !== prepared.stat.mtimeMs ||
      !(await readFile(prepared.path)).equals(prepared.original)
    ) {
      throw new Error("Config changed since the preview; rerun the helper.");
    }
  };
  await checkOriginal();
  if (await readFile(prepared.candidate, "utf8") !== prepared.text) {
    throw new Error("Candidate changed since validation; refusing to apply.");
  }
  const backup = `${prepared.path}.backup-${
    new Date().toISOString().replace(/[:.]/g, "-")
  }-${randomUUID()}`;
  await writeFile(backup, prepared.original, { mode: 0o600, flag: "wx" });
  if (!(await readFile(backup)).equals(prepared.original)) {
    throw new Error("Backup verification failed.");
  }
  await chmod(prepared.candidate, prepared.stat.mode & 0o777);
  await checkOriginal();
  await rename(prepared.candidate, prepared.path);
  return backup;
}

function showDiff(prepared: Preview) {
  const diff = new Deno.Command("/usr/bin/diff", {
    args: [
      "-u",
      "--label",
      prepared.path,
      "--label",
      `${prepared.path} (candidate)`,
      prepared.path,
      prepared.candidate,
    ],
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    clearEnv: true,
    env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
  }).outputSync();
  if (diff.code !== 1) {
    throw new Error(
      `Could not display diff: ${new TextDecoder().decode(diff.stderr)}`,
    );
  }
  process.stdout.write(diff.stdout);
}

export async function main(
  args: string[],
  preview: (files: Preview) => unknown = showDiff,
) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(usage);
    return;
  }
  const config = options.config ?? defaultConfigPath();
  if (options.command === "check") {
    const rules = findShellPermissions(
      await readFile(config, "utf8"),
      options.resource,
    );
    if (!rules.length) console.log("No matching shell permissions.");
    else for (const rule of rules) console.log(JSON.stringify(rule));
    return;
  }
  const prepared = await prepareCandidate(
    config,
    options.command === "cleanup"
      ? cleanupPermissions
      : (source) => addPermission(source, options.command, options.resource),
  );
  if (!("candidate" in prepared)) {
    console.log(
      options.command === "cleanup"
        ? "No duplicate or redundant shell rules found; no changes made."
        : `An identical rule already exists (${options.command}) with no later potentially overriding rules; no changes made.`,
    );
    return;
  }
  try {
    if ("findings" in prepared) {
      console.log(
        `Found ${prepared.findings.length} duplicate or redundant shell rule(s) to remove:`,
      );
      console.log(prepared.findings.join("\n"));
    }
    if (prepared.warnings.length) {
      console.error(
        "Warning: appending a rule can override earlier rules with different effects where patterns overlap.",
      );
      console.error(prepared.warnings.join("\n"));
    }
    await preview({ path: prepared.path, candidate: prepared.candidate });
    if (options.dryRun) {
      console.log("Dry run; no changes made.");
      return;
    }
    if (!options.yes) {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error(
          "Interactive confirmation requires a terminal; use --dry-run or --yes.",
        );
      }
      const prompt = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      let answer;
      try {
        answer = await prompt.question(
          options.command === "cleanup"
            ? "Apply this permission cleanup? [y/N] "
            : "Apply this global permission? [y/N] ",
        );
      } finally {
        prompt.close();
      }
      if (!/^y(es)?$/i.test(answer.trim())) {
        console.log("Cancelled; no changes made.");
        return;
      }
    }
    const backup = await applyCandidate(prepared);
    console.log(`Updated ${prepared.path}\nBackup: ${backup}`);
  } finally {
    await rm(prepared.directory, { recursive: true });
  }
}
