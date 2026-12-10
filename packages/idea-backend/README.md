# idea-backend

Starts IntelliJ IDEA's Remote Development backend on macOS. Install IntelliJ
IDEA in `/Applications` and install the launcher using the
[toolkit installer](../../README.md#installation).

```sh
idea-backend /path/to/project
idea-backend my-project
```

Projects must be existing directories. Relative paths are resolved from the root
configured with `--idea-backend-project-root` during installation. Arguments
after the project are forwarded to `remote-dev-server.sh run`.

`idea-backend` automatically trusts the project in the backend. Only use it with
checkouts you trust: IntelliJ can run their build scripts without prompting.

Every project gets separate IntelliJ settings, caches, and logs. Its instance
directory includes a readable part of the project's name and a hash of its
canonical path. On the first launch, the launcher asks the OS for a free
loopback port that no other project has saved, writes it to `instance.json`, and
reuses it on subsequent launches. Connect your agent to the MCP URL printed by
the launcher. If another service later takes the saved port, stop the backend
and remove that project's `instance.json` file to assign a new one.

If the URL is missing from your global OpenCode config, the launcher offers to
add it under `mcp.servers`. Press Enter to use `intellij-<project>` (with a
numeric suffix if taken), or type a different full name. Declining or running
without an interactive terminal leaves the config unchanged.

SSH and Gateway are unnecessary for local MCP; IntelliJ still starts its local
JetBrains Client listener.
