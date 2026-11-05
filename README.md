# ai-toolkit

Local AI-agent utilities for macOS. Installation and development use
[mise](https://mise.jdx.dev/); installed commands do not require Deno on `PATH`.

## Installation

From this checkout:

```sh
mise install
mise exec -- deno task install
```

To allow `run-secure-js` in a different checkout root on first installation:

```sh
mise exec -- deno task install --allow-run-secure-js-root /path/to/checkouts
```

Repeat `--allow-run-secure-js-root` for multiple roots. Without it, the initial
policy allows home descendants and this checkout. On reinstall, omit the flag;
existing policy is preserved. Edit `~/.config/ai-toolkit/run-secure-js.sh` to
change allowed roots afterward.

The installer creates:

- `~/.local/bin/`: command launchers bound to the selected Deno executable.
- `~/.local/share/ai-toolkit/`: installed source files and cached dependencies.
- `~/.config/ai-toolkit/`: machine-local security settings, created on first
  install and preserved afterward.

Ensure `~/.local/bin` is on your shell or agent's `PATH`, before any legacy
command directories. Installed commands use their own configuration and cache,
work outside this checkout, and do not download dependencies during ordinary
execution.

Rerun `mise exec -- deno task install` to update installed code or select a new
runtime after changing the mise version. Keep that runtime installed; if it is
removed, commands fail with a reinstall instruction rather than falling back to
another Deno.

Installation refuses unrelated command files and installation directories. It
does not inspect or modify legacy commands in `~/bin` or OpenCode's scripts
directory. OpenCode permissions and agent instructions are managed separately;
installation does not enable automatic approval.

For `run-secure-js`'s initial allowed roots and policy configuration, see its
[setup notes](packages/run-secure-js/README.md#safety-and-local-setup).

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

## Packages

- [safe-find](packages/safe-find/README.md): read-only argument filter for
  `find`.
- [oc-perms](packages/oc-perms/README.md): formatting-preserving OpenCode
  permission editor.
- [run-secure-js](packages/run-secure-js/README.md): restricted JavaScript and
  TypeScript runner with retained scratch outputs.
