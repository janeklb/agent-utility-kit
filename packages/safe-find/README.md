# safe-find

A read-only argument filter for macOS `find`.

```sh
safe-find . -type f -name '*.ts'
safe-find src -maxdepth 3 '(' -name '*.ts' -o -name '*.tsx' ')' -print0
```

Only explicitly supported read-only predicates, boolean operators, and stdout output actions are accepted. Unknown
arguments, execution actions, deletion, file-output actions, and symlink-following options are rejected. Symlinks are
not followed. Invalid expression syntax is left for `find` to reject.

Use `safe-find --help` for supported options. Use ordinary `find` with approval when unsupported features are needed.

This is an argument filter, not filesystem isolation or a shell sandbox. Surrounding shell substitutions, pipes, and
redirects require separate controls. The spawned `find` process is not sandboxed: the restrictive argument allowlist is
what makes it read-only.

See the [workspace README](../../README.md) for installation and development.
