#!/bin/bash
# The tests against the real Kerckhoffs, Itten and Erlang in packages/, from a fresh clone. Itten and Erlang need
# their own dependencies (Erlang pins its TypeScript, Itten needs Playwright), which the root install does not
# give them; they go into a throwaway copy, since git does not ignore node_modules under packages/.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/trimates-real-inspectors-XXXXXX")
trap 'rm -rf "$work"' EXIT

[ -d "$root/node_modules" ] || (cd "$root" && npm ci --no-audit --no-fund)
for name in erlang itten; do
  tar -C "$root/packages" --exclude node_modules -cf - "$name" | tar -C "$work" -xf -
  (cd "$work/$name" && npm ci --ignore-scripts --no-audit --no-fund >/dev/null)
done
(cd "$work/itten" && npx playwright install chromium >/dev/null)

cd "$root/cli"
TRIMATES_REAL_INSPECTORS=1 \
  TRIMATES_KERCKHOFFS="$root/packages/kerckhoffs/bin/kerckhoffs.js" \
  TRIMATES_ITTEN="$work/itten/inspector/inspect.js" \
  TRIMATES_ERLANG="$work/erlang/bin/erlang.js" \
  npx vitest run src/inspectors/real.test.ts src/ui/inspect.test.tsx "$@"
