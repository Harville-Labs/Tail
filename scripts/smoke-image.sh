#!/bin/sh
# Start a built Tail image against a throwaway Postgres and check that migrate exits 0,
# the worker reports healthy, and the web app serves a page and a static asset.
# Catches a runtime file or dependency missing from the image.
#
#   scripts/smoke-image.sh tail:dev
set -eu

image="${1:?usage: scripts/smoke-image.sh <image>}"
name="tail-smoke-$$"
db_url="postgres://tail:tail@$name-db:5432/tail"
secret_key=$(openssl rand -base64 32)

cleanup() {
  docker rm -f "$name-db" "$name-web" "$name-worker" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "smoke: $1" >&2
  for container in "$name-web" "$name-worker"; do
    echo "--- docker logs $container" >&2
    docker logs "$container" >&2 2>&1 || true
  done
  exit 1
}

run_tail() {
  docker run --network "$name" --read-only --tmpfs /tmp --cap-drop ALL \
    --security-opt no-new-privileges:true \
    -e DATABASE_URL="$db_url" \
    -e TAIL_SECRET_KEY="$secret_key" \
    -e ORIGIN=http://localhost:3000 \
    "$@"
}

fetch_in() {
  docker exec "$1" bun -e "const r = await fetch('$2'); process.exit(r.ok ? 0 : 1)" 2>/dev/null
}

wait_ok() {
  i=0
  until fetch_in "$1" "$2"; do
    [ "$(docker inspect -f '{{.State.Running}}' "$1")" = true ] || fail "$1 exited"
    i=$((i + 1))
    [ "$i" -lt 60 ] || fail "$2 in $1 did not return 2xx within 60 seconds"
    sleep 1
  done
}

docker network create "$name" >/dev/null
docker run -d --name "$name-db" --network "$name" \
  -e POSTGRES_USER=tail -e POSTGRES_PASSWORD=tail -e POSTGRES_DB=tail \
  postgres:18-alpine >/dev/null
i=0
until docker exec "$name-db" pg_isready -h 127.0.0.1 -U tail -d tail >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || fail "Postgres did not start within 60 seconds"
  sleep 1
done

run_tail --rm "$image" migrate || fail "migrate exited non-zero"
echo "smoke: migrate exited 0"

run_tail -d --name "$name-worker" "$image" worker >/dev/null
run_tail -d --name "$name-web" "$image" web >/dev/null

wait_ok "$name-worker" http://127.0.0.1:8080/healthz
echo "smoke: worker /healthz ok"
wait_ok "$name-web" http://127.0.0.1:3000/healthz
echo "smoke: web /healthz ok"
fetch_in "$name-web" http://127.0.0.1:3000/sign-in || fail "web did not render /sign-in"
echo "smoke: web rendered /sign-in"
asset=$(docker exec "$name-web" bun -e \
  "const h = await (await fetch('http://127.0.0.1:3000/sign-in')).text(); console.log(h.match(/\/_app\/immutable\/[^\"]+\.js/)?.[0] ?? '')")
[ -n "$asset" ] || fail "/sign-in links no /_app/immutable script"
docker exec "$name-web" bun -e "const r = await fetch('http://127.0.0.1:3000$asset');
  process.exit(r.ok && r.headers.get('content-type')?.includes('javascript') ? 0 : 1)" \
  || fail "web did not serve $asset as JavaScript"
echo "smoke: web served $asset"
