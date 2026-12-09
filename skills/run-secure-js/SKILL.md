---
name: run-secure-js
description: Run ad hoc JavaScript/TypeScript computation and data processing with run-secure-js. Use before preparing input files, invoking the runner, or diagnosing its permission errors.
---

# run-secure-js

## Plan the data flow

Separate external I/O from computation: authorized shell commands fetch or stage
inputs; `run-secure-js` processes them; shell commands consume the results.

The runner can read its working directory and read/write its session scratch
directory, supplied as `Deno.args[0]`. All generated files go in scratch. The
working directory is read-only. Network, environment access, subprocesses, and
remote/npm imports are unavailable inside the runner.

Deno permissions do not provide OS-level filesystem isolation. A readable
symlink can expose files outside the allowed paths. Run only scripts you trust.

1. Select a working directory within the configured allowed roots. The home
   directory itself and its ancestors are rejected; arbitrary temporary
   directories may also be outside allowed roots.
2. For inputs already inside the working directory, read them directly. For
   external inputs, discover scratch first and have an authorized shell command
   save them there. Other temporary files and other sessions' scratch
   directories are not automatically readable.
3. Invoke the executable directly with JavaScript/TypeScript on stdin and no
   command-line arguments. Use a quoted heredoc so the shell preserves the code.
   Stdin carries the script, not the input data; read data from files.
4. Choose either output handoff: pipe stdout directly to another shell command
   for immediate consumption, or write files under `Deno.args[0]` for reuse
   across calls, multiple artifacts, or consumers requiring filenames. Both are
   valid; scratch files are not required for output handoffs.

Within an OpenCode session, scratch is retained across calls and
working-directory changes. Discover its path rather than constructing it;
preserve the shell tool's `OPENCODE_SESSION_ID`. Concurrent calls share scratch,
so use distinct filenames or coordinate writes.

## Output via stdout

The surrounding shell can pipe stdout to another command. Subprocess
restrictions apply inside the script, not to the shell pipeline. The runner's
working/scratch path announcements go to stderr; keep stdout limited to the
intended payload. Use `pipefail` so a runner failure is not hidden by a
successful consumer.

```sh
set -o pipefail
run-secure-js <<'JS' | jq -r '.names[]'
console.log(JSON.stringify({ names: ["alice", "bob"] }));
JS
```

Output piping does not change input handling: stdin carries the script, so input
data still comes from readable files.

## External input and scratch-file output

Run through OpenCode's shell tool, from an allowed working directory:

```sh
scratch=$(run-secure-js <<'JS'
console.log(Deno.args[0]);
JS
)

opencode api get /api/info > "$scratch/service-info.json"

run-secure-js <<'JS'
const scratch = Deno.args[0];
const info = JSON.parse(await Deno.readTextFile(`${scratch}/service-info.json`));
const summary = `OpenCode version: ${info.version}\n`;
await Deno.writeTextFile(`${scratch}/service-summary.txt`, summary);
console.log(summary.trimEnd());
JS
```

The same pattern works for `gh`, `jf`, or other authorized shell commands: save
their output in scratch, then process it in the runner. Request any required
access before staging sensitive inputs; respect declined permissions.

## Diagnose failures

- **Read permission denied:** check that the input is inside the working
  directory or this session's scratch. Stage an authorized input in scratch
  before retrying.
- **Working directory rejected (exit 77):** choose an allowed project directory;
  keep temporary inputs and outputs in scratch instead of changing into them.
- **Subprocess, network, or environment access denied:** perform that operation
  through an authorized shell command and pass only the needed data via scratch.
  Use the runner's fixed permissions; Deno's generic suggestion to add
  permission flags does not apply to this no-argument launcher.
- **Syntax or reference error:** fix the JavaScript rather than changing access.
  When generating another language, preserve its `${...}` expressions with
  escaped interpolation or ordinary quoted strings. Prefer arrays of quoted
  lines joined with `\n` when nested backticks make template literals fragile.
- **User-declined call:** stop that operation and ask how to proceed; switching
  tools is not a substitute for permission.
