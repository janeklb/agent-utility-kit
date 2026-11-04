# run-secure-js

Run ad hoc JavaScript or TypeScript from stdin with read-only access to the
working directory and write access only to a private scratch directory:

```sh
run-secure-js <<'TS'
const input = await Deno.readTextFile("README.md");
await Deno.writeTextFile(`${Deno.args[0]}/summary.txt`, input.slice(0, 200));
TS
```

Pass no command-line arguments. The runner prints its working and scratch paths
to stderr. `Deno.args[0]` is the scratch directory; outputs go there, not in the
working directory. Scratch files are retained even when a script fails; remove
them manually when no longer needed.

## Safety and local setup

This is a macOS-specific, personal runner. It contains a reviewed absolute Deno
path and allowed working-directory roots. Review those settings before
installing it on another machine. `mise install` alone does not select the
runner's runtime; the pinned executable must exist at the path in the launcher.

Invoke the executable directly, not through `sh` or an unprivileged Bash
invocation. The privileged-mode Bash shebang and fixed runtime path prevent
caller startup hooks and runtime selection from changing the permission policy.
The runner also clears the script's environment and ignores project Deno
configuration.

Scripts cannot write to the working directory, directly read paths outside the
working and scratch directories, access the environment or network, launch
subprocesses, query restricted system information, or use FFI. Remote and npm
imports are disabled. Local imports remain subject to Deno's read permissions.
This relies on the reviewed Deno runtime's permission enforcement, not OS-level
isolation.

**Readable symlinks can expose external files.** The reviewed runtime permits
reading a symlink inside the working directory even when its target is outside
the allowed paths. Review symlinks before granting access to a directory; the
runner is not a filesystem sandbox.

The user's home directory and its ancestors are rejected as working directories.
Symlinked working directories are checked by their physical location. Commas in
working or scratch paths are rejected rather than interpreted as permission-list
separators.

See the [workspace README](../../README.md) for installation and development.
