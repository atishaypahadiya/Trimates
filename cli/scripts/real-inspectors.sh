#!/bin/bash
# The tests against the real Kerckhoffs, Itten and Erlang, as an install runs them: the copies npm run bundle
# makes in inspectors/ from packages/, with their own dependencies. Itten's Chromium is installed with the
# bundled Playwright, where Playwright keeps its browsers.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)

[ -d "$root/node_modules" ] || (cd "$root" && npm ci --no-audit --no-fund)
cd "$root/cli"
npm run --silent bundle
node inspectors/itten/node_modules/playwright/cli.js install chromium >/dev/null

# No override, so each test runs the bundled copy; PATH is not where Trimates looks.
env -u TRIMATES_KERCKHOFFS -u TRIMATES_ITTEN -u TRIMATES_ERLANG TRIMATES_REAL_INSPECTORS=1 \
  npx vitest run src/inspectors/real.test.ts src/inspectors/look-reach.test.ts src/ui/inspect.test.tsx "$@"
