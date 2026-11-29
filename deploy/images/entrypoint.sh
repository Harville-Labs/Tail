#!/bin/sh
set -eu

case "${1:-}" in
  web)
    # SvelteKit refuses bodies over BODY_SIZE_LIMIT; leave room for an attachment at
    # the cap sent base64-encoded over MCP.
    BODY_SIZE_LIMIT="${BODY_SIZE_LIMIT:-$(( ${ATTACHMENT_MAX_BYTES:-26214400} * 4 / 3 + 1048576 ))}"
    export BODY_SIZE_LIMIT
    exec bun apps/web/build/index.js
    ;;
  worker) exec bun apps/worker/main.js ;;
  migrate) exec bun packages/server/src/db/migrate.js ;;
  *)
    echo "usage: tail web|worker|migrate (got '${1:-}'). web serves on :3000, worker runs jobs with /healthz on :8080, migrate applies database migrations and exits." >&2
    exit 64
    ;;
esac
