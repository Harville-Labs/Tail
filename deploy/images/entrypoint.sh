#!/bin/sh
set -eu

case "${1:-}" in
  web) exec bun apps/web/build/index.js ;;
  worker) exec bun apps/worker/src/main.ts ;;
  migrate) exec bun packages/server/src/db/migrate.ts ;;
  *)
    echo "usage: tail web|worker|migrate (got '${1:-}'). web serves on :3000, worker runs jobs with /healthz on :8080, migrate applies database migrations and exits." >&2
    exit 64
    ;;
esac
