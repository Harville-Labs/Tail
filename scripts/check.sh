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
if [ -z "${TEST_S3_ENDPOINT:-}" ]; then
  docker compose up -d --wait s3
  TEST_S3_ENDPOINT="http://127.0.0.1:${TAIL_S3_PORT:-58333}"
fi
export TEST_DATABASE_URL TEST_S3_ENDPOINT

scripts/check-code.sh
scripts/check-file-length.sh
scripts/check-boundaries.sh
scripts/check-migrations.sh
scripts/check-new-comments.sh
