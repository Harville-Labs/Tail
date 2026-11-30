# AGENTS.md

Guide for AI coding agents and the humans reviewing their work in this repository. Harville Labs' org-wide standards ([Harville-Labs/agents](https://github.com/Harville-Labs/agents/blob/main/AGENTS.md)) apply too. This file adds to them and can tighten them; it departs from one only where an ADR in `docs/adr/` says so.

## What this repo is

Tail, an open-source issue tracker you host yourself with Docker Compose or Helm. It syncs issues both ways with GitHub and GitLab, files and announces issues in Slack and Discord, has project roles, a REST API, a public intake endpoint for feedback forms, and an MCP server. The design is in [docs/architecture.md](docs/architecture.md).

## Commands

```sh
bun install                          # install dependencies
scripts/check.sh                     # everything CI runs; must pass before every commit
bun test packages/domain             # one package's tests
docker compose up -d db              # Postgres 18 on localhost:55432 (TAIL_DB_PORT overrides)
bun run db:migrate                   # apply migrations
bun run dev                          # web app on http://localhost:5173
bun run worker                       # job worker
bun run db:generate                  # generate a migration after a schema change
bun run format                       # apply formatting
scripts/smoke-image.sh tail:dev      # start a built image's web, worker, and migrate against a throwaway Postgres
uvx zensical serve                   # preview the docs site on http://localhost:8000
gh workflow run release.yml -f version=1.2.3   # cut a release (docs/releasing.md)
```

DB tests read `TEST_DATABASE_URL` and skip with a message when it is unset. `scripts/check.sh` starts the compose database, creates `tail_test`, and sets it. To run DB tests by hand: `TEST_DATABASE_URL=postgres://tail:tail@localhost:55432/tail_test bun test`. Each test file migrates the test database and empties every table before each test, so never point it at data you want to keep. Configuration is documented in [docs/configuration.md](docs/configuration.md).

## Layout

| Path              | Owns                                                        | Must not                                                  |
| ----------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| `packages/domain` | Types, permissions, issue status rules, the sync merge      | Do I/O or import anything but Zod                         |
| `packages/server` | Config, schema, migrations, services, auth, providers, jobs | Import SvelteKit                                          |
| `apps/web`        | UI, `/api/v1`, `/mcp`, `/webhooks`                          | Query the database or check permissions outside a service |
| `apps/worker`     | Running jobs                                                | Contain job logic                                         |
| `deploy/`         | Dockerfile, compose, Helm chart                             | Hold secrets                                              |

## Invariants

1. **Services are the only way in.** UI, REST, MCP, intake, and sync all call `packages/server/src/services`. Permission checks live there and nowhere else.
2. **One permission table.** `packages/domain/src/permissions.ts` decides every `can(role, action)`. No inline role comparisons.
3. **Sync merges against a base.** Inbound and outbound sync go through `merge(base, local, remote)` in `packages/domain/src/sync.ts`. No echo-suppression flags, no provider-specific branches in the sync service.
4. **Jobs are idempotent.** A job run twice converges on the same state.
5. **Secrets are encrypted or hashed at rest.** GitLab tokens, webhook secrets, the GitHub App's private key and secrets, chat bot tokens, and Discord webhook URLs use `TAIL_SECRET_KEY`; API tokens are better-auth API keys, stored as SHA-256 hashes.
6. **Migrations are generated.** Change `packages/server/src/db/schema/*.ts`, then `bun run db:generate`. Never hand-edit `packages/server/drizzle/`.
7. **Config is read once.** `packages/server/src/config.ts` parses the environment with Zod. Nothing else reads `process.env`.

## How to make common changes

**Add a permission.** Add the action to `Action` and the role sets in `packages/domain/src/permissions.ts`, update the table in `docs/architecture.md` and the roles table in `docs/guide/projects.md`, and extend `permissions.test.ts`.

**Add a REST endpoint.** Define request and response schemas in `apps/web/src/lib/server/api/schemas.ts`, write the handler in `apps/web/src/lib/server/api/resources.ts` calling a service, export it from a route under `apps/web/src/routes/api/v1/` with `endpoint(handler)`, and add it to `paths` in `api/openapi.ts` (`openapi.test.ts` fails until you do). Add a round-trip test in `resources.test.ts`. Update `docs/api.md`.

**Add an MCP tool.** Add it to the area file in `apps/web/src/lib/server/mcp/` (registered from `tools.ts`) with a Zod input schema built from `tool-kit.ts`, calling a service and taking keys and names rather than ids. Register tools that change things after the `canWrite(ctx)` check. Keep the description under 60 words, saying what it does, its key arguments, and what it returns (`handler.test.ts` checks the length). Add it to the tool tables and the Coverage table in `docs/mcp.md`.

**Add a service.** Write `fooService(ctx: ServiceContext)` in `packages/server/src/services/foo.ts` returning functions that take an `Actor` first, call `authorize(db, actor, projectId, action)` from `context.ts`, parse input with `parseInput(Schema, input)`, and throw `ServiceError` subclasses. Register it in `createServices` in `services/index.ts` and test it against Postgres with `useTestDatabase()` from `src/testing.ts`.

**Use a service from a route.** `const actor = requireSession(locals, url)` and `const { services } = await runtime()` from `#lib/server/`. Wrap loads in `orHttpError(...)` and return `failAction(caught, values)` from form actions.

**Record an issue event.** Call `recordActivity(tx, ctx, ...)` from `services/activity.ts` inside the change's transaction; never insert into `issue_events` directly. It queues chat notifications and the fan-out to inboxes and email alerts. To make a new kind of event reach the inbox and email, teach `alertActivity` in `packages/domain/src/alerts.ts` to read it and extend `alerts.test.ts`.

**Add a job.** Add its payload type and Zod schema in `packages/server/src/jobs/definitions.ts`, enqueue it with `jobs.enqueue(name, payload, { tx })` inside the transaction that made the change, and register its handler in `packages/server/src/jobs/handlers.ts`.

**Add a docs page.** Write it in `docs/`, add it to `nav` in `zensical.toml`, and run `uvx zensical@0.1.4 build --strict`, which the Docs workflow runs on every pull request and fails on a broken link. Link to files outside `docs/` with a full GitHub URL. User-facing pages go under `docs/guide/`.

**Add a sync provider.** Implement `IssueProvider` in `packages/server/src/providers/`, including `webhookUrl` and `ensureWebhook`, register it in the provider registry, add its webhook route, and document setup in `docs/integrations/`. GitHub authenticates through the instance's GitHub App ([ADR 0007](docs/adr/0007-github-through-a-github-app.md)); never add a token path for it.

## Conventions

- Nothing builds or publishes on a push to `main`. CI runs on pull requests; the Release workflow sets the version everywhere with `scripts/set-version.sh`, tags, and publishes the image, chart, docs, and GitHub release ([docs/releasing.md](docs/releasing.md)). Never hand-edit versions.
- Bun workspaces, TypeScript strict, Biome, `bun:test`.
- UI components come from `@sivir-ui/svelte`; restyle by overriding its tokens in `apps/web/src/app.css`, never by forking a component.
- Drizzle ORM with the `postgres` driver. pg-boss for jobs. better-auth for sessions, password and OIDC sign-in, and API tokens, with its telemetry off. Don't write auth code that a better-auth plugin already does.
- SvelteKit 3: config lives in `apps/web/vite.config.ts`, and app code imports `#lib/...ts` (the `imports` field in `apps/web/package.json`), not `$lib`.
- **Hand-rolled on purpose: the GitLab REST client** (`packages/server/src/providers/gitlab-api.ts`). `@gitbeaker/rest` calls the global `fetch` with no way to inject one, and provider tests replay recorded responses through an injected `fetch`. Tail uses a short list of GitLab endpoints (issues, notes, merge requests, milestones, issue links, hooks, repository files), each parsed with Zod.
- **Hand-rolled on purpose: the cross-site form check** (`apps/web/src/lib/server/csrf.ts`). SvelteKit's own check can't exempt a path, and one-click unsubscribe and Slack post forms from other servers ([ADR 0006](docs/adr/0006-form-origin-check-in-hooks.md)). A route that takes form posts from another server goes on its exempt list and authenticates the request itself.
- **Hand-rolled on purpose: Slack request signatures** (`packages/server/src/chat/slack/verify.ts`). The only maintained verifier ships inside the Bolt framework, which Tail doesn't otherwise need. It is HMAC-SHA256 with `node:crypto`, a constant-time compare, and the five-minute replay window.
- **Hand-rolled on purpose: Discord request signatures** (`packages/server/src/chat/discord/verify.ts`). It is one `node:crypto` Ed25519 `verify` over the timestamp and body, plus a five-minute replay window. Discord's `discord-interactions` package does the same check and adds a dependency for it.
- **Hand-rolled on purpose: the add-member picker** (`apps/web/src/lib/components/MemberPicker.svelte`). Sivir's Combobox filters its own items with Fuse, renders each option as a plain label, and doesn't expose the typed query, so it can't show server-ranked people with avatars and highlighted matches. The picker is an ARIA combobox (an input with `aria-activedescendant` over a listbox) built from Sivir's tokens, Avatar, and Badge; ranking lives in `packages/domain/src/people-search.ts`.
- **Hand-rolled on purpose: the searchable list** (`apps/web/src/lib/components/SearchList.svelte`, opened by `OptionPopover.svelte`). Sivir's Combobox picks one value from plain-text rows and has no multi-select, so it can't back a labels field with chips, a status trigger with an icon, or a filter menu, and its menu has no height cap that holds in a short window. `SearchList` is an ARIA combobox (an input with `aria-activedescendant` over a listbox) built from Sivir's tokens and Popover; matching, ranking, and the chip count live in `apps/web/src/lib/option-search.ts`, and `HighlightedText` draws the matched letters for it and for the member picker. `OptionSelect` keeps Sivir's Select for lists of eight or fewer and switches to this list above that. Sivir's Combobox still serves the grouped time zone list.
- Bun installs hoisted (`bunfig.toml`), so the web build can leave server dependencies such as pg-boss external instead of bundling them.
- The image ships no `node_modules`: `deploy/images/Dockerfile` bundles web, worker, and migrate with `bun build`, so a new runtime dependency needs no Dockerfile change. A file read by path at runtime (like `packages/server/drizzle`) is not bundled, so copy it into the runtime stage; a dependency with a native addon can't be bundled at all. CI's `scripts/smoke-image.sh` fails in either case.

## Things not to do

- Don't add telemetry, analytics, or any call home.
- Don't sync assignees or user identities except through verified account links (`account_links`, [ADR 0009](docs/adr/0009-sync-assignees-through-verified-account-links.md)). Never match people by email or name, and never store or log a token from the account-link flow.
- Don't log issue bodies, comment bodies, tokens, or reporter emails at `info` or above.
- Don't put the intake reporter's email in an email, and don't add tracking pixels or rewritten links to email.
