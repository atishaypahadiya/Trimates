#!/usr/bin/env bash
# Starts plain Postgres in Docker, with no network at all, and runs
# scripts/pg-check.js against it: the row-level security, view, function and
# column privilege fixtures, checked by Postgres's own engine, and every
# fixture's migrations applied (fixtures/CATALOGUE.md,
# "Database for row-level security"). Development and CI only
# (.github/workflows/kerckhoffs-postgres.yml); not part of npm test, since it needs
# Docker.
#
# The image is pinned by digest: the same image here and in CI. The
# container runs with --network none and publishes no port; the check
# talks to it only through docker exec and psql inside it. It is removed on
# exit.
#
# Usage: bash scripts/pg-check.sh
set -euo pipefail

# postgres:17.11 (Debian trixie), multi-architecture index, built 5 November 2026.
IMAGE="postgres:17.11@sha256:ff87138949ad9a46f32ff23bd6852b52ce024a13dffe9b4087be98292cdd3b4f"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAME="kerckhoffs-pg-$$"

if ! docker info >/dev/null 2>&1; then
  echo "pg-check: Docker is not running" >&2
  exit 1
fi

# -v: --rm keeps the anonymous data volume when the container is removed by
# force, and each run would leave one behind.
cleanup() { docker rm -f -v "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# Trust auth is safe here: the container has no network, so only docker
# exec reaches it.
docker run -d --rm --name "$NAME" --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  "$IMAGE" >/dev/null

ready=0
for _ in $(seq 1 60); do
  # The image initialises with a temporary server and then restarts; only
  # the server after "init process complete" is the one to use.
  if docker logs "$NAME" 2>&1 | grep -q 'PostgreSQL init process complete' \
    && docker exec "$NAME" pg_isready -U postgres -q 2>/dev/null \
    && docker exec "$NAME" psql -U postgres -XAtqc 'select 1' >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [ "$ready" != "1" ]; then
  echo "pg-check: Postgres did not start" >&2
  docker logs "$NAME" >&2 || true
  exit 1
fi

KERCKHOFFS_PG_CONTAINER="$NAME" node "$ROOT/scripts/pg-check.js"
