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

Tests use disposable fixtures, not the live OpenCode configuration. The
`run-secure-js` tests require its reviewed local runtime and an allowed checkout
location; see its
[setup notes](packages/run-secure-js/README.md#safety-and-local-setup).

## Local installation

From this repository:

```sh
mkdir -p ~/bin
ln -s "$PWD/packages/safe-find/safe-find" ~/bin/safe-find
ln -s "$PWD/packages/oc-perms/oc-perms" ~/bin/oc-perms
ln -s "$PWD/packages/run-secure-js/run-secure-js" ~/bin/run-secure-js
```

OpenCode permissions and agent instructions are managed separately; installing
these commands does not enable automatic approval.

## Packages

- [safe-find](packages/safe-find/README.md): read-only argument filter for
  `find`.
- [oc-perms](packages/oc-perms/README.md): formatting-preserving OpenCode
  permission editor.
- [run-secure-js](packages/run-secure-js/README.md): restricted JavaScript and
  TypeScript runner with retained scratch outputs.
