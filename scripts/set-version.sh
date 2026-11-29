#!/bin/sh
# Sets Tail's version everywhere it is recorded: every package.json and the Helm chart.
# The Release workflow runs it; run it by hand only to check what a release would change.
# Usage: scripts/set-version.sh 1.2.3
set -eu
cd "$(dirname "$0")/.."

version=${1:?Usage: scripts/set-version.sh <version>, like 1.2.3 or 1.2.3-rc.1}
if ! printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'; then
  echo "'$version' is not a release version. Use SemVer like 1.2.3 or 1.2.3-rc.1, with no leading v." >&2
  exit 1
fi

for file in package.json packages/*/package.json apps/*/package.json; do
  jq --arg v "$version" '. as $p | {name: $p.name, version: $v} + ($p | del(.name, .version))' "$file" >"$file.tmp"
  mv "$file.tmp" "$file"
done

chart=deploy/helm/tail/Chart.yaml
sed -e "s/^version: .*/version: $version/" -e "s/^appVersion: .*/appVersion: \"$version\"/" "$chart" >"$chart.tmp"
mv "$chart.tmp" "$chart"
