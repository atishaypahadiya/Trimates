#!/usr/bin/env bash
# Refuse commits that claim automated authorship or track private files.
#
# Usage:
#   scripts/hygiene.sh staged          check the files staged for commit (pre-commit hook)
#   scripts/hygiene.sh message <file>  check a commit message (commit-msg hook)
#   scripts/hygiene.sh all             check every tracked file and every commit
#   scripts/hygiene.sh history [revs]  check every file at every commit in revs (default
#                                      main) and each commit; the pre-push hook runs it
#                                      on what is being pushed
#
# Every commit checked must have GitHub noreply addresses as author and
# committer, so no personal address reaches the public history.
#
# The terms live in .trimates-private-terms, kept out of the repository, so this
# script does not carry the words it looks for. scripts/setup.sh makes it a link
# to the file the specialists share, ~/.config/specialists/private-terms. One
# case-insensitive extended regular expression per line; blank lines and lines
# starting with # are ignored. Lines starting with "private " name a path that
# must never be committed: the path itself, or anything under it when it is a
# prefix such as ".cache/", at any depth of the tree and in any letter case.
# This is the format Kerckhoffs reads too. Without
# the file the content scan is skipped, with a notice; the built-in path
# refusals below still run.
#
# Every file is scanned, as the bytes git stores: one git calls binary too
# (a text file with a NUL in it, an image, a font, a document).
#
# A line is matched as written and again with regex metacharacters removed,
# so a term split by a bracket, an escape or a group is refused like the term.
#
# History mode skips the blobs listed in a baseline kept outside the
# repository (HYGIENE_BASELINE, or ~/.config/specialists/baselines/<name of
# the repository folder, lowercased>); every other blob is checked.
#
# Writing about automated tools as a subject is fine; the terms should match
# claims of authorship (trailers, "generated with ...") and nothing broader.
# Lines starting with "subject " are the exception: bare names banned even as
# a subject. A repository may allow some of them where it must name them, by
# listing them in .private-terms-allow at its root, as committed at
# origin/main (at HEAD where there is no origin/main; never the working tree), one
# per line, written exactly as after "subject " in the terms file; blank lines
# and lines starting with # are ignored. Only subject terms can be allowed. An
# authorship pattern listed there stays enforced, and the run fails, saying
# so. An entry that matches no term is reported and ignored. The allowlist
# applies to every mode.
#
# The hooks in scripts/hooks call it; run scripts/setup.sh once per clone to
# enable them. Whether or not the terms file exists, no commit may hold a
# private terms file (or a link to it, or a backup of it). Every other private
# path is a "private" line in the terms file.
set -euo pipefail
# Bytes, not characters: a file may hold any bytes, and tools that read
# characters stop at a sequence that is not valid in the locale.
export LC_ALL=C

root=$(git rev-parse --show-toplevel)
terms_file="$root/.trimates-private-terms"
mode=${1:-}

# Paths no commit may hold at any depth, whatever the terms file says or
# whether it exists: any private terms file, its link or backups
# (private-terms, .trimates-private-terms, private-terms.bak1, private-terms~).
# The name ends the path component, or goes on only as a backup does, so any
# suffix after a dot, tilde, dash or underscore is still refused.
always_private='(^|/)([^/]*-)?private-terms([.~_-][^/]*)?(/|$)'
# The exception, kept to the bare name and source extensions: code that reads
# a terms file (Itten's scripts/lib/private-terms.js) holds no terms, and its
# content is scanned like any other file.
terms_reader='(^|/)private-terms\.(js|mjs|cjs|ts)$'

terms=""
private=""
if [[ ! -f $terms_file ]]; then
  if [[ -L $terms_file ]]; then
    echo "hygiene: .trimates-private-terms links to $(readlink "$terms_file"), which does not exist; content not scanned, only built-in private paths checked; run scripts/setup.sh" >&2
  else
    echo "hygiene: .trimates-private-terms not found; content not scanned, only built-in private paths checked; run scripts/setup.sh" >&2
  fi
else
  # A leading "subject " marks a pattern banned even as a subject, not only as
  # an authorship claim; only those may be allowed (above).
  patterns=$(grep -v -E '^[[:space:]]*(#|$)' "$terms_file" | grep -v -E '^private ' || true)
  subjects=$(grep -E '^[[:space:]]*subject[[:space:]]+' <<< "$patterns" | sed -E 's/^[[:space:]]*subject[[:space:]]+//' || true)
  authorship=$(grep -v -E '^[[:space:]]*subject[[:space:]]+' <<< "$patterns" || true)
  private=$(grep -E '^private ' "$terms_file" | sed -e 's/^private //' | tr '[:upper:]' '[:lower:]' || true)
fi

# Blob ids the history scan skips: old file versions that hold a line the
# check refuses now and that stay in history. The list lives outside the
# repository, one id per line, # starting a comment. Only history mode reads
# it, so the same content staged for a new commit is still refused.
baseline_file=${HYGIENE_BASELINE:-$HOME/.config/specialists/baselines/$(basename "$root" | tr '[:upper:]' '[:lower:]')}
baseline=" "
if [[ -f $baseline_file ]]; then
  while read -r id _; do
    [[ $id =~ ^[0-9a-f]{40}$ ]] && baseline="$baseline$id "
  done < "$baseline_file"
fi

failed=0
fail() { echo "hygiene: $*" >&2; failed=1; }

# The allowlist. Entries are compared as whole lines, and reported by line
# number, so this output does not repeat the terms.
# Read from the commit at origin/main, or from HEAD in a repository with no
# such ref, never from the working tree: a change cannot allow itself.
allow_ref=""
for ref in refs/remotes/origin/main HEAD; do
  if git rev-parse -q --verify "$ref^{commit}" > /dev/null; then allow_ref=$ref; break; fi
done
allowed=""
if [[ -n $allow_ref && -f $terms_file ]] && git cat-file -e "$allow_ref:.private-terms-allow" 2>/dev/null; then
  n=0
  while IFS= read -r entry || [[ -n $entry ]]; do
    n=$((n + 1))
    entry=$(sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' <<< "$entry")
    [[ -z $entry || $entry == \#* ]] && continue
    if grep -q -x -F -e "$entry" <<< "$subjects"; then
      allowed+="$entry"$'\n'
    elif grep -q -x -F -e "$entry" <<< "$authorship"; then
      fail ".private-terms-allow line $n lists an authorship pattern; authorship patterns are never allowed, so it stays enforced"
    else
      echo "hygiene: .private-terms-allow line $n matches no subject term in the terms file; ignored" >&2
    fi
  done < <(git cat-file blob "$allow_ref:.private-terms-allow")
fi

# The patterns enforced: every authorship pattern, and every subject term not
# allowed.
if [[ -f $terms_file ]]; then
  terms=$( { printf '%s\n' "$authorship"; grep -v -x -F -f <(printf '%s' "$allowed") <<< "$subjects" || true; } | grep -v -E '^$' || true)
  [[ -n $allowed ]] || terms=$(printf '%s\n%s\n' "$authorship" "$subjects" | grep -v -E '^$' || true)
fi

# A term spelled with a bracket, an escape or a group inside it ("zor[b]lax",
# "zorbl\ax") is a pattern for the term, and a way to write it past the list.
# Each line is matched twice: as written, and with these characters removed
# (a counted repeat such as {1} goes whole, digits included).
split_chars='s/{[0-9,]*}//g; s/[][(){}|\\^$.*+?]//g'

# Every file is scanned as bytes, whatever git or its attributes make of it:
# a NUL makes git call a file binary, and a term can sit in such a file or in
# an image's or a document's metadata. NULs are dropped first, so text with a
# NUL after every letter (UTF-16) reads as its letters. Matching is by byte;
# the terms are ASCII.
scratch=$(git rev-parse --git-dir)/hygiene-scan.$$
trap 'rm -f "$scratch"' EXIT

# A matching line, made printable and cut short, for the report.
shown() { sed -n "${1}p" "$scratch" | tr -c '[:print:]\n' '?' | cut -c1-200; }

# Report each matching line of the bytes on stdin, labelled with $1. Callers
# redirect into it rather than pipe, so that fail runs in this shell.
scan() {
  local label=$1
  [[ -n $terms ]] || { cat > /dev/null; return 0; }
  local hits joined n
  tr -d '\000' > "$scratch"
  hits=$(grep -a -n -i -E -f <(printf '%s\n' "$terms") "$scratch" | cut -d: -f1 || true)
  if [[ -n $hits ]]; then
    while IFS= read -r n; do
      fail "$label:$n matches a private term: $(shown "$n")"
    done <<< "$hits"
  fi
  joined=$(sed -e "$split_chars" "$scratch" | grep -a -n -i -E -f <(printf '%s\n' "$terms") | cut -d: -f1 || true)
  [[ -n $joined ]] || return 0
  while IFS= read -r n; do
    grep -q -x -e "$n" <<< "$hits" && continue
    fail "$label:$n matches a private term with its regex metacharacters removed: $(shown "$n")"
  done <<< "$joined"
}

noreply='@users\.noreply\.github\.com$'
check_emails() {
  local hash=$1 who email
  for who in author committer; do
    if [[ $who == author ]]; then email=$(git log -1 --format=%ae "$hash"); else email=$(git log -1 --format=%ce "$hash"); fi
    if ! grep -q -E "$noreply" <<< "$email"; then
      fail "commit ${hash:0:7}: the $who address is not a GitHub noreply address"
    fi
  done
}

# Check a path against the built-in private paths and the "private" lines.
# $2, if given, labels the report.
check_path() {
  local path=$1 label=${2:-$1} p lower
  if printf '%s\n' "$path" | grep -q -i -E "$always_private" && ! printf '%s\n' "$path" | grep -q -E "$terms_reader"; then
    fail "$label is private and must not be committed"
    return 0
  fi
  [[ -n $private ]] || return 0
  lower=$(printf '%s' "$path" | tr '[:upper:]' '[:lower:]')
  while IFS= read -r p; do
    [[ -n $p ]] || continue
    if [[ $lower == "$p"* || $lower == */"$p"* ]]; then
      fail "$label is private and must not be committed"
      return 0
    fi
  done <<< "$private"
}


case $mode in
  staged)
    while IFS= read -r -d '' path; do
      check_path "$path"
      # The blob as stored, not git show: that would apply a textconv filter.
      scan "$path" < <(git cat-file blob ":$path")
    done < <(git diff --cached --name-only --diff-filter=ACMR -z)
    ;;
  message)
    file=${2:?usage: hygiene.sh message <file>}
    scan "commit message" < <(grep -v -E '^#' "$file" || true)
    ;;
  all)
    # Each tracked file as stored in the index, not as checked out.
    while IFS= read -r -d '' entry; do
      meta=${entry%%$'\t'*}
      path=${entry#*$'\t'}
      check_path "$path"
      [[ $meta == 160000* ]] && continue
      blob=${meta#* }; blob=${blob%% *}
      scan "$path" < <(git cat-file blob "$blob")
    done < <(git ls-files -s -z)
    if git rev-parse -q --verify HEAD > /dev/null; then
      while IFS= read -r hash; do
        scan "commit ${hash:0:7}" < <(git log -1 --format=%B "$hash")
        check_emails "$hash"
      done < <(git rev-list HEAD)
    fi
    ;;
  history)
    revs=${2:-main}
    git rev-parse -q --verify "${revs##*..}^{commit}" > /dev/null || { echo "hygiene: no such revision: $revs" >&2; exit 2; }
    commits=$(git rev-list "$revs")
    [[ -n $commits ]] || { echo "hygiene: no commits in $revs" >&2; exit 0; }
    seen=" "
    skipped=0
    while IFS= read -r hash; do
      short=${hash:0:7}
      scan "commit $short message" < <(git log -1 --format=%B "$hash")
      check_emails "$hash"
      while IFS= read -r -d '' entry; do
        meta=${entry%%$'\t'*}
        path=${entry#*$'\t'}
        blob=${meta##* }
        check_path "$path" "$short:$path"
        # Scan each distinct content once, under the first commit that has it.
        [[ $seen == *" $blob "* ]] && continue
        seen="$seen$blob "
        if [[ $baseline == *" $blob "* ]]; then skipped=$((skipped + 1)); continue; fi
        [[ $meta == 160000* ]] && continue
        scan "$short:$path" < <(git cat-file blob "$blob")
      done < <(git ls-tree -r -z "$hash")
    done <<< "$commits"
    echo "hygiene: history of $revs checked ($(printf '%s\n' "$commits" | wc -l | tr -d ' ') commits; $skipped baseline blob(s) skipped)" >&2
    ;;
  *)
    echo "usage: hygiene.sh staged | message <file> | all | history [revs]" >&2
    exit 2
    ;;
esac

exit "$failed"
