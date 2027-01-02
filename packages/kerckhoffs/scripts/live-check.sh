#!/usr/bin/env bash
# The local-deployment halves (fixtures/CATALOGUE.md; docs/decisions.md D1): starts
# each twin of fixtures/live-shop, live-hono and live-fastify on 127.0.0.1, on a port the system picks,
# scans it with --live, and stops it. Then both again as the hostile twin
# (scripts/hostile-target.js), compared with the plain run. live-hono and live-fastify run on
# fixtures/hono-stand-in.js and fixtures/fastify-stand-in.js, as nothing is installed. The fixture servers bind 127.0.0.1
# and ::1 (fixtures/second-door.js) only and are killed on exit, whatever happens. Nothing else is contacted.
# Development and CI (.github/workflows/kerckhoffs-live.yml).
#
# Usage: bash scripts/live-check.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$ROOT/dist/live"
PIDS=()

cleanup() {
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] && wait "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT

node "$ROOT/scripts/live-check.js" live-shop prepare

# The load is printed for the record only: the rate-limit rounds alternate
# their two conditions, so nothing waits for a quiet machine.
echo "live-check: load $(node -e 'const os = require("os"); console.log(os.loadavg()[0].toFixed(2) + " on " + os.cpus().length + " CPUs")')"

# Starts one twin in the background and sets PORT to the port it listens on.
# Not called in a subshell, so its pid reaches PIDS and the trap.
start() {
  local twin="$1" preload="${2:-}" log="$WORK/$1${2:+-hostile}.log" pid
  if [ -n "$preload" ]; then
    (cd "$WORK/$twin" && exec node --import "$ROOT/fixtures/second-door.js" --import "$preload" server.js) >"$log" 2>&1 &
  else
    (cd "$WORK/$twin" && exec node --import "$ROOT/fixtures/second-door.js" server.js) >"$log" 2>&1 &
  fi
  pid="$!"
  PIDS+=("$pid")
  PORT=""
  for _ in $(seq 1 100); do
    PORT="$(sed -n 's/^listening \([0-9][0-9]*\)$/\1/p' "$log" | head -n 1)"
    [ -n "$PORT" ] && return 0
    if ! kill -0 "$pid" 2>/dev/null; then echo "live-check: the $twin server exited" >&2; cat "$log" >&2; exit 1; fi
    sleep 0.1
  done
  echo "live-check: the $twin server did not start" >&2
  cat "$log" >&2
  exit 1
}

start vulnerable
VULNERABLE_PORT="$PORT"
start clean
CLEAN_PORT="$PORT"
node "$ROOT/scripts/live-check.js" live-shop score "$VULNERABLE_PORT" "$CLEAN_PORT"
cleanup
PIDS=()

# The hostile twin: fresh servers (the limiters' counts start again).
start vulnerable "$ROOT/scripts/hostile-target.js"
VULNERABLE_PORT="$PORT"
start clean "$ROOT/scripts/hostile-target.js"
CLEAN_PORT="$PORT"
node "$ROOT/scripts/live-check.js" live-shop hostile "$VULNERABLE_PORT" "$CLEAN_PORT"
cleanup
PIDS=()

for framework in hono fastify; do
  node "$ROOT/scripts/live-check.js" "live-$framework" prepare
  start vulnerable "$ROOT/fixtures/$framework-stand-in.js"
  VULNERABLE_PORT="$PORT"
  start clean "$ROOT/fixtures/$framework-stand-in.js"
  CLEAN_PORT="$PORT"
  node "$ROOT/scripts/live-check.js" "live-$framework" score "$VULNERABLE_PORT" "$CLEAN_PORT"
  cleanup
  PIDS=()
done
