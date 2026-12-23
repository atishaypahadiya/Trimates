#!/usr/bin/env bash
# Release step 7 (docs/RELEASING.md): install a tag of the Trimates repository, where Itten lives, in a new
# project, then check that it runs. Itten's tags are itten-vX.Y.Z; vX.Y.Z there belongs to Trimates.
# Usage: bash scripts/install-check.sh itten-vX.Y.Z <new directory> [--break-font]
#
# Tags from before Itten moved in, itten-v0.7.0 and earlier, hold Itten at the top of the tree; later ones hold it
# at packages/itten. Either way the project gets it at itten/, which the commands below use.
#
# The inspection is of the fixtures' clean twin, served from Itten's root so its fonts load, against the fixtures'
# system file: a clean install reports nothing, so any finding fails the check and is printed. --break-font points
# one of the twin's fonts at a file that does not exist, to show the check fails and names the finding.
set -uo pipefail
TAG="${1:?usage: install-check.sh itten-vX.Y.Z <new directory> [--break-font]}"
DIR="${2:?usage: install-check.sh itten-vX.Y.Z <new directory> [--break-font]}"
BREAK="${3:-}"
PORT="${PORT:-4173}"
fails=0
fail() { echo "FAIL  $*"; fails=$((fails + 1)); }
step() { echo "\$ $*"; }

[[ "$TAG" =~ ^itten-v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "install-check.sh: $TAG is not an Itten tag; Itten's are itten-vX.Y.Z, and vX.Y.Z belongs to Trimates"; exit 64; }
VERSION="${TAG#itten-v}"
[ -e "$DIR" ] && { echo "install-check.sh: $DIR exists; give a new directory"; exit 64; }
mkdir -p "$DIR" && cd "$DIR" && git init -q -b main . || exit 1
SERVER=
trap '[ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null' EXIT

step "git clone --depth 1 --branch $TAG https://github.com/atishaypahadiya/Trimates.git .trimates"
git -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" https://github.com/atishaypahadiya/Trimates.git .trimates || { fail "$TAG cannot be cloned"; exit 1; }
if [ -d .trimates/packages/itten ]; then FROM=.trimates/packages/itten; else FROM=.trimates; fi
step "ln -s $FROM itten"
ln -s "$FROM" itten || { fail "itten/ could not be made"; exit 1; }
SHA="$(git -C .trimates rev-parse HEAD)"
echo "itten at $SHA"

step "(cd itten && npm ci && npx playwright install chromium webkit)"
(cd itten && npm ci --no-audit --no-fund > ../npm-ci.log 2>&1 && npx playwright install chromium webkit > ../playwright.log 2>&1) || { fail "the install failed; see npm-ci.log and playwright.log"; exit 1; }

step "node itten/inspector/inspect.js --version"
v="$(node itten/inspector/inspect.js --version)"; echo "$v"
[ "$v" = "itten $VERSION $SHA" ] || fail "--version printed \"$v\", not \"itten $VERSION $SHA\""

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
