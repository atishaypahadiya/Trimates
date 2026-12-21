#!/usr/bin/env bash
# Run once after cloning. Points git at the repository's hooks, so the
# authorship hygiene check runs on every commit, and links the terms file the
# check reads to the one shared by every specialist on this machine:
#
#   .kerckhoffs-private-terms -> ~/.config/specialists/private-terms
#
# The shared file lives outside every repository and is never committed. The
# link is kept out of git by .git/info/exclude, which setup writes, so no
# tracked file names it. Add one pattern per line to the shared file (see
# scripts/hygiene.sh).
#
# A hooks path that is already set elsewhere is kept: a local folder of hooks
# can run these and more (a push guard), and replacing it would drop them.
#
# - Shared file exists: link to it. A local file with different content is
#   never overwritten; setup stops and says so.
# - Shared file missing: create it, from the local file's patterns if there
#   is a local file, otherwise empty (with a warning), then link to it.
set -euo pipefail

# Kerckhoffs's own folder, not git's top level: in the Trimates monorepo that
# is the root of another project, and the link belongs beside Kerckhoffs's
# scripts/hygiene.sh.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$root"

local_terms=".kerckhoffs-private-terms"
shared_dir="$HOME/.config/specialists"
shared="$shared_dir/private-terms"

chmod +x scripts/hygiene.sh scripts/hooks/*
hooks="$(git config core.hooksPath || true)"
# core.hooksPath is the whole repository's: in the monorepo it belongs to the
# project at the top, whose hooks would stop running if Kerckhoffs took it over.
if [[ "$root" != "$(cd "$(git rev-parse --show-toplevel)" && pwd -P)" ]]; then
  echo "setup: Kerckhoffs is not the top of this repository; core.hooksPath left as it is"
elif [[ -n "$hooks" && "$hooks" != scripts/hooks ]]; then
  echo "setup: core.hooksPath is $hooks; kept (its hooks must run scripts/hooks/pre-commit and commit-msg)"
else
  git config core.hooksPath scripts/hooks
  echo "setup: hooks enabled (core.hooksPath = scripts/hooks)"
fi

exclude="$(git rev-parse --git-path info/exclude)"
mkdir -p "$(dirname "$exclude")"
grep -qxF "$local_terms" "$exclude" 2>/dev/null || echo "$local_terms" >> "$exclude"
if ! git check-ignore -q "$local_terms"; then
  echo "setup: $local_terms is still not ignored by git after adding it to $exclude" >&2
  exit 1
fi
case "$shared" in
  "$root"/*) echo "setup: the shared terms file must be outside the repository" >&2; exit 1 ;;
esac

if [[ -L "$local_terms" && "$(readlink "$local_terms")" == "$shared" && -f "$shared" ]]; then
  echo "setup: $local_terms already links to $shared"
  exit 0
fi

mkdir -p "$shared_dir"
chmod 700 "$shared_dir"

if [[ -f "$shared" ]]; then
  if [[ -f "$local_terms" && ! -L "$local_terms" ]] && ! cmp -s "$local_terms" "$shared"; then
    echo "setup: $local_terms differs from $shared; merge them by hand, delete $local_terms, and run setup again" >&2
    exit 1
  fi
else
  if [[ -f "$local_terms" && ! -L "$local_terms" ]]; then
    cp "$local_terms" "$shared"
    echo "setup: created $shared from the patterns in $local_terms"
  else
    : > "$shared"
    echo "setup: created an empty $shared; add patterns to it, or the check has nothing to look for" >&2
  fi
  chmod 600 "$shared"
fi

ln -sfn "$shared" "$local_terms"
echo "setup: $local_terms -> $shared"
