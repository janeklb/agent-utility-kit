# ai-toolkit

Local AI-agent utilities. Requires macOS and Deno on `PATH`.

## Development

Use [mise](https://mise.jdx.dev/) to install the runtime selected in
[`mise.toml`](mise.toml):

```sh
mise install
mise exec -- deno install
mise exec -- deno task test
mise exec -- deno task check
mise exec -- deno task lint
mise exec -- deno task fmt
```

Tests only edit disposable configs, not the live OpenCode configuration.

## Local installation

From this repository:

```sh
mkdir -p ~/bin
ln -s "$PWD/packages/safe-find/safe-find" ~/bin/safe-find
ln -s "$PWD/packages/oc-perms/oc-perms" ~/bin/oc-perms
```

OpenCode permissions and agent instructions are managed separately; installing
these commands does not enable automatic approval.

## Packages

- [safe-find](packages/safe-find/README.md): read-only argument filter for
  `find`.
- [oc-perms](packages/oc-perms/README.md): formatting-preserving OpenCode
  permission editor.
