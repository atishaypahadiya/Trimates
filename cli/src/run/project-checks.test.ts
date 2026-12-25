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
