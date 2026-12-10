# agent-utility-kit

Local command-line utilities for AI coding agents, with optional OpenCode
integration. Currently supports macOS. Installation and development use
[mise](https://mise.jdx.dev/); installed commands do not require Deno on `PATH`.

## Compatibility

The toolkit does not promise a stable API. Commands, configuration, and the
installation layout may change between releases. Each release with breaking
changes will be marked as breaking and link to manual migration instructions in
`docs/breaking-changes/<version>.md`, named for that release version. Uninstall
and migration are manual for now.

## Installation

From this checkout:

```sh
mise install
mise exec -- deno task install
```

To configure allowed roots for `run-secure-js` on installation or reinstall,
pass an existing directory where you keep your projects, such as `~/code`:

```sh
mise exec -- deno task install --allow-run-secure-js-root "$HOME/code"
```

Repeat `--allow-run-secure-js-root` for multiple roots. Explicit flags
regenerate the local runner policy, replacing previous roots and manual
customizations with home descendants plus exactly the supplied roots. Without
flags, an existing policy is preserved unchanged; a new policy allows home
descendants and this checkout.

To configure the base directory for relative `idea-backend` project paths:

```sh
mise exec -- deno task install --idea-backend-project-root "$HOME/code"
```

Without this option, the installer keeps an existing project root. On a fresh
install with no root configured, use absolute project paths.

### Installed files

- `~/.local/bin/`: `oc-perms`, `safe-find`, `run-secure-js`, and `idea-backend`
  launchers. Each contains a toolkit managed-launcher marker.
- `~/.local/share/agent-utility-kit/`: installed source files and cached
  dependencies. Includes a managed copy of [`instructions.md`](instructions.md)
  and an `installation.json` identifying the toolkit.
- `~/.local/share/agent-utility-kit-state/idea-backends/`: per-project IntelliJ
  state and saved MCP ports. Created on first launch and left in place on
  reinstall.
- `~/.config/agent-utility-kit/run-secure-js.sh`: local runner policy, preserved
  on reinstall unless root flags explicitly request a replacement.
- `~/.config/agent-utility-kit/idea-backend.sh`: local project root policy,
  preserved on reinstall unless a new project root is supplied.
- `~/.agents/skills/run-secure-js/`: a standalone copy of the runner's agent
  skill, refreshed on reinstall without depending on this checkout.

The installer copies the root Deno configuration and lockfile. Within packages,
it recursively copies non-test TypeScript (`.ts`, excluding `_test.ts`), shell
scripts (`.sh`), and Deno files (`deno.json`, `deno.jsonc`, `deno.lock`). Other
files, including READMEs, are excluded, as are empty directories. Reinstalling
removes obsolete installed files.

Ensure `~/.local/bin` is on your shell or agent's `PATH`, before any legacy
command directories. Installed commands use their own configuration and cache,
work outside this checkout, and do not download dependencies during ordinary
execution.

Rerun `mise exec -- deno task install` to update installed code or select a new
runtime after changing the mise version. Keep that runtime installed; if it is
removed, Deno-based commands fail with a reinstall instruction rather than
falling back to another Deno. Stop running IntelliJ backends before reinstalling
so they don't write to their state directories while the installer moves them.

Installation refuses unrelated command files, installation directories, and
existing skill paths (including symlinks) not managed by the installer. Managed
skill copies carry a `.agent-utility-kit-managed` marker; reinstalling replaces
the whole copy, including local edits, and removes obsolete skill files. It does
not inspect or modify legacy commands in `~/bin` or OpenCode's scripts
directory. After installation, an optional prompt offers to register the managed
instructions file in the global OpenCode config's `instructions` array. It uses
`$XDG_CONFIG_HOME/opencode` (default `~/.config/opencode`), preferring an
existing `opencode.jsonc`, otherwise `opencode.json`, or creating
`opencode.jsonc`. Existing settings and comments are preserved, and edits to
existing configs get a backup. Already-registered paths are skipped. Declining
or running without an interactive terminal leaves the config untouched and
prints manual setup guidance. Personal instruction files are never edited. Keep
toolkit guidance short in `instructions.md`; longer workflows belong in skills.

Installation does not install `yamllint` or `actionlint`, change OpenCode
permissions, or enable automatic approval. Install those tools separately when
needed (for example, `brew install yamllint actionlint`).

`run-secure-js` uses Deno permissions and does not provide OS-level filesystem
isolation. A readable symlink can expose files outside the allowed paths. See
the
[safety and setup notes](packages/run-secure-js/README.md#safety-and-local-setup).

### Recover from a failed reinstall

If the installer cannot swap in the new source tree, it tries to restore the
previous one. If it fails later, the new tree may already be in place while the
skill, launchers, or policy are only partly updated.

1. Fix the cause shown in the installer error, then rerun
   `mise exec -- deno task install` from the checkout. Use the same root flags
   again if you intended to replace a local policy; without flags, policies
   already on disk are kept.
2. If the [installed source directory](#installed-files) is missing and a
   known-good sibling with a `.previous-<id>` suffix remains, you can rename it
   back to the original name before retrying. This only restores the source tree
   and cache. If the main directory exists, leave it in place and retry the
   installer rather than merging the two trees.
3. After a successful reinstall, verify that the commands you use work, then
   remove any leftover previous source trees from that failed attempt.

If the installer says the toolkit was installed but the OpenCode config was not
updated, the commands are already installed. Fix the config error and follow the
printed guidance to register the instructions manually.

### Uninstall

Use the [installed files list](#installed-files) to locate and remove the
toolkit's launchers, source directory, and managed skill copy. Leave shared
parent directories and unrelated files in place. Keep the local policies if you
want to reuse them on reinstall.

If you registered the toolkit's instructions in OpenCode, remove just the entry
for the installed copy of `instructions.md` from the global config's
`instructions` array. Keep your other instructions and settings.

## Development

Use the runtime selected in [`mise.toml`](mise.toml):

```sh
mise install
mise exec -- deno install
mise exec -- deno task test
mise exec -- deno task check
mise exec -- deno task lint
mise exec -- deno task fmt
```

Tests use disposable configurations and installations, not live OpenCode
settings. Installer tests download locked dependencies into their fixture
installations.

The installer and `oc-perms` share safe config updates in
[`packages/opencode-config/`](packages/opencode-config/): private staging,
candidate and backup verification, concurrent-change checks, mode preservation,
and replacement. JSONC array insertion is shared too; prompts and field-specific
validation stay with each caller.

## Packages

- [safe-find](packages/safe-find/README.md): read-only argument filter for
  `find`.
- [oc-perms](packages/oc-perms/README.md): formatting-preserving OpenCode
  permission manager with whole-word searches and conservative duplicate and
  redundant-rule cleanup.
- [run-secure-js](packages/run-secure-js/README.md): restricted JavaScript and
  TypeScript runner with retained, session-shared scratch in OpenCode and
  per-invocation scratch for standalone use.
- [idea-backend](packages/idea-backend/README.md): start an IntelliJ IDEA
  backend with per-project MCP settings.
