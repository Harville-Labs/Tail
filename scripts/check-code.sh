#!/bin/sh
# Lint, type checks, and tests. DB tests skip unless TEST_DATABASE_URL is set.
# scripts/check.sh runs this with a database; the image build runs it without one.
set -eu
cd "$(dirname "$0")/.."

bunx biome ci .
for dir in packages/domain packages/server apps/worker; do
  (cd "$dir" && ../../node_modules/.bin/tsc -p .)
done
(cd apps/web && bun run check)
bun test
