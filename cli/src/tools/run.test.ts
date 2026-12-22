import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentRuns } from '../agents/runs.js';
import { detectInspectors } from '../inspectors/index.js';
import { STATIC_REASON } from '../run/proof.js';
import { erlangReport, type FakeInspectorPlan, fakeErlang, fakeInspector, fakeItten, ittenReport, report1 } from '../test/fake-inspectors.js';
import { runTool } from './index.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { ToolContext } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
let plainEnv: NodeJS.ProcessEnv;
beforeAll(() => {
  const global = join(temp('git-global'), 'config');
  writeFileSync(global, '');
  process.env.GIT_CONFIG_GLOBAL = global;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  plainEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' };
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env: plainEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

const KERCKHOFFS = report1([{ check: 'rls-disabled', severity: 'error', file: 'api/db.sql', line: 2, message: 'Row-level security is off on public.payouts.' }]);
const ERLANG = erlangReport([{ check: 'no-timeout', severity: 'warning', file: 'api/pay.js', line: 1, message: 'fetch has no timeout.' }]);

type Setup = { kerckhoffs?: FakeInspectorPlan | 'none'; erlang?: FakeInspectorPlan | 'none'; itten?: FakeInspectorPlan; mode?: SessionRules['mode']; answer?: Decision; repo?: 'git' | 'none' };

// A home with a project in it, committed, fake inspectors on PATH, and questions answered by answer. onAsk sees
// the project as it stands while the question is up.
function setup(s: Setup = {}, onAsk?: () => void) {
  const home = temp('home');
  const project = join(home, 'shop');
  mkdirSync(join(project, 'api'), { recursive: true });
  mkdirSync(join(home, '.trimates'), { recursive: true });
  writeFileSync(join(project, 'api', 'pay.js'), "fetch('https://pay.example')\n");
  writeFileSync(join(project, 'README.md'), 'shop\n');
  let head = '';
  if (s.repo !== 'none') {
    git(project, 'init', '-q', '-b', 'main');
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'c');
    head = git(project, 'rev-parse', 'HEAD');
  }
  const k = s.kerckhoffs === 'none' ? undefined : fakeInspector(temp('k'), { report: KERCKHOFFS, exit: 1, ...s.kerckhoffs });
  const e = s.erlang === 'none' ? undefined : fakeErlang(temp('e'), { report: ERLANG, exit: 1, ...s.erlang });
  const i = s.itten ? fakeItten(temp('i'), { report: ittenReport([]), ...s.itten }) : undefined;
  const env = { PATH: [i?.path, k?.path, e?.path, '/usr/bin:/bin'].filter(Boolean).join(':') };
  const asked: PermissionRequest[] = [];
  const rules = new SessionRules();
  rules.mode = s.mode ?? 'ask';
  let declined = 0;
  const look = detectInspectors(env);
  const ctx: ToolContext = {
    cwd: project,
    home,
    setCwd: () => {},
    signal: new AbortController().signal,
    env,
    permit: { rules, ask: async (r) => (asked.push(r), onAsk?.(), s.answer ?? 'once'), declined: () => declined++ },
    inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs: new AgentRuns(), timeoutMs: 20_000, trimatesHome: join(home, '.trimates') },
  };
  return { ctx, home, project, head, asked, k, e, i, declined: () => declined };
}
const start = (ctx: ToolContext, input: Record<string, unknown>) => runTool({ id: 't1', name: 'start_run', input }, ctx);
const runs = (home: string) => join(home, 'Library', 'Caches', 'Trimates', 'runs');
const records = (project: string) => (existsSync(join(project, '.git', 'worktrees')) ? readdirSync(join(project, '.git', 'worktrees')) : []);

// Each runs fenced inspectors in a checkout, as the fence tests do, and takes their time on a loaded machine.
describe('start_run', { timeout: 30_000 }, () => {
  it('asks once, saying what it writes to .git, then runs each inspector in a clean checkout of HEAD and takes the checkout away', async () => {
    for (const mode of ['ask', 'auto'] as const) {
      const { ctx, home, project, head, asked, k, e } = setup({ mode });
      const { outcome, forModel } = await start(ctx, { inspectors: ['kerckhoffs', 'erlang'] });
      expect(asked).toHaveLength(1);
      expect(asked[0]!.title).toBe('Start a report-only run on ~/shop');
      expect(asked[0]!.always).toBeUndefined();
      expect(asked[0]!.reason).toBe(`The run makes a temporary git worktree of the last commit, ${head.slice(0, 7)}, recorded under .git/worktrees, with git's hooks and filters off, and removes it when the run ends. Kerckhoffs and Erlang read it and change nothing.`);
      for (const fake of [k!, e!]) {
        const [call] = fake.calls();
        expect(call!.cwd).toMatch(new RegExp(`^${runs(home)}/trimates-run-[a-z2-7]{8}-[^/]+/shop$`));
        expect(call!.cwd.startsWith(project)).toBe(false);
      }
      expect(records(project)).toEqual([]);
      expect(readdirSync(runs(home))).toEqual([]);
      expect(git(project, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
      expect(outcome.run!.plan).toMatchObject({ scope: '~/shop', parts: [{ inspector: 'kerckhoffs', reads: `the code at ${head.slice(0, 7)}` }, { inspector: 'erlang', reads: `the code at ${head.slice(0, 7)}` }] });
      expect(outcome.run!.plan.leftOut).toBeUndefined();
      const parts = outcome.run!.parts;
      expect(parts.map((p) => [p.inspector, p.findings.map((f) => [f.rule, f.proof])])).toEqual([
        ['kerckhoffs', [['rls-disabled', { state: 'couldnt-test', reason: STATIC_REASON }]]],
        ['erlang', [['no-timeout', { state: 'couldnt-test', reason: STATIC_REASON }]]],
      ]);
      expect(outcome).toMatchObject({ verb: 'Ran', target: 'a report-only run', summary: '1 high, 1 medium' });
      expect(forModel).toMatch(/^Report-only run on ~\/shop, read-only\./);
      expect(forModel).toContain(`No finding was proved or ruled out: ${STATIC_REASON}.`);
    }
  });

  it('writes nothing to .git before the person says yes', async () => {
    let seen: string[] | undefined;
    const s = setup({}, () => (seen = records(s.project)));
    await start(s.ctx, { inspectors: ['kerckhoffs'] });
    expect(seen).toEqual([]);
  });

  it('says uncommitted changes are left out, since it reads the last commit', async () => {
    const { ctx, project, head } = setup();
    writeFileSync(join(project, 'README.md'), 'changed\n');
    const { outcome, forModel } = await start(ctx, { inspectors: ['kerckhoffs'] });
    expect(outcome.run!.plan.leftOut).toBe(`uncommitted changes, since the code is read at ${head.slice(0, 7)}`);
    expect(forModel).toContain(`Left out: uncommitted changes, since the code is read at ${head.slice(0, 7)}.`);
  });

  it('reads a folder inside the project in the same place in the checkout', async () => {
    const { ctx, k } = setup();
    const { outcome } = await start(ctx, { inspectors: ['kerckhoffs'], target: 'api' });
    expect(outcome.run!.parts[0]!.couldntTest).toBeUndefined();
    expect(k!.calls()[0]!.cwd).toMatch(/\/shop\/api$/);
  });

  it('stops the turn when the person says no, and writes and runs nothing', async () => {
    const { ctx, project, home, k, declined } = setup({ answer: 'no' });
    const { outcome } = await start(ctx, { inspectors: ['kerckhoffs'] });
    expect(outcome).toMatchObject({ verb: 'Declined', failed: true });
    expect(declined()).toBe(1);
    expect(k!.calls()).toEqual([]);
    expect(records(project)).toEqual([]);
    expect(existsSync(runs(home))).toBe(false);
  });

  it('refuses before asking: in read-only mode, outside the project, outside a repository, and in one whose settings would run a program', async () => {
    const readOnly = setup({ mode: 'read-only' });
    expect((await start(readOnly.ctx, { inspectors: ['kerckhoffs'] })).outcome.output).toMatch(/read-only mode/);
    const outside = setup();
    mkdirSync(join(outside.home, 'other'));
    expect((await start(outside.ctx, { inspectors: ['kerckhoffs'], target: '../other' })).outcome.output).toMatch(/^A run reads only the folder Trimates was started in, ~\/shop\./);
    const plain = setup({ repo: 'none' });
    expect((await start(plain.ctx, { inspectors: ['kerckhoffs'] })).outcome.output).toMatch(/is not in a git repository/);
    const filtered = setup();
    git(filtered.project, 'config', 'filter.x.smudge', 'cat');
    expect((await start(filtered.ctx, { inspectors: ['kerckhoffs'] })).outcome.output).toMatch(/^Trimates will not check out this repository: this repository sets up filter programs/);
    for (const s of [readOnly, outside, plain, filtered]) {
      expect(s.asked).toEqual([]);
      expect(s.k!.calls()).toEqual([]);
    }
  });

  it('reads only the folder Trimates was started in, not the rest of the repository around it', async () => {
    const s = setup();
    mkdirSync(join(s.project, 'billing'));
    writeFileSync(join(s.project, 'billing', 'charge.js'), 'x\n');
    git(s.project, 'add', '-A');
    git(s.project, 'commit', '-q', '-m', 'billing');
    const started = join(s.project, 'api');
    s.ctx.cwd = started;
    s.ctx.inspectors!.root = started;
    for (const target of ['../billing', '..']) {
      expect((await start(s.ctx, { inspectors: ['kerckhoffs'], target })).outcome.output, target).toBe('A run reads only the folder Trimates was started in, ~/shop/api. To run on more of the repository, start Trimates at its root; for another folder, use run_inspector, which asks first.');
    }
    // The home folder is refused before that, for its credentials.
    expect((await start(s.ctx, { inspectors: ['kerckhoffs'], target: '../..' })).outcome.isError).toBe(true);
    expect(s.asked).toEqual([]);
    expect(s.k!.calls()).toEqual([]);
    const { outcome } = await start(s.ctx, { inspectors: ['kerckhoffs'] });
    expect(outcome.run!.plan.scope).toBe('~/shop/api');
    expect(outcome.run!.parts[0]!.couldntTest).toBeUndefined();
  });

  it('refuses no inspectors, and one it does not know', async () => {
    const { ctx, asked } = setup();
    for (const inspectors of [[], ['kerckhoffs', 'nmap'], 'kerckhoffs']) expect((await start(ctx, { inspectors })).outcome.output).toMatch(/^Name the inspectors to run/);
    expect(asked).toEqual([]);
  });

  it("says why a part couldn't test, and runs the rest: one not installed, and Itten with no page", async () => {
    const { ctx, e, i } = { ...setup({ kerckhoffs: 'none', itten: {} }) };
    const { outcome, forModel } = await start(ctx, { inspectors: ['kerckhoffs', 'itten', 'erlang'] });
    const parts = outcome.run!.parts;
    expect(parts.map((p) => p.inspector)).toEqual(['kerckhoffs', 'itten', 'erlang']);
    expect(parts[0]!.couldntTest).toMatch(/^Kerckhoffs is not installed \(/);
    expect(parts[1]!.couldntTest).toBe('Itten checks a page your dev server is serving on this computer, and no address was given');
    expect(parts[2]!.couldntTest).toBeUndefined();
    expect(outcome.run!.plan.parts).toEqual([{ inspector: 'kerckhoffs' }, { inspector: 'itten' }, { inspector: 'erlang', reads: expect.stringMatching(/^the code at /) }]);
    expect(e!.calls()).toHaveLength(1);
    expect(i!.calls()).toEqual([]);
    expect(forModel).toContain("Itten couldn't test: Itten checks a page");
  });

  it('asks about the page in the same question, and loads it from the project, not the checkout', async () => {
    const { ctx, asked, i, e, project } = setup({ itten: {} });
    const { outcome } = await start(ctx, { inspectors: ['itten', 'erlang'], url: 'http://localhost:5173/' });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).toMatch(/Erlang reads it and changes nothing\. Itten opens http:\/\/localhost:5173\/ in a headless browser, which can reach port 5173 on this computer and nothing else\.$/);
    expect(i!.calls()[0]!.cwd).toBe(project);
    expect(e!.calls()[0]!.cwd).not.toBe(project);
    expect(outcome.run!.plan.parts[0]).toEqual({ inspector: 'itten', reads: 'the page at http://localhost:5173/' });
  });

  it('makes no checkout and needs no repository when Itten is all it runs', async () => {
    const { ctx, asked, home } = setup({ itten: {}, repo: 'none' });
    const { outcome } = await start(ctx, { inspectors: ['itten'], url: 'http://localhost:5173/' });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).not.toMatch(/worktree/);
    expect(outcome.run!.parts[0]!.couldntTest).toBeUndefined();
    expect(existsSync(runs(home))).toBe(false);
  });

  it("says what went wrong when an inspector fails, as couldn't test, and still takes the checkout away", async () => {
    const { ctx, project, home } = setup({ kerckhoffs: { exit: 70, lines: ['kerckhoffs: internal failure during the scan (TypeError: x)'] } });
    const { outcome, forModel } = await start(ctx, { inspectors: ['kerckhoffs', 'erlang'] });
    const why = "Kerckhoffs failed (exit 70); what it printed is with the run's output on the user's screen, not here, since it can quote a file Kerckhoffs read.";
    expect(outcome.run!.parts[0]).toEqual({ inspector: 'kerckhoffs', findings: [], couldntTest: why });
    expect(forModel).toContain(`Kerckhoffs couldn't test: ${why}`);
    expect(forModel).not.toContain('TypeError');
    expect(outcome.run!.parts[1]!.findings).toHaveLength(1);
    expect(records(project)).toEqual([]);
    expect(readdirSync(runs(home))).toEqual([]);
  });
});

describe('worktreeGit', () => {
  it("refuses a folder that is not in the run's checkout, whatever the checkout's .git says", async () => {
    const { worktreeGit } = await import('../inspectors/runner.js');
    const home = temp('wg');
    expect(worktreeGit(join(home, 'elsewhere'), { path: join(home, 'checkout'), gitDir: join(home, 'g'), commonDir: join(home, 'c') }, home)).toEqual({ error: 'the folder to inspect is not in the run’s checkout' });
    expect(worktreeGit(join(home, 'checkout-other'), { path: join(home, 'checkout'), gitDir: join(home, 'g'), commonDir: join(home, 'c') }, home)).toEqual({ error: 'the folder to inspect is not in the run’s checkout' });
    // A link inside the checkout is judged by where it leads.
    const { symlinkSync } = await import('node:fs');
    mkdirSync(join(home, 'checkout'));
    mkdirSync(join(home, 'away'));
    symlinkSync(join(home, 'away'), join(home, 'checkout', 'api'));
    expect(worktreeGit(join(home, 'checkout', 'api'), { path: join(home, 'checkout'), gitDir: join(home, 'g'), commonDir: join(home, 'c') }, home)).toEqual({ error: 'the folder to inspect is not in the run’s checkout' });
  });
});

describe('start_run on a folder the last commit holds as a link', { timeout: 30_000 }, () => {
  // The folder is real in the working tree, so every check before the checkout passes; in the commit it is a
  // link that leads out of the checkout.
  it("runs no inspector through it, and says the part couldn't test", async () => {
    const { ctx, project, home, k } = setup();
    const outside = join(home, 'private');
    mkdirSync(outside);
    writeFileSync(join(outside, 'notes.txt'), 'private\n');
    rmSync(join(project, 'api'), { recursive: true });
    const { symlinkSync } = await import('node:fs');
    symlinkSync(outside, join(project, 'api'));
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'link');
    unlinkSync(join(project, 'api'));
    mkdirSync(join(project, 'api'));
    const { outcome } = await start(ctx, { inspectors: ['kerckhoffs'], target: 'api' });
    expect(k!.calls()).toEqual([]);
    expect(outcome.run!.parts[0]!.couldntTest).toBe('the folder to inspect leads out of the run’s checkout in the last commit');
    expect(readdirSync(runs(home))).toEqual([]);
  });
});

describe('start_run says what the last commit does not hold', { timeout: 30_000 }, () => {
  it("says a folder that is not in the last commit couldn't test, and runs nothing on it", async () => {
    const { ctx, project, head, k } = setup();
    mkdirSync(join(project, 'newdir'));
    writeFileSync(join(project, 'newdir', 'x.js'), 'x\n');
    const { outcome } = await start(ctx, { inspectors: ['kerckhoffs'], target: 'newdir' });
    expect(k!.calls()).toEqual([]);
    expect(outcome.run!.parts[0]!.couldntTest).toBe(`newdir is not in the last commit, ${head.slice(0, 7)}, so there is nothing of it to read. Commit it, or use run_inspector to read it as it is now`);
  });

  it("says a folder the last commit holds as a link to another folder in it couldn't test, rather than read that one under its name", async () => {
    const { ctx, project, k } = setup();
    mkdirSync(join(project, 'docs'));
    writeFileSync(join(project, 'docs', 'a.md'), 'a\n');
    rmSync(join(project, 'api'), { recursive: true });
    const { symlinkSync } = await import('node:fs');
    symlinkSync('docs', join(project, 'api'));
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'link');
    // A folder in the working tree, as the commit holds a link.
    unlinkSync(join(project, 'api'));
    mkdirSync(join(project, 'api'));
    const { outcome } = await start(ctx, { inspectors: ['kerckhoffs'], target: 'api' });
    expect(k!.calls()).toEqual([]);
    expect(outcome.run!.parts[0]!.couldntTest).toBe('api is a link to docs in the last commit. Start the run on docs');
  });

  it('says submodules and files kept in Git LFS are left out, before it asks', async () => {
    const { ctx, project, asked } = setup();
    writeFileSync(join(project, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    git(project, 'add', '-A');
    git(project, 'update-index', '--add', '--cacheinfo', `160000,${git(project, 'rev-parse', 'HEAD')},vendor/lib`);
    git(project, 'commit', '-q', '-m', 'sub');
    const { outcome, forModel } = await start(ctx, { inspectors: ['kerckhoffs'] });
    expect(asked).toHaveLength(1);
    expect(outcome.run!.plan.leftOut).toBe('the submodule vendor/lib, which the checkout does not hold; files kept in Git LFS, read as their pointers');
    expect(forModel).toContain('Left out: the submodule vendor/lib');
  });

  it('tells the model what the browser could not reach when Itten runs', async () => {
    const { ctx } = setup({ itten: {} });
    const { forModel } = await start(ctx, { inspectors: ['itten'], url: 'http://localhost:5173/' });
    expect(forModel).toContain('The browser could reach port 5173 on this computer and nothing else');
  });
});

describe('start_run as it goes', { timeout: 30_000 }, () => {
  type Update = Parameters<NonNullable<ToolContext['progress']>>[0];
  const watch = (ctx: ToolContext) => {
    const updates: Update[] = [];
    ctx.progress = (u) => updates.push(structuredClone(u));
    return updates;
  };

  it('tells the screen the plan once the person says yes, each part as it starts and ends, then that it is proving', async () => {
    const { ctx, head } = setup();
    const updates = watch(ctx);
    await start(ctx, { inspectors: ['kerckhoffs', 'erlang'] });
    const states = updates.map((u) => `${u.run.phase}: ${u.run.parts.map((p) => `${p.inspector} ${p.state}`).join(', ')}`);
    expect(states[0]).toBe('plan: kerckhoffs waiting, erlang waiting');
    expect(states.at(-1)).toBe('prove: kerckhoffs done, erlang done');
    for (const inspector of ['kerckhoffs', 'erlang'])
      expect(states.map((s) => s.match(new RegExp(`${inspector} (\\w+)`))![1]).filter((s, i, all) => s !== all[i - 1])).toEqual(['waiting', 'reading', 'done']);
    expect(updates[0]!.run.plan.parts[0]).toEqual({ inspector: 'kerckhoffs', reads: `the code at ${head.slice(0, 7)}` });
    const last = updates.at(-1)!.run.parts[0]!;
    expect(last.state === 'done' && last.result.findings).toHaveLength(1);
  });

  it('tells it nothing when the person says no', async () => {
    const { ctx } = setup({ answer: 'no' });
    const updates = watch(ctx);
    await start(ctx, { inspectors: ['kerckhoffs'] });
    expect(updates).toEqual([]);
  });

  it('hides a key an inspector printed from the screen as it goes, as from the result', async () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
    const { ctx } = setup({ erlang: { exit: 70, lines: [`erlang: crashed reading ${key}`] } });
    const updates = watch(ctx);
    await start(ctx, { inspectors: ['erlang'] });
    const shown = JSON.stringify(updates);
    expect(shown).toContain('crashed reading');
    expect(shown).not.toContain(key);
  });
});
