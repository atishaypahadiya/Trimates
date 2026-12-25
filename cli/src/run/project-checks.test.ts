import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { browserFolder, judgeChecks, projectChecks, readCheckResults } from './project-checks.js';

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'trimates-checks-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

// Grosher's CI as it was when run 5's policy stopped its close-ups, cut to the forms that matter here.
const CI = `name: CI
on:
  push:
    branches: [main]
  pull_request:
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Install
        if: steps.modules.outputs.cache-hit != 'true'
        run: npm ci
      - name: Test
        run: npm test
      - name: Install Chromium
        run: npx --workspace @grosher/web playwright install --with-deps chromium
      - name: Close-up gate (hero zone ≤ 70 draw calls)
        working-directory: apps/web
        run: |
          curl -sf http://localhost:4173/ > /dev/null || (npx vite preview --port 4173 --strictPort &)
          node scripts/hero-gate.mjs http://localhost:4173 --json .numbers/closeup.json
      - name: Docs numbers
        working-directory: ./apps/web/
        run: node scripts/docs-numbers.mjs --run
      - name: Publish
        run: npx wrangler pages deploy dist
`;
const DEPLOY = `name: Deploy check
on:
  push:
    branches: [main]
jobs:
  live:
    steps:
      - name: The live app reports this commit
        env:
          TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
        run: curl -fsS "$APP/version.json"
`;

describe("the project's own checks", () => {
  it('reads its test script and each CI step a change runs, leaving out what installs, publishes or uses GitHub', () => {
    const root = repo({ 'package.json': JSON.stringify({ scripts: { test: 'npm run test --workspaces' } }), '.github/workflows/ci.yml': CI, '.github/workflows/deploy-check.yml': DEPLOY });
    const { checks, left } = projectChecks(root);
    expect(checks).toEqual([
      { name: 'npm test', dir: '', run: 'npm test' },
      { name: 'step 5 of ci.yml', dir: 'apps/web', run: 'curl -sf http://localhost:4173/ > /dev/null || (npx vite preview --port 4173 --strictPort &)\nnode scripts/hero-gate.mjs http://localhost:4173 --json .numbers/closeup.json' },
      { name: 'step 6 of ci.yml', dir: 'apps/web', run: 'node scripts/docs-numbers.mjs --run' },
    ]);
    expect(left).toEqual(["step 1 of deploy-check.yml (it uses GitHub's own values)"]);
    // A step's own name and command are the repository's words: never a label.
    expect(JSON.stringify(checks.map((c) => c.name))).not.toMatch(/Close-up|Docs|hero/);
  });

  it('never runs a step outside the checkout, and skips a workflow no change runs', () => {
    const outside = CI.replace('working-directory: apps/web', 'working-directory: ../elsewhere');
    const { checks, left } = projectChecks(repo({ '.github/workflows/ci.yml': outside, '.github/workflows/nightly.yml': 'on:\n  schedule:\n    - cron: "0 0 * * *"\njobs:\n  n:\n    steps:\n      - run: npm run nightly\n' }));
    expect(checks.map((c) => c.name)).toEqual(['step 3 of ci.yml', 'step 6 of ci.yml']);
    expect(left).toEqual(['step 5 of ci.yml (Trimates could not read where or what it runs)']);
  });

  // From a security review: a workflow or a package.json that is there but not read is said, never taken for none.
  it('says a workflow with an odd name by its place, and each file there but not read', () => {
    const root = repo({ '.github/workflows/odd name!.yml': 'on: [push]\njobs:\n  t:\n    steps:\n      - run: npm run lint\n', 'big/x': '' });
    symlinkSync('/etc/hosts', join(root, 'package.json'));
    const { checks, left } = projectChecks(root);
    expect(checks).toEqual([{ name: 'step 1 of workflow file 1', dir: '', run: 'npm run lint' }]);
    expect(left).toEqual(['the test script (package.json could not be read)']);
    const many = repo(Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`.github/workflows/w${String(i).padStart(2, '0')}.yml`, 'on: [push]\n'])));
    expect(projectChecks(many).left).toEqual(['2 more workflow files (past the 20 Trimates reads)']);
  });

  // GPT review of 097691c6, findings 9 and 10.
  it("reads the test script of the app being fixed beside the repository's own", () => {
    const test = (cmd: string) => JSON.stringify({ scripts: { test: cmd } });
    const root = repo({ 'package.json': '{}', 'apps/web/package.json': test('vitest'), 'apps/api/package.json': test('vitest') });
    expect(projectChecks(root, 'apps/web').checks).toEqual([{ name: 'npm test in apps/web', dir: 'apps/web', run: 'npm test' }]);
    expect(projectChecks(repo({ 'package.json': test('a'), 'apps/web/package.json': test('b') }), 'apps/web').checks.map((c) => c.dir)).toEqual(['', 'apps/web']);
    expect(projectChecks(repo({ 'package.json': test('a') }), '').checks).toHaveLength(1);
    // Grosher: the repository's own test runs every workspace's, so the app's ran twice and took 101 s of the time.
    const both = (root: string) => projectChecks(repo({ 'package.json': test(root), 'apps/web/package.json': test('vitest') }), 'apps/web').checks.map((c) => c.dir);
    for (const all of ['npm run test --workspaces', 'turbo run test', 'pnpm -r test', 'nx run-many -t test']) expect(both(all)).toEqual(['']);
    for (const some of ['turbo run test --filter=api', 'npm test -w apps/api', 'nx run-many -t test --exclude=web', 'turbo run lint && node test.js', 'nx run-many -t lint']) expect(both(some)).toEqual(['', 'apps/web']);
  });

  it('says a step that also checks something beside what it sets up or publishes, and a folder of workflows it cannot read', () => {
    const step = (run: string) => projectChecks(repo({ '.github/workflows/ci.yml': `on: [push]\njobs:\n  t:\n    steps:\n      - run: ${run}\n` }));
    for (const run of ['npm ci && npm run lint', 'npm run build && npx wrangler deploy']) expect(step(run)).toEqual({ checks: [], left: ['step 1 of ci.yml (it also installs, publishes or reaches outside the VM)'] });
    for (const run of ['npm ci', 'cd apps/web && npm ci', 'sudo apt-get update && sudo apt-get install -y jq', 'npx playwright install --with-deps chromium']) expect(step(run)).toEqual({ checks: [], left: [] });
    expect(projectChecks(repo({ '.github/workflows': 'not a folder' })).left).toEqual(["the CI's steps (.github/workflows could not be read)"]);
  });

  // Fresh review of 246c7fb2: each of these was dropped without a word, so a branch could read as proved beside it.
  it('drops no check for a word it holds, the loop or the test it stands in, or how it is joined to a setup command', () => {
    const step = (run: string) => projectChecks(repo({ '.github/workflows/ci.yml': `on: [push]\njobs:\n  t:\n    steps:\n      - run: |\n${run.split('\n').map((l) => `          ${l}`).join('\n')}\n` }));
    for (const run of ['npm run test:aws', 'node scripts/check-vercel.mjs', 'yarn ci:check', 'pnpm ci:test', 'npm run i18n', 'npm run lint # after npm ci', 'npm test -- helm.test.js']) expect(step(run)).toEqual({ checks: [{ name: 'step 1 of ci.yml', dir: '', run }], left: [] });
    const said = { checks: [], left: ['step 1 of ci.yml (it also installs, publishes or reaches outside the VM)'] };
    for (const run of ['npm ci\nfor d in api web; do npm test --prefix $d; done', 'npm ci\nif ! npm run lint; then exit 1; fi', 'sudo npm test', 'npm ci & npm run lint', 'npm ci\nnpm run lint | tee out.txt', 'npm ci\nCI=1 npm test', 'npm ci\n(cd api && npm test)', 'npm ci\nexport V=$(npm run check)', 'npx vercel dev & npm run e2e', 'npx wrangler types --check', 'kubectl get pods', 'npm ci\n! grep -r TODO src', 'npm ci\nwhile read f; do node check.mjs $f; done < list']) expect([run, step(run)]).toEqual([run, said]);
    for (const run of ['npm ci', 'if [ -f package-lock.json ]; then npm ci; else npm install; fi', 'CI=1 npm ci', 'for d in a b; do npm ci --prefix $d; done', 'curl -fsSL https://bun.sh/install | bash', 'npx wrangler deploy --env staging', 'aws s3 sync dist s3://b', 'corepack enable && corepack pnpm install', 'yarn --frozen-lockfile', 'git config user.name ci && git push', 'docker login && docker push x', 'npm ci 2>&1']) expect([run, step(run)]).toEqual([run, { checks: [], left: [] }]);
  });

  it('says an action or a shared workflow that may check something, and none that only sets up', () => {
    const flow = (body: string) => projectChecks(repo({ '.github/workflows/ci.yml': `on: [push]\njobs:\n${body}` })).left;
    const why = "it runs an action, which Trimates does not";
    expect(flow('  t:\n    steps:\n      - uses: actions/checkout@v4\n      - uses: ./.github/actions/test\n      - uses: cypress-io/github-action@v6\n        with:\n          build: npm run build\n')).toEqual([`step 2 of ci.yml (${why})`, `step 3 of ci.yml (${why})`]);
    expect(flow('  t:\n    steps:\n      - uses: actions/setup-node@v4\n      - uses: pnpm/action-setup@v4\n      - uses: "docker/build-push-action@v6"\n      - uses: codecov/codecov-action@v5\n')).toEqual([]);
    expect(flow('  shared:\n    uses: ./.github/workflows/test.yml\n  t:\n    steps:\n      - run: npm test\n')).toEqual(['a job of ci.yml (it runs another workflow, which Trimates does not read)']);
  });

  it('runs a step where its job or its workflow says, and says one whose folder or shell it cannot tell', () => {
    const flow = (top: string, job: string, after = '') => projectChecks(repo({ '.github/workflows/ci.yml': `on: [push]\n${top}jobs:\n  web:\n${job}    steps:\n      - run: npm run lint\n      - run: npm run types\n        working-directory: packages/ui\n${after}  api:\n    steps:\n      - run: npm run api\n` }));
    const dirs = (r: ReturnType<typeof projectChecks>) => r.checks.map((c) => `${c.run} ${c.dir}`);
    const web = '    defaults:\n      run:\n        working-directory: apps/web\n';
    expect(dirs(flow('', web))).toEqual(['npm run lint apps/web', 'npm run types packages/ui', 'npm run api ']);
    expect(dirs(flow('', '', web))).toEqual(['npm run lint apps/web', 'npm run types packages/ui', 'npm run api ']);
    expect(dirs(flow('defaults:\n  run:\n    working-directory: ./apps\n', web))).toEqual(['npm run lint apps/web', 'npm run types packages/ui', 'npm run api apps']);
    const flowStyle = flow('', '    defaults: { run: { working-directory: apps/web } }\n');
    // On one line it could name a shell as well, so no step of that job is run.
    expect(dirs(flowStyle)).toEqual(['npm run api ']);
    expect(flowStyle.left).toEqual([1, 2].map((n) => `step ${n} of ci.yml (Trimates could not read where or what it runs)`));
    expect(flow('defaults:\n  run:\n    shell: pwsh\n', '').left).toHaveLength(3);
  });

  it('breaks a fix when a check that passed before fails after it, and says each that told nothing', () => {
    const checks = [{ name: 'npm test', dir: '', run: 'npm test' }, { name: 'Close-up gate', dir: 'apps/web', run: 'node scripts/hero-gate.mjs' }, { name: 'Docs numbers', dir: 'apps/web', run: 'node d.mjs' }];
    const ok = { ran: true, passed: true, timedOut: false };
    const failed = { ran: true, passed: false, timedOut: false };
    expect(judgeChecks(checks, [ok, ok, ok], [ok, { ran: true, passed: false, timedOut: true }, ok])).toEqual({ broken: 'the project\'s own check "Close-up gate" passed before the fix and timed out after it', passed: 1, unchecked: [] });
    expect(judgeChecks(checks, [ok, failed, undefined], [ok, failed, failed])).toEqual({ passed: 1, unchecked: ['Close-up gate (it failed before the fix too)', 'Docs numbers (it failed after the fix, and did not run before it)'] });
    expect(judgeChecks(checks, [ok, ok, ok], [ok, { ran: false, passed: false, timedOut: false }, undefined])).toEqual({ passed: 1, unchecked: ['Close-up gate (it did not run in the time after the fix)', 'Docs numbers (it did not run in the time after the fix)'] });
    expect(judgeChecks(checks, [ok, ok, ok], undefined).unchecked).toHaveLength(3);
  });

  it('reads what the VM says of each check by its place, and nothing it was not given', () => {
    expect(readCheckResults([{ index: 1, ran: true, passed: true, timedOut: false, s: 3 }, { index: 5, ran: true, passed: true }, { index: 0, ran: 'yes' }], 2)).toEqual([undefined, { ran: true, passed: true, timedOut: false }]);
    expect(readCheckResults(null, 2)).toBeUndefined();
  });

  const commit = (files: Record<string, string>) => ({ top: '/r', files: Object.keys(files), read: (f: string) => files[f], load: () => {}, missed: () => false });
  const WITH = JSON.stringify({ devDependencies: { playwright: '1.64.1' } });

  it("names the folder whose Playwright the project's checks open a browser with, and none when nothing shows they do", () => {
    expect(browserFolder(commit({ 'package.json': '{}', 'apps/web/package.json': WITH, '.github/workflows/ci.yml': CI }))).toBe('apps/web');
    expect(browserFolder(commit({ 'package.json': JSON.stringify({ scripts: { 'test:e2e': 'playwright test' }, devDependencies: { '@playwright/test': '1' } }) }))).toBe('');
    // A Playwright the project does not depend on would be one npx picks, and one no check uses is not worth a download.
    expect(browserFolder(commit({ 'package.json': '{}', '.github/workflows/ci.yml': CI }))).toBeUndefined();
    expect(browserFolder(commit({ 'package.json': WITH }))).toBeUndefined();
    expect(browserFolder(commit({ 'package.json': WITH, '.github/workflows/ci.yml': CI.replace(/on:[\s\S]*?jobs:/, 'on: workflow_dispatch\njobs:') }))).toBeUndefined();
    expect(browserFolder(commit({ 'package.json': 'null', '.github/workflows/ci.yml': CI }))).toBeUndefined();
  });
});
