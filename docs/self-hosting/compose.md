# Self-hosting with Docker Compose

One host runs Postgres 18, a one-shot migration, the web app, and the worker. You need Docker with Compose v2.

## Install

```sh
git clone https://github.com/Harville-Labs/Tail.git
cd Tail/deploy/compose
cp .env.example .env
```

Edit `.env` and set the three required values:

```sh
TAIL_SECRET_KEY=$(openssl rand -base64 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
ORIGIN=https://tail.example.com
```

Pin `TAIL_IMAGE` to a release, for example `ghcr.io/harville-labs/tail:0.1.0`. Then start the stack:

```sh
docker compose up -d --wait
```

`--wait` returns once Postgres, the web app, and the worker report healthy and the migration has exited. Open `ORIGIN` and create an account. The first account becomes the instance admin.

To build the image from your checkout instead of pulling it, run `docker compose up -d --wait --build`.

## TLS and a reverse proxy

The web app listens on `127.0.0.1:3000` (`TAIL_BIND`, `TAIL_PORT`). Put a reverse proxy that terminates TLS in front of it and set `ORIGIN` to the `https://` URL. With Caddy:

```
tail.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

Open pages update live over a long-lived `GET /live` server-sent event stream. Caddy passes it through as is. Other proxies must not buffer it and must allow an idle read of at least 30 seconds; Tail sends a heartbeat every 25 seconds and an `X-Accel-Buffering: no` header, which nginx honors.

Sign-in and the intake endpoint are rate-limited per client IP. Tell Tail which header your proxy writes the client's address into, or every client looks like the proxy:

```sh
TAIL_TRUSTED_PROXY_HEADER=x-forwarded-for
```

Caddy replaces any `X-Forwarded-For` a client sends with the address it sees, so the header holds one address. Set this only when a proxy you run always sets the header, and keep `TAIL_BIND=127.0.0.1` so clients can't reach Tail around it.

## Configuration

`.env.example` lists every setting the stack passes to Tail. [configuration.md](../configuration.md) describes each one. After changing `.env`, run `docker compose up -d --wait` again.

## Upgrade

Back up first (below). Then set `TAIL_IMAGE` to the new release and run:

```sh
docker compose pull
docker compose up -d --wait
```

The `migrate` service runs before the new web app and worker start, and they don't start if it fails. `docker compose logs migrate` says why.

After upgrading, open **Instance admin → GitHub App**. When the GitHub App needs changes that only GitHub can make, it lists them; see [Updating an older app](../integrations/github.md#updating-an-older-app).

## Back up

Three things hold your data: the database, the `attachments` volume (or your bucket, see [storage.md](storage.md#back-up)), and `TAIL_SECRET_KEY`. Without the key, stored GitHub, GitLab, Slack, and Discord secrets can't be decrypted. Keep a copy of `.env` somewhere safe.

```sh
docker compose exec -T postgres pg_dump -U tail -Fc tail > tail-$(date +%F).dump
```

## Restore

With the same `.env` the backup came from. This replaces the database:

```sh
docker compose stop web worker
docker compose exec -T postgres dropdb -U tail --force tail
docker compose exec -T postgres createdb -U tail tail
docker compose exec -T postgres pg_restore -U tail -d tail < tail-2026-01-31.dump
docker compose up -d --wait
```

## Stop and remove

`docker compose down` stops the stack and keeps the database volume. `docker compose down -v` also deletes the database.
