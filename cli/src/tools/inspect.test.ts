import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AgentRuns } from '../agents/runs.js';
import { detectInspectors } from '../inspectors/index.js';
import { type FakeInspectorPlan, fakeInspector, report1 } from '../test/fake-inspectors.js';
import { runTool } from './index.js';
import { MODEL_FINDINGS } from './inspect.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { ToolContext } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const FINDINGS = report1([
  { check: 'brief-missing', severity: 'warning', file: 'supabase/migrations/001.sql', line: 2, message: 'public.payouts has no entry in the brief.' },
  { check: 'rls-disabled', severity: 'error', file: 'supabase/migrations/001.sql', line: 2, message: 'Row-level security is off on public.payouts.' },
]);

// A home with two projects in it, a fake kerckhoffs, and a context whose questions are answered by answer.
function setup(plan: FakeInspectorPlan | 'none' = {}, mode: SessionRules['mode'] = 'ask', answer: Decision = 'once') {
  const home = temp('home');
  const project = join(home, 'shop');
  const other = join(home, 'other');
  for (const d of [join(project, '.git'), join(project, 'src'), other, join(home, '.trimates')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(project, 'README.md'), 'hi\n');
  const fake = plan === 'none' ? undefined : fakeInspector(temp('k'), { report: report1([]), ...plan });
  const env = { PATH: fake?.path ?? '/usr/bin:/bin' };
  const asked: PermissionRequest[] = [];
  const rules = new SessionRules();
  rules.mode = mode;
  let declined = 0;
  const runs = new AgentRuns();
  const look = detectInspectors(env);
  const ctx: ToolContext = {
    cwd: project,
    home,
    setCwd: () => {},
    signal: new AbortController().signal,
    env,
    permit: { rules, ask: async (r) => (asked.push(r), answer), declined: () => declined++ },
    inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs, timeoutMs: 20_000, trimatesHome: join(home, '.trimates') },
  };
  return { ctx, fake, asked, runs, project, other, home, declined: () => declined };
}
const call = (ctx: ToolContext, input: Record<string, unknown>) => runTool({ id: 't1', name: 'run_inspector', input }, ctx);

describe('run_inspector', () => {
  it('runs Kerckhoffs in the project without asking, in every mode, read-only too', async () => {
    for (const mode of ['ask', 'auto', 'read-only'] as const) {
      const { ctx, asked, fake, project } = setup({ report: FINDINGS, exit: 1 }, mode);
      const { outcome, forModel } = await call(ctx, { inspector: 'kerckhoffs' });
      expect(asked).toEqual([]);
      expect(fake!.calls()[0]!.cwd).toBe(project);
      expect(outcome).toMatchObject({ verb: 'Ran', target: 'Kerckhoffs', inspector: 'kerckhoffs', summary: expect.stringMatching(/^1 high, 1 medium · \d+\.\ds$/) });
      expect(outcome.findings!.map((f) => f.rule)).toEqual(['rls-disabled', 'brief-missing']);
      expect(forModel).toMatch(/^Kerckhoffs scanned ~\/shop, read-only, in \d+\.\ds: 1 high, 1 medium\.\nFindings, most severe first:\nhigh rls-disabled supabase\/migrations\/001\.sql:2: Row-level security is off on public\.payouts\.\nmedium brief-missing /);
    }
  });

  it('scans a folder inside the project without asking, and asks for one outside it', async () => {
    const inner = setup();
    await call(inner.ctx, { inspector: 'kerckhoffs', target: 'src' });
    expect(inner.asked).toEqual([]);
    expect(inner.fake!.calls()[0]!.cwd).toBe(join(inner.project, 'src'));

    const outer = setup({}, 'auto');
    const { outcome } = await call(outer.ctx, { inspector: 'kerckhoffs', target: '../other' });
    expect(outer.asked).toEqual([
      {
        title: 'Run Kerckhoffs (read-only) in ~/other',
        command: 'kerckhoffs ~/other',
        cwd: '',
        tier: 2,
        reason: 'That folder is outside ~/shop, the project Trimates was started in. Kerckhoffs reads it, its .env files included, and changes nothing.',
      },
    ]);
    expect(outer.fake!.calls()[0]!.cwd).toBe(outer.other);
    expect(outcome.summary).toMatch(/^no findings · /);
  });

  it('asks for another project even after the working directory moved there, since the model can move it', async () => {
    const { ctx, asked, other } = setup();
    ctx.cwd = other;
    await call(ctx, { inspector: 'kerckhoffs' });
    expect(asked.map((a) => a.title)).toEqual(['Run Kerckhoffs (read-only) in ~/other']);
  });

  it('asks for every scan when Trimates was started in the home folder', async () => {
    const { ctx, asked, home } = setup();
    ctx.inspectors = { ...ctx.inspectors!, root: home };
    await call(ctx, { inspector: 'kerckhoffs' });
    expect(asked).toMatchObject([{ title: 'Run Kerckhoffs (read-only) in ~/shop', reason: 'Kerckhoffs reads it, its .env files included, and changes nothing.' }]);
  });

  it('stops the turn when the person says no, and runs nothing', async () => {
    const { ctx, fake, declined } = setup({}, 'ask', 'no');
    const { outcome } = await call(ctx, { inspector: 'kerckhoffs', cwd: '~/other' });
    expect(outcome).toMatchObject({ verb: 'Declined', target: 'running Kerckhoffs', failed: true });
    expect(declined()).toBe(1);
    expect(fake!.calls()).toEqual([]);
  });

  it('lists the inspectors when called with none, and with one it does not know', async () => {
    const { ctx } = setup();
    const list = await call(ctx, {});
    expect(list.outcome).toMatchObject({ verb: 'Listed', target: 'inspectors', summary: '2 inspectors' });
    expect(list.forModel).toBe(
      'The inspectors:\n- kerckhoffs: Kerckhoffs, security. Security scanner for apps on Supabase and Firebase: open tables, leaked keys, unchecked routes. installed, 0.6.0.\n' +
        '- itten: Itten, design. Design linter for rendered pages: content that sticks out, spacing and type off the scale, lines too long, at phone, tablet and desktop widths. not installed (in an Itten checkout, npm ci and npx playwright install chromium, then ln -s <itten checkout>/inspector/inspect.js ~/.local/bin/itten).',
    );
    const unknown = await call(ctx, { inspector: 'erlang' });
    expect(unknown.outcome).toMatchObject({ failed: true, summary: 'no inspector called erlang' });
    expect(unknown.forModel).toMatch(/^There is no inspector called erlang\. The inspectors:\n- kerckhoffs: .*\n- itten: /);
  });

  it('says how to install one that is not there, and that one did not answer', async () => {
    const { ctx } = setup('none');
    const { outcome, forModel } = await call(ctx, { inspector: 'kerckhoffs' });
    expect(outcome).toMatchObject({ failed: true, summary: 'not installed' });
    expect(forModel).toMatch(/^Kerckhoffs is not installed: there is no kerckhoffs on PATH\. To install it: ln -s /);
    const listed = await call(ctx, {});
    expect(listed.forModel).toContain('not installed (ln -s ');
  });

  it('refuses the home folder and a credential folder before it runs anything', async () => {
    const { ctx, fake, home } = setup();
    mkdirSync(join(home, '.ssh'));
    for (const cwd of ['~', '~/.ssh']) {
      const { outcome } = await call(ctx, { inspector: 'kerckhoffs', cwd });
      expect(outcome.failed).toBe(true);
    }
    expect((await call(ctx, { inspector: 'kerckhoffs', cwd: '~' })).forModel).toBe("~ holds the home folder's credentials; inspect a project folder.");
    expect((await call(ctx, { inspector: 'kerckhoffs', cwd: '~/nowhere' })).forModel).toBe('No such folder: ~/nowhere');
    expect(fake!.calls()).toEqual([]);
  });

  it('sends the model the totals and only the most severe findings; Ctrl+O keeps every one', async () => {
    const many = report1(
      Array.from({ length: 55 }, (_, i) => ({ check: `check-${i}`, severity: i < 5 ? ('error' as const) : ('warning' as const), file: `src/f${i}.ts`, line: i + 1, message: `Finding ${i} ${'x'.repeat(i === 0 ? 500 : 0)}` })),
    );
    const { ctx } = setup({ report: many, exit: 1 });
    const { outcome, forModel } = await call(ctx, { inspector: 'kerckhoffs' });
    expect(outcome.findings).toHaveLength(55);
    const lines = forModel.split('\n');
    expect(lines[0]).toMatch(/: 5 high, 50 medium\.$/);
    expect(lines.filter((l) => /^(high|medium) check-/.test(l))).toHaveLength(MODEL_FINDINGS);
    expect(lines.at(-1)).toBe('[15 more findings, less severe, are not listed here; the user can open every one with Ctrl+O]');
    expect(lines.find((l) => l.startsWith('high check-0 '))!.length).toBeLessThan(340);
  });

  it('says a partial scan is not a clean bill, and an error is an error', async () => {
    const partial = setup({ exit: 3, report: { ...report1([]), status: 'partial', reason: 'not everything could be read: .env.local' } });
    const p = await call(partial.ctx, { inspector: 'kerckhoffs' });
    expect(p.outcome.summary).toMatch(/^no findings · partial · /);
    expect(p.forModel).toContain('Not everything could be checked, so silence is not a clean bill: not everything could be read: .env.local');

    const crash = setup({ exit: 70, lines: ['kerckhoffs: internal failure during the scan (TypeError: x)'] });
    const c = await call(crash.ctx, { inspector: 'kerckhoffs' });
    expect(c.outcome).toMatchObject({ failed: true, isError: true, summary: expect.stringMatching(/^failed · /) });
    expect(c.forModel).toBe('Kerckhoffs failed (exit 70): kerckhoffs: internal failure during the scan (TypeError: x)');
  });

  it('shows as a row while it scans, then what it found', async () => {
    const { ctx, runs } = setup({ report: FINDINGS, exit: 1, delayMs: 300 });
    const pending = call(ctx, { inspector: 'kerckhoffs' });
    for (const start = Date.now(); !runs.list().length && Date.now() - start < 3000; ) await new Promise((r) => setTimeout(r, 10));
    expect(runs.running()).toMatchObject([{ kind: 'inspector', inspector: 'kerckhoffs', label: 'Kerckhoffs', command: '~/shop', status: 'running' }]);
    await pending;
    expect(runs.list()).toMatchObject([{ status: 'done', found: '1 high, 1 medium' }]);
  });

  it('says the person stopped it, and the turn being stopped', async () => {
    const { ctx, runs } = setup({ hang: true });
    const pending = call(ctx, { inspector: 'kerckhoffs' });
    for (const start = Date.now(); !runs.list().length && Date.now() - start < 3000; ) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 200));
    await runs.stop(runs.running()[0]!.id);
    const { outcome, forModel } = await pending;
    expect(outcome.summary).toMatch(/^stopped after \d+\.\ds$/);
    expect(forModel).toMatch(/^The user stopped Kerckhoffs after \d+\.\ds\.$/);
    expect(runs.list()[0]!.status).toBe('stopped');
  });
});
