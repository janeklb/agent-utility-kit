import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import {
  type ConfigPreview,
  globalConfigPath,
  openConfig,
} from "../opencode-config/file.ts";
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
Changes preview a diff, then ask before saving and offer an optional backup.
Check never writes files and searches configured patterns, not effective permissions.
  --dry-run      Preview only; never change the configuration
  --yes          Show the diff and apply without prompting or making a backup
  --config PATH  Use another existing JSON or JSONC file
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

function showDiff(prepared: ConfigPreview) {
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
  preview: (files: ConfigPreview) => unknown = showDiff,
) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(usage);
    return;
  }
  const config = options.config ?? await globalConfigPath(
    process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
  );
  if (options.command === "check") {
    const rules = findShellPermissions(
      await readFile(config, "utf8"),
      options.resource,
    );
    if (!rules.length) console.log("No matching shell permissions.");
    else for (const rule of rules) console.log(JSON.stringify(rule));
    return;
  }
  const file = await openConfig(config);
  const edit: ReturnType<typeof addPermission> & { findings?: string[] } =
    options.command === "cleanup"
      ? cleanupPermissions(file.source)
      : addPermission(file.source, options.command, options.resource);
  if (!edit.changed) {
    console.log(
      options.command === "cleanup"
        ? "No duplicate or redundant shell rules found; no changes made."
        : `An identical rule already exists (${options.command}) with no later potentially overriding rules; no changes made.`,
    );
    return;
  }
  const result = await file.update(edit.text, async (files) => {
    if (edit.findings) {
      console.log(
        `Found ${edit.findings.length} duplicate or redundant shell rule(s) to remove:`,
      );
      console.log(edit.findings.join("\n"));
    }
    if (edit.warnings.length) {
      console.error(
        "Warning: appending a rule can override earlier rules with different effects where patterns overlap.",
      );
      console.error(edit.warnings.join("\n"));
    }
    await preview(files);
    if (options.dryRun) {
      console.log("Dry run; no changes made.");
      return false;
    }
    if (options.yes) return { backup: false };
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error(
        "Interactive confirmation requires a terminal; use --dry-run or --yes.",
      );
    }
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const answer = await prompt.question(
        options.command === "cleanup"
          ? "Apply this permission cleanup? [y/N] "
          : "Apply this global permission? [y/N] ",
      );
      if (!/^y(es)?$/i.test(answer.trim())) {
        console.log("Cancelled; no changes made.");
        return false;
      }
      const backup = await prompt.question("Create a backup? [y/N] ");
      return { backup: /^y(es)?$/i.test(backup.trim()) };
    } finally {
      prompt.close();
    }
  });
  if (result.applied) {
    console.log(`Updated ${file.path}`);
    if (result.backup) console.log(`Backup: ${result.backup}`);
  }
}
