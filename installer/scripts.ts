import { join } from "node:path";

export const commands = [
  "oc-perms",
  "safe-find",
  "run-secure-js",
  "idea-backend",
] as const;
type Command = typeof commands[number];
export const launcherMarker = "# agent-utility-kit managed launcher";

function quote(value: string) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function buildFlags(name: "oc-perms" | "safe-find", data: string) {
  if (name === "safe-find") {
    return [
      "--no-config",
      "--no-lock",
      "--no-npm",
      "--allow-run=/usr/bin/find",
    ];
  }

  return [
    "--config",
    join(data, "deno.json"),
    "--lock",
    join(data, "deno.lock"),
    "--frozen",
    "--cached-only",
    "--node-modules-dir=none",
    "--allow-read",
    "--allow-env=HOME,XDG_CONFIG_HOME",
    "--allow-sys=homedir",
    "--allow-write",
    "--allow-run=/usr/bin/diff",
  ];
}

export function renderLauncher(
  name: Command,
  deno: string,
  data: string,
  policy: string,
) {
  const header = `${name === "run-secure-js" ? "#!/bin/bash -p" : "#!/bin/sh"}
${launcherMarker}
set -eu
deno_binary=${quote(deno)}
if [ ! -x "$deno_binary" ]; then
  printf '%s\\n' 'agent-utility-kit: Installed Deno runtime is missing; rerun mise exec -- deno task install from the checkout.' >&2
  exit 77
fi
`;
  if (name === "idea-backend") {
    const packagePath = join(data, "packages/idea-backend");
    const instances = join(`${data}-state`, "idea-backends");
    return `${header}export DENO_DIR=${quote(join(data, "cache"))}
export DENO_NO_UPDATE_CHECK=1
exec /bin/sh -p ${quote(join(packagePath, "runner.sh"))} ${
      [deno, policy, instances, data].map(quote).join(
        " ",
      )
    } "$@"
`;
  }
  if (name === "run-secure-js") {
    return `${header}export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset CDPATH
readonly deno_binary
source ${quote(policy)}
: "\${home_directory:?Missing home_directory policy}" "\${allowed_roots[0]:?Missing allowed_roots policy}"
source ${quote(join(data, "packages/run-secure-js/runner.sh"))}
`;
  }
  const flags = buildFlags(name, data).map(quote).join(" ");
  const entrypoint = join(data, "packages", name, "cli.ts");
  return `${header}export DENO_DIR=${quote(join(data, "cache"))}
export DENO_NO_UPDATE_CHECK=1
exec "$deno_binary" run --no-prompt --no-code-cache ${flags} ${
    quote(entrypoint)
  } "$@"
`;
}

export function renderIdeaBackendPolicy(projectRoot: string) {
  return `# Trusted shell policy for idea-backend. Keep it user-owned and private.
project_root=${quote(projectRoot)}
`;
}

export function renderPolicy(home: string, allowedRoots: string[]) {
  return `# Trusted shell policy, loaded only by the installed run-secure-js launcher.\n# Reinstallation preserves this file unless explicit root flags are supplied.\n# Keep it user-owned and private.\nhome_directory=${
    quote(home)
  }\nallowed_roots=(\n${
    allowedRoots.map((root) => `  ${quote(root)}`).join("\n")
  }\n)\n`;
}
