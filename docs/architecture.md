# Architecture

Tail is a self-hosted issue tracker. One container image runs two processes from the same code: the web app (UI, REST API, MCP endpoint, webhooks) and the worker (sync jobs). Both talk to one Postgres database.

```
browser ─┐
REST API ┼─► apps/web (SvelteKit) ─┐
MCP      ┤                         ├─► packages/server ─► Postgres
webhooks ┘   apps/worker (pg-boss) ┘        │
                                            └─► GitHub / GitLab APIs
```

## Layout

| Path | Owns |
|---|---|
| `packages/domain` | Pure types and rules: roles and permissions, issue status, the sync three-way merge. No I/O, no dependencies beyond Zod. |
| `packages/server` | Config, Drizzle schema and migrations, the service layer, auth, crypto, provider clients (GitHub, GitLab), job definitions. |
| `apps/web` | SvelteKit UI, `/api/v1` REST, `/mcp`, `/webhooks/*`. Thin: parse the request, build an `Actor`, call a service. |
| `apps/worker` | Starts pg-boss and runs the job handlers from `packages/server`. |
| `deploy/compose` | `compose.yaml` for local and single-host self-hosting. |
| `deploy/helm/tail` | The Helm chart. |
| `deploy/images` | The Dockerfile. |

## The service layer is the only way in

Every write and every read of issue data goes through a function in `packages/server/src/services/`. Each takes an `Actor` first:

```ts
type Actor =
  | { kind: 'user'; userId: UserId; instanceRole: InstanceRole; via: 'web' | 'api' | 'mcp' }
  | { kind: 'intake'; intakeKeyId: IntakeKeyId; projectId: ProjectId }
  | { kind: 'sync'; integrationId: IntegrationId; projectId: ProjectId };
```

The service loads the actor's role in the project and calls `can(role, action)` from `packages/domain`. The UI, REST, MCP, intake, and sync all call the same services, so a permission rule lives in one place.

## Data model

All ids are UUIDv7 strings, branded in TypeScript (`ProjectId`, `IssueId`, ...). Timestamps are `timestamptz`.

| Table | Key columns |
|---|---|
| better-auth tables (`user`, `session`, `account`, `verification`) | `user.instance_role`: `admin` \| `user`. The first user to sign up becomes `admin`. |
| `projects` | `key` (2–10 uppercase letters, unique, e.g. `TAIL`), `name`, `description`, `next_issue_number`, `archived_at` |
| `memberships` | `project_id`, `user_id`, `role` (unique per pair) |
| `issues` | `project_id`, `number` (unique per project), `title`, `body` (Markdown), `status`, `priority`, `type`, `assignee_id`, `reporter_id` (nullable), `reporter_email` (nullable, intake only), `source`, `version`, `created_at`, `updated_at`, `closed_at` |
| `labels` / `issue_labels` | project-scoped `name` (unique per project), `color` |
| `comments` | `issue_id`, `author_id` (nullable), `external_author` (nullable), `body`, `source`, timestamps |
| `issue_events` | append-only activity: `issue_id`, actor description, `kind`, `payload` jsonb |
| `api_tokens` | `user_id`, `name`, `prefix` (shown), `token_hash` (SHA-256), `scopes`, `last_used_at`, `expires_at`. Used by REST and MCP. |
| `intake_keys` | `project_id`, `name`, `public_key` (`tail_pk_...`), `allowed_origins` text[], `default_label_ids`, `revoked_at` |
| `integrations` | `project_id`, `provider` (`github` \| `gitlab`), `base_url`, `repo` (`owner/name` or GitLab path), `token_ciphertext`, `webhook_secret_ciphertext`, `status`, `last_error`, `last_polled_at` |
| `external_links` | `integration_id`, `issue_id` or `comment_id`, `external_id`, `external_number`, `external_url`, `base_snapshot` jsonb, `external_updated_at` |

## Roles

Instance roles: `admin` (manages users and every project) and `user`.

Project roles, from most to least access: `owner`, `maintainer`, `member`, `reporter`, `viewer`. The permission table is one `Record<ProjectRole, ReadonlySet<Action>>` in `packages/domain/src/permissions.ts`.

| Action | owner | maintainer | member | reporter | viewer |
|---|---|---|---|---|---|
| `issue.read`, `comment.read` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `issue.create`, `comment.create` | ✓ | ✓ | ✓ | ✓ | |
| `issue.edit_own` (title/body of issues they reported) | ✓ | ✓ | ✓ | ✓ | |
| `issue.edit` (any field of any issue), `issue.triage` | ✓ | ✓ | ✓ | | |
| `label.manage`, `intake.manage`, `integration.manage` | ✓ | ✓ | | | |
| `issue.delete`, `member.manage`, `project.manage` | ✓ | | | | |

An intake actor may only `issue.create` in its own project, and the issue lands in `triage`. A sync actor may create and edit issues and comments in its own project.

## Issue status

Fixed set, in board order: `triage`, `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`. `done` and `canceled` are closed; the rest are open. `closed_at` is set by the service when the status moves into a closed state and cleared when it moves out. GitHub and GitLab only know open and closed, so sync maps closed to `done` unless the local status is already closed, and open to `todo` unless the local status is already open.

## Two-way sync

One integration links one Tail project to one GitHub repository or GitLab project. Synced fields: title, body, open/closed, labels (by name), and comments. Assignees are not synced; user identities differ between systems.

**Base snapshot and three-way merge.** Each `external_links` row stores `base_snapshot`, the field values both sides agreed on at the last successful sync. When either side changes, the sync service computes:

```
merge(base, local, remote) -> { toLocal, toRemote, next_base }
```

per field: changed on one side only → take that side; changed on both to the same value → no-op; changed on both to different values → the side with the later `updated_at` wins. This is a pure function in `packages/domain/src/sync.ts`, tested exhaustively.

**Echo suppression falls out of the base.** After Tail pushes a change, `base_snapshot` equals what it pushed. When the provider's webhook for that same change arrives, remote equals base, so the merge is a no-op. No "ignore the next event" flags.

**Inbound.** `/webhooks/github/:integrationId` and `/webhooks/gitlab/:integrationId` verify the signature (GitHub `X-Hub-Signature-256` HMAC; GitLab `X-Gitlab-Token`), then enqueue a `sync.pull-issue` job with the external id. The handler does no other work, so a slow sync never times out a webhook.

**Outbound.** A service that changes a synced field of a linked issue enqueues `sync.push-issue` in the same transaction (pg-boss shares the database). Issues created in Tail are created on the provider when the integration has `push_new_issues` on.

**Reconciliation.** `sync.poll` runs every 5 minutes per integration and pulls issues updated since `last_polled_at`, which catches webhooks that were missed while Tail was down.

**Idempotent jobs.** Every sync job reads current state from both sides and merges; running a job twice converges on the same result.

Providers implement one interface in `packages/server/src/providers/types.ts`; the sync service never branches on provider.

## REST API and intake

`/api/v1/*`, JSON, authenticated with `Authorization: Bearer tail_pat_...`. Request and response bodies are Zod schemas; `GET /api/v1/openapi.json` is generated from them.

`POST /api/v1/intake` takes a public intake key (`tail_pk_...`) and a small body (`title`, `body`, optional `email`, optional `meta` object). It is the endpoint a website's feedback form posts to. It answers CORS preflight only for the key's `allowed_origins`, is rate-limited per key and per client IP, caps the body at 16 KiB, and creates an issue in `triage`.

## MCP

`/mcp` serves the Model Context Protocol over streamable HTTP, authenticated with the same personal API tokens. Its tools call the service layer: `list_projects`, `search_issues`, `get_issue`, `create_issue`, `update_issue`, `add_comment`, `list_labels`.

## Secrets

`TAIL_SECRET_KEY` (32 random bytes, base64) encrypts integration tokens and webhook secrets with AES-256-GCM via `node:crypto`. API tokens and intake keys are never stored in plain text except intake public keys, which are not secret. The app refuses to start in production without `TAIL_SECRET_KEY`, `DATABASE_URL`, and `ORIGIN`.
