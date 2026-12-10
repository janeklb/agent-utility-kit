# oc-perms

Manage global OpenCode V2 shell permissions while retaining JSONC formatting:

```sh
oc-perms allow 'gh run view *'
oc-perms ask 'git push *'
oc-perms deny 'sudo *'
oc-perms check 'yq'
oc-perms cleanup
oc-perms --dry-run allow 'gh run view *'
oc-perms --yes --config /path/to/opencode.jsonc allow 'gh run view *'
```

Pass `ask`, `allow`, or `deny`, followed by exactly one quoted shell pattern. By default the command displays a unified
diff and asks before saving. `--dry-run` previews without applying; `--yes` applies without prompting or creating a
backup. In `$XDG_CONFIG_HOME/opencode/` (or `~/.config/opencode/` if `XDG_CONFIG_HOME` is unset), the helper looks for
`opencode.jsonc` first, then `opencode.json`. Use `--config` to select another existing file.

If an existing config has no `permissions` array, the first approved rule creates it. `check` and `cleanup` treat an
absent array as empty and leave the file untouched. Existing comments and formatting are preserved. An identical rule
anywhere in the array is skipped unless later shell-compatible rules have different effects. In that case, the helper
warns that the existing rule may be overridden and offers to append it to restore precedence (or applies with `--yes`).
Warnings conservatively list shell-compatible rules with different effects, not proven overlaps. Project/agent rules and
policies may still block commands.

After you confirm an interactive edit, `oc-perms` offers to create a private backup beside the config. Press Enter to
skip it, or answer `y` to save a `<config filename>.backup-<timestamp>-<uuid>` file. Saving preserves the config's
permission bits. Symlinks, hard links, and malformed rules are rejected. Changes made since the preview cause the
operation to abort; this is not a lock against hostile concurrent filesystem mutation.

See the [workspace README](../../README.md) for installation and development.

## Search existing shell permissions

```sh
oc-perms check 'yq'
oc-perms --config /path/to/opencode.jsonc check 'yq'
```

The read-only `check` subcommand searches the same global config. It prints shell-compatible rules whose resource
contains the literal search term as a whole word, one JSON object per line, in configuration order. Matching is
case-sensitive; letters, digits, and underscores form words. For example, `yq` matches `yq *`, `/usr/bin/yq *`, and
`mise exec -- yq *`, but not `bayqua *`, `yq2 *`, or `yq_tool *`. Search terms are not regular expressions or globs.

Action wildcards such as `*` are included when their resource contains the search term. A generic resource like `*` is
not a textual match for `yq`. This command lists configured patterns, not effective permissions: it does not resolve
rule precedence or inspect project/agent rules and policies. No matches prints `No matching shell permissions.` and
exits successfully. Invalid arguments or unreadable/invalid configs exit with status 1. No config files or backups are
written.

## Clean up duplicate and redundant shell rules

```sh
oc-perms --dry-run cleanup
oc-perms cleanup
oc-perms --yes cleanup
```

Cleanup removes earlier explicit `"action": "shell"` rules fully covered by a later rule. This keeps the last exact
duplicate and removes rules shadowed by a later identical resource, `*`, or provably broader literal-prefix pattern such
as `git *`. The later effect may differ: the earlier rule could never win under OpenCode's last-match-wins ordering.
Shell patterns ending in a space followed by `*` also cover the command without arguments.

Non-shell rules, rules with unrecognized fields, and uncertain wildcard relationships are left alone. Rules are never
reordered. Comments surrounding removed entries and unrelated configuration are preserved; comments inside a removed
object are removed with it. Cleanup only examines the top-level global permissions array, not project/agent
configuration or policies.

Before the diff and confirmation, cleanup lists every rule to remove, labels it duplicate or redundant, and shows the
later rule that covers it. Array indexes refer to the original config and start at zero. This summary also appears with
`--dry-run` and `--yes`.

The normal backup, file-mode preservation, and concurrent change checks apply. An already-clean config is not rewritten
or backed up.
