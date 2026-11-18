import { readFile } from "node:fs/promises";
import { defaultConfigPath } from "./config.ts";
import { findShellPermissions } from "./edit.ts";

export const usage = `Usage: oc-perms-check [--config PATH] 'search term'

Lists global shell-compatible permission rules containing the literal search term.
Matching is case-sensitive and whole-word (letters, digits and underscore form words).
Rules are printed as JSON, one per line, in configuration order.
This searches configured patterns; it does not evaluate effective permissions.
  --config PATH  Use another existing JSONC file
  --help         Show this help
`;

export function parseArgs(args: string[]) {
  let config: string | undefined;
  let help = false;
  const terms: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      terms.push(...args.slice(i + 1));
      break;
    }
    if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--config") {
      if (!args[i + 1] || args[i + 1].startsWith("--")) {
        throw new Error("--config requires a path.");
      }
      config = args[++i];
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else terms.push(arg);
  }
  if (!help && terms.length !== 1) {
    throw new Error("Pass exactly one quoted search term.");
  }
  return { config, help, query: terms[0] };
}

export async function main(args: string[]) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(usage);
    return;
  }
  const source = await readFile(options.config ?? defaultConfigPath(), "utf8");
  const rules = findShellPermissions(source, options.query);
  if (!rules.length) console.log("No matching shell permissions.");
  else for (const rule of rules) console.log(JSON.stringify(rule));
}
