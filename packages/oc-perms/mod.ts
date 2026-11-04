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
import { Buffer } from "node:buffer";
import process from "node:process";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { addPermission } from "./edit.ts";

export const usage =
  `Usage: oc-perms [--dry-run | --yes] [--config PATH] <ask|allow|deny> 'shell pattern'

Adds a global shell permission rule, preserving existing JSONC text.
Default: preview a diff, then ask before saving. Quote wildcards.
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
  const patterns = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      patterns.push(...args.slice(i + 1));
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
    else patterns.push(arg);
  }
  if (!options.help && patterns.length !== 2) {
    throw new Error(
      "Pass an effect (ask, allow, or deny) and exactly one quoted shell pattern.",
    );
  }
  if (!options.help && !["ask", "allow", "deny"].includes(patterns[0])) {
    throw new Error("Effect must be ask, allow, or deny.");
  }
  if (options.yes && options.dryRun) {
    throw new Error("Choose --yes or --dry-run, not both.");
  }
  return { ...options, effect: patterns[0], resource: patterns[1] };
}

export async function prepareCandidate(
  path: string,
  effect: string,
  resource: string,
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
  const edit = addPermission(source, effect, resource);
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

export async function applyCandidate(prepared: Prepared) {
  if (!prepared.changed) return;
  if (!("candidate" in prepared)) throw new Error("Missing staged candidate.");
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

function showDiff(prepared: Changed) {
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
  preview: (prepared: Changed) => unknown = showDiff,
) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(usage);
    return;
  }
  const config = options.config ??
    join(
      process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
      "opencode",
      "opencode.jsonc",
    );
  const prepared = await prepareCandidate(
    config,
    options.effect,
    options.resource,
  );
  if (!("candidate" in prepared)) {
    console.log(
      `Identical ${options.effect} rule already exists; no changes made. Later rules may still override it.`,
    );
    return;
  }
  try {
    if (prepared.warnings.length) {
      console.error(
        "Warning: appending a rule can override earlier rules with different effects where patterns overlap.",
      );
      console.error(prepared.warnings.join("\n"));
    }
    await preview(prepared);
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
        answer = await prompt.question("Apply this global permission? [y/N] ");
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
