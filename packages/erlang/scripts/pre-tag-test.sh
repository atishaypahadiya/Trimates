#!/usr/bin/env bash
# Tests scripts/pre-tag.sh and the hook that runs it, in a scratch repository
# under dist/, with a stand-in for the gate (the real one needs GitHub), and
# the real gate once, against a stand-in for gh.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"
T="$ROOT/dist/pre-tag-test"
rm -rf "$T"; mkdir -p "$T/hooks" "$T/bin"
fails=0
ok() { if [ "$2" = "1" ]; then echo "PASS  $1"; else echo "FAIL  $1  ($3)"; fails=$((fails + 1)); fi; }
g() { git -C "$T/repo" -c user.name=test -c user.email=test@example.invalid "$@"; }

# The scratch repository's hook is the tracked hook's body with the gate
# swapped for the stand-in, which answers from a file and records its argument.
cat > "$T/gate" <<EOS
#!/usr/bin/env bash
echo "\$1" >> "$T/gate-calls"
exit "\$(cat "$T/gate-answer")"
EOS
sed -e "s|^exec bash .*|exec bash \"$ROOT/scripts/pre-tag.sh\" --gate \"$T/gate\"|" scripts/hooks/reference-transaction > "$T/hooks/reference-transaction"
chmod +x "$T/gate" "$T/hooks/reference-transaction"
grep -q -- "--gate" "$T/hooks/reference-transaction"; ok "the scratch hook runs pre-tag.sh with the stand-in gate" "$([ $? = 0 ] && echo 1)" "the tracked hook's exec line changed"

git init -q "$T/repo"
g commit -q --allow-empty -m one
g config core.hooksPath "$T/hooks"
head="$(g rev-parse HEAD)"
calls() { [ -f "$T/gate-calls" ] && wc -l < "$T/gate-calls" | tr -d ' ' || echo 0; }
has() { g rev-parse --verify --quiet "refs/tags/$1" > /dev/null && echo 1 || echo 0; }

echo 1 > "$T/gate-answer"
out="$(g tag -a erlang-v1.0.0 -m x 2>&1)"; rc=$?
ok "the gate does not hold: an annotated erlang-v* tag is refused and not created" "$([ $rc != 0 ] && [ "$(has erlang-v1.0.0)" = 0 ] && echo 1)" "exit $rc; $out"
ok "  the refusal names the tag and the commit" "$(echo "$out" | grep -q "pre-tag: refused; the release gate does not hold for ${head:0:7}, so erlang-v1.0.0 is not created" && echo 1)" "$out"
ok "  the gate was given the tag's commit, not the tag object" "$([ "$(tail -1 "$T/gate-calls")" = "$head" ] && echo 1)" "$(tail -1 "$T/gate-calls" 2>/dev/null)"
g tag erlang-v1.0.1 > /dev/null 2>&1; rc=$?
ok "  a lightweight erlang-v* tag is refused too" "$([ $rc != 0 ] && [ "$(has erlang-v1.0.1)" = 0 ] && echo 1)" "exit $rc"
before="$(calls)"
g tag -a release-notes -m x > /dev/null 2>&1; rc=$?
ok "  a tag that is not erlang-v* is created, and the gate is not asked" "$([ $rc = 0 ] && [ "$(has release-notes)" = 1 ] && [ "$(calls)" = "$before" ] && echo 1)" "exit $rc; calls $before -> $(calls)"
g tag -a v1.0.0 -m x > /dev/null 2>&1; rc=$?
ok "  a bare v* tag, Trimates' own, is created, and the gate is not asked" "$([ $rc = 0 ] && [ "$(has v1.0.0)" = 1 ] && [ "$(calls)" = "$before" ] && echo 1)" "exit $rc; calls $before -> $(calls)"
g tag -d v1.0.0 > /dev/null 2>&1
g commit -q --allow-empty -m two; rc=$?
ok "  a commit is not held up" "$([ $rc = 0 ] && [ "$(calls)" = "$before" ] && echo 1)" "exit $rc"

echo 0 > "$T/gate-answer"
g tag -a erlang-v1.0.0 -m x "$head" > /dev/null 2>&1; rc=$?
ok "the gate holds: the erlang-v* tag is created" "$([ $rc = 0 ] && [ "$(has erlang-v1.0.0)" = 1 ] && echo 1)" "exit $rc"

echo 1 > "$T/gate-answer"
g tag -f -a erlang-v1.0.0 -m x HEAD > /dev/null 2>&1; rc=$?
ok "the gate does not hold: moving an erlang-v* tag is refused, and it stays where it was" "$([ $rc != 0 ] && [ "$(g rev-parse 'erlang-v1.0.0^{commit}')" = "$head" ] && echo 1)" "exit $rc"
git init -q "$T/other"
git -C "$T/other" -c user.name=test -c user.email=test@example.invalid commit -q --allow-empty -m theirs
git -C "$T/other" -c user.name=test -c user.email=test@example.invalid tag -a erlang-v2.0.0 -m x
before="$(calls)"
g remote add origin "$T/other"
g fetch -q origin 'refs/tags/erlang-v2.0.0:refs/tags/erlang-v2.0.0' > /dev/null 2>&1; rc=$?
ok "  an erlang-v* tag fetched from a remote that holds it is not judged" "$([ $rc = 0 ] && [ "$(has erlang-v2.0.0)" = 1 ] && [ "$(calls)" = "$before" ] && echo 1)" "exit $rc; calls $before -> $(calls)"
g tag -d erlang-v2.0.0 > /dev/null 2>&1
g tag -a erlang-v2.0.0 -m mine HEAD > /dev/null 2>&1; rc=$?
ok "  the same name made here, at another object, is judged and refused" "$([ $rc != 0 ] && [ "$(has erlang-v2.0.0)" = 0 ] && [ "$(calls)" = "$((before + 1))" ] && echo 1)" "exit $rc; calls $before -> $(calls)"
before="$(calls)"
g tag -d erlang-v1.0.0 > /dev/null 2>&1; rc=$?
ok "  deleting an erlang-v* tag is allowed" "$([ $rc = 0 ] && [ "$(has erlang-v1.0.0)" = 0 ] && [ "$(calls)" = "$before" ] && echo 1)" "exit $rc"

out="$(echo "0 $head refs/tags/erlang-v3.0.0" | (cd "$T/repo" && bash "$ROOT/scripts/pre-tag.sh" --gate "$T/gate" extra) 2>&1)"; rc=$?
ok "pre-tag.sh with an argument it does not know: exit 64" "$([ $rc = 64 ] && echo 1)" "exit $rc; $out"

# The real gate, on this repository's HEAD, with a gh that knows one green run.
cat > "$T/bin/gh" <<'EOS'
#!/usr/bin/env bash
if [ "$1 $2" = "run list" ]; then echo '[{"databaseId":1,"status":"completed","conclusion":"success","event":"push","createdAt":"2026-01-01T00:00:00Z"}]'; exit 0; fi
exit 1
EOS
chmod +x "$T/bin/gh"
out="$(echo "0000000000000000000000000000000000000000 $(git rev-parse HEAD) refs/tags/erlang-v0.0.0-test" | PATH="$T/bin:$PATH" bash scripts/pre-tag.sh 2>&1)"; rc=$?
ok "the real gate, one green run where five are needed: the tag is refused" "$([ $rc = 1 ] && echo "$out" | grep -q "only 1 completed run(s), 5 needed" && echo "$out" | grep -q "pre-tag: refused" && echo 1)" "exit $rc; $out"
out="$(echo x | bash scripts/hooks/reference-transaction committed 2>&1)"; rc=$?
ok "the hook does nothing outside the prepared phase" "$([ $rc = 0 ] && [ -z "$out" ] && echo 1)" "exit $rc; $out"

rm -rf "$T"
if [ "$fails" = "0" ]; then echo "every pre-tag case holds"; else echo "$fails pre-tag case(s) failed"; exit 1; fi
