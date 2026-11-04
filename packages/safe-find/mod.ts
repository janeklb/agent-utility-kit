const flags = new Set(["-print", "-print0", "-empty", "-prune"]);
const patterns = new Set(["-name", "-iname", "-path", "-ipath"]);
const depths = new Set(["-maxdepth", "-mindepth"]);
const operators = new Set(["(", ")", "!", "-not", "-a", "-and", "-o", "-or"]);
export const usage = `Usage: safe-find [paths...] [expression]

Read-only /usr/bin/find wrapper; defaults to the current directory.
Supported: -name, -iname, -path, -ipath, -type, -maxdepth, -mindepth,
           -empty, -prune, -print, -print0, grouping and boolean operators.
Quote patterns and shell-significant operators, e.g.:
  safe-find . -type f -name '*.ts'
  safe-find src -maxdepth 3 '(' -name '*.ts' -o -name '*.tsx' ')' -print0

Unsupported arguments are rejected. For other features, use ordinary find
and request permission. Symlinks are not followed (-P).
This is an argument filter, not filesystem isolation or a shell sandbox.
`;

export function findArgs(args: string[]) {
  if (
    args.some((arg) => typeof arg !== "string" || !arg || arg.includes("\0"))
  ) {
    throw new Error("Arguments must be nonempty strings without NUL bytes.");
  }
  let index = 0;
  while (
    index < args.length && !args[index].startsWith("-") &&
    !operators.has(args[index])
  ) index++;
  const paths = args.slice(0, index);
  for (let i = index; i < args.length; i++) {
    const arg = args[i];
    if (flags.has(arg) || operators.has(arg)) continue;
    if (!patterns.has(arg) && !depths.has(arg) && arg !== "-type") {
      throw new Error(`Unsupported argument: ${JSON.stringify(arg)}`);
    }
    const value = args[++i];
    if (value === undefined) throw new Error(`Missing value for ${arg}`);
    if (depths.has(arg) && !/^\d+$/.test(value)) {
      throw new Error(`${arg} requires a nonnegative integer`);
    }
    if (arg === "-type" && !/^[bcdflps]$/.test(value)) {
      throw new Error("-type requires one of b, c, d, f, l, p, s");
    }
  }
  return ["-P", ...(paths.length ? paths : ["."]), ...args.slice(index)];
}

type FindRunner = (
  binary: string,
  options: Deno.CommandOptions,
) => Pick<Deno.CommandOutput, "code" | "signal">;

const runFind: FindRunner = (binary, options) =>
  new Deno.Command(binary, options).outputSync();

export function main(args: string[], run: FindRunner = runFind) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage);
    return 0;
  }
  const result = run("/usr/bin/find", {
    args: findArgs(args),
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    clearEnv: true,
    env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
  });
  return result.signal ? 1 : result.code;
}
