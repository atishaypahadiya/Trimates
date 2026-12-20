#!/usr/bin/env bash
# Tests scripts/hygiene.sh's per-repository allowlist (.private-terms-allow) in
# every mode: staged, message, all and history, and its "private" lines in the
# modes that read paths, its scan of files git calls binary, and its second match of each line with regex
# metacharacters removed. Each case builds a scratch git repository under
# dist/hygiene-test/ with a terms file of made-up terms, so no real term
# appears here:
#   subject zorblax         a bare name, which a repository may allow
#   made by zorbot          an authorship pattern, which none may
#   private secrets/        a path no commit may hold
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
HYG="$ROOT/scripts/hygiene.sh"
OUT="$ROOT/dist/hygiene-test"
rm -rf "$OUT"
mkdir -p "$OUT"

SUBJECT='zorblax'
AUTHORSHIP='made by zorbot'
failed=0
git_() { git -c core.hooksPath=/dev/null -c user.name=test -c user.email=test@example.invalid "$@"; }

# A repository with the terms file (untracked, as in a real clone), and, when
# $2 is given, a committed .private-terms-allow holding it.
repo() {
  local dir="$OUT/$1"
  mkdir -p "$dir"
  git_ -C "$dir" init -q -b main
  printf '# made-up terms\nsubject %s\n%s\nprivate secrets/\n' "$SUBJECT" "$AUTHORSHIP" > "$dir/.erlang-private-terms"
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
run "$dir" history main; expect 'baseline: full history passes with the old blob listed' pass '1 baseline blob(s) skipped'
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

echo
echo 'In a monorepo, run from packages/erlang: only Erlang is checked'
# A repository with this script at packages/erlang/scripts/, as in Trimates, and
# the terms file beside it. A term outside packages/erlang is another project's,
# even with a terms file at the top, which a scan of the whole repository reads.
mono=$(repo monorepo)
mkdir -p "$mono/packages/erlang/scripts" "$mono/other"
cp "$HYG" "$mono/packages/erlang/scripts/hygiene.sh"
printf '# made-up terms\nsubject %s\n%s\nprivate secrets/\n' "$SUBJECT" "$AUTHORSHIP" > "$mono/packages/erlang/.erlang-private-terms"
printf 'x\n' > "$mono/packages/erlang/README.md"
# The script itself stays untracked: its comments spell the made-up terms.
git_ -C "$mono" add packages/erlang/README.md
git_ -C "$mono" commit -q -m 'erlang joins'
MONO_HYG="$mono/packages/erlang/scripts/hygiene.sh"
mono_run() { local dir=$1; shift; set +e; err=$(cd "$dir" && bash "$MONO_HYG" "$@" 2>&1 >/dev/null); code=$?; set -e; }
printf 'notes on %s\n' "$SUBJECT" > "$mono/other/notes.txt"
mkdir -p "$mono/other/secrets"; printf 'x\n' > "$mono/other/secrets/x"
git_ -C "$mono" add other
mono_run "$mono" staged; expect 'monorepo: a term and a private path outside packages/erlang, staged' pass
git_ -C "$mono" commit -q -m "another project's notes on $SUBJECT"
mono_run "$mono" all; expect 'monorepo: and committed, all' pass
mono_run "$mono" history main; expect 'monorepo: and committed, history' pass
mono_run "$mono/other" history main; expect 'monorepo: run from another folder, still only Erlang' pass
printf 'notes on %s\n' "$SUBJECT" > "$mono/packages/erlang/notes.txt"
git_ -C "$mono" add packages/erlang/notes.txt
mono_run "$mono" staged; expect 'monorepo: a term inside packages/erlang, staged' fail 'notes.txt:1 matches a private term'
git_ -C "$mono" commit -q -m 'erlang notes'
mono_run "$mono/other" all; expect 'monorepo: and committed, all, from another folder' fail 'notes.txt:1 matches a private term'
mono_run "$mono" history main; expect 'monorepo: and committed, history' fail 'notes.txt:1 matches a private term'
printf 'this was %s\n' "$AUTHORSHIP" > "$mono/.git/TEST_MSG"
mono_run "$mono/other" message ../.git/TEST_MSG; expect 'monorepo: a message file given relative to where it runs' fail 'matches a private term'

echo
if [[ $failed -eq 0 ]]; then echo 'every hygiene case holds'; else echo 'hygiene cases FAILED'; fi
exit "$failed"
