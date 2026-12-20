#!/usr/bin/env bash
# live-shop on a busy machine: runs scripts/live-check.sh RUNS times (3 by
# default), each with one busy loop per CPU for the whole run, and keeps
# each run's log and reports under dist/busy/<n>/. The busy loops are
# killed on exit, whatever happens. A run that fails is recorded, and the
# next one still runs.
#
# Usage: bash scripts/busy-check.sh [runs]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/dist/busy"
RUNS="${1:-3}"
CPUS="$(getconf _NPROCESSORS_ONLN)"
LOOPS=()

stop_loops() {
  for pid in "${LOOPS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  for pid in "${LOOPS[@]:-}"; do
    [ -n "$pid" ] && wait "$pid" 2>/dev/null || true
  done
  LOOPS=()
}
trap stop_loops EXIT

load() { node -e 'console.log(require("os").loadavg()[0].toFixed(2))'; }

rm -rf "$OUT"
mkdir -p "$OUT"
for run in $(seq 1 "$RUNS"); do
  mkdir -p "$OUT/$run"
  for _ in $(seq 1 "$CPUS"); do
    ( while :; do :; done ) &
    LOOPS+=("$!")
  done
  sleep 5
  started="$(date +%s)"
  before="$(load)"
  status=0
  bash "$ROOT/scripts/live-check.sh" >"$OUT/$run/live-check.log" 2>&1 || status="$?"
  after="$(load)"
  stop_loops
  cp "$ROOT"/dist/live/*-report.json "$OUT/$run/"
  echo "run $run: $CPUS busy loops, load $before at the start and $after at the end, $(( $(date +%s) - started )) s, live-check exit $status"
  sleep 20
done
