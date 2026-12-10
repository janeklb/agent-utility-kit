# run-secure-js

Run ad hoc JavaScript or TypeScript from stdin with read-only access to the working directory and write access only to a
private scratch directory:

```sh
run-secure-js <<'TS'
const input = await Deno.readTextFile("README.md");
await Deno.writeTextFile(`${Deno.args[0]}/summary.txt`, input.slice(0, 200));
TS
```

Pass no command-line arguments. The runner prints its working and scratch paths to stderr. `Deno.args[0]` is the scratch
directory; outputs go there, not in the working directory. Scratch files are retained even when a script fails; remove
them manually when no longer needed.

## OpenCode session scratch

Invocations in the same OpenCode session share one read/write scratch directory, including across working-directory
changes and concurrent calls. Each invocation receives that same absolute path as `Deno.args[0]`. Different sessions get
different directories and cannot directly read or write each other's scratch through the runner. Working-directory
access remains read-only.

OpenCode supplies `OPENCODE_SESSION_ID` to its shell tool from the actual tool execution context. This was verified in
OpenCode **2.2.0**: its shell executor sets `invocation.env.OPENCODE_SESSION_ID = context.sessionID`, and its upstream
test verifies that a stale inherited value is overwritten. No plugin, model-chosen argument, cwd lookup, or process-ID
inference is needed. Invoke the runner directly from OpenCode's shell tool, preserving that environment variable.

Scratch lives under the macOS user temporary directory in `opencode/run-secure-js.session.<session-id>`. Session
directories must be user-owned, mode `0700`, and not symlinks. Identity values must start with `ses_` followed by 1–128
ASCII letters, digits, underscores, or hyphens; malformed or empty values are rejected. Without `OPENCODE_SESSION_ID`,
standalone invocations retain separate, randomly named scratch directories as before.

For example, run these in **separate shell tool calls in the same session**:

```sh
run-secure-js <<'TS'
await Deno.writeTextFile(`${Deno.args[0]}/sources.json`, JSON.stringify(["README.md"]));
TS
```

```sh
run-secure-js <<'TS'
console.log(JSON.parse(await Deno.readTextFile(`${Deno.args[0]}/sources.json`)));
TS
```

Scratch survives script errors and session completion, until manually removed or cleaned by the operating system.
Concurrent scripts share files; use distinct filenames or coordinate writes. Session identity is trusted caller
metadata, not authentication against other shell commands or programs running as your user. The script's environment
remains cleared and environment access remains denied.

## Safety and local setup

The installed launcher binds to the Deno executable selected by `deno task install`. Reinstall to change the runtime;
the runner never selects one from the caller's `PATH` or project configuration.

Machine-specific policy lives in `~/.config/agent-utility-kit/run-secure-js.sh`. First installation without root flags
permits the user's home descendants and this checkout. To configure other roots on installation or reinstall:

```sh
mise exec -- deno task install --allow-run-secure-js-root /path/to/checkouts
```

`--allow-run-secure-js-root` can be repeated. Explicit flags regenerate the policy with home descendants plus exactly
those roots, replacing previous roots and manual customizations. Reinstalling without root flags preserves an existing
policy unchanged, including edits to its `allowed_roots` array. Paths are checked by their physical location, so each
configured root must exist; duplicate roots are included only once.

This is **trusted shell configuration**, loaded from a fixed installation-time path. Keep it private and user-owned; do
not source project-supplied policy.

Invoke the executable directly, not through `sh` or an unprivileged Bash invocation. The privileged-mode Bash shebang
and fixed runtime path prevent caller startup hooks and runtime selection from changing the permission policy. The
runner also clears the script's environment and ignores project Deno configuration.

Scripts cannot write to the working directory, directly read paths outside the working and scratch directories, access
the environment or network, launch subprocesses, query restricted system information, or use FFI. Remote and npm imports
are disabled. Local imports remain subject to Deno's read permissions. This relies on the reviewed Deno runtime's
permission enforcement, not OS-level isolation.

**Readable symlinks can expose external files.** The reviewed runtime permits reading a symlink inside a readable
directory even when its target is outside the allowed paths. Review symlinks before granting access to a directory; the
runner is not a filesystem sandbox.

The policy's home directory and its ancestors are rejected as working directories. Symlinked working directories are
checked by their physical location. Commas in working or scratch paths are rejected rather than interpreted as
permission-list separators.

See the [workspace README](../../README.md) for installation and development.
