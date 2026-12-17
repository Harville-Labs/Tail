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
forbid "packages/server must not import SvelteKit. Keep framework code in apps/web and pass plain values to services." \
  "from '(@sveltejs/|\\\$app/|\\\$env/)" '^$' 'packages/server'
forbid "apps/web reads and writes data only through packages/server/src/services. Add or extend a service instead of querying the database." \
  "from '(drizzle-orm|postgres|@tail/server/db)" '^$' 'apps/web/src' ':!*.test.ts'
forbid "Record issue events with recordActivity() from services/activity.ts inside the change's transaction. It also queues chat notifications and inbox and email alerts." \
  'insert\((schema\.)?issueEvents\)' '^$' 'packages' 'apps' ':!packages/server/src/services/activity.ts'
forbid "Sync logic must not branch on the provider. Put the difference behind IssueProvider in packages/server/src/providers." \
  "'(github|gitlab)'" '^$' 'packages/server/src/sync' ':!*.test.ts' ':!packages/server/src/sync/chaos' \
  ':!packages/server/src/sync/fake-*.ts' ':!packages/server/src/sync/github-app-webhook.ts' ':!packages/server/src/sync/index.ts'
forbid "packages/server sends HTTP through an injected fetch so tests can replay recorded responses. Take fetch as a parameter instead of calling the global." \
  '(^|[^.[:alnum:]_])fetch\(' '^$' 'packages/server/src' ':!*.test.ts'
forbid "Don't render HTML strings in apps/web. Render Markdown through Sivir's components, which sanitize links and images." \
  '\{@html|innerHTML' '^$' 'apps/web/src'
forbid "Import app code as #lib/...ts (the imports field in apps/web/package.json), not \$lib." \
  "from '\\\$lib" '^$' 'apps/web/src'

[ "$failed" = 0 ] && echo "boundaries ok"
exit "$failed"
