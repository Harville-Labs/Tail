#!/bin/sh
set -eu
cd "$(dirname "$0")/../packages/server"

scratch=$(mktemp -d .migration-check.XXXXXX)
trap 'rm -rf "$scratch"' EXIT
cp -R drizzle "$scratch/drizzle"
../../node_modules/.bin/drizzle-kit generate --dialect postgresql \
  --schema ./src/db/schema/index.ts --out "$scratch/drizzle" </dev/null >/dev/null 2>"$scratch/stderr" || true

if [ -s "$scratch/stderr" ] || ! diff -r drizzle "$scratch/drizzle" >/dev/null; then
  head -n 1 "$scratch/stderr" >&2
  diff -rq drizzle "$scratch/drizzle" | sed "s|$scratch/drizzle|<generated>|" >&2 || true
  echo "error: packages/server/drizzle does not match src/db/schema. Run \`bun run db:generate\` and commit the migration it writes; never hand-edit packages/server/drizzle." >&2
  exit 1
fi
echo "migrations ok"
