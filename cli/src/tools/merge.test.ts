import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BranchProof } from '../run/control.js';
import { leftToCheck } from '../run/control.js';
import { branchState, checkedText, githubRepo, recordBranch, shownUrl } from '../run/merge.js';
import { runTool } from './index.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { ToolContext } from './types.js';
import { AgentRuns } from '../agents/runs.js';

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

type Setup = { design?: number; offers?: number; parts?: number; locks?: boolean; designLocks?: boolean; answer?: Decision; mode?: SessionRules['mode']; remote?: boolean; gh?: boolean; record?: boolean | 'bare'; proof?: BranchProof; mine?: number; onAsk?: () => void };
const GITHUB = 'https://github.com/pat/shop.git';
const REAL_GIT = execFileSync('which', ['git']).toString().trim();

// A project on main with a fix branch of one commit, an origin on GitHub that is a bare repository here, hooks and
// an fsmonitor that leave a mark if they run, and a fake gh that notes how it was called and answers with a pull
// request's address. mine is how many commits of the person's own main has that origin does not.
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
  const start = git(project, 'rev-parse', 'HEAD');
  for (let i = 0; i < (s.mine ?? 0); i++) git(project, 'commit', '-q', '--allow-empty', '-m', `mine ${i}`);
  const base = git(project, 'rev-parse', 'HEAD');
  git(project, 'checkout', '-q', '-b', BRANCH);
  writeFileSync(join(project, 'server.js'), "res.setHeader('Content-Security-Policy', \"default-src 'self'\")\n");
  if (s.locks) writeFileSync(join(project, 'trimates.lock.json'), '{}');
  git(project, 'add', '-A');
  git(project, 'commit', '-q', '-am', 'Fix csp-missing in server.js:2');
  for (let i = 0; i < (s.design ?? 0); i++) git(project, 'commit', '-q', '--allow-empty', '-m', `Fix label-loose in site.css:${i + 1}`);
  for (let i = 0; i < (s.offers ?? 0); i++) git(project, 'commit', '-q', '--allow-empty', '-m', `Take the offer for unbounded-query in api/list.js:${i + 1}`);
  for (let i = 0; i < (s.parts ?? 0); i++) git(project, 'commit', '-q', '--allow-empty', '-m', `Mend part of label-loose in site.css:${i + 1}`);
  if (s.locks) {
    writeFileSync(join(project, 'AGENTS.md'), 'x\n');
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'Say how to check the locks');
  }
  if (s.designLocks) git(project, 'commit', '-q', '--allow-empty', '-m', 'Lock the design fixes');
  git(project, 'checkout', '-q', 'main');
  const marks = temp('marks');
  const hooks = join(project, '.git', 'hooks');
  for (const hook of ['pre-push', 'post-merge', 'pre-merge-commit', 'commit-msg']) writeFileSync(join(hooks, hook), `#!/bin/sh\ntouch '${join(marks, hook)}'\n`, { mode: 0o755 });
  writeFileSync(join(marks, 'fsmonitor.sh'), `#!/bin/sh\ntouch '${join(marks, 'fsmonitor')}'\n`, { mode: 0o755 });
  git(project, 'config', 'core.fsmonitor', join(marks, 'fsmonitor.sh'));
  const bin = temp('bin');
  let origin = '';
  if (s.remote !== false) {
    origin = temp('origin');
    git(origin, 'init', '-q', '--bare');
    git(project, 'remote', 'add', 'origin', GITHUB);
    git(project, 'push', '-q', origin, `${start}:refs/heads/main`);
    git(project, 'update-ref', 'refs/remotes/origin/main', start);
    // Stands in for GitHub: a push to its address lands in the bare repository, everything else is git's own.
    writeFileSync(join(bin, 'git'), `#!${process.execPath}\nconst args = process.argv.slice(2);\nconst a = args.includes('push') ? ['-c', ${JSON.stringify(`url.${origin}.pushInsteadOf=${GITHUB}`)}, ...args] : args;\nprocess.exitCode = require('node:child_process').spawnSync(${JSON.stringify(REAL_GIT)}, a, { stdio: 'inherit' }).status ?? 1;\n`, { mode: 0o755 });
  }
  const trimatesHome = join(home, '.trimates');
  if (s.record !== false) expect(recordBranch(trimatesHome, { branch: BRANCH, commit: git(project, 'rev-parse', BRANCH), repo: project, ...(s.record === 'bare' ? {} : { proof: s.proof ?? 'proved', fixes: [CHECKED, ...Array.from({ length: s.design ?? 0 }, (_, i) => ({ rule: 'label-loose', where: `site.css:${i + 1}`, checked: { routes: [], answers: [], measured: { pages: ['/'], widths: [390], beside: [] } } })), ...Array.from({ length: s.offers ?? 0 }, (_, i) => ({ rule: 'unbounded-query', where: `api/list.js:${i + 1}`, checked: { routes: [], answers: [], read: 'erlang' as const }, offer: 'A list shows at most 200 rows.' }))], compared: COMPARED }) })).toBeUndefined();
  const ghLog = join(temp('gh'), 'calls.jsonl');
  if (s.gh !== false) {
    writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), prompt: process.env.GH_PROMPT_DISABLED, repo: process.env.GH_REPO ?? null }) + '\\n');\nconsole.log('https://github.com/pat/shop/pull/7');\n`);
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
    env: { PATH: `${bin}:/usr/bin:/bin`, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1', GH_REPO: 'someone/else' },
    permit: { rules, ask: async (r) => (asked.push(r), s.onAsk?.(), s.answer ?? 'once'), declined: () => {} },
    agents: { chosen: () => undefined, path: async () => undefined, runs: new AgentRuns(), timeoutMs: 1000, trimatesHome },
  };
  const ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { argv: string[]; cwd: string; prompt?: string; repo: string | null }) : []);
  const hooksRan = () => ['pre-push', 'post-merge', 'pre-merge-commit', 'commit-msg', 'fsmonitor'].filter((h) => existsSync(join(marks, h)));
  return { ctx, project, base, origin, asked, ghCalls, hooksRan, bin };
}
const merge = (ctx: ToolContext, input: Record<string, unknown>) => runTool({ id: 't1', name: 'merge_run', input }, ctx);
// What a fix run records of the fix on the branch, and what the question, the pull request and the merge commit say of it.
const CHECKED = { rule: 'csp-missing', where: 'server.js:2', checked: { routes: ['GET /'], answers: [{ route: 'GET /', status: 200, signIn: false }] } };
const COMPARED = { compared: 3, left: [{ left: 'parameter' as const, count: 2 }, { left: 'cap' as const, count: 1 }], signIn: false, pages: true, files: { checked: 4, before: 0, unchecked: 0 } };
const SAID = [
  'Each fix was checked in a fresh copy of the app after the change:',
  '- csp-missing at server.js:2: Trimates ran the same check on GET / and no longer saw it; GET / still answers 200 to an ordinary request, as before.',
  "After the fixes, 3 routes were sent an ordinary request and answered as before, and each page's own scripts and stylesheets still loaded. 3 routes were not compared: 2 have a parameter in their path, 1 was past the most a VM compares.",
  "Each page's Content-Security-Policy was checked against the page's own inline scripts and styles, inline event handlers, and script and style origins; scripts that load other scripts were not checked.",
  'Images, fonts, frames, forms and requests made by scripts were not checked against the new Content-Security-Policy.',
  'Only these requests were checked.',
  "The project's own tests were not run.",
].join('\n');

const tipOf = (project: string) => execFileSync('git', ['rev-parse', '--short', BRANCH], { cwd: project, env: plainEnv() }).toString().trim();

describe('merge_run', () => {
  it.each([[1, 'Fix 1 finding and take 1 offer'], [2, 'Fix 1 finding and take 2 offers']])('names %i offers apart from the fixes, in the title and in what was checked', async (offers, title) => {
    const { ctx, asked, ghCalls } = setup({ offers, locks: true });
    await merge(ctx, { branch: BRANCH });
    expect(asked[0]!.reason).toContain(`titled "${title}"`);
    const { argv } = ghCalls()[0]!;
    expect(argv[argv.indexOf('--title') + 1]).toBe(title);
    expect(argv.at(-1)).toContain(`These change what the app's users get, and each was offered and taken on its own:\n- unbounded-query at api/list.js:1: "A list shows at most 200 rows."`);
  });

  it('calls fixes security findings only where all of them are', async () => {
    const { ctx, ghCalls } = setup({ design: 2 });
    await merge(ctx, { branch: BRANCH });
    const { argv } = ghCalls()[0]!;
    expect(argv[argv.indexOf('--title') + 1]).toBe('Fix 3 findings');
  });

  it('names an edit that mends a part apart from the fixes in the title', async () => {
    const { ctx, ghCalls } = setup({ parts: 1, offers: 1 });
    await merge(ctx, { branch: BRANCH });
    const { argv } = ghCalls()[0]!;
    expect(argv[argv.indexOf('--title') + 1]).toBe('Fix 1 finding and mend part of 1 more and take 1 offer');
  });

  it('opens a pull request by default: asks once, pushes the recorded commit to the address shown with hooks off, and opens it with gh on that repository', async () => {
    const { ctx, project, base, origin, asked, ghCalls, hooksRan } = setup();
    const tip = tipOf(project);
    const { outcome, forModel } = await merge(ctx, { branch: BRANCH });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.title).toBe(`Open a pull request for ${BRANCH}`);
    expect(asked[0]!.command).toBe(`git push origin ${tip}:${BRANCH}\ngh pr create --repo github.com/pat/shop --base main --head ${BRANCH}`);
    expect(asked[0]!.reason).toBe(`It pushes ${BRANCH} to origin (${GITHUB}), with git's hooks off, and opens a pull request into main on github.com/pat/shop with your own GitHub login, titled "Fix csp-missing in server.js:2", from 1 commit:\n- ${tip} Fix csp-missing in server.js:2\nIts description says what was checked:\n${SAID}\nNothing in your folder changes.`);
    expect(execFileSync('git', ['rev-parse', `refs/heads/${BRANCH}`], { cwd: origin, env: plainEnv() }).toString().trim()).toBe(git(project, 'rev-parse', BRANCH));
    expect(ghCalls()).toEqual([{ argv: ['pr', 'create', '--repo', 'github.com/pat/shop', '--head', BRANCH, '--base', 'main', '--title', 'Fix csp-missing in server.js:2', '--body', `${SAID}\n\n- ${tip} Fix csp-missing in server.js:2`], cwd: project, prompt: '1', repo: null }]);
    expect(forModel).toBe(`Opened a pull request for ${BRANCH} into main: https://github.com/pat/shop/pull/7`);
    expect(outcome.failed).toBeFalsy();
    expect(hooksRan()).toEqual([]);
    expect(git(project, 'rev-parse', 'HEAD')).toBe(base);
    expect(git(project, 'status', '--porcelain')).toBe('');
  });

  it('says at either step that the fix is to be deployed before the lock is public, and counts only the fixes as fixes', async () => {
    const line = 'It holds trimates.lock.json, which says what was mended and where: deploy the fix before that file is public, or together with it.';
    for (const how of ['pr', 'merge'] as const) {
      const without = setup();
      await merge(without.ctx, { branch: BRANCH, how });
      expect(without.asked[0]!.reason).not.toContain('trimates.lock.json');
      const { ctx, asked } = setup({ locks: true });
      await merge(ctx, { branch: BRANCH, how });
      expect(asked[0]!.reason).toContain(line);
      if (how === 'pr') expect(asked[0]!.reason).toContain('titled "Fix csp-missing in server.js:2", from 2 commits');
    }
  });

  it('counts the commit that locks the design fixes as no fix', async () => {
    const { ctx, asked } = setup({ locks: true, designLocks: true });
    await merge(ctx, { branch: BRANCH });
    expect(asked[0]!.reason).toContain('titled "Fix csp-missing in server.js:2", from 3 commits');
  });

  it('names every commit of the person’s own that the push publishes, counting past the ones it lists', async () => {
    const { ctx, asked } = setup({ mine: 22 });
    await merge(ctx, { branch: BRANCH });
    const reason = asked[0]!.reason!;
    expect(reason).toContain('from 1 commit:\n- ');
    expect(reason).not.toContain(' start\n');
    expect(reason).toContain('The push also publishes 22 commits of yours that origin did not have when you last fetched from it, which the branch was made on. All the commits it publishes:\n');
    expect(reason).toContain('mine 21');
    expect(reason).toContain('- and 3 more');
  });

  it('pushes to the remote it named even when a remote is configured under that remote’s address', async () => {
    const s = setup();
    const decoy = temp('decoy');
    git(decoy, 'init', '-q', '--bare');
    git(s.project, 'config', `remote.${GITHUB}.url`, decoy);
    expect((await merge(s.ctx, { branch: BRANCH })).outcome.failed).toBeFalsy();
    expect(execFileSync('git', ['rev-parse', `refs/heads/${BRANCH}`], { cwd: s.origin, env: plainEnv() }).toString().trim()).toBe(git(s.project, 'rev-parse', BRANCH));
    expect(() => execFileSync('git', ['rev-parse', `refs/heads/${BRANCH}`], { cwd: decoy, env: plainEnv(), stdio: 'ignore' })).toThrow();
  });

  it('pushes nothing when the remote’s address changes after the person was asked', async () => {
    const box: { project?: string } = {};
    const s = setup({ onAsk: () => git(box.project!, 'remote', 'set-url', '--push', 'origin', 'https://github.com/someone/else.git') });
    box.project = s.project;
    const { forModel } = await merge(s.ctx, { branch: BRANCH });
    expect(forModel).toBe('No pull request was opened: origin now pushes somewhere other than you were shown.');
    expect(() => execFileSync('git', ['rev-parse', `refs/heads/${BRANCH}`], { cwd: s.origin, env: plainEnv(), stdio: 'ignore' })).toThrow();
    expect(s.ghCalls()).toEqual([]);
  });

  it('pushes and merges the commit the person was asked about, not one added to the branch after', async () => {
    for (const how of ['pr', 'merge'] as const) {
      const box: { project?: string } = {};
      const s = setup({
        onAsk: () => {
          git(box.project!, 'checkout', '-q', BRANCH);
          git(box.project!, 'commit', '-q', '--allow-empty', '-m', 'slipped in');
          git(box.project!, 'checkout', '-q', 'main');
        },
      });
      box.project = s.project;
      const asked = git(s.project, 'rev-parse', BRANCH);
      expect((await merge(s.ctx, { branch: BRANCH, how })).outcome.failed).toBeFalsy();
      if (how === 'pr') expect(execFileSync('git', ['rev-parse', `refs/heads/${BRANCH}`], { cwd: s.origin, env: plainEnv() }).toString().trim()).toBe(asked);
      else expect(git(s.project, 'rev-parse', 'HEAD^2')).toBe(asked);
    }
  });

  it('refuses a remote that pushes to more than one address, to one it does not fetch from, or to one that is not on GitHub', async () => {
    const a = setup();
    git(a.project, 'remote', 'set-url', '--add', '--push', 'origin', GITHUB);
    git(a.project, 'remote', 'set-url', '--add', '--push', 'origin', 'https://github.com/someone/else.git');
    expect((await merge(a.ctx, { branch: BRANCH })).forModel).toContain('origin pushes to 2 addresses, and Trimates pushes to one it can show you.');
    const c = setup();
    git(c.project, 'remote', 'set-url', '--push', 'origin', 'https://github.com/someone/else.git');
    expect((await merge(c.ctx, { branch: BRANCH })).forModel).toContain('origin fetches from one address and pushes to another, so Trimates cannot tell which commits a push would publish.');
    const b = setup();
    git(b.project, 'remote', 'set-url', 'origin', b.origin);
    expect((await merge(b.ctx, { branch: BRANCH })).forModel).toContain('which Trimates cannot read as a GitHub repository');
    for (const x of [a, b, c]) expect(x.asked).toHaveLength(0);
  });

  it('merges the recorded commit locally with a merge commit under the person’s name, with hooks and fsmonitor off, when asked to', async () => {
    const { ctx, project, base, asked, hooksRan, ghCalls } = setup();
    const tip = tipOf(project);
    const { forModel } = await merge(ctx, { branch: BRANCH, how: 'merge' });
    expect(asked[0]!.title).toBe(`Merge ${BRANCH} into main`);
    expect(asked[0]!.command).toBe(`git merge --no-ff ${tip}  (${BRANCH})`);
    expect(asked[0]!.reason).toContain(`It makes a merge commit on main, as Pat Person <pat@example.com>, bringing in 1 commit:\n- ${tip} Fix csp-missing in server.js:2\n${SAID}\nThe merge commit's message says the same.`);
    expect(git(project, 'log', '-1', '--format=%b').trim()).toBe(SAID);
    expect(git(project, 'rev-parse', 'HEAD^1')).toBe(base);
    expect(git(project, 'rev-parse', 'HEAD^2')).toBe(git(project, 'rev-parse', BRANCH));
    expect(git(project, 'log', '-1', '--format=%an <%ae>|%s')).toBe(`Pat Person <pat@example.com>|Merge branch '${BRANCH}'`);
    expect(readFileSync(join(project, 'server.js'), 'utf8')).toContain('Content-Security-Policy');
    expect(forModel).toMatch(new RegExp(`^Merged ${BRANCH} into main with a merge commit, [0-9a-f]{7}\\.`));
    expect(hooksRan()).toEqual([]);
    expect(ghCalls()).toEqual([]);
  });

  it('says a branch with something left to check is not proved, and trusts no record that says otherwise', async () => {
    const left = { ...CHECKED, checked: { ...CHECKED.checked, check: { hosts: ['js.stripe.com'], unread: [] } } };
    expect(checkedText({ proof: 'to-check', checked: [left], compared: COMPARED })).toContain('The branch is not proved until you have checked what is named above.');
    const s = setup({ record: false });
    const record = (made: object) => {
      const dir = join(s.ctx.agents!.trimatesHome, 'runs', /([^/]+)$/.exec(BRANCH)![1]!);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'branch.json'), JSON.stringify({ branch: BRANCH, commit: git(s.project, 'rev-parse', BRANCH), repo: realpathSync(s.project), compared: COMPARED, ...made }));
    };
    // GPT review of 097691c6, finding 14: evidence that could not be read made a branch read as proved.
    const own = (o: object) => ({ proof: 'proved', fixes: [{ ...CHECKED, checked: { ...CHECKED.checked, own: o } }] });
    const broken = [{ proof: 'proved', fixes: [{}] }, { proof: 'proved', fixes: [CHECKED, {}] }, { proof: 'proved', fixes: [] }, own({ passed: 0, unchecked: null }), own({ passed: 1, unchecked: null }), { proof: 'proved', fixes: [{ ...CHECKED, checked: { ...CHECKED.checked, answers: [{}] } }] }, { proof: 'proved', fixes: [CHECKED], compared: { ...COMPARED, untested: ['apps/web'] } }, { proof: 'proved', fixes: [CHECKED], compared: {} }];
    for (const made of broken) {
      record(made);
      const state = await branchState(s.project, BRANCH, s.ctx.agents!.trimatesHome, plainEnv());
      if ('error' in state) throw new Error(state.error);
      expect(state.proof).toBe('to-check');
      expect(checkedText(state)).not.toContain('after the fixes and passed');
    }
    for (const [made, proof] of [[{ proved: true, fixes: [left] }, 'to-check'], [{ proof: 'proved', fixes: [left] }, 'to-check'], [{ proved: true, fixes: [CHECKED] }, 'proved'], [{ proved: false, fixes: [CHECKED] }, 'not-reproved'], [{ proof: 'yes', fixes: [CHECKED] }, undefined]] as const) {
      record(made);
      const state = await branchState(s.project, BRANCH, s.ctx.agents!.trimatesHome, plainEnv());
      expect('error' in state ? state.error : state.proof).toBe(proof);
    }
  });

  // Fresh review of 246c7fb2: one file name outside ASCII threw the whole record away, and the text then said no tests ran.
  it('reads a record whose places have names outside ASCII, and never says tests did not run when it does not know', async () => {
    const s = setup({ record: false });
    const own = { passed: 2, unchecked: ['step 3 of ci.yml – prüft (it failed before the fix too)'] };
    const stateOf = async (fixes: unknown[]) => {
      const dir = join(s.ctx.agents!.trimatesHome, 'runs', /([^/]+)$/.exec(BRANCH)![1]!);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'branch.json'), JSON.stringify({ branch: BRANCH, commit: git(s.project, 'rev-parse', BRANCH), repo: realpathSync(s.project), compared: COMPARED, proof: 'to-check', fixes }));
      const state = await branchState(s.project, BRANCH, s.ctx.agents!.trimatesHome, plainEnv());
      if ('error' in state) throw new Error(state.error);
      return state;
    };
    const all = { ...CHECKED.checked, measured: { pages: ['/'], widths: [390], beside: [] }, counted: { of: 'rows', before: { few: 750, many: 2250 }, after: { few: 200, many: 200 } }, unprobed: true };
    expect((await stateOf([{ ...CHECKED, checked: all }])).checked![0]!.checked).toMatchObject({ measured: all.measured, counted: all.counted, unprobed: true });
    for (const lost of [{ measured: { pages: '/' } }, { counted: { of: 'rows' } }]) expect((await stateOf([{ ...CHECKED, checked: { ...all, ...lost } }])).checked).toBeUndefined();
    const unprobed = await stateOf([{ ...CHECKED, checked: { ...CHECKED.checked, unprobed: true } }]);
    expect(checkedText(unprobed)).toContain('Not checked on the copy: security.');
    // A value that does not read back is taken for the one that says more is unchecked.
    for (const said of ['read-in-part', 'x']) expect(checkedText(await stateOf([{ ...CHECKED, checked: { ...CHECKED.checked, unprobed: said } }]))).toContain('Not checked on the copy: security, and only part of the code was read again.');
    expect(checkedText(await stateOf([CHECKED]))).not.toContain('Not checked on the copy');
    const named = await stateOf([{ ...CHECKED, where: 'src/café/Straße.ts:3', checked: { ...CHECKED.checked, own } }, CHECKED]);
    expect(named.checked?.map((f) => f.where)).toEqual(['src/café/Straße.ts:3', CHECKED.where]);
    expect(named.checked?.[0]!.checked.own).toEqual(own);
    // Characters that could change how the line reads are never shown, and cost only the name.
    for (const where of ['src/\u202egnp.ts:3', 'a\u001b[2Jb.ts', 'x'.repeat(301)]) {
      const odd = await stateOf([{ ...CHECKED, where }, CHECKED]);
      expect(odd.checked?.map((f) => f.where)).toEqual(['a place whose name Trimates could not show', CHECKED.where]);
    }
    const lost = checkedText(await stateOf([{}]));
    expect(lost).toContain('Trimates has no record of what was checked of these fixes.');
    expect(lost).toContain("Trimates has no record of whether the project's own tests were run.");
    expect(lost).not.toContain('were not run');
  });

  it('keeps a fix for what was only read apart from the proved ones, and never calls a branch with one proved', async () => {
    const read = { rule: 'no-timeout', where: 'api/pay.js:1', checked: { routes: [], answers: [], read: 'erlang' as const, own: { passed: 1, unchecked: [] } } };
    const proved = { ...CHECKED, checked: { ...CHECKED.checked, own: { passed: 1, unchecked: [] } } };
    const design = { rule: 'field-text-phone', where: 'site.css:3', checked: { routes: [], answers: [], own: { passed: 1, unchecked: [] }, measured: { pages: ['/', '/team'], widths: [390, 1280], beside: ['"Ask @pat" grew'] } } };
    const measured = checkedText({ proof: 'proved', checked: [design], compared: COMPARED });
    // The pages' own words stay out of a pull request.
    expect(measured).toContain('- field-text-phone at site.css:3: what it was made for was gone on `/` and `/team` at 390 and 1280 px, and nothing measured there got worse. One other thing changed there, and the run\'s report names it.');
    expect(measured).not.toMatch(/@pat|ran the same check/);
    const said = checkedText({ proof: 'part-read', checked: [proved, read], compared: COMPARED }).split('\n');
    expect(said[1]).toMatch(/^- csp-missing at server\.js:2: Trimates ran the same check/);
    expect(said.slice(2, 4)).toEqual(['Trimates found these problems by reading the code and has not seen them happen. What was checked after the change:', "- no-timeout at api/pay.js:1: Trimates, reading the code again, no longer finds it and finds nothing new. The project's own check passes after it."]);
    expect(said).toContain('The fixes for what was found by reading are not proved.');
    expect(checkedText({ proof: 'part-read', checked: [read], compared: COMPARED })).not.toMatch(/Kerckhoffs|ran the same check|Each fix was checked/);
    expect(checkedText({ proof: 'part-read', checked: [{ ...read, checked: { ...read.checked, onOne: true } }], compared: COMPARED })).toContain('Its answers were compared on one database, where one the app works out while it starts, and stores, could hide a difference.');
    const s = setup({ record: false });
    const stateOf = async (made: object) => {
      const dir = join(s.ctx.agents!.trimatesHome, 'runs', 'abc123');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'branch.json'), JSON.stringify({ branch: BRANCH, commit: git(s.project, 'rev-parse', BRANCH), repo: realpathSync(s.project), compared: COMPARED, ...made }));
      const state = await branchState(s.project, BRANCH, s.ctx.agents!.trimatesHome, plainEnv());
      if ('error' in state) throw new Error(state.error);
      return state;
    };
    expect(await stateOf({ proof: 'part-read', fixes: [proved, read] })).toMatchObject({ proof: 'part-read', checked: [proved, read] });
    expect((await stateOf({ proof: 'proved', fixes: [read] })).proof).toBe('part-read');
    // One that does not say who read it would be told as a fix Kerckhoffs checked.
    expect((await stateOf({ proof: 'part-read', fixes: [{ ...read, checked: { ...read.checked, read: 'someone' } }] })).checked).toBeUndefined();
  });

  it('says when the branch was not checked as a whole, and when there is no record of what was checked', async () => {
    const partial = setup({ proof: 'not-reproved' });
    await merge(partial.ctx, { branch: BRANCH });
    expect(partial.asked[0]!.reason).toContain("Only these requests were checked.\nEach fix was checked on its own, but no VM checked the branch as a whole as it ends.\nThe project's own tests were not run.");
    const old = setup({ record: 'bare' });
    await merge(old.ctx, { branch: BRANCH });
    expect(old.asked[0]!.reason).toContain("Its description says what was checked:\nTrimates has no record of what was checked of these fixes.\nTrimates has no record of whether the project's own tests were run.");
  });

  it('calls the sign-in it tried a sign-in with a wrong password, and never says a correct one still works', () => {
    const said = checkedText({ proof: 'proved', checked: [{ rule: 'auth-rate-limit', where: 'server.js:9', checked: { routes: ['POST /api/login'], answers: [{ route: 'POST /api/login', status: 401, signIn: true }] } }], compared: { compared: 1, left: [], signIn: true, pages: false } });
    expect(said).toBe([
      'Each fix was checked in a fresh copy of the app after the change:',
      '- auth-rate-limit at server.js:9: Trimates ran the same check on POST /api/login and no longer saw it; POST /api/login still answers 401 to a sign-in with a wrong password, as before.',
      'After the fixes, 1 route was sent an ordinary request and answered as before.',
      'The sign-in was tried only with a wrong password, so this does not show that a correct password still works.',
      'Only these requests were checked.',
      "The project's own tests were not run.",
    ].join('\n'));
  });

  // Relay 013: "The project's own tests were not run" never sits beside a fix whose checks ran.
  it("says what the project's own checks showed of each fix, and never that they were not run when they were", () => {
    const fix = (own?: { passed: number; unchecked: string[]; none?: true }) => ({ ...CHECKED, checked: { ...CHECKED.checked, ...(own ? { own } : {}) } });
    const said = (...fixes: ReturnType<typeof fix>[]) => checkedText({ proof: 'proved', checked: fixes, compared: COMPARED }).split('\n');
    expect(said(fix({ passed: 3, unchecked: [] })).at(-1)).toBe("The project's own checks ran in a fresh copy of the app after the fixes and passed.");
    expect(said(fix({ passed: 3, unchecked: [] }))[1]).toContain("as before. The project's own 3 checks pass after it.");
    const told = said(fix({ passed: 1, unchecked: ['Close-up gate (it failed before the fix too)'] }));
    expect(told[1]).toContain("These of the project's own checks did not tell whether it still works: Close-up gate (it failed before the fix too). Run them before you merge.");
    expect(told.at(-1)).toBe("Not all of the project's own checks told whether the fixes still work: run them before you merge.");
    expect(said(fix({ passed: 0, unchecked: [], none: true })).at(-1)).toBe("Trimates found no test script or CI step of the project's own to run.");
    expect(said(fix({ passed: 3, unchecked: [] }), fix()).at(-1)).toBe("The project's own tests were not run.");
  });

  it("says how many of the pages' own files were checked, and that each still loaded only when all were", () => {
    const said = (files?: { checked: number; before: number; unchecked: number }) => checkedText({ proof: 'proved', checked: [CHECKED], compared: { ...COMPARED, left: [{ left: 'unreached', count: 2 }], ...(files ? { files } : { files: undefined }) } });
    expect(said({ checked: 4, before: 0, unchecked: 0 })).toContain("After the fixes, 3 routes were sent an ordinary request and answered as before, and each page's own scripts and stylesheets still loaded. 2 routes were not compared: 2 were not reached before the control's time ran out.");
    const some = said({ checked: 30, before: 1, unchecked: 6 });
    expect(some).not.toContain('each page');
    expect(some).toContain("Of the pages' own scripts and stylesheets, 30 were checked and still loaded, 1 already failed before any fix, and 6 were not checked.");
    expect(said()).not.toMatch(/each page's own scripts|were checked and still loaded/);
  });

  it("says, of a CORS fix, that which other sites should read the route was not checked", () => {
    const said = checkedText({ proof: 'proved', checked: [{ rule: 'cors-origin', where: 'server.js:5', checked: { routes: ['GET /orders'], answers: [{ route: 'GET /orders', status: 200, signIn: false }] } }], compared: { compared: 2, left: [{ left: 'unsteady', count: 1 }], signIn: false, pages: false } });
    expect(said).toContain('After the fixes, 2 routes were sent an ordinary request and answered as before. 1 route was not compared: 1 answered the same request two ways before any fix.');
    expect(said).toContain("Trimates doesn't know which other sites should be able to read GET /orders, so that was not checked.");
    expect(said).not.toContain('Content-Security-Policy');
  });

  // GPT review of e36bf4f6, finding 11: a 400 to a refused example before and after a fix read as a route that works.
  it('says a route that only ever refused its request was not shown to work, and leaves the fix to check', () => {
    const answers = [{ route: 'POST /orders', status: 400, signIn: false }];
    const said = checkedText({ proof: 'to-check', checked: [{ rule: 'cors-origin', where: 'server.js:5', checked: { routes: ['POST /orders'], answers } }], compared: { compared: 2, refused: 1, left: [], signIn: false, pages: false } });
    expect(said).toContain('POST /orders answered 400 to the only request Trimates had for it, before the fix and after it, so whether a request it accepts still works was not checked: check that before you merge.');
    expect(said).toContain('1 of them refused it, before and after, so whether a request it accepts still works was not checked.');
    expect(leftToCheck({ routes: ['POST /orders'], answers })).toBe(true);
    expect(leftToCheck({ routes: ['POST /login'], answers: [{ route: 'POST /login', status: 401, signIn: true }] })).toBe(false);
  });

  it('merges nothing when the folder moved to another commit after the person was asked', async () => {
    const box: { project?: string } = {};
    const s = setup({ onAsk: () => git(box.project!, 'commit', '-q', '--allow-empty', '-m', 'moved') });
    box.project = s.project;
    const head = () => git(s.project, 'rev-parse', 'HEAD');
    const { forModel } = await merge(s.ctx, { branch: BRANCH, how: 'merge' });
    expect(forModel).toBe('Nothing was merged: the folder moved to another commit or branch after you were asked.');
    expect(git(s.project, 'log', '-1', '--format=%s')).toBe('moved');
    expect(head()).not.toBe(git(s.project, 'rev-parse', BRANCH));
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
    expect(forModel).toBe('Nothing was merged: the branch conflicts with server.js.');
    expect(git(project, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(project, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(project, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('takes only a branch Trimates recorded making, at the commit it made it at', async () => {
    const none = setup({ record: false });
    expect((await merge(none.ctx, { branch: BRANCH })).forModel).toContain(`Trimates has no record of making ${BRANCH} in this repository`);
    const moved = setup();
    git(moved.project, 'checkout', '-q', BRANCH);
    git(moved.project, 'commit', '-q', '--allow-empty', '-m', 'added later');
    git(moved.project, 'checkout', '-q', 'main');
    expect((await merge(moved.ctx, { branch: BRANCH })).forModel).toContain(`${BRANCH} has moved since the fix run made it`);
    const elsewhere = setup({ record: false });
    expect(recordBranch(elsewhere.ctx.agents!.trimatesHome, { branch: BRANCH, commit: git(elsewhere.project, 'rev-parse', BRANCH), repo: temp('other') })).toBeUndefined();
    expect((await merge(elsewhere.ctx, { branch: BRANCH })).forModel).toContain('Trimates has no record of making');
    for (const x of [none, moved, elsewhere]) expect(x.asked).toHaveLength(0);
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
    expect(() => execFileSync('git', ['rev-parse', `refs/heads/${BRANCH}`], { cwd: origin, env: plainEnv(), stdio: 'ignore' })).toThrow();
    expect(ghCalls()).toEqual([]);
    expect(git(project, 'rev-parse', 'HEAD')).toBe(base);
  });

  it('shows a remote with no user name or token written into it, and reads the GitHub repository from its address', () => {
    expect(shownUrl('https://pat:ghp_secret@github.com/pat/shop.git')).toBe('https://github.com/pat/shop.git');
    expect(shownUrl('git@github.com:pat/shop.git')).toBe('git@github.com:pat/shop.git');
    expect(githubRepo('https://github.com/pat/shop.git')).toBe('github.com/pat/shop');
    expect(githubRepo('git@github.com:pat/shop.git')).toBe('github.com/pat/shop');
    expect(githubRepo('ssh://git@ghe.example.com:2222/team/app')).toBe('ghe.example.com/team/app');
    expect(githubRepo('/srv/git/shop.git')).toBeUndefined();
    expect(githubRepo('https://github.com/pat/shop.git --repo=x')).toBeUndefined();
  });
});
