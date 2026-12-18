#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

base=$(git merge-base HEAD "${CHECK_BASE:-origin/main}")
hits=$(git diff -U0 "$base" -- '*.ts' '*.svelte' | awk '
  function comment(line) { return line ~ /^[[:space:]]*(\/\/|\/\*|\*|<!--)/ && line !~ /biome-ignore/ }
  function flush() { if (added > removed) printf "%s", lines; added = 0; removed = 0; lines = "" }
  /^\+\+\+ b\// { flush(); file = substr($2, 3); next }
  /^@@/ { flush(); next }
  /^-/ && !/^---/ { if (comment(substr($0, 2))) removed++; next }
  /^\+/ { if (comment(substr($0, 2))) { added++; lines = lines file ": " substr($0, 2) "\n" } }
  END { flush() }')
if [ -n "$hits" ]; then
  printf '%s\n' "$hits" >&2
  echo "error: this change adds comments. Say it with a name, a type, or a test instead, then delete the comment. A lint suppression may stay as // biome-ignore with its reason." >&2
  exit 1
fi
echo "new comments ok"
