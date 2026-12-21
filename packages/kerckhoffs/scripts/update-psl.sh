#!/usr/bin/env bash
# Refreshes vendor/publicsuffix/public_suffix_list.dat from the Public Suffix
# List's source repository at a given commit. Run by hand when the list is
# updated; a scan never runs this and never fetches anything.
#
# The upstream file is checked against the SHA-256 given, then every line
# matching a pattern in .kerckhoffs-private-terms is dropped (the same
# patterns, read the same way, as scripts/hygiene.sh), so the tracked copy
# passes hygiene. Everything else is byte for byte the upstream file, the
# MPL-2.0 header included. The script prints how many lines it dropped and
# both hashes; vendor/publicsuffix/README.md records them.
#
# Usage: scripts/update-psl.sh <commit> <upstream sha256>
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
commit="${1:?usage: scripts/update-psl.sh <commit> <upstream sha256>}"
want="${2:?usage: scripts/update-psl.sh <commit> <upstream sha256>}"
terms_file="$root/.kerckhoffs-private-terms"
work="$root/dist/psl"
out="$root/vendor/publicsuffix/public_suffix_list.dat"

[[ -f "$terms_file" ]] || { echo "update-psl: .kerckhoffs-private-terms not found; run scripts/setup.sh" >&2; exit 1; }
mkdir -p "$work"
curl -fsSL -o "$work/upstream.dat" "https://raw.githubusercontent.com/publicsuffix/list/$commit/public_suffix_list.dat"
got="$(shasum -a 256 "$work/upstream.dat" | cut -d' ' -f1)"
[[ "$got" == "$want" ]] || { echo "update-psl: upstream SHA-256 is $got, not $want" >&2; exit 1; }

grep -vE '^[[:space:]]*(#|$)' "$terms_file" | grep -v '^private ' \
  | sed -E 's/^[[:space:]]*subject[[:space:]]+//' > "$work/patterns"
grep -viE -f "$work/patterns" "$work/upstream.dat" > "$out"
dropped=$(( $(wc -l < "$work/upstream.dat") - $(wc -l < "$out") ))
echo "update-psl: commit $commit"
echo "update-psl: upstream SHA-256 $got"
echo "update-psl: bundled SHA-256  $(shasum -a 256 "$out" | cut -d' ' -f1)"
echo "update-psl: $dropped lines dropped"
