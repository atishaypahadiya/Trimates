#!/usr/bin/env bash
# Refuses an erlang-v* tag unless the release gate holds for its commit
# (docs/CONTRACT.md, "Release gate"). Run by the reference-transaction hook
# (scripts/hooks/reference-transaction), so it covers `git tag` however it is
# called, where a step in a release script covers only that script.
#
# Reads git's "<old> <new> <ref>" lines on stdin. Only an erlang-v* tag that
# is created or moved is judged (a bare v* tag is Trimates' own, in the
# monorepo Erlang lives in); deleting one, and every other ref, passes. So
# does a tag a remote already holds at the same object: that is a fetch of a
# published tag, and git tells a hook nothing else that sets a fetch apart.
# Usage: scripts/pre-tag.sh [--gate <command>] < lines
#   --gate  the command given the commit (default scripts/release-gate.sh);
#           for the test, which cannot reach GitHub.
# Exit codes: 0 nothing refused, 1 a tag refused, 64 bad usage.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
gate="$here/release-gate.sh"
if [ "${1:-}" = "--gate" ] && [ -n "${2:-}" ]; then gate="$2"; shift 2; fi
[ "$#" = "0" ] || { echo "usage: scripts/pre-tag.sh [--gate <command>] < lines" >&2; exit 64; }
zero_re='^0+$'
while read -r _old new ref; do
  case "$ref" in refs/tags/erlang-v*) ;; *) continue ;; esac
  [[ $new =~ $zero_re ]] && continue
  tag="${ref#refs/tags/}"
  published=0
  for remote in $(git remote); do
    if git ls-remote --tags "$remote" "$ref" 2>/dev/null | grep -q "^$new[[:space:]]$ref\$"; then published=1; break; fi
  done
  [ "$published" = "1" ] && continue
  sha="$(git rev-parse --verify --quiet "$new^{commit}")" || { echo "pre-tag: refused; $tag does not name a commit" >&2; exit 1; }
  if ! "$gate" "$sha" >&2; then
    echo "pre-tag: refused; the release gate does not hold for ${sha:0:7}, so $tag is not created" >&2
    exit 1
  fi
done
exit 0
