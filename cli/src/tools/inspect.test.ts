import { ITTEN } from '../inspectors/itten.js';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AgentRuns } from '../agents/runs.js';
import { detectInspectors } from '../inspectors/index.js';
import { type FakeInspectorPlan, fakeInspector, fakeItten, ittenReport, report1, NO_BUNDLE } from '../test/fake-inspectors.js';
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
  const env = { PATH: fake?.path ?? '/usr/bin:/bin', ...fake?.vars };
  const asked: PermissionRequest[] = [];
  const rules = new SessionRules();
  rules.mode = mode;
  let declined = 0;
  const runs = new AgentRuns();
  const look = detectInspectors(env, undefined, NO_BUNDLE);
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

// The same, with a fake itten on PATH instead.
function setupItten(plan: FakeInspectorPlan = {}, mode: SessionRules['mode'] = 'ask', answer: Decision = 'once') {
  const s = setup('none', mode, answer);
  const fake = fakeItten(temp('i'), { report: ittenReport([]), ...plan });
  const env = { PATH: fake.path, ...fake.vars };
  const look = detectInspectors(env, undefined, NO_BUNDLE);
  s.ctx.env = env;
  s.ctx.inspectors = { ...s.ctx.inspectors!, found: async (id) => (await look).find((f) => f.id === id) };
  return { ...s, fake };
}
const PAGE = ittenReport([
  { check: 'spacing-scale', severity: 'warning', sel: 'body > h1', message: '21.44 px is fractional; used 2 times as margin-top, margin-bottom.' },
  { check: 'overflow', severity: 'error', sel: 'body > div.hero', message: 'Sticks out 193 px past the right edge; the page scrolls sideways (WCAG 1.4.10, LAY-03).' },
]);

describe('run_inspector', () => {
  it('runs Kerckhoffs in the project without asking, in every mode, read-only too', async () => {
    for (const mode of ['ask', 'auto', 'read-only'] as const) {
      const { ctx, asked, fake, project } = setup({ report: FINDINGS, exit: 1 }, mode);
      const { outcome, forModel } = await call(ctx, { inspector: 'kerckhoffs' });
      expect(asked).toEqual([]);
      expect(fake!.calls()[0]!.cwd).toBe(project);
      expect(outcome).toMatchObject({ verb: 'Ran', target: 'Kerckhoffs', inspector: 'kerckhoffs', summary: expect.stringMatching(/^1 high, 1 medium · \d+\.\ds$/) });
      expect(outcome.findings!.map((f) => f.rule)).toEqual(['rls-disabled', 'brief-missing']);
      expect(forModel).toMatch(/^Kerckhoffs: Trimates checked ~\/shop, read-only, in \d+\.\ds: 1 high, 1 medium\.\nFindings, most severe first:\nhigh rls-disabled supabase\/migrations\/001\.sql:2: Row-level security is off on public\.payouts\.\nmedium brief-missing /);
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
        title: 'Run the security check (Kerckhoffs), read-only, in ~/other',
        command: 'kerckhoffs ~/other',
        cwd: '',
        tier: 2,
        reason: 'That folder is outside ~/shop, the project Trimates was started in. Trimates reads it, its .env files included, and changes nothing.',
      },
    ]);
    expect(outer.fake!.calls()[0]!.cwd).toBe(outer.other);
    expect(outcome.summary).toMatch(/^no findings · /);
  });

  it('asks for another project even after the working directory moved there, since the model can move it', async () => {
    const { ctx, asked, other } = setup();
    ctx.cwd = other;
    await call(ctx, { inspector: 'kerckhoffs' });
    expect(asked.map((a) => a.title)).toEqual(['Run the security check (Kerckhoffs), read-only, in ~/other']);
  });

  it('asks for every scan when Trimates was started in the home folder', async () => {
    const { ctx, asked, home } = setup();
    ctx.inspectors = { ...ctx.inspectors!, root: home };
    await call(ctx, { inspector: 'kerckhoffs' });
    expect(asked).toMatchObject([{ title: 'Run the security check (Kerckhoffs), read-only, in ~/shop', reason: 'Trimates reads it, its .env files included, and changes nothing.' }]);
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
    expect(list.outcome).toMatchObject({ verb: 'Listed', target: 'the checks', summary: '3 checks' });
    expect(list.forModel).toBe(
      'The checks Trimates has:\n- kerckhoffs: the security check (Kerckhoffs). Security scanner for apps on Supabase and Firebase: open tables, leaked keys, unchecked routes. ready, 0.6.0 (from TRIMATES_KERCKHOFFS).\n' +
        '- itten: the design check (Itten). Design linter for rendered pages: content that sticks out, spacing and type off the scale, lines too long, at phone, tablet and desktop widths. The design check cannot be run: the copy of Itten bundled with Trimates is missing (/nonexistent/trimates-test/inspectors/itten/inspector/inspect.js); reinstalling Trimates puts it back, and in a source checkout npm run bundle makes it.\n' +
        '- erlang: the load check (Erlang). Load checker for Node.js services, read from the source: calls with no timeout, unbounded queries, a query per item, pools and limits that break under load. The load check cannot be run: the copy of Erlang bundled with Trimates is missing (/nonexistent/trimates-test/inspectors/erlang/bin/erlang.js); reinstalling Trimates puts it back, and in a source checkout npm run bundle makes it.',
    );
    const unknown = await call(ctx, { inspector: 'k6' });
    expect(unknown.outcome).toMatchObject({ failed: true, summary: 'no check called k6' });
    expect(unknown.forModel).toMatch(/^There is no check called k6\. The checks Trimates has:\n- kerckhoffs: .*\n- itten: .*\n- erlang: /);
  });

  it('says why one cannot be run when its bundled copy is missing, in the call and in the list', async () => {
    const { ctx } = setup('none');
    const { outcome, forModel } = await call(ctx, { inspector: 'kerckhoffs' });
    expect(outcome).toMatchObject({ failed: true, summary: 'cannot be run' });
    expect(forModel).toBe('The security check cannot be run: the copy of Kerckhoffs bundled with Trimates is missing (/nonexistent/trimates-test/inspectors/kerckhoffs/bin/kerckhoffs.js); reinstalling Trimates puts it back, and in a source checkout npm run bundle makes it.');
    const listed = await call(ctx, {});
    expect(listed.forModel).toContain('The security check cannot be run: the copy of Kerckhoffs bundled with Trimates is missing');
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
    // What it printed when it failed is on the screen, never sent to the model: it can quote a file it read.
    expect(c.forModel).toBe("The security check failed (exit 70); what it printed is with the run's output on the user's screen, not here, since it can quote a file that was read.");
    expect(c.outcome.detail).toEqual(['kerckhoffs: internal failure during the scan (TypeError: x)']);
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

// Itten's browsers as Trimates finds them: missing until installed, unless ready from the start. The install
// notes each call, and fails when told to.
function chromium(s: { ctx: ToolContext }, state: 'missing' | 'ready', fails?: string) {
  let installed = state === 'ready';
  const installs: string[] = [];
  const cli = join(s.ctx.home, 'lib', 'node_modules', 'trimates', 'inspectors', 'itten', 'node_modules', 'playwright', 'cli.js');
  s.ctx.inspectors = {
    ...s.ctx.inspectors!,
    chromium: {
      check: async () => (installed ? { status: 'ready' } : { status: 'missing', cli, folders: [join(s.ctx.home, 'Library', 'Caches', 'ms-playwright', 'chromium-1255')] }),
      install: async (given) => {
        installs.push(given);
        if (fails) return { error: fails };
        installed = true;
        return { installed: true };
      },
    },
  };
  return { installs, command: 'node ~/lib/node_modules/trimates/inspectors/itten/node_modules/playwright/cli.js install chromium' };
}

describe('run_inspector with itten', () => {
  it('asks before opening a page in every mode, auto too, since the model chose the address, and runs it on the answer', async () => {
    for (const mode of ['ask', 'read-only', 'auto'] as const) {
      const { ctx, asked, fake, project } = setupItten({ report: PAGE, exit: 1 }, mode);
      const { outcome } = await call(ctx, { inspector: 'itten', url: 'http://localhost:5173' });
      expect(asked).toEqual([
        {
          title: 'Run the design check (Itten), read-only, on http://localhost:5173/',
          command: 'itten http://localhost:5173/',
          cwd: '',
          tier: 2,
          reason: 'Trimates opens the page in a headless browser and measures it, and changes no file. The browser can reach port 5173 on this computer and nothing else.',
          always: "Yes, and don't ask again for the design check (Itten) on http://localhost:5173 in this session",
        },
      ]);
      expect(fake.calls()[0]!.argv.slice(0, 2)).toEqual(['http://localhost:5173/', '--no-engines']);
      expect(fake.calls()[0]!.cwd).toBe(project);
      expect(outcome).toMatchObject({ verb: 'Ran', target: 'Itten', inspector: 'itten', summary: expect.stringMatching(/^1 high, 1 medium · \d+\.\ds$/) });
    }
  });

  it('asks once to download Chromium when it is missing, after the question about the page, then runs Itten; and not again', async () => {
    const s = setupItten({ report: PAGE, exit: 1 });
    const { installs, command } = chromium(s, 'missing');
    const first = await call(s.ctx, { inspector: 'itten', url: 'http://localhost:5173' });
    expect(s.asked.map((a) => a.title)).toEqual(['Run the design check (Itten), read-only, on http://localhost:5173/', 'Download Chromium for the design check (Itten)']);
    expect(s.asked[1]).toEqual({
      title: 'Download Chromium for the design check (Itten)',
      command,
      cwd: '~/Library/Caches/ms-playwright',
      tier: 2,
      reason: "For the design check (Itten), Trimates measures pages in Chromium, which is not on this Mac yet. The Playwright bundled with Trimates downloads it from Playwright's servers (cdn.playwright.dev) into ~/Library/Caches/ms-playwright, where Playwright keeps its browsers: about 590 MB on disk. Nothing in your project changes, and later runs use it without asking.",
    });
    expect(installs).toHaveLength(1);
    expect(s.fake.calls()).toHaveLength(1);
    expect(first.outcome.failed).toBeFalsy();
    await call(s.ctx, { inspector: 'itten', url: 'http://localhost:5173' });
    expect(s.asked.filter((a) => a.title === 'Download Chromium for the design check (Itten)')).toHaveLength(1);
    expect(installs).toHaveLength(1);
  });

  it('downloads nothing and runs nothing when the person says no, or in read-only mode, and gives the command to install it', async () => {
    for (const mode of ['ask', 'read-only'] as const) {
      const s = setupItten({ report: PAGE }, mode);
      const { installs, command } = chromium(s, 'missing');
      // Yes to the page, no to the download.
      s.ctx.permit = { ...s.ctx.permit!, ask: async (r) => (s.asked.push(r), r.title === 'Download Chromium for the design check (Itten)' ? 'no' : 'once') };
      const { outcome, forModel } = await call(s.ctx, { inspector: 'itten', url: 'http://localhost:5173' });
      expect(installs).toEqual([]);
      expect(s.fake.calls()).toEqual([]);
      expect(outcome).toMatchObject({ failed: true, summary: mode === 'ask' ? 'Chromium not downloaded' : 'no Chromium' });
      expect(forModel).toBe(
        mode === 'ask'
          ? `The user said no, so Chromium was not downloaded and the design check (Itten) was not run. To install it yourself: ${command}`
          : `The design check (Itten) needs Chromium, which is not installed, and read-only mode downloads nothing. To install it yourself: ${command}`,
      );
      // Read-only mode never asks about the download at all.
      expect(s.asked.map((a) => a.title)).toEqual(mode === 'ask' ? ['Run the design check (Itten), read-only, on http://localhost:5173/', 'Download Chromium for the design check (Itten)'] : ['Run the design check (Itten), read-only, on http://localhost:5173/']);
    }
  });

  it('says why when the download fails, and how to try again; and asks nothing when Chromium is there', async () => {
    const broken = setupItten({ report: PAGE });
    const { command } = chromium(broken, 'missing', 'Download failed: server returned code 503');
    const failedRun = await call(broken.ctx, { inspector: 'itten', url: 'http://localhost:5173' });
    expect(failedRun.forModel).toBe(`Chromium could not be installed: Download failed: server returned code 503. The design check (Itten) was not run. To try again: ${command}`);
    expect(broken.fake.calls()).toEqual([]);
    const ready = setupItten({ report: PAGE });
    const { installs } = chromium(ready, 'ready');
    await call(ready.ctx, { inspector: 'itten', url: 'http://localhost:5173' });
    expect(ready.asked.map((a) => a.title)).toEqual(['Run the design check (Itten), read-only, on http://localhost:5173/']);
    expect(installs).toEqual([]);
    expect(ready.fake.calls()).toHaveLength(1);
  });

  it('says when the settings would come from a folder outside the project', async () => {
    const outer = setupItten({}, 'auto');
    await call(outer.ctx, { inspector: 'itten', url: 'http://127.0.0.1:4173/', target: '../other' });
    expect(outer.asked.map((a) => a.reason)).toEqual(['Its settings come from a folder outside ~/shop, the project Trimates was started in. Trimates opens the page in a headless browser and measures it, and changes no file. The browser can reach port 4173 on this computer and nothing else.']);
    expect(outer.fake.calls()[0]!.cwd).toBe(outer.other);
  });

  it("does not ask again for an address the person said yes to for the session, and asks for another port", async () => {
    const { ctx, asked, fake } = setupItten({}, 'ask', 'always');
    await call(ctx, { inspector: 'itten', url: 'http://localhost:5173/' });
    await call(ctx, { inspector: 'itten', url: 'http://localhost:5173/pricing' });
    expect(asked).toHaveLength(1);
    expect(ctx.permit!.rules.listInspectors()).toEqual(['itten http://localhost:5173']);
    await call(ctx, { inspector: 'itten', url: 'http://localhost:3000/' });
    expect(asked).toHaveLength(2);
    expect(fake.calls()).toHaveLength(3);
  });

  it('keys a yes to the port in use, so one for http://localhost does not answer for https://localhost', async () => {
    const { ctx, asked } = setupItten({}, 'ask', 'always');
    await call(ctx, { inspector: 'itten', url: 'http://localhost/' });
    await call(ctx, { inspector: 'itten', url: 'http://localhost:80/about' });
    expect(asked.map((a) => a.always)).toEqual(["Yes, and don't ask again for the design check (Itten) on http://localhost:80 in this session"]);
    await call(ctx, { inspector: 'itten', url: 'https://localhost/' });
    expect(asked.map((a) => a.always)).toEqual(["Yes, and don't ask again for the design check (Itten) on http://localhost:80 in this session", "Yes, and don't ask again for the design check (Itten) on https://localhost:443 in this session"]);
  });

  it('stops the turn when the person says no, and opens nothing', async () => {
    const { ctx, fake, declined } = setupItten({}, 'ask', 'no');
    const { outcome } = await call(ctx, { inspector: 'itten', url: 'http://localhost:5173/' });
    expect(outcome).toMatchObject({ verb: 'Declined', target: 'running Itten', failed: true });
    expect(declined()).toBe(1);
    expect(fake.calls()).toEqual([]);
  });

  it('runs on no page elsewhere and on no address at all, before asking anything; Kerckhoffs takes no address', async () => {
    const { ctx, asked, fake } = setupItten({}, 'auto');
    const far = await call(ctx, { inspector: 'itten', url: 'https://example.com/' });
    expect(far.outcome).toMatchObject({ failed: true, summary: 'not a page on this computer' });
    expect(far.forModel).toBe('The design check cannot run: it runs only on pages served on this computer (localhost, 127.0.0.1 or [::1]), and example.com is not one.');
    const none = await call(ctx, { inspector: 'itten' });
    expect(none.outcome).toMatchObject({ failed: true, summary: 'no address given' });
    expect(none.forModel).toBe('The design check cannot run: it needs the address of a page, such as http://localhost:5173/.');
    expect(asked).toEqual([]);
    expect(fake.calls()).toEqual([]);
    const k = setup();
    const wrong = await call(k.ctx, { inspector: 'kerckhoffs', url: 'http://localhost:5173/' });
    expect(wrong.forModel).toBe('The security check reads a folder, not a page: give target, and leave url out.');
    expect(k.fake!.calls()).toEqual([]);
  });

  it('tells the model what it found by selector, what it leaves out, and what the fence blocked', async () => {
    const { ctx } = setupItten({ report: PAGE, exit: 1 }, 'auto');
    const { outcome, forModel } = await call(ctx, { inspector: 'itten', url: 'http://localhost:5173/' });
    expect(outcome.findings!.map((f) => `${f.rule} ${f.file}`)).toEqual(['overflow body > div.hero', 'spacing-scale body > h1']);
    const lines = forModel.split('\n');
    expect(lines[0]).toMatch(/^Itten: Trimates checked http:\/\/localhost:5173\/, read-only, in \d+\.\ds: 1 high, 1 medium\.$/);
    expect(lines[1]).toBe(ITTEN.scope);
    expect(ITTEN.scope).toContain('Nothing on the page was clicked');
    expect(lines[2]).toMatch(/^The browser could reach port 5173 on this computer and nothing else/);
    expect(lines.slice(3)).toEqual(['Findings, most severe first:', 'high overflow body > div.hero: Sticks out 193 px past the right edge; the page scrolls sideways (WCAG 1.4.10, LAY-03).', 'medium spacing-scale body > h1: 21.44 px is fractional; used 2 times as margin-top, margin-bottom.']);
  });

  it('says why it cannot be run when its bundled copy is missing', async () => {
    const { ctx } = setup('none', 'auto');
    const { outcome, forModel } = await call(ctx, { inspector: 'itten', url: 'http://localhost:5173/' });
    expect(outcome).toMatchObject({ failed: true, summary: 'cannot be run' });
    expect(forModel).toBe('The design check cannot be run: the copy of Itten bundled with Trimates is missing (/nonexistent/trimates-test/inspectors/itten/inspector/inspect.js); reinstalling Trimates puts it back, and in a source checkout npm run bundle makes it.');
  });

  it('shows as a row on the page while it runs, then what it found', async () => {
    const { ctx, runs } = setupItten({ report: PAGE, exit: 1, delayMs: 300 }, 'auto');
    const pending = call(ctx, { inspector: 'itten', url: 'http://localhost:5173/' });
    for (const start = Date.now(); !runs.list().length && Date.now() - start < 3000; ) await new Promise((r) => setTimeout(r, 10));
    expect(runs.running()).toMatchObject([{ kind: 'inspector', inspector: 'itten', label: 'Itten', command: 'http://localhost:5173/', status: 'running' }]);
    await pending;
    expect(runs.list()).toMatchObject([{ status: 'done', found: '1 high, 1 medium' }]);
  });
});
