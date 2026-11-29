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

scripts/check-code.sh
scripts/check-file-length.sh
