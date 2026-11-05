# Runtime selection for installed CLIs

## Resolution

`deno task install` now copies the toolkit and generates launchers bound to the
installing Deno executable's absolute path. Reinstallation refreshes that path;
installed commands preserve the caller's working directory and do not depend on
the caller's Deno or project configuration. See the
[installation guide](../../README.md#installation).

## Original investigation

The `safe-find` and `oc-perms` launchers resolve their own source path, but
execute `deno` from the caller's `PATH`. A repo-local mise pin therefore does
not automatically govern execution through `~/bin` from another project: mise
selects tools from the current working directory, not the symlink target or Deno
`--config`. [Shims][1] [Getting started][2]

With the original source launchers, callers need a compatible Deno on `PATH`. A
global mise selection can provide a default, but another project's selection can
override it. GUI agents and services also need the correct inherited `PATH` or
an explicit execution environment; editing `.zshrc` alone does not guarantee
that. [Getting started][2] [Shims][1]

Any launcher-level pinning must preserve the caller's working directory and
existing permissions. Do not add a launcher `cd` to select mise's runtime:
`safe-find` resolves search paths relative to the caller's directory. Runtime
selection and Deno configuration loading are separate concerns.

If switching to `deno install -g` later, note that mise defaults global scripts
to a version-specific install root. A shared root and `PATH` entry are an option
for keeping installed scripts available across runtime upgrades. This does not
affect the original `~/bin` symlinks. [mise Deno][3]

[1]: https://mise.jdx.dev/dev-tools/shims.html
[2]: https://mise.jdx.dev/getting-started.html
[3]: https://mise.jdx.dev/lang/deno.html
