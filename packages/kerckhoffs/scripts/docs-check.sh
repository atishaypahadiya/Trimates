#!/usr/bin/env bash
# The README and docs/ as a reader gets them: markdownlint, Vale with the
# style in .vale/, lychee on every link, and GitHub's own renderer
# (gh api /markdown) on each page, mermaid blocks included. Needs
# markdownlint-cli2, vale, lychee and an authenticated gh; a tool that is
# missing fails the check, naming it. Run by npm test and by the self-test
# workflow, which installs them.
#
# Usage: scripts/docs-check.sh      exit 0 only when every page passes
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0
pass() { echo "PASS  docs: $1"; }
fail() { echo "FAIL  docs: $1"; failed=$((failed + 1)); }

pages=(README.md)
while IFS= read -r -d '' f; do pages+=("$f"); done < <(find docs -name '*.md' -print0 | sort -z)

missing=()
for tool in markdownlint-cli2 vale lychee gh; do command -v "$tool" > /dev/null || missing+=("$tool"); done
if (( ${#missing[@]} )); then
  fail "missing tools: ${missing[*]} (brew install markdownlint-cli2 vale lychee gh, or see .github/workflows/kerckhoffs-self-test.yml)"
  exit 1
fi

if out=$(markdownlint-cli2 2>&1); then pass "markdownlint, ${#pages[@]} pages"; else fail "markdownlint"; echo "$out" | tail -20; fi

if out=$(vale --config .vale.ini --no-wrap "${pages[@]}" 2>&1); then pass "vale, ${#pages[@]} pages"; else fail "vale"; echo "$out" | tail -30; fi

token=${GITHUB_TOKEN:-${GH_TOKEN:-$(gh auth token 2>/dev/null || true)}}
if out=$(lychee --config lychee.toml --no-progress ${token:+--github-token "$token"} "${pages[@]}" 2>&1); then pass "lychee, every link in ${#pages[@]} pages"; else fail "lychee"; echo "$out" | grep -E '\[(ERROR|[0-9]{3})\]|Errors|✗' | head -20; fi

rendered=0
for f in "${pages[@]}"; do
  html=$(jq -Rs --arg ctx "atishaypahadiya/Kerckhoffs" '{text: ., mode: "gfm", context: $ctx}' < "$f" | gh api --method POST /markdown --input - 2>&1) || { fail "gh api /markdown refused $f: $(echo "$html" | head -2)"; continue; }
  blocks=$(grep -c '^```mermaid' "$f" || true)
  # GitHub marks a mermaid block <pre lang="mermaid"> and draws it in the
  # browser, so this shows the block is taken as mermaid, not that it parses.
  shown=$(grep -c '<pre lang="mermaid"' <<< "$html" || true)
  if (( blocks > 0 && shown == 0 )); then fail "$f has $blocks mermaid block(s) the renderer did not mark as mermaid"; continue; fi
  rendered=$((rendered + 1))
done
if (( rendered == ${#pages[@]} )); then pass "gh api /markdown rendered ${rendered} pages, every mermaid block taken as mermaid"; fi

if (( failed == 0 )); then echo "every page passes"; else echo "$failed docs check(s) failed"; fi
exit $(( failed > 0 ))
