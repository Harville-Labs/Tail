# Self-hosting on Kubernetes with Helm

The chart runs the web app and the worker as Deployments, applies migrations in a Job once per release, and can run Postgres for you. You need Helm 3.8 or later and a cluster with a default StorageClass (for the bundled Postgres).

## Install

```sh
helm install tail oci://ghcr.io/harville-labs/charts/tail \
  --version 0.1.0 \
  --namespace tail --create-namespace \
  --set origin=https://tail.example.com \
  --set ingress.enabled=true \
  --set ingress.className=nginx \
  --set ingress.tlsSecretName=tail-tls
```

`origin` is the URL people open Tail at. The ingress host defaults to its host name. Open it and create an account; the first account becomes the instance admin.

Without an ingress, try it with a port-forward and `--set origin=http://localhost:3000`:

```sh
kubectl -n tail port-forward svc/tail-web 3000
```

On install the chart generates `TAIL_SECRET_KEY` and the bundled Postgres password into the Secret `tail-generated`, and keeps them on every upgrade. Uninstalling leaves that Secret in place so a reinstall can still read the data.

## Your own Postgres

Use Postgres 18 or later. Store its URL in a Secret and point the chart at it:

```sh
kubectl -n tail create secret generic tail-database \
  --from-literal=DATABASE_URL='postgres://tail:PASSWORD@db.internal:5432/tail'

helm install tail oci://ghcr.io/harville-labs/charts/tail -n tail \
  --set origin=https://tail.example.com \
  --set postgresql.enabled=false \
  --set database.existingSecret=tail-database
```

With your own database the migration Job runs before install and before each upgrade. With the bundled one it runs after install, once Postgres accepts connections, so the web app may answer errors for the first few seconds of a new install.

## Your own secret key

To manage `TAIL_SECRET_KEY` yourself, for example from a secrets manager:

```sh
kubectl -n tail create secret generic tail-secret-key \
  --from-literal=TAIL_SECRET_KEY="$(openssl rand -base64 32)"
```

and set `secretKey.existingSecret=tail-secret-key`.

## Attachments

Attachments go on a PersistentVolumeClaim by default, which limits the chart to one web replica unless the volume is ReadWriteMany. The `storage` values switch to an S3-compatible bucket. [storage.md](storage.md) covers both.

## Several replicas

Web and worker scale out with `web.replicas` (or `web.autoscaling`) and `worker.replicas`. The chart adds PodDisruptionBudgets, spreads pods across nodes and zones, and rolls updates without dropping requests. [high-availability.md](high-availability.md) covers the settings, external Postgres, and PgBouncer.

## Other settings

Slack, Discord, OIDC sign-in ([sso.md](sso.md)), and any other variable in [configuration.md](../configuration.md) go through `extraEnv` (plain values) and `extraEnvFrom` (Secrets you manage):

```yaml
extraEnvFrom:
  - secretRef:
      name: tail-integrations # holds SLACK_SIGNING_SECRET, SLACK_CLIENT_ID, ...
extraEnv:
  - name: DISCORD_APPLICATION_ID
    value: "123456789012345678"
```

`values.yaml` holds every value with its default. `values.schema.json` describes them, and rejects unknown ones.

## Client IP and rate limits

Sign-in and the intake endpoint are rate-limited per client IP. Behind an ingress every client looks like the ingress until you set `trustedProxyHeader` to the header the ingress writes the client's address into. ingress-nginx and Traefik set `x-real-ip`:

```sh
--set trustedProxyHeader=x-real-ip
```

Set it only when the ingress always sets that header, and use `networkPolicy.webFrom` so nothing else can reach the web pods and pick its own address.

## Network policy

`networkPolicy.enabled` (on by default) denies traffic into every Tail pod except the web app on port 3000, and lets only Tail's own pods reach the bundled Postgres, which gets no egress. Web and worker keep egress so they can reach GitHub, GitLab, Slack, and Discord. Limit who reaches the web app to your ingress controller with `networkPolicy.webFrom`:

```yaml
networkPolicy:
  webFrom:
    - namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: ingress-nginx
```

NetworkPolicy only works when your cluster's network plugin enforces it.

## Upgrade

Back up first (below). Then:

```sh
helm upgrade tail oci://ghcr.io/harville-labs/charts/tail -n tail --version 0.2.0 --reuse-values
```

The migration Job runs before the new pods roll out. If it fails, the upgrade stops and the old pods keep serving; `kubectl -n tail logs job/tail-migrate` says why.

After upgrading, open **Instance admin → GitHub App**. When the GitHub App needs changes that only GitHub can make, it lists them; see [Updating an older app](../integrations/github.md#updating-an-older-app).

## Back up

Keep a copy of `TAIL_SECRET_KEY`; without it, stored integration secrets can't be decrypted:

```sh
kubectl -n tail get secret tail-generated -o jsonpath='{.data.secret-key}' | base64 -d
```

Dump the bundled database:

```sh
kubectl -n tail exec tail-postgresql-0 -- pg_dump -U tail -Fc tail > tail-$(date +%F).dump
```

With your own Postgres, back it up the way you back up that server. Back up the attachment volume or bucket at the same time ([storage.md](storage.md#back-up)).

## Restore

Into the bundled Postgres, with the `TAIL_SECRET_KEY` the backup came from. This replaces the database:

```sh
kubectl -n tail scale deployment/tail-web deployment/tail-worker --replicas=0
kubectl -n tail exec tail-postgresql-0 -- dropdb -U tail --force tail
kubectl -n tail exec tail-postgresql-0 -- createdb -U tail tail
kubectl -n tail exec -i tail-postgresql-0 -- pg_restore -U tail -d tail < tail-2026-01-31.dump
kubectl -n tail scale deployment/tail-web deployment/tail-worker --replicas=1
```

## Health

The web app serves `GET /healthz` on port 3000 and the worker on `worker.healthPort` (default 8080). Each answers 200 when it can reach the database and 503 when it can't.
