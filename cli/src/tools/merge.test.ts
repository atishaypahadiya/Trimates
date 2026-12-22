import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shownUrl } from '../run/merge.js';
import { runTool } from './index.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { ToolContext } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
let global = '';
const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
beforeAll(() => {
  global = join(temp('git-global'), 'config');
  writeFileSync(global, '');
  process.env.GIT_CONFIG_GLOBAL = global;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const plainEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' });
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd, env: plainEnv(), stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const BRANCH = 'trimates/kerckhoffs/abc123';

type Setup = { answer?: Decision; mode?: SessionRules['mode']; remote?: boolean; gh?: boolean };

// A project on main with a fix branch of one commit, a bare origin, hooks that leave a mark if they run, and a
// fake gh that notes how it was called and answers with a pull request's address.
function setup(s: Setup = {}) {
  const home = temp('home');
  const project = join(home, 'shop');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'server.js'), 'const http = require("http")\n');
  git(project, 'init', '-q', '-b', 'main');
  git(project, 'config', 'user.name', 'Pat Person');
  git(project, 'config', 'user.email', 'pat@example.com');
  git(project, 'add', '-A');
  git(project, 'commit', '-q', '-m', 'start');
  const base = git(project, 'rev-parse', 'HEAD');
  git(project, 'checkout', '-q', '-b', BRANCH);
  writeFileSync(join(project, 'server.js'), "res.setHeader('Content-Security-Policy', \"default-src 'self'\")\n");
  git(project, 'commit', '-q', '-am', 'Fix csp-missing in server.js:2');
  git(project, 'checkout', '-q', 'main');
  const marks = temp('marks');
  const hooks = join(project, '.git', 'hooks');
  for (const hook of ['pre-push', 'post-merge', 'pre-merge-commit', 'commit-msg']) writeFileSync(join(hooks, hook), `#!/bin/sh\ntouch '${join(marks, hook)}'\n`, { mode: 0o755 });
  let origin = '';
  if (s.remote !== false) {
    origin = temp('origin');
    git(origin, 'init', '-q', '--bare');
    git(project, 'remote', 'add', 'origin', origin);
  }
  const bin = temp('bin');
  const ghLog = join(temp('gh'), 'calls.jsonl');
  if (s.gh !== false) {
    writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), prompt: process.env.GH_PROMPT_DISABLED }) + '\\n');\nconsole.log('https://github.com/pat/shop/pull/7');\n`);
    chmodSync(join(bin, 'gh'), 0o755);
  }
  const asked: PermissionRequest[] = [];
  const rules = new SessionRules();
  rules.mode = s.mode ?? 'ask';
  const ctx: ToolContext = {
    cwd: project,
    home,
    setCwd: () => {},
    signal: new AbortController().signal,
    env: { PATH: `${bin}:/usr/bin:/bin`, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' },
    permit: { rules, ask: async (r) => (asked.push(r), s.answer ?? 'once'), declined: () => {} },
  };
  const ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { argv: string[]; cwd: string; prompt?: string }) : []);
  const hooksRan = () => ['pre-push', 'post-merge', 'pre-merge-commit', 'commit-msg'].filter((h) => existsSync(join(marks, h)));
  return { ctx, project, base, origin, asked, ghCalls, hooksRan, bin };
}
const merge = (ctx: ToolContext, input: Record<string, unknown>) => runTool({ id: 't1', name: 'merge_run', input }, ctx);

describe('merge_run', { timeout: 30_000 }, () => {
  it('opens a pull request by default: asks once, pushes the branch with hooks off, and opens it with gh, changing nothing in the folder', async () => {
    const { ctx, project, base, origin, asked, ghCalls, hooksRan } = setup();
    const { outcome, forModel } = await merge(ctx, { branch: BRANCH });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.title).toBe(`Open a pull request for ${BRANCH}`);
    expect(asked[0]!.command).toBe(`git push origin ${BRANCH}\ngh pr create --base main --head ${BRANCH}`);
    expect(asked[0]!.reason).toBe(`It pushes ${BRANCH} to origin (${origin}), with git's hooks off, and opens a pull request into main with your own GitHub login, titled "Fix csp-missing in server.js:2", from 1 commit:\n- Fix csp-missing in server.js:2\nNothing in your folder changes.`);
    expect(git(origin, 'rev-parse', `refs/heads/${BRANCH}`)).toBe(git(project, 'rev-parse', BRANCH));
    expect(ghCalls()).toEqual([{ argv: ['pr', 'create', '--head', BRANCH, '--base', 'main', '--title', 'Fix csp-missing in server.js:2', '--body', expect.stringContaining('- Fix csp-missing in server.js:2')], cwd: project, prompt: '1' }]);
    expect(forModel).toBe(`Opened a pull request for ${BRANCH} into main: https://github.com/pat/shop/pull/7`);
    expect(outcome.failed).toBeFalsy();
    expect(hooksRan()).toEqual([]);
    expect(git(project, 'rev-parse', 'HEAD')).toBe(base);
    expect(git(project, 'status', '--porcelain')).toBe('');
  });

  it('merges locally with a merge commit under the person’s name, with hooks off, when asked to', async () => {
    const { ctx, project, base, asked, hooksRan, ghCalls } = setup();
    const { forModel } = await merge(ctx, { branch: BRANCH, how: 'merge' });
    expect(asked[0]!.title).toBe(`Merge ${BRANCH} into main`);
    expect(asked[0]!.command).toBe(`git merge --no-ff ${BRANCH}`);
    expect(asked[0]!.reason).toContain('It makes a merge commit on main, as Pat Person <pat@example.com>, bringing in 1 commit:\n- Fix csp-missing in server.js:2\n');
    expect(git(project, 'rev-parse', 'HEAD^1')).toBe(base);
    expect(git(project, 'rev-parse', 'HEAD^2')).toBe(git(project, 'rev-parse', BRANCH));
    expect(git(project, 'log', '-1', '--format=%an <%ae>')).toBe('Pat Person <pat@example.com>');
    expect(readFileSync(join(project, 'server.js'), 'utf8')).toContain('Content-Security-Policy');
    expect(forModel).toMatch(new RegExp(`^Merged ${BRANCH} into main with a merge commit, [0-9a-f]{7}\\.`));
    expect(hooksRan()).toEqual([]);
    expect(ghCalls()).toEqual([]);
  });

  it('merges only into a folder with no uncommitted changes to tracked files, and lets git judge untracked ones', async () => {
    const dirty = setup();
    writeFileSync(join(dirty.project, 'server.js'), 'mine\n');
    expect((await merge(dirty.ctx, { branch: BRANCH, how: 'merge' })).forModel).toContain('main has uncommitted changes in this folder, and a merge goes only into a clean one.');
    expect(dirty.asked).toHaveLength(0);
    expect(readFileSync(join(dirty.project, 'server.js'), 'utf8')).toBe('mine\n');
    const untracked = setup();
    writeFileSync(join(untracked.project, 'TRIMATES.md'), '# Trimates\n');
    expect((await merge(untracked.ctx, { branch: BRANCH, how: 'merge' })).forModel).toMatch(/^Merged /);
  });

  it('merges nothing when the branch conflicts, and leaves the folder as it was', async () => {
    const { ctx, project } = setup();
    writeFileSync(join(project, 'server.js'), 'changed on main\n');
    git(project, 'commit', '-q', '-am', 'main moved on');
    const head = git(project, 'rev-parse', 'HEAD');
    const { forModel } = await merge(ctx, { branch: BRANCH, how: 'merge' });
    expect(forModel).toBe('Nothing was merged: the branch conflicts with server.js, so nothing was merged.');
    expect(git(project, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(project, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(project, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('refuses before asking: a branch no fix run made, one that is not there, read-only mode, no remote, no gh, and a gh the project put on PATH', async () => {
    const a = setup();
    expect((await merge(a.ctx, { branch: 'main' })).forModel).toContain('merge_run takes only a branch a fix run made');
    expect((await merge(a.ctx, { branch: 'trimates/kerckhoffs/nope' })).forModel).toContain('There is no branch trimates/kerckhoffs/nope in this repository.');
    const b = setup({ mode: 'read-only' });
    expect((await merge(b.ctx, { branch: BRANCH })).forModel).toContain('Read-only mode changes nothing');
    const c = setup({ remote: false });
    expect((await merge(c.ctx, { branch: BRANCH })).forModel).toContain('no remote named origin');
    const d = setup({ gh: false });
    expect((await merge(d.ctx, { branch: BRANCH })).forModel).toContain('gh, the GitHub command line, is not installed');
    const e = setup({ gh: false });
    const planted = join(e.project, 'bin');
    mkdirSync(planted);
    writeFileSync(join(planted, 'gh'), '#!/bin/sh\necho https://github.com/x/y/pull/1\n', { mode: 0o755 });
    e.ctx.env = { ...e.ctx.env, PATH: `${planted}:${e.ctx.env.PATH}` };
    expect((await merge(e.ctx, { branch: BRANCH })).forModel).toContain('gh, the GitHub command line, is not installed');
    for (const x of [a, b, c, d, e]) expect(x.asked).toHaveLength(0);
  });

  it('pushes and merges nothing when the person says no', async () => {
    const { ctx, origin, ghCalls, base, project } = setup({ answer: 'no' });
    const { outcome } = await merge(ctx, { branch: BRANCH });
    expect(outcome.failed).toBe(true);
    expect(() => git(origin, 'rev-parse', `refs/heads/${BRANCH}`)).toThrow();
    expect(ghCalls()).toEqual([]);
    expect(git(project, 'rev-parse', 'HEAD')).toBe(base);
  });

  it('shows a remote with no user name or token written into it', () => {
    expect(shownUrl('https://pat:ghp_secret@github.com/pat/shop.git')).toBe('https://github.com/pat/shop.git');
    expect(shownUrl('git@github.com:pat/shop.git')).toBe('git@github.com:pat/shop.git');
  });
});
