# oc-perms

Append a global OpenCode V2 shell permission while retaining JSONC formatting
and comments:

```sh
oc-perms allow 'gh run view *'
oc-perms ask 'git push *'
oc-perms deny 'sudo *'
oc-perms --dry-run allow 'gh run view *'
oc-perms --yes --config /path/to/opencode.jsonc allow 'gh run view *'
```

Pass `ask`, `allow`, or `deny`, followed by exactly one quoted shell pattern. By
default the command displays a unified diff and asks before saving. `--dry-run`
previews without applying; `--yes` skips confirmation. The default configuration
is `$XDG_CONFIG_HOME/opencode/opencode.jsonc`, falling back to
`~/.config/opencode/opencode.jsonc`.

The helper requires an existing top-level `permissions` array. Existing comments
and formatting are preserved. An identical rule anywhere in the array is skipped
unless later shell-compatible rules have different effects. In that case, the
helper warns that the existing rule may be overridden and offers to append it to
restore precedence (or applies with `--yes`). Warnings conservatively list
shell-compatible rules with different effects, not proven overlaps.
Project/agent rules and policies may still block commands.

Saving creates a private backup beside the config and preserves the config's
permission bits. Backups named `opencode.jsonc.backup-<timestamp>-<uuid>` are
retained. Symlinks, hard links, and malformed rules are rejected. Changes made
since the preview cause the operation to abort; this is not a lock against
hostile concurrent filesystem mutation.

See the [workspace README](../../README.md) for installation and development.

## Search existing shell permissions

```sh
oc-perms-check 'yq'
oc-perms-check --config /path/to/opencode.jsonc 'yq'
```

The read-only checker searches the same global config as `oc-perms`. It prints
shell-compatible rules whose resource contains the literal search term as a
whole word, one JSON object per line, in configuration order. Matching is
case-sensitive; letters, digits, and underscores form words. For example, `yq`
matches `yq *`, `/usr/bin/yq *`, and `mise exec -- yq *`, but not `bayqua *`,
`yq2 *`, or `yq_tool *`. Search terms are not regular expressions or globs.

Action wildcards such as `*` are included when their resource contains the
search term. A generic resource like `*` is not a textual match for `yq`. This
command lists configured patterns, not effective permissions: it does not
resolve rule precedence or inspect project/agent rules and policies. No matches
prints `No matching shell permissions.` and exits successfully. Invalid
arguments or unreadable/invalid configs exit with status 1. No config files or
backups are written.
