#!/usr/bin/env bash
# Tests scripts/hygiene.sh's per-repository allowlist (.private-terms-allow) in
# every mode: staged, message, all and history, its "private" lines in the
# modes that read paths, its scan of files git calls binary, and its second match of each line with regex
# metacharacters removed, its noreply address check, and where it finds the terms
# file from a linked worktree. Each case builds a scratch
# git repository in a temporary folder with a terms file of made-up terms, so no real term
# appears here:
#   subject zorblax         a bare name, which a repository may allow
#   made by zorbot          an authorship pattern, which none may
#   private secrets/        a path no commit may hold
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
HYG="$ROOT/scripts/hygiene.sh"
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

SUBJECT='zorblax'
AUTHORSHIP='made by zorbot'
failed=0
git_() { git -c core.hooksPath=/dev/null -c user.name=test -c user.email=test@users.noreply.github.com "$@"; }

# A repository with the terms file (untracked, as in a real clone), and, when
# $2 is given, a committed .private-terms-allow holding it.
repo() {
  local dir="$OUT/$1"
  mkdir -p "$dir"
  git_ -C "$dir" init -q -b main
  printf '# made-up terms\nsubject %s\n%s\nprivate secrets/\n' "$SUBJECT" "$AUTHORSHIP" > "$dir/.trimates-private-terms"
  printf 'a test repository\n' > "$dir/README.md"
  git_ -C "$dir" add README.md
  if [[ -n ${2:-} ]]; then
    printf '# allowed here\n%s\n' "$2" > "$dir/.private-terms-allow"
    git_ -C "$dir" add .private-terms-allow
  fi
  git_ -C "$dir" commit -q -m 'start'
  echo "$dir"
}

# Runs hygiene in $dir with the remaining arguments; sets $code and $err.
run() {
  local dir=$1; shift
  set +e
  err=$(cd "$dir" && bash "$HYG" "$@" 2>&1 >/dev/null)
  code=$?
  set -e
}

# expect <label> <pass|fail> [text the output must hold]
expect() {
  local label=$1 want=$2 needle=${3:-}
  local ok=1
  if [[ $want == pass ]]; then [[ $code -eq 0 ]] || ok=0; else [[ $code -ne 0 ]] || ok=0; fi
  if [[ -n $needle && $err != *"$needle"* ]]; then ok=0; fi
  if [[ $ok -eq 1 ]]; then
    echo "PASS  $label  (exit $code)"
  else
    echo "FAIL  $label  (exit $code; output: ${err//$'\n'/ | })"
    failed=1
  fi
}

# One case in all four modes: the text appears in a staged file, in a commit
# message, and then, committed, in the tree and history.
# case <name> <allow entry or ""> <text> <pass|fail> [needle]
case_() {
  local name=$1 allow=$2 text=$3 want=$4 needle=${5:-}
  local dir
  dir=$(repo "$name" "$allow")
  printf '%s\n' "$text" > "$dir/notes.txt"
  git_ -C "$dir" add notes.txt
  run "$dir" staged; expect "$name: staged" "$want" "$needle"
  printf '%s\n' "$text" > "$dir/.git/TEST_MSG"
  run "$dir" message "$dir/.git/TEST_MSG"; expect "$name: message" "$want" "$needle"
  git_ -C "$dir" commit -q -F "$dir/.git/TEST_MSG"
  run "$dir" all; expect "$name: all" "$want" "$needle"
  run "$dir" history main; expect "$name: history" "$want" "$needle"
}

echo 'No .private-terms-allow: as before the allowlist'
case_ none-subject '' "notes on $SUBJECT" fail 'matches a private term'
case_ none-authorship '' "this was $AUTHORSHIP" fail 'matches a private term'
case_ none-clean '' 'nothing to see' pass

echo
echo 'A subject term allowed'
case_ allow-subject "$SUBJECT" "notes on $SUBJECT" pass
case_ allow-subject-authorship-text "$SUBJECT" "this was $AUTHORSHIP" fail 'matches a private term'

echo
echo 'An authorship pattern listed: never allowed, and the run fails'
case_ allow-authorship "$AUTHORSHIP" "this was $AUTHORSHIP" fail 'authorship patterns are never allowed'
case_ allow-authorship-clean "$AUTHORSHIP" 'nothing to see' fail 'authorship patterns are never allowed'

echo
echo 'An entry that matches no term: reported and ignored'
case_ allow-unknown 'quuxle' 'nothing to see' pass 'matches no subject term'
case_ allow-unknown-subject 'quuxle' "notes on $SUBJECT" fail 'matches a private term'

# The allow file is committable: it is not a private path.
dir=$(repo committable "$SUBJECT")
run "$dir" all; expect 'the committed .private-terms-allow is not refused as a private path' pass

# private_case <name> <path to add> <pass|fail>
private_case() {
  local name=$1 path=$2 want=$3 needle=''
  [[ $want == pass ]] || needle='is private and must not be committed'
  local dir
  dir=$(repo "$name")
  mkdir -p "$dir/$(dirname "$path")"
  printf 'x\n' > "$dir/$path"
  git_ -C "$dir" add "$path"
  run "$dir" staged; expect "$name: staged" "$want" "$needle"
  git_ -C "$dir" commit -q -m 'adds a file'
  run "$dir" all; expect "$name: all" "$want" "$needle"
  run "$dir" history main; expect "$name: history" "$want" "$needle"
}

echo
echo 'A private line: refused at any depth and in any letter case'
private_case private-root 'secrets/x' fail
private_case private-nested 'a/b/secrets/x' fail
private_case private-case 'SECRETS/x' fail
private_case private-absent 'notes/x' pass

echo
echo 'A term split by regex metacharacters: refused like the term'
split='with its regex metacharacters removed'
case_ split-bracket '' 'notes on zor[b]lax' fail "$split"
case_ split-bracket-first '' 'notes on [z]orblax' fail "$split"
case_ split-escape '' 'notes on zorbl\ax' fail "$split"
case_ split-group '' 'notes on zor(bl)ax' fail "$split"
case_ split-alternation '' 'notes on (z|Z)orblax' fail "$split"
case_ split-dot-star '' 'notes on z.o*r+b?lax' fail "$split"
case_ split-braces '' 'notes on zor{1}bl^a$x' fail "$split"
case_ split-upper '' 'notes on ZOR[B]LAX' fail "$split"
case_ split-authorship '' 'this was made by zor[b]ot' fail "$split"
case_ split-authorship-words '' 'this was m[a]de by z.orbot' fail "$split"
case_ split-allowed "$SUBJECT" 'notes on zor[b]lax' pass
case_ split-allowed-authorship "$SUBJECT" 'this was made by zor[b]ot' fail "$split"
case_ split-near-miss '' 'notes on zor[b]lox and items[i]' pass

echo
echo 'A baseline: history skips exactly the listed blobs'
dir=$(repo baseline)
printf 'notes on zor[b]lax\n' > "$dir/old.txt"
git_ -C "$dir" add old.txt
git_ -C "$dir" commit -q -m 'an old version'
old=$(git_ -C "$dir" rev-parse HEAD:old.txt)
printf 'nothing to see\n' > "$dir/old.txt"
git_ -C "$dir" commit -q -a -m 'the line goes'
base="$OUT/baseline-list"
run "$dir" history main; expect 'baseline: the old blob fails with no baseline' fail 'matches a private term'
printf '# kept in history\n%s  the old version\n' "$old" > "$base"
export HYGIENE_BASELINE="$base"
run "$dir" history main; expect 'baseline: full history passes with the old blob listed' pass '1 baseline blob(s) and'
printf 'notes on zor[b]lax\nand more\n' > "$dir/old.txt"
git_ -C "$dir" add old.txt
run "$dir" staged; expect 'baseline: the line back in a new version, staged' fail 'matches a private term'
git_ -C "$dir" commit -q -m 'the line comes back'
run "$dir" history main; expect 'baseline: a new commit bringing the line back fails history' fail 'matches a private term'
run "$dir" all; expect 'baseline: and fails all' fail 'matches a private term'
git_ -C "$dir" rm -q old.txt; git_ -C "$dir" commit -q -m 'gone again'
printf 'notes on zor[b]lax\n' > "$dir/old.txt"
git_ -C "$dir" add old.txt
run "$dir" staged; expect 'baseline: the listed blob itself, staged again, is refused' fail 'matches a private term'
unset HYGIENE_BASELINE

# binary_case <name> <printf format of the file's bytes> <pass|fail> [needle]
binary_case() {
  local name=$1 bytes=$2 want=$3 needle=${4:-}
  local dir
  dir=$(repo "$name")
  # shellcheck disable=SC2059
  printf "$bytes" > "$dir/blob.txt"
  git_ -C "$dir" add blob.txt
  [[ $(git_ -C "$dir" diff --cached --numstat -- blob.txt | cut -f1) == - ]] || { echo "FAIL  $name: git does not call the file binary"; failed=1; }
  run "$dir" staged; expect "$name: staged" "$want" "$needle"
  git_ -C "$dir" commit -q -m 'adds a file'
  run "$dir" all; expect "$name: all" "$want" "$needle"
  run "$dir" history main; expect "$name: history" "$want" "$needle"
}

echo
echo 'A file git calls binary: scanned as bytes all the same'
binary_case binary-nul-first-line 'first\000line\nnotes on zorblax\n' fail 'matches a private term'
binary_case binary-nul-same-line 'a\000b notes on zorblax\n' fail 'matches a private term'
binary_case binary-nul-inside-term 'notes on zor\000blax\n' fail 'matches a private term'
binary_case binary-nul-split 'first\000line\nnotes on zor[b]lax\n' fail 'with its regex metacharacters removed'
binary_case binary-wide 'z\000o\000r\000b\000l\000a\000x\000\n\000' fail 'matches a private term'
binary_case binary-high-bytes '\211PNG\r\n\032\n\000\000\000\rtEXtComment\000made by zorbot\377\330\000' fail 'matches a private term'
binary_case binary-authorship 'x\000\nthis was made by zorbot\n' fail 'matches a private term'
binary_case binary-clean '\211PNG\r\n\032\n\000\000\000\rIHDR\000\001\377\376zorb\000lox\n' pass

echo
echo 'The allow list is the committed one, never the working tree'
dir=$(repo allow-working-tree)
printf '%s\n' "$SUBJECT" > "$dir/.private-terms-allow"
printf 'notes on %s\n' "$SUBJECT" > "$dir/notes.txt"
git_ -C "$dir" add notes.txt
run "$dir" staged; expect 'allow: an uncommitted allow file allows nothing' fail 'matches a private term'
git_ -C "$dir" add .private-terms-allow
git_ -C "$dir" commit -q -m 'allows itself'
run "$dir" history main; expect 'allow: with no origin/main, the allow file at HEAD counts' pass
git_ -C "$dir" update-ref refs/remotes/origin/main 'HEAD~1'
run "$dir" history main; expect 'allow: origin/main has no allow file, so a commit cannot allow itself' fail 'matches a private term'
run "$dir" all; expect 'allow: nor in all mode' fail 'matches a private term'
git_ -C "$dir" update-ref refs/remotes/origin/main HEAD
run "$dir" history main; expect 'allow: once origin/main holds the allow file, it counts' pass

# The root terms file is the scratch repository's own, so it is staged as it
# is rather than written over, which would change the terms the run reads.
# terms_path_case <name> <path to add> <pass|fail>
terms_path_case() {
  local name=$1 path=$2 want=$3 needle=''
  [[ $want == pass ]] || needle='is private and must not be committed'
  local dir
  dir=$(repo "$name")
  mkdir -p "$dir/$(dirname "$path")"
  [[ -e $dir/$path ]] || printf 'x\n' > "$dir/$path"
  git_ -C "$dir" add -f -- "$path"
  run "$dir" staged; expect "$name: staged" "$want" "$needle"
  git_ -C "$dir" commit -q -m 'adds a file'
  run "$dir" all; expect "$name: all" "$want" "$needle"
  run "$dir" history main; expect "$name: history" "$want" "$needle"
}

echo
echo 'A private terms file, its link or a backup: refused whatever the terms file says'
terms_path_case terms-trimates '.trimates-private-terms' fail
terms_path_case terms-itten '.itten-private-terms' fail
terms_path_case terms-erlang '.erlang-private-terms' fail
terms_path_case terms-kerckhoffs '.kerckhoffs-private-terms' fail
terms_path_case terms-bare 'private-terms' fail
terms_path_case terms-bak 'private-terms.bak1' fail
terms_path_case terms-dated-bak 'private-terms.bak-2026-12-06' fail
terms_path_case terms-local '.trimates-private-terms.local' fail
terms_path_case terms-tilde 'private-terms~' fail
terms_path_case terms-nested 'packages/itten/.itten-private-terms' fail
terms_path_case terms-upper 'PRIVATE-TERMS' fail
terms_path_case terms-dir 'private-terms/list' fail

terms_path_case terms-digit 'private-terms2' fail
terms_path_case terms-finder-copy 'private-terms copy' fail

echo
echo "Itten's terms reader, at its own paths only, is not a terms file"
terms_path_case terms-code 'scripts/lib/private-terms.js' pass
terms_path_case terms-code-nested 'packages/itten/scripts/lib/private-terms.js' pass
terms_path_case terms-code-elsewhere 'src/private-terms.js' fail
terms_path_case terms-code-other-package 'packages/erlang/scripts/lib/private-terms.js' fail
terms_path_case terms-code-ts 'scripts/lib/private-terms.ts' fail
terms_path_case terms-code-prefixed 'scripts/lib/.itten-private-terms.js' fail
terms_path_case terms-code-upper 'scripts/lib/PRIVATE-TERMS.js' fail

# Without a terms file nothing reads the reader's content, so it is refused.
dir=$(repo terms-code-no-terms)
rm "$dir/.trimates-private-terms"
mkdir -p "$dir/scripts/lib"
printf 'x\n' > "$dir/scripts/lib/private-terms.js"
git_ -C "$dir" add scripts/lib/private-terms.js
run "$dir" staged; expect 'terms-code-no-terms: staged' fail 'is private and must not be committed'

# email_case <name> <author email> <committer email> <pass|fail>
email_case() {
  local name=$1 author=$2 committer=$3 want=$4 needle=''
  [[ $want == pass ]] || needle='is not a GitHub noreply address'
  local dir
  dir=$(repo "$name")
  printf 'x\n' > "$dir/x.txt"
  git_ -C "$dir" add x.txt
  GIT_AUTHOR_EMAIL=$author GIT_COMMITTER_EMAIL=$committer git_ -C "$dir" commit -q -m 'adds a file'
  run "$dir" history main; expect "$name: history" "$want" "$needle"
  run "$dir" all; expect "$name: all" "$want" "$needle"
}

echo
echo 'Author and committer addresses: GitHub noreply only'
email_case email-noreply '1+someone@users.noreply.github.com' '1+someone@users.noreply.github.com' pass
email_case email-author 'someone@example.com' '1+someone@users.noreply.github.com' fail
email_case email-committer '1+someone@users.noreply.github.com' 'someone@example.com' fail
email_case email-lookalike 'someone@users.noreply.github.com.example' '1+someone@users.noreply.github.com' fail

echo
echo 'A baseline of addresses: history skips exactly the listed commit and field'
dir=$(repo address-baseline)
printf 'a\n' > "$dir/a.txt"; git_ -C "$dir" add a.txt
GIT_AUTHOR_EMAIL=someone@gmail.com GIT_COMMITTER_EMAIL=someone@gmail.com git_ -C "$dir" commit -q -m 'both addresses personal'
both=$(git_ -C "$dir" rev-parse HEAD)
printf 'b\n' > "$dir/b.txt"; git_ -C "$dir" add b.txt
GIT_COMMITTER_EMAIL=someone@gmail.com git_ -C "$dir" commit -q -m 'committer personal'
committer=$(git_ -C "$dir" rev-parse HEAD)
base="$OUT/address-baseline-list"
nope='is not a GitHub noreply address'
run "$dir" history main; expect 'address baseline: unlisted personal addresses fail' fail "$nope"
printf '# imported\ncommit %s author\ncommit %s committer\ncommit %s committer  # only this field\n' "$both" "$both" "$committer" > "$base"
export HYGIENE_BASELINE="$base"
run "$dir" history main; expect 'address baseline: each listed commit and field is skipped' pass '3 baseline address(es) skipped'
run "$dir" all; expect 'address baseline: all mode reads no baseline' fail "$nope"
printf 'commit %s committer\ncommit %s committer\n' "$both" "$committer" > "$base"
run "$dir" history main; expect 'address baseline: an unlisted field of a listed commit fails' fail "commit ${both:0:7}: the author address $nope"
printf 'commit %s author\ncommit %s committer\ncommit %s author\n' "$both" "$both" "$committer" > "$base"
run "$dir" history main; expect 'address baseline: the author field does not cover the committer' fail "commit ${committer:0:7}: the committer address $nope"
printf 'commit %s author\ncommit %s committer\ncommit %s committer\n' "${both:0:7}" "$both" "$committer" > "$base"
run "$dir" history main; expect 'address baseline: a short id is ignored, with a notice' fail "is not 'commit <40-character id> author|committer'; ignored"
printf 'commit %s author\ncommit %s committer\ncommit %s committer\n' "$both" "$both" "$committer" > "$base"
printf 'c\n' > "$dir/c.txt"; git_ -C "$dir" add c.txt
GIT_AUTHOR_EMAIL=someone@gmail.com git_ -C "$dir" commit -q -m 'a new personal address'
run "$dir" history main; expect 'address baseline: a new commit with a personal address fails' fail "commit $(git_ -C "$dir" rev-parse --short=7 HEAD): the author address $nope"
unset HYGIENE_BASELINE

echo
echo 'A linked worktree reads the main checkout baseline'
dir=$(repo baseline-main)
printf 'a\n' > "$dir/a.txt"; git_ -C "$dir" add a.txt
GIT_COMMITTER_EMAIL=someone@gmail.com git_ -C "$dir" commit -q -m 'committer personal'
mkdir -p "$OUT/home/.config/specialists/baselines"
printf 'commit %s committer\n' "$(git_ -C "$dir" rev-parse HEAD)" > "$OUT/home/.config/specialists/baselines/baseline-main"
git_ -C "$dir" worktree add -q "$OUT/elsewhere-named" -b side
cp "$dir/.trimates-private-terms" "$OUT/elsewhere-named/"
HOME="$OUT/home" run "$OUT/elsewhere-named" history main; expect 'worktree: the baseline named after the main checkout counts' pass '1 baseline address(es) skipped'
HOME="$OUT/home" run "$dir" history main; expect 'worktree: and in the main checkout itself' pass '1 baseline address(es) skipped'

echo
echo "A linked worktree with no terms file of its own scans with the main checkout's"
dir=$(repo terms-main-only)
linked="$OUT/terms-main-only-linked"
git_ -C "$dir" worktree add -q "$linked" -b linked
mkdir -p "$linked/packages/itten/scripts/lib"
printf 'x\n' > "$linked/packages/itten/scripts/lib/private-terms.js"
git_ -C "$linked" add packages/itten/scripts/lib/private-terms.js
run "$linked" staged; expect "linked terms: Itten's terms reader is let through, its content scanned" pass
git_ -C "$linked" commit -q -m 'adds the reader'
run "$linked" history main..linked; expect 'linked terms: and pushed' pass
printf '%s\n' "$AUTHORSHIP" > "$linked/notes.txt"
git_ -C "$linked" add notes.txt
run "$linked" staged; expect 'linked terms: a term in a staged file is found' fail 'matches a private term'
git_ -C "$linked" commit -q -m 'adds notes'
run "$linked" history main..linked; expect 'linked terms: and in what a push sends' fail 'matches a private term'

echo
echo 'With no terms file in the worktree or the main checkout, a push stops'
dir=$(repo terms-nowhere)
rm "$dir/.trimates-private-terms"
linked="$OUT/terms-nowhere-linked"
git_ -C "$dir" worktree add -q "$linked" -b linked
printf 'b\n' > "$linked/b.txt"; git_ -C "$linked" add b.txt; git_ -C "$linked" commit -q -m 'adds b'
run "$linked" history main..linked; expect 'no terms: a push from a linked worktree stops' fail 'the push stops'
run "$dir" history main; expect 'no terms: and from the main checkout' fail 'the push stops'
ln -s "$OUT/nothing-here" "$dir/.trimates-private-terms"
run "$dir" history main; expect 'no terms: a link to nothing stops it too' fail 'the push stops'
rm "$dir/.trimates-private-terms"
: > "$dir/.trimates-private-terms"
run "$dir" history main; expect 'no terms: an empty terms file stops it' fail 'the push stops'
printf '# only a comment\nprivate secrets/\n' > "$dir/.trimates-private-terms"
run "$dir" history main; expect 'no terms: one with no pattern to scan for stops it' fail 'the push stops'
run "$dir" staged; expect 'no terms: a commit goes on, saying the content was not scanned' pass 'content not scanned'
printf '%s\n' "$AUTHORSHIP" > "$dir/.trimates-private-terms"
chmod 000 "$dir/.trimates-private-terms"
run "$dir" history main; expect 'no terms: one that cannot be read stops it' fail 'the push stops'
chmod 600 "$dir/.trimates-private-terms"

echo
echo 'History: each path and blob once, and a list that cannot be made stops the push'
dir=$(repo once)
mkdir -p "$dir/secrets"; printf 'x\n' > "$dir/secrets/key"; git_ -C "$dir" add secrets/key; git_ -C "$dir" commit -q -m 'adds a key'
git_ -C "$dir" rm -q secrets/key; git_ -C "$dir" commit -q -m 'takes it out'
run "$dir" history main; expect 'once: a private file added and taken out later is still refused' fail 'secrets/key is private and must not be committed'
dir=$(repo odd-paths)
for p in $'notes\nprivate-terms' 'x-private-terms:y' 'a:b/secrets/x' 'Deep/SECRETS/y' 'private-terms~'; do
  mkdir -p "$dir/$(dirname "$p")"; printf 'x\n' > "$dir/$p"; git_ -C "$dir" add -- "$p"
done
git_ -C "$dir" commit -q -m 'odd paths'
run "$dir" history main
for p in 'private-terms is private' 'x-private-terms:y is private' 'a:b/secrets/x is private' 'Deep/SECRETS/y is private' 'private-terms~ is private'; do
  expect "once: a path with a newline, a colon or capitals: $p" fail "$p"
done
dir=$(repo joined)
printf 'made by zor' > "$dir/a.txt"; printf 'bot\n' > "$dir/b.txt"
git_ -C "$dir" add a.txt b.txt; git_ -C "$dir" commit -q -m 'no newline at the end'
run "$dir" history main; expect 'once: a file with no newline at its end does not run into the next' pass
printf 'made by zorbot' > "$dir/c.txt"; git_ -C "$dir" add c.txt; git_ -C "$dir" commit -q -m 'and a term'
run "$dir" history main; expect 'once: a term on the last line of a file with no newline is refused' fail 'c.txt:1 matches a private term'
mkdir -p "$OUT/bin-fails" "$OUT/bin-silent"
printf '#!/bin/sh\nexit 1\n' > "$OUT/bin-fails/perl"; printf '#!/bin/sh\nexit 0\n' > "$OUT/bin-silent/perl"
chmod +x "$OUT/bin-fails/perl" "$OUT/bin-silent/perl"
dir=$(repo stops)
PATH="$OUT/bin-fails:$PATH" run "$dir" history main; expect 'once: a list of files that cannot be made stops the push' fail 'the push stops'
PATH="$OUT/bin-silent:$PATH" run "$dir" history main; expect 'once: an empty list of files stops the push' fail 'the push stops'

echo
echo 'Run from a subfolder: the whole repository is checked'
dir=$(repo subfolder)
mkdir -p "$dir/sub"; printf 'x\n' > "$dir/sub/a.txt"; printf 'this was %s\n' "$AUTHORSHIP" > "$dir/notes.txt"
git_ -C "$dir" add sub/a.txt notes.txt; git_ -C "$dir" commit -q -m 'a term at the top'
run "$dir/sub" history main; expect 'subfolder: history sees a file at the top' fail 'notes.txt:1 matches a private term'
run "$dir/sub" all; expect 'subfolder: all sees a file at the top' fail 'notes.txt:1 matches a private term'
printf 'this was %s\n' "$AUTHORSHIP" > "$dir/sub/MSG"
run "$dir/sub" message MSG; expect 'subfolder: a message file given by a relative path is read' fail 'commit message:1 matches a private term'
mkdir -p "$dir/secrets"; printf 'x\n' > "$dir/secrets/key"; git_ -C "$dir" add secrets/key
run "$dir/sub" staged; expect 'subfolder: staged sees a file at the top' fail 'secrets/key is private'

echo
echo 'The push guard: what is sent is what was checked'
# A clone with the hooks and the hygiene script beside its files, as setup.sh
# gives a real one, pushing to a bare repository.
pushing() {
  local dir
  dir=$(repo "$1")
  mkdir -p "$dir/scripts/hooks"
  cp "$HYG" "$dir/scripts/hygiene.sh"; cp "$ROOT/scripts/hooks/pre-push" "$dir/scripts/hooks/pre-push"
  git init -q --bare "$OUT/$1.git"
  git -C "$dir" remote add origin "$OUT/$1.git"
  echo "$dir"
}
push() {
  local dir=$1; shift
  set +e
  err=$(cd "$dir" && git -c core.hooksPath="$dir/scripts/hooks" push -q origin "$@" 2>&1)
  code=$?
  set -e
}
# The check, with a commit made on the branch while it runs, once.
during() {
  mv "$1/scripts/hygiene.sh" "$1/scripts/hygiene-real.sh"
  printf '#!/usr/bin/env bash\nif [[ ! -e %q ]]; then touch %q; git -c core.hooksPath=/dev/null -c user.name=test -c user.email=test@users.noreply.github.com commit -q --allow-empty -m "made during the check"; fi\nexec bash %q "$@"\n' \
    "$1/.git/made" "$1/.git/made" "$1/scripts/hygiene-real.sh" > "$1/scripts/hygiene.sh"
}
dir=$(pushing guard-clean)
push "$dir" main; expect 'guard: a clean branch is pushed' pass
[[ $(git -C "$OUT/guard-clean.git" rev-parse main) == $(git -C "$dir" rev-parse main) ]] || { echo 'FAIL  guard: the clean branch did not arrive'; failed=1; }
dir=$(pushing guard-race)
checked=$(git -C "$dir" rev-parse main)
during "$dir"
push "$dir" main; expect 'guard: a branch that moved while it was checked is not pushed' fail 'while it was checked, so the push stops'
if git -C "$OUT/guard-race.git" rev-parse -q --verify main > /dev/null; then echo 'FAIL  guard: the moved branch reached the remote'; failed=1; else echo 'PASS  guard: and nothing reached the remote'; fi
dir=$(pushing guard-commit)
checked=$(git -C "$dir" rev-parse main)
during "$dir"
push "$dir" "$checked:refs/heads/main"; expect 'guard: a commit pushed by its id is sent as checked, whatever the branch does meanwhile' pass
if [[ $(git -C "$OUT/guard-commit.git" rev-parse main) == "$checked" ]]; then echo 'PASS  guard: and the remote holds the commit checked'; else echo 'FAIL  guard: the remote holds another commit'; failed=1; fi
dir=$(pushing guard-private)
mkdir -p "$dir/secrets"; printf 'x\n' > "$dir/secrets/key"; git_ -C "$dir" add secrets/key; git_ -C "$dir" commit -q -m 'adds a key'
push "$dir" main; expect 'guard: a branch with a private file is not pushed' fail 'secrets/key is private'

# remote_has <remote> <ref> <id or "none"> <label>
remote_has() {
  local got
  got=$(git -C "$OUT/$1.git" rev-parse -q --verify "$2" || echo none)
  if [[ $got == "$3" ]]; then echo "PASS  $4"; else echo "FAIL  $4 (the remote has $got)"; failed=1; fi
}
dir=$(pushing guard-refs)
git_ -C "$dir" tag -a -m 'a release' v1
git_ -C "$dir" tag plain
push "$dir" refs/tags/v1; expect 'guard: an annotated tag is pushed' pass
remote_has guard-refs refs/tags/v1 "$(git -C "$dir" rev-parse refs/tags/v1)" 'guard: and the remote holds the tag object itself'
push "$dir" refs/tags/plain; expect 'guard: a plain tag is pushed' pass
push "$dir" main; expect 'guard: a branch is pushed' pass
git_ -C "$dir" commit -q --allow-empty -m 'one more'
push "$dir" "$(git -C "$dir" rev-parse HEAD):refs/heads/by-id"; expect 'guard: a commit given by its id is pushed' pass
push "$dir" :refs/heads/by-id; expect 'guard: a deletion is pushed' pass
remote_has guard-refs refs/heads/by-id none 'guard: and the branch is gone from the remote'
dir=$(pushing guard-tag-text)
push "$dir" main; expect 'guard: a branch is pushed before its tags' pass
git_ -C "$dir" tag -a -m "this was $AUTHORSHIP" v1
push "$dir" refs/tags/v1; expect 'guard: a tag whose message holds a private term is not pushed, though its commit is already there' fail 'matches a private term'
remote_has guard-tag-text refs/tags/v1 none 'guard: and the tag did not reach the remote'
git -C "$dir" -c core.hooksPath=/dev/null -c user.name=test -c user.email=me@example.com tag -a -m 'a release' v2
push "$dir" refs/tags/v2; expect 'guard: a tag with a personal tagger address is not pushed' fail 'the tagger address is not a GitHub noreply address'
git_ -C "$dir" tag -a -m "this was $AUTHORSHIP" inner
git_ -C "$dir" -c advice.nestedTag=false tag -a -m 'a release' outer inner
push "$dir" refs/tags/outer; expect 'guard: a tag of a tag is read all the way down' fail 'matches a private term'
dir=$(repo tag-no-terms)
git_ -C "$dir" tag -a -m 'a release' v1
rm "$dir/.trimates-private-terms"
run "$dir" tag v1; expect 'guard: a tag with no terms file to read it by stops the push' fail 'the push stops'
dir=$(pushing guard-tag-moved)
git_ -C "$dir" tag -a -m 'a release' v1
mv "$dir/scripts/hygiene.sh" "$dir/scripts/hygiene-real.sh"
printf '#!/usr/bin/env bash\nif [[ ! -e %q ]]; then touch %q; git -c core.hooksPath=/dev/null -c user.name=test -c user.email=test@users.noreply.github.com tag -f -a -m "moved during the check" v1 > /dev/null; fi\nexec bash %q "$@"\n' \
  "$dir/.git/made" "$dir/.git/made" "$dir/scripts/hygiene-real.sh" > "$dir/scripts/hygiene.sh"
push "$dir" refs/tags/v1; expect 'guard: a tag moved while it was checked is not pushed' fail 'refs/tags/v1 moved'
remote_has guard-tag-moved refs/tags/v1 none 'guard: and nothing reached the remote'
dir=$(pushing guard-several)
git_ -C "$dir" tag -a -m 'a release' v1
during "$dir"
push "$dir" main refs/tags/v1; expect 'guard: of several refs, the one that moved is named' fail 'refs/heads/main moved'
if [[ $err == *'refs/tags/v1 moved'* ]]; then echo 'FAIL  guard: a ref that did not move was named too'; failed=1; else echo 'PASS  guard: and only that one'; fi
remote_has guard-several refs/heads/main none 'guard: and nothing of the push reached the remote'

echo
if [[ $failed -eq 0 ]]; then echo 'every hygiene case holds'; else echo 'hygiene cases FAILED'; fi
exit "$failed"
