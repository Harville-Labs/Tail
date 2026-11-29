# High availability

Tail can run several web and worker replicas, so one pod or node going down doesn't take it offline. Postgres is the one stateful piece, and the chart doesn't make it highly available: run your own HA Postgres for that.

## What runs where

| Piece              | Replicas | Why it's safe                                                                                                                                                                                                                                                                    |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web                | any      | Holds no state. Sessions, API tokens, and rate limits live in Postgres, so every replica sees the same sign-ins and draws from one rate limit budget per client. Live updates reach every replica through Postgres `LISTEN`/`NOTIFY`, and pull-on-open is debounced in Postgres. |
| Worker             | any      | Jobs come from the pg-boss queue in Postgres, and each job runs once. Every sync run for an integration takes a Postgres advisory lock on it. A chat notification holds a short claim row on its channel and issue, so two workers never post twice.                             |
| Migrations         | 1        | One Helm hook Job per install or upgrade, never one per pod.                                                                                                                                                                                                                     |
| Attachments        | -        | Use S3 (or a ReadWriteMany volume) for more than one web replica. The chart refuses more than one with a ReadWriteOnce volume. See [storage.md](storage.md).                                                                                                                     |
| Postgres (bundled) | 1        | A single StatefulSet pod. Fine for trying Tail and for small installs that can take a short outage. Not HA.                                                                                                                                                                      |

Jobs are idempotent, so a worker that dies mid-job leaves nothing a retry can't finish. Scheduled jobs (`sync.poll`, `attachments.cleanup`) are scheduled once in Postgres, not once per worker.

## Helm settings

A highly available install, with your own Postgres and an S3 bucket:

```yaml
origin: https://tail.example.com
postgresql:
  enabled: false
database:
  existingSecret: tail-database # holds DATABASE_URL
storage:
  driver: s3
  s3:
    bucket: tail
    existingSecret: tail-s3
web:
  replicas: 3
worker:
  replicas: 2
```

With more than one replica the chart also:

- adds a PodDisruptionBudget for web and for worker (`podDisruptionBudget.maxUnavailable`, default 1), so a node drain leaves the rest running.
- spreads replicas across nodes and zones (`topologySpread.enabled`). The spread is preferred, not required, so a one-node cluster still schedules every replica.
- rolls updates one new ready pod at a time (`maxSurge: 25%`, `maxUnavailable: 0`). A web pod only gets traffic once `/healthz` answers.
- keeps a stopping web pod serving for `web.preStopSeconds` (default 5) while its Service stops sending it requests, then lets in-flight requests finish.

To scale web on CPU, set `web.autoscaling.enabled=true` with `minReplicas` and `maxReplicas`. It needs metrics-server in the cluster and replaces `web.replicas`. Keep `minReplicas` at 2 or more for the PodDisruptionBudget.

With the default ReadWriteOnce attachment volume, the chart runs one web pod, keeps the worker on its node, and replaces pods with `Recreate`, so upgrades have a short outage.

## Postgres

Use Postgres 18 or later. Tail needs one database and a user that owns it. The migration Job creates Tail's tables, and pg-boss creates its `pgboss` schema when the first pod starts.

- **CloudNativePG** runs a primary and streaming replicas in the cluster and fails over on its own. Point `DATABASE_URL` at the `<cluster>-rw` Service, which always routes to the primary. The operator writes a `<cluster>-app` Secret whose `uri` key is a ready URL; set `database.existingSecret` to it and `database.urlKey=uri`.
- **Amazon RDS or Aurora PostgreSQL**: use Multi-AZ and the cluster (writer) endpoint.
- **Google Cloud SQL**: use the high availability (regional) configuration and connect through the primary's private IP or the Cloud SQL Auth Proxy.

Tail only connects to the primary. It doesn't read from replicas. During a failover, requests fail for the few seconds the database is unreachable, and jobs retry.

Each web pod opens up to 13 connections (10 for queries, 2 for pg-boss, and 1 that stays open to LISTEN for live updates) and each worker up to 20. The migration Job opens one. Size `max_connections`, or a pooler, for `13 × web + 20 × worker + 1`, plus room for a rolling update's extra pods.

## PgBouncer

**Session pooling** works with no changes.

**Transaction pooling** works, with two settings. It breaks anything that keeps state on a connection between transactions: session-level advisory locks (`pg_advisory_lock`), `LISTEN`, `SET`, and named prepared statements. Tail and pg-boss take only transaction-scoped advisory locks (`pg_advisory_xact_lock`), which are released at commit and work under transaction pooling. pg-boss uses `LISTEN` only when `useListenNotify` is turned on, and Tail leaves it off. Tail's Postgres driver does use named prepared statements, so use PgBouncer 1.21 or later with `max_prepared_statements` set, for example `max_prepared_statements = 200`.

Live updates are the one part of Tail that uses `LISTEN`: each web pod keeps one connection listening on the `tail_issue_changes` channel so open pages refresh when issues change. Under transaction pooling PgBouncer may hand that connection's server backend to another client between transactions, and the listen stops receiving. Set `DATABASE_LISTEN_URL` to a URL that reaches Postgres directly, or through a PgBouncer pool in session mode; with Helm, put it in the database Secret and set `database.listenUrlKey` to its key. Announcing a change (`pg_notify` inside the change's transaction) works through transaction pooling, so `DATABASE_URL` stays on the pooler. Without `DATABASE_LISTEN_URL`, Tail listens on `DATABASE_URL`, and behind transaction pooling pages stop updating on their own until reloaded; nothing else breaks.

**Statement pooling** does not work: Tail runs multi-statement transactions.

CI does not run Tail behind PgBouncer. If you do, tell us how it went in an issue.

## What isn't covered

- Postgres itself, as above.
- The S3 store's own availability. Use a managed service or a replicated store.
- One Tail install across several clusters or regions.
