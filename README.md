# Aiao Model Design

Model designer for @aiao/rxdb entities: canvas, versions and an AI modeling agent.

This repository is an [Nx](https://nx.dev) monorepo managed with pnpm, split out of
[aiao-io/rxdb](https://github.com/aiao-io/rxdb) at `2d0224ad2` (main plus the open PRs
#273 #275 #285 #286 #287 #288). Directory layout is unchanged from the original monorepo so that
relative paths keep working:

- `aiao-model-design`
- `requirements/application-governance.md`

## Getting started

```bash
nvm use            # Node 26 (.nvmrc)
pnpm install
pnpm nx graph      # project graph
pnpm nx run-many -t lint test build
```

## Status after the split

The code was moved as-is; fixing the build in the new home is a follow-up.

- `@aiao/*` packages that stayed in aiao-io/rxdb are consumed from npm at `0.0.28`:
  `@aiao/rxdb`, `@aiao/rxdb-angular`, `@aiao/rxdb-adapter-sqlite-wasm`, `@aiao/rxdb-adapter-electron`, `@aiao/rxdb-model-angular`, `@aiao/rxdb-plugin-history`, `@aiao/rxdb-plugin-storage`, `@aiao/rxdb-plugin-working-tree`, `@aiao/rxdb-plugin-tree`, `@aiao/rxdb-client-generator`, `@aiao/code-editor-angular`, `@aiao/utils`.
  The moved code was written against rxdb main, so APIs newer than 0.0.28 will not resolve yet.
- Root scripts copied from rxdb: scripts/audit/app-requirements.mjs, scripts/audit/requirements-consistency.mjs, scripts/ci/test-prereq-tasks.mjs, scripts/e2e-static-server.mjs
