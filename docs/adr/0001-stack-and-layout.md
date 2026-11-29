# 0001. Bun workspaces, SvelteKit, Postgres, one image with two processes

- Status: Accepted
- Date: 2026-11-29

## Context

Tail is self-hosted, so every extra moving part is something an operator has to run, back up, and upgrade. It needs a web UI, an HTTP API, an MCP endpoint, webhook receivers, and background sync that retries.

## Decision

Tail is a Bun workspace with a SvelteKit app (`apps/web`, Sivir UI and Tailwind), a worker (`apps/worker`), a pure domain package, and a server package holding the database schema and services. Postgres is the only stateful dependency: it stores data, sessions, and the pg-boss job queue. One container image runs either `web` or `worker`.

## Alternatives considered

- **Redis-backed queue (BullMQ)**: a second stateful service to run and back up, for throughput Tail does not need.
- **Separate API service**: SvelteKit `+server.ts` routes already serve JSON; a second service would duplicate auth and config.
- **SQLite for small installs**: the org standard tests against the real engine, and supporting two databases doubles the test matrix.

## Consequences

Enqueuing a sync job can share the transaction that changed the issue, so a change is never saved without its push. Operators run two Deployments from one image. Scaling the worker means more pg-boss consumers on the same database.
