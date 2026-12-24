#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

bunx biome ci .
for dir in packages/domain packages/server apps/worker; do
  (cd "$dir" && ../../node_modules/.bin/tsc -p .)
done
(cd apps/web && bun run check)
bun test
