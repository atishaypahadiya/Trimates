#!/usr/bin/env bash
# Waits until this machine is free for a VM, for at most VMRUN_WAIT_S seconds
# (600 by default). Exit 0 when free, 75 naming what is in the way.
#
# In the way: less than VMRUN_MIN_FREE_GIB (15) free where Lima keeps its
# disks; an active timing lock in the lock directory; any other running Lima
# instance, Docker container or OrbStack machine (VMRUN_OWN names the caller's own, which does
# not count). Reads only: it never stops, deletes or writes
# anything that is not this runner's.
#
# Usage: shared-machine.sh <what is about to start>
set -euo pipefail

what=${1:-vm}
limit=${VMRUN_WAIT_S:-600}
# A Kerckhoffs proving VM used 2.5 GB. Erlang's 30 held Supabase's images, so
# Erlang's proving here will need a higher floor of its own.
min_free=${VMRUN_MIN_FREE_GIB:-15}
lima_home=${LIMA_HOME:-$HOME/.lima}
lock_dir=${ITTEN_LOCK_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/itten/locks}

free_gib() {
  local at=$lima_home
  [[ -d $at ]] || at=$HOME
  df -g "$at" | awk 'NR==2 { print $4 }'
}

# A lock that cannot be read counts as active: a timing run is not put under
# load because its lock file was mid-write.
active_lock() {
  [[ -d $lock_dir ]] || return 0
  local f pid expires
  for f in "$lock_dir"/timing-*.json; do
    [[ -e $f ]] || continue
    [[ $(basename "$f") =~ ^timing-[0-9]+\.json$ ]] || continue
    pid=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$f" | head -1)
    expires=$(sed -n 's/.*"expires"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$f" | head -1)
    if [[ -n $pid ]] && ! kill -0 "$pid" 2>/dev/null && [[ $(kill -0 "$pid" 2>&1) != *"not permitted"* ]]; then continue; fi
    if [[ -n $expires ]]; then
      local until_s
      until_s=$(date -j -u -f '%Y-%m-%dT%H:%M:%S' "${expires%%[.Z]*}" +%s 2>/dev/null || echo '')
      if [[ -n $until_s ]] && (( $(date -u +%s) >= until_s )); then continue; fi
    fi
    echo "timing lock $(basename "$f")"
    return 0
  done
}

other_vm() {
  if command -v limactl >/dev/null; then
    limactl list --format '{{.Name}} {{.Status}}' 2>/dev/null | awk -v own="${VMRUN_OWN:-}" '$2 == "Running" && $1 != own { print "Lima instance " $1; exit }'
  fi
  if command -v docker >/dev/null; then
    docker ps --format '{{.Names}}' 2>/dev/null | awk '{ print "Docker container " $1; exit }'
  fi
  if command -v orb >/dev/null; then
    orb list 2>/dev/null | awk '$2 == "running" { print "OrbStack machine " $1; exit }'
  fi
}

in_the_way() {
  local free
  free=$(free_gib)
  if (( free < min_free )); then echo "$free GiB free, under $min_free GiB"; return; fi
  local l
  l=$(active_lock); [[ -z $l ]] || { echo "$l is active"; return; }
  l=$(other_vm); [[ -z $l ]] || { echo "$l is running"; return; }
}

start=$(date +%s)
said=''
while :; do
  why=$(in_the_way)
  [[ -n $why ]] || exit 0
  if [[ $why != "$said" ]]; then echo "$what: waiting, not running alongside: $why" >&2; said=$why; fi
  if (( $(date +%s) - start >= limit )); then
    echo "$what: not started after ${limit} s: $why" >&2
    exit 75
  fi
  sleep 10
done
