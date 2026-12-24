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
#   scripts/hygiene.sh tag <id>        check an annotated tag's message and tagger, and
#                                      each tag under it; the pre-push hook runs it on a
#                                      tag being pushed, whose commit may already be there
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
# This is the format Kerckhoffs reads too. A linked worktree without its own
# file uses the main checkout's. Without either, or with one that cannot be read
# or holds no pattern, history mode (the push guard)
# fails, so nothing is pushed unscanned; the other modes skip the content
# scan with a notice, and the built-in path refusals below still run.
#
# Every file is scanned, as the bytes git stores: one git calls binary too
# (a text file with a NUL in it, an image, a font, a document).
#
# A line is matched as written and again with regex metacharacters removed,
# so a term split by a bracket, an escape or a group is refused like the term.
#
# History mode skips the blobs and commit addresses listed in a baseline kept
# outside the repository (HYGIENE_BASELINE, or
# ~/.config/specialists/baselines/<name of the main checkout's folder,
# lowercased>); every other blob and address is checked.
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
mode=${1:-}
# git ls-tree and ls-files list only the folder they run in, so the checks run
# from the top; a message file given by a relative path is still read from
# where it was given.
given_from=$PWD
cd "$root"
# The main checkout is the folder holding the common .git; in a linked
# worktree it is not $root.
common=$(git rev-parse --path-format=absolute --git-common-dir)
repo_dir=$root
[[ $common == */.git ]] && repo_dir=${common%/.git}
terms_file="$root/.trimates-private-terms"
[[ -f $terms_file || ! -f $repo_dir/.trimates-private-terms ]] || terms_file="$repo_dir/.trimates-private-terms"

# Paths no commit may hold at any depth, whatever the terms file says or
# whether it exists: any private terms file, its link or backups
# (private-terms, .trimates-private-terms, private-terms.bak1, private-terms~).
# Any suffix is refused, so a copy under a name no one foresaw is too.
always_private='(^|/)([^/]*-)?private-terms'
# The one exception: Itten's code that reads its terms file, at its paths in
# Itten's own history and under packages/itten. It holds no terms, and it is
# let through only when the terms file is here to scan its content.
terms_reader='^(packages/itten/)?scripts/lib/private-terms\.js$'

terms=""
private=""
# A file that cannot be read, or holds no pattern to scan for, scans nothing,
# as no file does.
unscanned() {
  if [[ $mode == history || $mode == tag ]]; then
    echo "hygiene: $1, so the content cannot be scanned and the push stops; run scripts/setup.sh" >&2
    exit 1
  fi
  echo "hygiene: $1; content not scanned, only built-in private paths checked" >&2
}
if [[ ! -f $terms_file && ( $mode == history || $mode == tag ) ]]; then
  where="this checkout"
  [[ $repo_dir == "$root" ]] || where="this worktree or the main checkout, $repo_dir"
  unscanned "no .trimates-private-terms in $where"
elif [[ -f $terms_file && ! -r $terms_file ]]; then
  unscanned "$terms_file cannot be read"
  terms_file=""
elif [[ ! -f $terms_file ]]; then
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
  [[ -n $patterns ]] || unscanned "$terms_file holds no pattern to scan for"
fi

# What the history scan skips, kept in history by decision: old file versions
# that hold a line the check refuses now, one blob id per line, and imported
# commits whose address is not a noreply one, as "commit <full id> author" or
# "commit <full id> committer", one field each. # starts a comment. Only
# history mode reads it, so a new commit or the same content staged again is
# still refused. A linked worktree's folder has its own name, so the name is
# the main checkout's.
baseline_file=${HYGIENE_BASELINE:-$HOME/.config/specialists/baselines/$(basename "$repo_dir" | tr '[:upper:]' '[:lower:]')}
baseline=" "
address_baseline=" "
if [[ -f $baseline_file ]]; then
  n=0
  while read -r id rest; do
    n=$((n + 1))
    if [[ $id =~ ^[0-9a-f]{40}$ ]]; then
      baseline="$baseline$id "
    elif [[ $id == commit ]]; then
      # A malformed line is ignored, which leaves its address checked.
      if [[ $rest =~ ^([0-9a-f]{40})[[:space:]]+(author|committer)[[:space:]]*(#.*)?$ ]]; then
        address_baseline="$address_baseline${BASH_REMATCH[1]}:${BASH_REMATCH[2]} "
      else
        echo "hygiene: baseline line $n is not 'commit <40-character id> author|committer'; ignored" >&2
      fi
    fi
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
skipped_addresses=0
check_emails() {
  local hash=$1 who email
  for who in author committer; do
    if [[ $who == author ]]; then email=$(git log -1 --format=%ae "$hash"); else email=$(git log -1 --format=%ce "$hash"); fi
    grep -q -E "$noreply" <<< "$email" && continue
    if [[ $mode == history && $address_baseline == *" $hash:$who "* ]]; then
      skipped_addresses=$((skipped_addresses + 1))
      continue
    fi
    fail "commit ${hash:0:7}: the $who address is not a GitHub noreply address"
  done
}

# Check a path against the built-in private paths and the "private" lines.
# $2, if given, labels the report.
check_path() {
  local path=$1 label=${2:-$1} p lower
  if printf '%s\n' "$path" | grep -q -i -E "$always_private" && ! { [[ -n $terms ]] && printf '%s\n' "$path" | grep -q -E "$terms_reader"; }; then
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
    [[ $file == /* ]] || file=$given_from/$file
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
    # A step that cannot be done stops the push: a list that could not be made
    # would otherwise check nothing and say nothing.
    stop() { echo "hygiene: $1, so the push stops" >&2; exit 1; }
    command -v perl > /dev/null || stop "perl is not installed"
    trap 'rm -f "$scratch" "$scratch".*' EXIT
    : > "$scratch.entries"
    while IFS= read -r hash; do
      short=${hash:0:7}
      scan "commit $short message" < <(git log -1 --format=%B "$hash")
      check_emails "$hash"
      git ls-tree -r -z "$hash" > "$scratch.tree" || stop "the files of commit $short cannot be listed"
      { printf '@%s\0' "$short"; cat "$scratch.tree"; } >> "$scratch.entries" || stop "the files of commit $short cannot be gathered"
    done <<< "$commits"
    # Whether a path is private does not depend on the commit, and a blob's
    # content does not depend on its path, so each distinct path is checked,
    # and each distinct blob listed for the scan, once, under the first commit
    # that has it. The rules are check_path's: a line of the path matching
    # always_private, unless it is the terms reader and there are terms; or the
    # path, its ASCII letters lowered, starting with a "private" line at its
    # start or after a slash.
    set +e
    HYG_TERMS=${terms:+1} HYG_PRIVATE=$private HYG_BASELINE=$baseline perl -0 -e '
      use strict;
      my (%path, %blob, $short, $paths, $refused, $skipped);
      my @private = grep { length } split /\n/, ($ENV{HYG_PRIVATE} // "");
      my $baseline = $ENV{HYG_BASELINE} // " ";
      open(my $list, ">", $ARGV[1]) or exit 4;
      open(my $oids, ">", $ARGV[2]) or exit 4;
      open(my $in, "<", $ARGV[0]) or exit 4;
      while (my $r = <$in>) {
        chomp $r;
        if ($r =~ /^@([0-9a-f]{7})\z/) { $short = $1; next; }
        defined $short or exit 5;
        my ($meta, $p) = split /\t/, $r, 2;
        defined $p or exit 5;
        my ($mode, $type, $oid) = split / /, $meta;
        $oid =~ /^[0-9a-f]{40,64}\z/ or exit 5;
        unless ($path{$p}++) {
          $paths++;
          my $why;
          if ($p =~ m{(^|/)([^/\n]*-)?private-terms}mi && !($ENV{HYG_TERMS} && $p =~ m{^(packages/itten/)?scripts/lib/private-terms\.js$}m)) {
            $why = 1;
          } else {
            (my $lower = $p) =~ tr/A-Z/a-z/;
            for my $q (@private) { if (index($lower, $q) == 0 || index($lower, "/$q") >= 0) { $why = 1; last; } }
          }
          if ($why) { print STDERR "hygiene: $short:$p is private and must not be committed\n"; $refused = 1; }
        }
        next if $blob{$oid}++;
        if (index($baseline, " $oid ") >= 0) { $skipped++; next; }
        next if $mode eq "160000";
        print $list "$oid $short:$p\0";
        print $oids "$oid\n";
      }
      close $in or exit 4;
      close $list or exit 4;
      close $oids or exit 4;
      print "$paths $skipped\n";
      exit($refused ? 3 : 0);
    ' "$scratch.entries" "$scratch.blobs" "$scratch.oids" > "$scratch.counts"
    listed=$?
    set -e
    [[ $listed -eq 0 || $listed -eq 3 ]] || stop "the files in $revs could not be read for checking (perl exit $listed)"
    [[ $listed -eq 0 ]] || failed=1
    read -r paths skipped < "$scratch.counts" || stop "the count of files checked is missing"
    [[ $paths =~ ^[1-9][0-9]*$ ]] || stop "no file was listed in $revs to check"
    [[ $skipped =~ ^[0-9]+$ ]] || skipped=0
    if [[ -n $terms && -s $scratch.blobs ]]; then
      # One pass over every blob listed, each as scan reads it (NULs dropped)
      # and ending in a newline of its own, so no line runs into the next
      # blob's. Only blobs with a line matching here get scan, which reports
      # what it reports on every blob.
      git cat-file --batch < "$scratch.oids" > "$scratch.cat" || stop "the files in $revs cannot be read"
      perl -e '
        use strict;
        open(my $cat, "<", $ARGV[0]) or exit 4;
        open(my $all, ">", $ARGV[1]) or exit 4;
        open(my $index, ">", $ARGV[2]) or exit 4;
        my ($n, $line) = (0, 1);
        while (my $head = <$cat>) {
          $head =~ /^([0-9a-f]{40,64}) blob ([0-9]+)\n\z/ or exit 5;
          my $size = $2;
          my $got = read($cat, my $body, $size);
          defined $got && $got == $size or exit 5;
          my $end;
          read($cat, $end, 1) == 1 && $end eq "\n" or exit 5;
          $body =~ tr/\0//d;
          print $all $body, "\n";
          my $lines = ($body =~ tr/\n//) + 1;
          print $index $line, " ", $line + $lines - 1, "\n";
          $line += $lines;
          $n++;
        }
        close $all or exit 4;
        close $index or exit 4;
        exit($n == $ARGV[3] ? 0 : 6);
      ' "$scratch.cat" "$scratch.all" "$scratch.index" "$(wc -l < "$scratch.oids" | tr -d ' ')" || stop "the files in $revs could not be gathered for the scan"
      rm -f "$scratch.cat"
      # grep says 1 for no line and 2 for an error, which must not pass as none.
      set +e
      grep -a -n -i -E -f <(printf '%s\n' "$terms") "$scratch.all" | cut -d: -f1 > "$scratch.hits"
      plain=${PIPESTATUS[0]}
      sed -e "$split_chars" "$scratch.all" | grep -a -n -i -E -f <(printf '%s\n' "$terms") | cut -d: -f1 >> "$scratch.hits"
      split=${PIPESTATUS[1]}
      set -e
      [[ $plain -le 1 && $split -le 1 ]] || stop "the scan of $revs could not be run"
      if [[ -s $scratch.hits ]]; then
        perl -e '
          use strict;
          open(my $index, "<", $ARGV[0]) or exit 4;
          my @end; while (<$index>) { my (undef, $e) = split; push @end, $e; }
          open(my $hits, "<", $ARGV[1]) or exit 4;
          my %hit;
          while (my $l = <$hits>) {
            chomp $l;
            my ($lo, $hi) = (0, $#end);
            while ($lo < $hi) { my $mid = int(($lo + $hi) / 2); if ($end[$mid] < $l) { $lo = $mid + 1 } else { $hi = $mid } }
            $hit{$lo} = 1;
          }
          open(my $list, "<", $ARGV[2]) or exit 4;
          local $/ = "\0";
          my $i = 0;
          while (my $r = <$list>) { print $r if $hit{$i++}; }
        ' "$scratch.index" "$scratch.hits" "$scratch.blobs" > "$scratch.closer" || stop "the blobs matching in $revs could not be found"
        while IFS= read -r -d '' entry; do
          scan "${entry#* }" < <(git cat-file blob "${entry%% *}")
        done < "$scratch.closer"
      fi
    fi
    echo "hygiene: history of $revs checked ($(printf '%s\n' "$commits" | wc -l | tr -d ' ') commits; $skipped baseline blob(s) and $skipped_addresses baseline address(es) skipped)" >&2
    ;;
  tag)
    obj=$(git rev-parse -q --verify "${2:?usage: hygiene.sh tag <id>}") || { echo "hygiene: no such object: $2" >&2; exit 2; }
    # A tag may name another tag; each is read until a commit or other object.
    while [[ $(git cat-file -t "$obj") == tag ]]; do
      git cat-file tag "$obj" > "$scratch.tag" || { echo "hygiene: tag ${obj:0:7} cannot be read, so the push stops" >&2; exit 1; }
      header=$(sed -n '1,/^$/p' "$scratch.tag")
      scan "tag ${obj:0:7} message" < <(sed '1,/^$/d' "$scratch.tag")
      tagger=$(sed -n 's/^tagger .*<\([^>]*\)>.*$/\1/p' <<< "$header")
      [[ -z $tagger ]] || grep -q -E "$noreply" <<< "$tagger" || fail "tag ${obj:0:7}: the tagger address is not a GitHub noreply address"
      obj=$(sed -n 's/^object \([0-9a-f]*\)$/\1/p' <<< "$header")
      [[ -n $obj ]] || { echo "hygiene: tag names no object, so the push stops" >&2; exit 1; }
    done
    rm -f "$scratch.tag"
    ;;
  *)
    echo "usage: hygiene.sh staged | message <file> | all | history [revs] | tag <id>" >&2
    exit 2
    ;;
esac

exit "$failed"
