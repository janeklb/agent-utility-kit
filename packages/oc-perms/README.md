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
