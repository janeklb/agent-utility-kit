## Ad hoc scripts

Use `run-secure-js` for ad hoc computation and data-processing scripts. Load its
skill before planning or executing the workflow.

## Filesystem searches

Prefer dedicated search tools. For shell searches, prefer `safe-find` when it
supports the required options.

## YAML validation

Validate YAML with `yamllint`, using the project's configuration when present.
Otherwise, check syntax and duplicate keys without style rules:

```sh
yamllint -d '{rules: {key-duplicates: enable}}' file.yml other.yaml
```

Use `actionlint` additionally for GitHub Actions workflows.
