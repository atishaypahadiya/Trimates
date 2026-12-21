#!/usr/bin/env bash
# Release step 7 (docs/RELEASING.md): install a tag as the README says, in a new project, then check that it runs.
# Usage: bash scripts/install-check.sh <tag> <new directory> [--break-font]
#
# The inspection is of the fixtures' clean twin, served from Itten's root so its fonts load, against the fixtures'
# system file: a clean install reports nothing, so any finding fails the check and is printed. --break-font points
# one of the twin's fonts at a file that does not exist, to show the check fails and names the finding.
set -uo pipefail
TAG="${1:?usage: install-check.sh <tag> <new directory> [--break-font]}"
DIR="${2:?usage: install-check.sh <tag> <new directory> [--break-font]}"
BREAK="${3:-}"
PORT="${PORT:-4173}"
fails=0
fail() { echo "FAIL  $*"; fails=$((fails + 1)); }
step() { echo "\$ $*"; }

[ -e "$DIR" ] && { echo "install-check.sh: $DIR exists; give a new directory"; exit 64; }
mkdir -p "$DIR" && cd "$DIR" && git init -q -b main . || exit 1
SERVER=
trap '[ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null' EXIT

step "git submodule add https://github.com/atishaypahadiya/Itten itten"
git submodule add -q https://github.com/atishaypahadiya/Itten itten || { fail "the submodule was not added"; exit 1; }
step "git -C itten checkout $TAG"
git -C itten -c advice.detachedHead=false checkout -q "$TAG" || { fail "$TAG cannot be checked out"; exit 1; }
SHA="$(git -C itten rev-parse HEAD)"
echo "itten at $SHA"

step "(cd itten && npm ci && npx playwright install chromium webkit)"
(cd itten && npm ci --no-audit --no-fund > ../npm-ci.log 2>&1 && npx playwright install chromium webkit > ../playwright.log 2>&1) || { fail "the install failed; see npm-ci.log and playwright.log"; exit 1; }

step "node itten/inspector/inspect.js --version"
v="$(node itten/inspector/inspect.js --version)"; echo "$v"
[ "$v" = "itten ${TAG#v} $SHA" ] || fail "--version printed \"$v\", not \"itten ${TAG#v} $SHA\""

if [ "$BREAK" = "--break-font" ]; then
  sed -i.orig 's#atkinson-hyperlegible-next-latin-wght-normal\.woff2#no-such-font.woff2#' itten/fixtures/fixture.css
  echo "(--break-font: fixture.css now asks for no-such-font.woff2)"
fi

node itten/scripts/serve.js "$PORT" itten > serve.log 2>&1 & SERVER=$!
for _ in $(seq 1 50); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/fixtures/clean.html" && break; sleep 0.1; done
step "node itten/inspector/inspect.js http://127.0.0.1:$PORT/fixtures/clean.html --fast --system itten/fixtures/itten.system.json --fail-on never"
node itten/inspector/inspect.js "http://127.0.0.1:$PORT/fixtures/clean.html" --fast --system itten/fixtures/itten.system.json --fail-on never > inspect.log 2>&1
rc=$?; tail -1 inspect.log
[ "$rc" = 0 ] || fail "the inspection exited $rc; see inspect.log"
if [ -f itten-report/report.json ]; then
  found="$(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); for (const f of r.findings) console.log(`${f.severity} ${f.check}: ${f.message}`)' itten-report/report.json)"
  [ -z "$found" ] || { fail "the clean twin, which reports nothing on a clean install, reported:"; echo "$found" | sed 's/^/      /'; }
else
  fail "no itten-report/report.json"
fi

step "node itten/inspector/brief.js --system itten/fixtures/itten.system.json"
node itten/inspector/brief.js --system itten/fixtures/itten.system.json > brief.md; rc=$?; head -1 brief.md
[ "$rc" = 0 ] && grep -q '^# Rules brief' brief.md || fail "brief.js exited $rc or printed no brief"

echo '{"note":"not a baseline"}' > not-a-baseline.json
for b in no-such-baseline.json not-a-baseline.json; do
  step "node itten/inspector/inspect.js http://127.0.0.1:$PORT/fixtures/clean.html --baseline $b"
  node itten/inspector/inspect.js "http://127.0.0.1:$PORT/fixtures/clean.html" --baseline "$b" 2>&1 | tail -1; rc=${PIPESTATUS[0]}
  [ "$rc" = 64 ] || fail "--baseline $b exited $rc, not 64"
done

[ "$fails" = 0 ] && { echo "Install check: $TAG installs and runs; the clean twin reports nothing."; exit 0; }
echo "Install check: $fails failure(s)."; exit 1
