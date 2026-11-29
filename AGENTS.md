# AGENTS.md

Guide for AI coding agents and the humans reviewing their work in this repository. Harville Labs' org-wide standards ([Harville-Labs/agents](https://github.com/Harville-Labs/agents/blob/main/AGENTS.md)) apply too. This file adds to them and can tighten them; it departs from one only where an ADR in `docs/adr/` says so.

## What this repo is

Tail, an open-source issue tracker you host yourself with Docker Compose or Helm. It syncs issues both ways with GitHub and GitLab, has project roles, a REST API, a public intake endpoint for feedback forms, and an MCP server. The design is in [docs/architecture.md](docs/architecture.md).

## Commands

```sh
bun install                          # install dependencies
scripts/check.sh                     # everything CI runs; must pass before every commit
bun test packages/domain             # one package's tests
docker compose up -d db              # Postgres for development and DB tests
bun run db:migrate                   # apply migrations
bun run dev                          # web app on http://localhost:5173
bun run worker                       # sync worker
bun run format                       # apply formatting
```

DB tests read `TEST_DATABASE_URL` and skip with a message when it is unset. `scripts/check.sh` starts the compose database and sets it.

## Layout

| Path | Owns | Must not |
|---|---|---|
| `packages/domain` | Types, permissions, issue status rules, the sync merge | Do I/O or import anything but Zod |
| `packages/server` | Config, schema, migrations, services, auth, providers, jobs | Import SvelteKit |
| `apps/web` | UI, `/api/v1`, `/mcp`, `/webhooks` | Query the database or check permissions outside a service |
| `apps/worker` | Running jobs | Contain job logic |
| `deploy/` | Dockerfile, compose, Helm chart | Hold secrets |

## Invariants

1. **Services are the only way in.** UI, REST, MCP, intake, and sync all call `packages/server/src/services`. Permission checks live there and nowhere else.
2. **One permission table.** `packages/domain/src/permissions.ts` decides every `can(role, action)`. No inline role comparisons.
3. **Sync merges against a base.** Inbound and outbound sync go through `merge(base, local, remote)` in `packages/domain/src/sync.ts`. No echo-suppression flags, no provider-specific branches in the sync service.
4. **Jobs are idempotent.** A job run twice converges on the same state.
5. **Secrets are encrypted or hashed at rest.** Integration tokens and webhook secrets use `TAIL_SECRET_KEY`; API tokens are stored as SHA-256 hashes.
6. **Migrations are generated.** Change `packages/server/src/db/schema/*.ts`, then `bun run db:generate`. Never hand-edit `packages/server/drizzle/`.
7. **Config is read once.** `packages/server/src/config.ts` parses the environment with Zod. Nothing else reads `process.env`.

## How to make common changes

**Add a permission.** Add the action to `Action` and the role sets in `packages/domain/src/permissions.ts`, update the table in `docs/architecture.md`, and extend `permissions.test.ts`.

**Add a REST endpoint.** Define request and response schemas in `apps/web/src/lib/server/api/schemas.ts`, add the route under `apps/web/src/routes/api/v1/`, call a service, and register it in the OpenAPI document. Add a round-trip test.

**Add an MCP tool.** Add it in `apps/web/src/lib/server/mcp/tools.ts` with a Zod input schema, calling a service.

**Add a sync provider.** Implement `IssueProvider` in `packages/server/src/providers/`, register it in the provider registry, add its webhook route, and document setup in `docs/integrations/`.

## Conventions

- Bun workspaces, TypeScript strict, Biome, `bun:test`.
- UI components come from `@sivir-ui/svelte`; restyle by overriding its tokens in `apps/web/src/app.css`, never by forking a component.
- Drizzle ORM with the `postgres` driver. pg-boss for jobs. better-auth for sessions and OAuth sign-in.

## Things not to do

- Don't add telemetry, analytics, or any call home.
- Don't sync assignees or user identities between systems.
- Don't log issue bodies, comment bodies, tokens, or reporter emails at `info` or above.
