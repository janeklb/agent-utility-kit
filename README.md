# agent-utility-kit

Local command-line utilities for AI coding agents, with optional OpenCode
integration. Currently supports macOS. Installation and development use
[mise](https://mise.jdx.dev/); installed commands do not require Deno on `PATH`.

## Installation

From this checkout:

```sh
mise install
mise exec -- deno task install
```

To configure `run-secure-js` checkout roots on installation or reinstall:

```sh
mise exec -- deno task install --allow-run-secure-js-root /path/to/checkouts
```

Repeat `--allow-run-secure-js-root` for multiple roots. Explicit flags
regenerate `~/.config/agent-utility-kit/run-secure-js.sh`, replacing previous
roots and manual customizations with home descendants plus exactly the supplied
roots. Without flags, an existing policy is preserved unchanged; a new policy
allows home descendants and this checkout.

The installer creates:

- `~/.local/bin/`: command launchers bound to the selected Deno executable.
- `~/.local/share/agent-utility-kit/`: installed source files and cached
  dependencies. Includes a managed copy of [`instructions.md`](instructions.md)
  containing short agent guidance, refreshed on reinstall.
- `~/.config/agent-utility-kit/`: machine-local security settings, preserved on
  reinstall unless root flags explicitly request a policy replacement.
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
removed, commands fail with a reinstall instruction rather than falling back to
another Deno.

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

For `run-secure-js`'s allowed roots and policy configuration, see its
[setup notes](packages/run-secure-js/README.md#safety-and-local-setup).

### Recover from a failed reinstall

If the installer cannot swap in the new source tree, it tries to restore the
previous one. If it fails later, the new tree may already be in place while the
skill, launchers, or policy are only partly updated.

1. Fix the cause shown in the installer error, then rerun
   `mise exec -- deno task install` from the checkout. Use the same root flags
   again if you intended to replace the runner policy; without flags, a policy
   already on disk is kept.
2. If `~/.local/share/agent-utility-kit` is missing and a known-good
   `~/.local/share/agent-utility-kit.previous-<id>` remains, you can rename that
   directory back to `agent-utility-kit` before retrying. This only restores the
   source tree and cache. If the main directory exists, leave it in place and
   retry the installer rather than merging the two trees.
3. After a successful reinstall, verify that the commands you use work, then
   remove any leftover `agent-utility-kit.previous-<id>` directories from that
   failed attempt. The installer does not clean up older leftovers on a retry.

If the installer says the toolkit was installed but the OpenCode config was not
updated, the commands are already installed. Fix the config error and follow the
printed guidance to register the instructions manually.

### Uninstall

Remove these paths if they belong to your toolkit installation:

- `~/.local/bin/oc-perms`, `~/.local/bin/safe-find`, and
  `~/.local/bin/run-secure-js`. Toolkit launchers contain the line
  `# agent-utility-kit managed launcher`.
- `~/.local/share/agent-utility-kit/`, including the source, cache, and
  installed instructions. The directory contains an `installation.json` whose
  `toolkit` field is `agent-utility-kit`.
- `~/.agents/skills/run-secure-js/`, if it contains the toolkit's
  `.agent-utility-kit-managed` marker.

If you registered toolkit instructions in OpenCode, edit the global
`opencode.jsonc` or `opencode.json` where you registered them. The directory is
`$XDG_CONFIG_HOME/opencode` or, by default, `~/.config/opencode`. Remove only
the entry pointing to `~/.local/share/agent-utility-kit/instructions.md`
(usually stored as an absolute path) from the `instructions` array. Keep your
other instructions and settings. Leave the shared launcher and skill parent
directories in place.

Optionally remove `~/.config/agent-utility-kit/run-secure-js.sh` to discard the
local runner policy, and remove its parent directory if empty. Leave the policy
in place if you want a future reinstall to reuse your settings.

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
