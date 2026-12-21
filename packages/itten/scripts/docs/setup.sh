#!/usr/bin/env bash
# The documentation tests' tools, at pinned versions: markdownlint-cli2 and
# mermaid from npm (this folder's package-lock.json), and the Vale and lychee
# binaries from their GitHub releases, each checked against the SHA-256 written
# here before it is unpacked into scripts/docs/bin/ (ignored by git). Nothing
# is installed globally. Run from anywhere: bash scripts/docs/setup.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="$HERE/bin"
VALE=3.26.0
LYCHEE=0.24.2
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    VALE_ASSET="vale_${VALE}_Linux_64-bit.tar.gz";  VALE_SHA=22aa69a556558e4a9dfc63c17030777383d8d3c48dcdfad655fa98e839d666ed
    LYCHEE_ASSET=lychee-x86_64-unknown-linux-gnu.tar.gz; LYCHEE_SHA=1f4e0ef7f6554a6ed33dd7ac144fb2e1bbed98598e7af973042fc5cd43951c9a ;;
  Darwin-arm64)
    VALE_ASSET="vale_${VALE}_macOS_arm64.tar.gz";   VALE_SHA=a6c3370f53bad93086c6b85f3163676e44e08049d69743afdcc13f3aab5b7482
    LYCHEE_ASSET=lychee-aarch64-apple-darwin.tar.gz;  LYCHEE_SHA=c9d3740ea2d891854d37116c9fba840f37b6e7c89d330e7db84ac333631c4977 ;;
  *) echo "setup.sh: no pinned Vale and lychee for $(uname -s)-$(uname -m)" >&2; exit 64 ;;
esac
sha() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
fetch() { # url sha file
  curl -fsSL --retry 3 -o "$3" "$1"
  local got; got="$(sha "$3")"
  if [ "$got" != "$2" ]; then echo "setup.sh: $1 has SHA-256 $got, expected $2" >&2; rm -f "$3"; exit 1; fi
}
(cd "$HERE" && npm ci --ignore-scripts --no-audit --no-fund)
mkdir -p "$BIN"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
if [ "$("$BIN/vale" --version 2>/dev/null || true)" != "vale version $VALE" ]; then
  fetch "https://github.com/errata-ai/vale/releases/download/v$VALE/$VALE_ASSET" "$VALE_SHA" "$TMP/vale.tgz"
  tar -xzf "$TMP/vale.tgz" -C "$TMP" vale && mv "$TMP/vale" "$BIN/vale"
fi
if [ "$("$BIN/lychee" --version 2>/dev/null || true)" != "lychee $LYCHEE" ]; then
  fetch "https://github.com/lycheeverse/lychee/releases/download/lychee-v$LYCHEE/$LYCHEE_ASSET" "$LYCHEE_SHA" "$TMP/lychee.tgz"
  mkdir "$TMP/l" && tar -xzf "$TMP/lychee.tgz" -C "$TMP/l" && mv "$(find "$TMP/l" -type f -name lychee | head -1)" "$BIN/lychee"
fi
chmod +x "$BIN/vale" "$BIN/lychee"
"$BIN/vale" --version
"$BIN/lychee" --version
