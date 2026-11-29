#!/bin/sh
# Install the Helm chart on the current kubectl cluster (CI's kind) with the image tail:ci
# already loaded, then check it works: the migration Job succeeded, /healthz answers on every
# web and worker pod, and a client in the cluster signs up, creates a project, a token, and an
# issue through REST. The ha configuration also deletes a web pod while requests run and
# fails if any request fails.
#
#   scripts/kind-e2e.sh bundled   # bundled Postgres, 1 web, 1 worker, attachments on a volume
#   scripts/kind-e2e.sh ha        # external Postgres, SeaweedFS S3, 3 web, 2 worker
#
# Never point this at a cluster you care about: it creates the namespaces tail and deps.
set -eu
cd "$(dirname "$0")/.."

config="${1:?usage: scripts/kind-e2e.sh bundled|ha}"
ns=tail
origin=http://tail.test
web=http://tail-web:3000
started=$(date +%s)

step() { echo "kind-e2e [$(($(date +%s) - started))s]: $*"; }

dump() {
  echo "--- pods" >&2
  kubectl get pods -A -o wide >&2 || true
  echo "--- events" >&2
  kubectl -n "$ns" get events --sort-by=.lastTimestamp >&2 || true
  for namespace in "$ns" deps; do
    for pod in $(kubectl -n "$namespace" get pods -o name 2>/dev/null); do
      echo "--- logs $namespace/$pod" >&2
      kubectl -n "$namespace" logs "$pod" --all-containers --tail=80 >&2 || true
    done
  done
}
trap 'status=$?; [ "$status" -eq 0 ] || dump; exit "$status"' EXIT

fail() {
  echo "kind-e2e: $1" >&2
  exit 1
}

deps() {
  kubectl create namespace deps
  kubectl -n deps apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: { name: postgres }
spec:
  selector: { matchLabels: { app: postgres } }
  template:
    metadata: { labels: { app: postgres } }
    spec:
      containers:
        - name: postgres
          image: postgres:18-alpine
          env:
            - { name: POSTGRES_USER, value: tail }
            - { name: POSTGRES_PASSWORD, value: tail }
            - { name: POSTGRES_DB, value: tail }
          ports: [{ containerPort: 5432 }]
          readinessProbe:
            exec: { command: ["pg_isready", "-h", "127.0.0.1", "-U", "tail", "-d", "tail"] }
            periodSeconds: 2
          volumeMounts: [{ name: data, mountPath: /var/lib/postgresql }]
      volumes: [{ name: data, emptyDir: {} }]
---
apiVersion: v1
kind: Service
metadata: { name: postgres }
spec:
  selector: { app: postgres }
  ports: [{ port: 5432 }]
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: s3 }
spec:
  selector: { matchLabels: { app: s3 } }
  template:
    metadata: { labels: { app: s3 } }
    spec:
      # SeaweedFS reads S3_PORT, which a Service named s3 would set to tcp://...
      enableServiceLinks: false
      containers:
        - name: seaweedfs
          image: chrislusf/seaweedfs:4.55
          args: ["mini", "-dir=/data", "-bucket=tail", "-ip.bind=0.0.0.0"]
          env:
            - { name: AWS_ACCESS_KEY_ID, value: tail }
            - { name: AWS_SECRET_ACCESS_KEY, value: tail-e2e-secret }
          ports: [{ containerPort: 8333 }]
          readinessProbe:
            httpGet: { path: /healthz, port: 8333 }
            periodSeconds: 2
          volumeMounts: [{ name: data, mountPath: /data }]
      volumes: [{ name: data, emptyDir: {} }]
---
apiVersion: v1
kind: Service
metadata: { name: s3 }
spec:
  selector: { app: s3 }
  ports: [{ port: 8333 }]
EOF
  kubectl -n deps rollout status deploy/postgres deploy/s3 --timeout=180s
  kubectl -n "$ns" create secret generic tail-database \
    --from-literal=DATABASE_URL=postgres://tail:tail@postgres.deps.svc:5432/tail
  kubectl -n "$ns" create secret generic tail-s3 \
    --from-literal=S3_ACCESS_KEY_ID=tail --from-literal=S3_SECRET_ACCESS_KEY=tail-e2e-secret
}

kubectl create namespace "$ns"
case "$config" in
  bundled)
    web_replicas=1
    worker_replicas=1
    set --
    ;;
  ha)
    web_replicas=3
    worker_replicas=2
    step "starting external Postgres and SeaweedFS"
    deps
    set -- \
      --set postgresql.enabled=false --set database.existingSecret=tail-database \
      --set storage.driver=s3 --set storage.s3.endpoint=http://s3.deps.svc:8333 \
      --set storage.s3.bucket=tail --set storage.s3.forcePathStyle=true \
      --set storage.s3.existingSecret=tail-s3
    ;;
  *) fail "unknown configuration $config; use bundled or ha" ;;
esac

step "installing the chart ($config)"
helm install tail deploy/helm/tail -n "$ns" --wait --wait-for-jobs --timeout 6m \
  --set origin="$origin" \
  --set image.repository=tail --set image.tag=ci --set image.pullPolicy=Never \
  --set web.replicas="$web_replicas" --set worker.replicas="$worker_replicas" "$@"

[ "$(kubectl -n "$ns" get job tail-migrate -o jsonpath='{.status.succeeded}')" = 1 ] \
  || fail "the migration Job did not succeed"
step "migration Job succeeded"

check_health() {
  component=$1 port=$2 want=$3
  pods=$(kubectl -n "$ns" get pods -l "app.kubernetes.io/component=$component" \
    --field-selector=status.phase=Running -o name)
  count=$(echo "$pods" | grep -c . || true)
  [ "$count" -eq "$want" ] || fail "$count $component pods are running, want $want"
  for pod in $pods; do
    kubectl -n "$ns" exec "$pod" -- bun -e \
      "const r = await fetch('http://127.0.0.1:$port/healthz'); process.exit(r.ok ? 0 : 1)" \
      || fail "$pod /healthz did not return 2xx"
    step "$pod /healthz ok"
  done
}
check_health web 3000 "$web_replicas"
check_health worker 8080 "$worker_replicas"

if [ "$config" = ha ]; then
  [ "$(kubectl -n "$ns" get pdb -o name | wc -l)" -eq 2 ] || fail "want PodDisruptionBudgets for web and worker"
  nodes=$(kubectl -n "$ns" get pods -l app.kubernetes.io/component=web -o jsonpath='{.items[*].spec.nodeName}' | tr ' ' '\n' | sort -u | wc -l)
  [ "$nodes" -gt 1 ] || fail "every web pod landed on one node; the topology spread did nothing"
  step "PodDisruptionBudgets present; web spread over $nodes nodes"
fi

kubectl -n "$ns" run client --image=curlimages/curl:8.11.1 --restart=Never --command -- sleep 3600
kubectl -n "$ns" wait --for=condition=Ready pod/client --timeout=120s

step "signing up and creating a project, a token, and an issue"
token=$(kubectl -n "$ns" exec -i client -- sh -s "$web" "$origin" <<'EOF'
set -eu
web=$1 origin=$2 jar=/tmp/jar
curl -fsS -o /dev/null -c "$jar" -H "origin: $origin" -H 'content-type: application/json' \
  -d '{"name":"CI","email":"ci@example.test","password":"correct horse battery"}' \
  "$web/api/auth/sign-up/email"
created=$(curl -fsS -b "$jar" -H "origin: $origin" -H 'x-sveltekit-action: true' \
  --data-urlencode key=CI --data-urlencode name=CI --data-urlencode description= "$web/projects/new")
echo "$created" | grep -q '"location":"/projects/CI"' \
  || { echo "creating the project answered $created" >&2; exit 1; }
token=$(curl -fsS -b "$jar" -H "origin: $origin" -H 'x-sveltekit-action: true' \
  --data-urlencode name=ci --data-urlencode scope=write "$web/settings/tokens?/create" \
  | grep -o 'tail_pat_[A-Za-z0-9_-]*' | head -n 1)
[ -n "$token" ] || { echo "creating a token returned none" >&2; exit 1; }
curl -fsS -o /dev/null -H "authorization: Bearer $token" -H 'content-type: application/json' \
  -d '{"title":"Created by the kind install test"}' "$web/api/v1/projects/CI/issues"
echo "$token"
EOF
)
step "issue CI-1 created through REST"

if [ "$config" = ha ]; then
  step "sending requests while deleting a web pod"
  kubectl -n "$ns" exec -i client -- sh -s "$web" "$token" >"${TMPDIR:-/tmp}/kind-e2e-load.log" 2>&1 <<'EOF' &
set -u
web=$1 token=$2 failures=0
for i in $(seq 1 80); do
  if [ $((i % 4)) -eq 0 ]; then
    code=$(curl -sS -o /dev/null -w '%{http_code}' -m 10 -H "authorization: Bearer $token" \
      -H 'content-type: application/json' -d "{\"title\":\"Load $i\"}" "$web/api/v1/projects/CI/issues")
    want=201
  else
    code=$(curl -sS -o /dev/null -w '%{http_code}' -m 10 -H "authorization: Bearer $token" \
      "$web/api/v1/projects/CI/issues")
    want=200
  fi
  [ "$code" = "$want" ] || { failures=$((failures + 1)); echo "request $i answered $code, want $want"; }
  sleep 0.25
done
echo "requests failed: $failures of 80"
[ "$failures" -eq 0 ]
EOF
  load=$!
  sleep 5
  victim=$(kubectl -n "$ns" get pods -l app.kubernetes.io/component=web -o name | head -n 1)
  kubectl -n "$ns" delete "$victim" --wait=false
  step "deleted $victim"
  load_status=0
  wait "$load" || load_status=$?
  cat "${TMPDIR:-/tmp}/kind-e2e-load.log"
  [ "$load_status" -eq 0 ] || fail "requests failed while a web pod was deleted"
  kubectl -n "$ns" wait --for=delete "$victim" --timeout=90s
  kubectl -n "$ns" rollout status deploy/tail-web --timeout=120s
  check_health web 3000 "$web_replicas"
fi

step "passed ($config)"
