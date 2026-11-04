# ai-toolkit

Local AI-agent utilities. Requires macOS and Deno 2.9+ on `PATH`.

## Development

```sh
deno install
deno task test
deno task check
deno task lint
deno task fmt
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
