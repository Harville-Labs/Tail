# AGENTS.md

`xfmt .` formats and lints every language, and runs the type, boundary, and migration checks in `xfmt.toml`. `scripts/check.sh` runs `xfmt --check .` and the tests, and must pass before every commit. DB tests use `TEST_DATABASE_URL` and empty every table, so never point it at data you want to keep.

| Path              | Owns                                                        |
| ----------------- | ----------------------------------------------------------- |
| `packages/domain` | Pure types and rules: permissions, issue status, sync merge |
| `packages/server` | Config, schema, migrations, services, auth, providers, jobs |
| `apps/web`        | UI, `/api/v1`, `/mcp`, `/webhooks`                          |
| `apps/worker`     | Runs jobs                                                   |
| `deploy/`         | Dockerfile, compose, Helm chart                             |
