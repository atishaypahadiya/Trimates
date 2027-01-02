import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fakeInspector, fakeItten, NO_BUNDLE, report1 } from '../test/fake-inspectors.js';
import { ERLANG } from './erlang.js';
import { ITTEN } from './itten.js';
import { detectInspectors, INSPECTORS, inspectorOf } from './index.js';
import { KERCKHOFFS, parseKerckhoffs } from './kerckhoffs.js';
import { findingsFromOutput, readReport } from './report.js';
import { inspect } from './runner.js';
import { bySeverity, countsText, noCounts } from './types.js';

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
  { check: 'csrf', severity: 'error', endpoint: 'POST /orders', message: 'A cross-site form can post to it with the session cookie.' },
  { check: 'firebase-rules-permissive', severity: 'info', resource: 'storage/{all=**}', message: 'Reads only.' },
]);

describe('finding the inspectors', () => {
  it('finds the copies bundled with Trimates, with their versions, and runs nothing it finds on PATH', async () => {
    const bundle = temp('bundle');
    const k = fakeInspector(join(bundle, 'kerckhoffs', 'bin'), {}, 'kerckhoffs.js');
    const e = fakeInspector(join(bundle, 'erlang', 'bin'), { version: 'erlang 0.5.0 (commit 66beba7d5e575bd8826f0ce04d5170928f697617): load and resilience checks (not the Erlang runtime)' }, 'erlang.js');
    // A program named like an inspector on PATH, as an older install or an unrelated tool would be.
    const stray = fakeItten(temp('i'), {});
    expect(await detectInspectors({ PATH: stray.path }, undefined, bundle)).toEqual([
      { id: 'kerckhoffs', status: 'found', path: k.program, source: 'bundled', version: '0.6.0' },
      { id: 'itten', status: 'missing', why: `the copy of Itten bundled with Trimates is missing (${join(bundle, 'itten', 'inspector', 'inspect.js')}); reinstalling Trimates puts it back, and in a source checkout npm run bundle makes it` },
      { id: 'erlang', status: 'found', path: e.program, source: 'bundled', version: '0.5.0' },
    ]);
    // Only --version is ever run to find them, and never the one on PATH.
    expect([...k.calls(), ...e.calls(), ...stray.calls()]).toEqual([]);
  });

  it('runs the copy a TRIMATES_<NAME> variable names instead of the bundled one, and says when the variable is wrong', async () => {
    const bundle = temp('bundle');
    fakeInspector(join(bundle, 'kerckhoffs', 'bin'), {}, 'kerckhoffs.js');
    const mine = fakeInspector(temp('k'), { version: 'kerckhoffs 0.8.0 0123456789abcdef0123456789abcdef01234567' });
    const itten = fakeItten(temp('i'), {});
    expect(await detectInspectors({ PATH: '/usr/bin:/bin', ...mine.vars, ...itten.vars }, undefined, bundle)).toMatchObject([
      { id: 'kerckhoffs', status: 'found', path: mine.program, source: 'override', version: '0.8.0' },
      { id: 'itten', status: 'found', path: itten.program, source: 'override', version: '0.5.3' },
      { id: 'erlang', status: 'missing' },
    ]);
    const [relative, gone] = await Promise.all([
      detectInspectors({ TRIMATES_KERCKHOFFS: 'bin/kerckhoffs.js' }, undefined, bundle),
      detectInspectors({ TRIMATES_KERCKHOFFS: join(bundle, 'nowhere.js') }, undefined, bundle),
    ]);
    // A wrong variable is said, never passed over for the bundled copy.
    expect(relative[0]).toEqual({ id: 'kerckhoffs', status: 'missing', why: 'TRIMATES_KERCKHOFFS is set to bin/kerckhoffs.js, which is not an absolute path; it names the Kerckhoffs script to run instead of the bundled one' });
    expect(gone[0]).toEqual({ id: 'kerckhoffs', status: 'missing', why: `TRIMATES_KERCKHOFFS is set to ${join(bundle, 'nowhere.js')}, which is not a file Trimates can read; it names the Kerckhoffs script to run instead of the bundled one` });
  });

  it('looks at all of them at once, and gives up on any that does not answer --version within the limit', async () => {
    const hung = fakeInspector(temp('k'), { version: 'hang' });
    const alsoHung = fakeItten(temp('i'), { version: 'hang' });
    const started = Date.now();
    expect(await detectInspectors({ PATH: '/usr/bin:/bin', ...hung.vars, ...alsoHung.vars }, 400, NO_BUNDLE)).toMatchObject([
      { id: 'kerckhoffs', status: 'hung', path: hung.program, source: 'override' },
      { id: 'itten', status: 'hung', path: alsoHung.program, source: 'override' },
      { id: 'erlang', status: 'missing' },
    ]);
    // Two hung ones take the limit once, not twice.
    expect(Date.now() - started).toBeLessThan(800);
  });

  it('names each inspector with what it is for', () => {
    expect(INSPECTORS.map((i) => `${i.id} ${i.name} ${i.kind} offline=${i.offline} input=${i.input ?? 'folder'}`)).toEqual(['kerckhoffs Kerckhoffs security offline=true input=folder', 'itten Itten design offline=false input=page', 'erlang Erlang reliability offline=true input=folder']);
    expect(inspectorOf('kerckhoffs')).toBe(KERCKHOFFS);
    expect(inspectorOf('itten')).toBe(ITTEN);
    expect(inspectorOf('erlang')).toBe(ERLANG);
    expect(inspectorOf('k6')).toBeUndefined();
    expect(KERCKHOFFS.args({ target: '.', out: '/tmp/r.json', folder: '/tmp/shop' })).toEqual(['.', '--places', '--out', '/tmp/r.json']);
  });
});

describe('reading report/1', () => {
  it('takes each finding with its rule, severity, place and message, wherever the place is', () => {
    const r = readReport(JSON.stringify(FINDINGS));
    const print = expect.stringMatching(/^[0-9a-f]{16}$/);
    expect(r).toEqual({
      status: 'complete',
      unread: 0,
      findings: [
        { rule: 'brief-missing', severity: 'medium', file: 'supabase/migrations/001.sql', line: 2, print, message: 'public.payouts has no entry in the brief.' },
        { rule: 'rls-disabled', severity: 'high', file: 'supabase/migrations/001.sql', line: 2, print, message: 'Row-level security is off on public.payouts.' },
        { rule: 'csrf', severity: 'high', file: 'POST /orders', print, message: 'A cross-site form can post to it with the session cookie.' },
        { rule: 'firebase-rules-permissive', severity: 'info', file: 'table storage/{all=**}', print, message: 'Reads only.' },
      ],
    });
  });

  it('counts a finding it cannot read, and refuses what is not a report/1', () => {
    const odd = { ...FINDINGS, findings: [...FINDINGS.findings, { check: 'x' }, 'nonsense'] };
    expect((readReport(JSON.stringify(odd)) as { unread: number }).unread).toBe(2);
    expect(readReport('{"schema":"report/1","status":"complete","findin')).toEqual({ error: expect.stringMatching(/^the report is not JSON/) });
    expect(readReport('{"schema":"report/2","status":"complete","findings":[]}')).toEqual({ error: 'the report is report/2, not report/1' });
    expect(readReport('[]')).toEqual({ error: 'the report is of no known schema, not report/1' });
  });

  it('reads findings from what was printed, for when the report is gone', () => {
    expect(
      findingsFromOutput([
        'error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off on public.payouts.',
        'warning csp-missing    No Content-Security-Policy.',
        'complete: 2 finding(s). Report: out.json',
      ]),
    ).toEqual([
      { rule: 'rls-disabled', severity: 'high', file: 'supabase/migrations/001.sql', line: 2, message: 'Row-level security is off on public.payouts.' },
      { rule: 'csp-missing', severity: 'medium', file: '(no location)', message: 'No Content-Security-Policy.' },
    ]);
  });
});

describe("Kerckhoffs' exit codes", () => {
  const empty = JSON.stringify(report1([]));
  it('0 with no findings is a pass', () => {
    expect(parseKerckhoffs({ code: 0, lines: [], report: empty })).toEqual({ status: 'pass', counts: noCounts(), findings: [] });
  });

  it('1 is findings, counted by severity', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(FINDINGS) });
    expect(r.status).toBe('findings');
    expect(r.counts).toEqual({ critical: 0, high: 2, medium: 1, low: 0, info: 1 });
    expect(countsText(r.counts)).toBe('2 high, 1 medium, 1 info');
  });

  it('0 with info findings alone is a pass that still lists them', () => {
    const r = parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([{ check: 'x', severity: 'info', file: 'a.rules', message: 'Reads only.' }])) });
    expect(r).toMatchObject({ status: 'pass', counts: { info: 1 } });
  });

  it('3 is a pass that says what could not be read, so its silence is not taken for clean', () => {
    const r = parseKerckhoffs({ code: 3, lines: [], report: JSON.stringify({ ...report1([]), status: 'partial', reason: 'not everything could be read: .env.local: not read (EACCES)' }) });
    expect(r).toEqual({ status: 'pass', counts: noCounts(), findings: [], partial: 'not everything could be read: .env.local: not read (EACCES)' });
  });

  it('2 is an error with the reason it refused', () => {
    const r = parseKerckhoffs({ code: 2, lines: [], report: JSON.stringify({ ...report1([]), status: 'refused', reason: 'kerckhoffs.config.json cannot be read' }) });
    expect(r).toEqual({ status: 'error', counts: noCounts(), findings: [], error: 'The security check refused the scan: kerckhoffs.config.json cannot be read' });
  });

  it('64, 70, an unknown code or none is an error, never findings, that does not quote what it printed: that can quote a file it read', () => {
    expect(parseKerckhoffs({ code: 70, lines: ['kerckhoffs: internal failure during the scan (TypeError: x), so no report can be relied on'], report: empty }).error).toBe("The security check failed (exit 70); what it printed is with the run's output on the user's screen, not here, since it can quote a file that was read.");
    expect(parseKerckhoffs({ code: 64, lines: ['usage: node bin/kerckhoffs.js <dir>'] }).error).toBe("The security check was given a wrong argument (exit 64), as one that TRIMATES_KERCKHOFFS names is when it is too old to know --places; what it printed is with the run's output on the user's screen, not here, since it can quote a file that was read.");
    expect(parseKerckhoffs({ code: 5, lines: ['TOKEN=abcdefgh12345678'] }).error).toBe("The security check ended with exit 5, which it never uses; what it printed is with the run's output on the user's screen, not here, since it can quote a file that was read.");
    expect(parseKerckhoffs({ code: 5, lines: [] }).status).toBe('error');
    expect(parseKerckhoffs({ code: null, lines: [] }).error).toBe('The security check ended without an exit code');
  });

  it('1 with a broken report takes the findings from what it printed, and says so', () => {
    const r = parseKerckhoffs({ code: 1, lines: ['error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off.', 'complete: 1 finding(s).'], report: '{"schema":"report/1","findings":[{"che' });
    expect(r).toMatchObject({ status: 'findings', counts: { high: 1 }, partial: expect.stringMatching(/^the report is not JSON.*; these are from what the security check printed$/) });
  });

  it('1 with neither a report nor a finding printed is an error, not a pass', () => {
    expect(parseKerckhoffs({ code: 1, lines: [], reportError: 'no report was written' })).toEqual({ status: 'error', counts: noCounts(), findings: [], error: 'The security check found failing findings, but no report was written and its output names none' });
  });

  it('orders findings most severe first, then by place', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(FINDINGS) });
    expect(bySeverity(r.findings).map((f) => f.rule)).toEqual(['csrf', 'rls-disabled', 'brief-missing', 'firebase-rules-permissive']);
  });
});

describe('one run, end to end', () => {
  it('runs the scan in the folder, the report to a file of its own that is gone afterwards, and reads it', async () => {
    const project = temp('project');
    const fake = fakeInspector(temp('k'), { report: FINDINGS, exit: 1, lines: ['error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off.'] });
    const r = await inspect({ adapter: KERCKHOFFS, path: fake.program, target: project, env: { PATH: fake.path, ANTHROPIC_API_KEY: 'sk-ant-held-by-trimates-only' }, home: temp('home'), trimatesHome: temp('th') }).done;
    expect(r).toMatchObject({ status: 'findings', counts: { high: 2, medium: 1, info: 1 } });
    expect(r.raw).toEqual(['error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off.']);
    const call = fake.calls()[0]!;
    expect(call.argv).toEqual(['.', '--places', '--out', call.out]);
    expect(call.cwd).toBe(project);
    expect(dirname(call.out!)).toMatch(/trimates-report-/);
    expect(existsSync(dirname(call.out!))).toBe(false);
    // A key Trimates holds and the person's shell does not never reaches it.
    expect(call.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(call.env.NO_COLOR).toBe('1');
  });
});
