#!/bin/sh
# Everything CI runs. Must pass before every commit.
set -eu
cd "$(dirname "$0")/.."

if [ -z "${TEST_DATABASE_URL:-}" ]; then
  docker compose up -d --wait db
  docker compose exec -T db sh -c \
    "psql -U tail -d tail -tc \"select 1 from pg_database where datname = 'tail_test'\" | grep -q 1 || createdb -U tail tail_test"
  TEST_DATABASE_URL="postgres://tail:tail@localhost:${TAIL_DB_PORT:-55432}/tail_test"
fi
export TEST_DATABASE_URL

bunx biome ci .
for dir in packages/domain packages/server apps/worker; do
  (cd "$dir" && ../../node_modules/.bin/tsc -p .)
done
(cd apps/web && bun run check)
bun test
scripts/check-file-length.sh
