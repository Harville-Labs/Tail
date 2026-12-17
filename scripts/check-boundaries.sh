#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

failed=0

forbid() {
  message=$1
  pattern=$2
  allowed=$3
  shift 3
  hits=$(git grep --untracked -nE "$pattern" -- "$@" | grep -vE "$allowed" || true)
  if [ -n "$hits" ]; then
    printf '%s\n' "$hits" >&2
    printf 'error: %s\n\n' "$message" >&2
    failed=1
  fi
}

forbid "packages/domain is pure: it imports only zod and its own files. Move I/O and other dependencies to packages/server." \
  "(from|import) '[^.]" "'(zod|bun:test)'" 'packages/domain/src'

[ "$failed" = 0 ] && echo "boundaries ok"
exit "$failed"
