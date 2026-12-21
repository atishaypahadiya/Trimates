#!/usr/bin/env bash
# Scans every twin of the live database fixtures with --live-db against a
# database on 127.0.0.1 and scores it (scripts/live-db-check.js): one line
# per twin, PASS or FAIL. Development and CI (.github/workflows/kerckhoffs-live-db.yml);
# not part of npm test, since it needs Docker.
#
# --stack stub: the pinned postgres image from scripts/pg-check.sh, with
# Supabase's stand-in from scripts/pg-probe.js, as the loop's acceptance
# tests build it. --stack supabase: a real local Supabase from the Supabase
# CLI at SUPABASE_CLI_VERSION, the database alone.
#
# Usage: bash scripts/live-db-check.sh --stack stub|supabase
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$ROOT/dist/live-db"
# Kept equal to the version in .github/workflows/kerckhoffs-live-db.yml, so a local
# run and CI build the same stack.
SUPABASE_CLI_VERSION="3.7.0"
# The project the CLI starts, shared by every twin: one stack, reset per twin.
PROJECT_ID="kerckhoffs-live-db"

usage() { echo "usage: bash scripts/live-db-check.sh --stack stub|supabase" >&2; exit 64; }
STACK=""
while [ $# -gt 0 ]; do
  case "$1" in
    --stack) [ $# -ge 2 ] || usage; STACK="$2"; shift 2 ;;
    *) usage ;;
  esac
done
case "$STACK" in stub|supabase) ;; *) usage ;; esac

if ! docker info >/dev/null 2>&1; then
  echo "live-db-check: Docker is not running" >&2
  exit 1
fi
mkdir -p "$WORK"

if [ "$STACK" = "stub" ]; then
  IMAGE="$(sed -n 's/^IMAGE="\([^"]*\)"$/\1/p' "$ROOT/scripts/pg-check.sh")"
  NAME="kerckhoffs-live-db-$$"
  # New on every run and never written to a file. It holds characters a URL
  # must percent-encode, so a leak of the raw or the encoded form is caught.
  PASSWORD="k@$(node -e 'process.stdout.write(require("crypto").randomBytes(9).toString("hex"))'):%/"
  # -v: --rm keeps the anonymous data volume when the container is removed
  # by force, and each run would leave one behind.
  cleanup() { docker rm -f -v "$NAME" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  # The scan needs a TCP port, so unlike pg-check.sh the container has a
  # network, published on 127.0.0.1 only.
  docker run -d --rm --name "$NAME" -p 127.0.0.1::5432 \
    -e POSTGRES_PASSWORD="$PASSWORD" -e POSTGRES_HOST_AUTH_METHOD=md5 \
    "$IMAGE" >/dev/null
  ready=0
  for _ in $(seq 1 90); do
    # The image initialises with a temporary server and then restarts; only
    # the server after "init process complete" is the one to use.
    if docker logs "$NAME" 2>&1 | grep -q 'PostgreSQL init process complete' \
      && docker exec "$NAME" psql -U postgres -XAtqc 'select 1' >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 1
  done
  if [ "$ready" != "1" ]; then
    echo "live-db-check: Postgres did not start" >&2
    exit 1
  fi
  PORT="$(docker port "$NAME" 5432/tcp | sed -n 's/^127\.0\.0\.1:\([0-9][0-9]*\)$/\1/p' | head -n 1)"
  if [ -z "$PORT" ]; then
    echo "live-db-check: no port published on 127.0.0.1" >&2
    exit 1
  fi
  KERCKHOFFS_CHECK_DB_PASSWORD="$PASSWORD" node "$ROOT/scripts/live-db-check.js" stub "$NAME" "$PORT"
  exit 0
fi

if ! command -v supabase >/dev/null 2>&1; then
  echo "live-db-check: the Supabase CLI is not on PATH (version $SUPABASE_CLI_VERSION: npm install --prefix dist/supabase-cli supabase@$SUPABASE_CLI_VERSION)" >&2
  exit 1
fi
HAVE="$(supabase --version 2>/dev/null | head -n 1 | tr -d '[:space:]')"
if [ "$HAVE" != "$SUPABASE_CLI_VERSION" ]; then
  echo "live-db-check: the Supabase CLI is $HAVE; this harness is pinned to $SUPABASE_CLI_VERSION" >&2
  exit 1
fi

PROJECT="$WORK/supabase-project"
rm -rf "$PROJECT"
mkdir -p "$PROJECT/supabase/migrations"
cat >"$PROJECT/supabase/config.toml" <<EOF
project_id = "$PROJECT_ID"

[db]
port = 54322
major_version = 17

[db.seed]
enabled = true
sql_paths = ["./seed.sql"]
EOF
: >"$PROJECT/supabase/seed.sql"

# The CLI publishes its ports with no host address, which Docker binds on
# every interface, and the planted twins must never be reachable from the
# network. A network whose default binding is 127.0.0.1 keeps them on loopback.
NETWORK="kerckhoffs-live-db-$$"
cleanup() {
  supabase stop --no-backup --workdir "$PROJECT" --network-id "$NETWORK" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$NETWORK" >/dev/null
if [ "$(docker network inspect "$NETWORK" --format '{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}')" != "127.0.0.1" ]; then
  echo "live-db-check: the Docker network does not bind on 127.0.0.1" >&2
  exit 1
fi
# Only the database, and what the CLI needs to build it: every check reads
# Postgres alone.
supabase start --workdir "$PROJECT" --network-id "$NETWORK" \
  -x gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
# The network's binding option is a promise; the published ports are the
# proof. Every container on the network may publish on 127.0.0.1 only, and
# the database must publish at all. The trap tears the stack down.
on_loopback_only() { [ -n "$1" ] && ! grep -qvE -- '-> 127\.0\.0\.1:[0-9]+$' <<<"$1"; }
for c in $(docker ps --filter "network=$NETWORK" --format '{{.Names}}'); do
  published="$(docker port "$c")"
  if [ "$c" = "supabase_db_$PROJECT_ID" ] && [ -z "$published" ]; then
    echo "live-db-check: $c publishes no port" >&2; exit 1
  fi
  if [ -n "$published" ] && ! on_loopback_only "$published"; then
    echo "live-db-check: $c is published beyond 127.0.0.1:" >&2; echo "$published" >&2; exit 1
  fi
done
KERCKHOFFS_CHECK_NETWORK="$NETWORK" node "$ROOT/scripts/live-db-check.js" supabase "supabase_db_$PROJECT_ID" "$PROJECT"
