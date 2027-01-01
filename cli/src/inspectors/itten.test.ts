import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fakeItten, ittenReport, NO_BUNDLE } from '../test/fake-inspectors.js';
import { detectInspectors } from './index.js';
import { browsersFolder, ITTEN, parseItten } from './itten.js';
import { readReport } from './report.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const look = async (env: NodeJS.ProcessEnv, ms?: number) => {
  const { id: _, ...found } = (await detectInspectors(env, ms, NO_BUNDLE)).find((f) => f.id === 'itten')!;
  return found;
};

const FINDINGS = ittenReport([
  { check: 'spacing-scale', severity: 'warning', sel: 'body > h1', message: '21.44 px is fractional; used 2 times as margin-top, margin-bottom.' },
  { check: 'overflow', severity: 'error', sel: 'body > div', message: 'Sticks out 193 px past the right edge; the page scrolls sideways (WCAG 1.4.10, LAY-03).' },
  { check: 'measure', severity: 'info', sel: 'main > p', message: 'Lines run to 92 characters at 1440 px.' },
]);
const parsed = (code: number | null, report?: unknown, lines: string[] = []) => parseItten({ code, lines, ...(report === undefined ? { reportError: 'no report was written' } : { report: typeof report === 'string' ? report : JSON.stringify(report) }) });

describe('finding Itten', () => {
  it('runs its script, which is not executable, with the node running Trimates, even with no node on PATH', async () => {
    const here = fakeItten(temp('i'), {});
    expect(await look({ PATH: '/usr/bin:/bin', ...here.vars })).toEqual({ status: 'found', path: here.program, source: 'override', version: '0.5.3' });
    // Only --version is ever run to find it.
    expect(here.calls()).toEqual([]);
  });

  it('is missing when its bundled copy is, whatever PATH holds', async () => {
    const here = fakeItten(temp('i'), {});
    expect(await look({ PATH: here.path })).toMatchObject({ status: 'missing' });
  });

  it('gives up on one that does not answer --version within the limit, and leaves nothing running', async () => {
    const hung = fakeItten(temp('i'), { version: 'hang' });
    const started = Date.now();
    expect(await look({ PATH: hung.path, ...hung.vars }, 400)).toEqual({ status: 'hung', path: hung.program, source: 'override' });
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('runs on the page without a click, which on a running app may delete something, its report in the run\'s folder, and the system file when the project has one', () => {
    const project = temp('shop');
    expect(ITTEN.args({ target: '.', out: '/tmp/run/report.json', folder: project, url: 'http://127.0.0.1:4173/' })).toEqual(['http://127.0.0.1:4173/', '--no-engines', '--no-motion', '--out', '/tmp/run']);
    writeFileSync(join(project, 'itten.system.json'), '{}');
    expect(ITTEN.args({ target: '.', out: '/tmp/run/report.json', folder: project, url: 'http://127.0.0.1:4173/' })).toEqual(['http://127.0.0.1:4173/', '--no-engines', '--no-motion', '--out', '/tmp/run', '--system', 'itten.system.json']);
    expect(ITTEN.envFor!('/tmp/run')).toEqual({ ITTEN_TIMINGS: '/tmp/run/timings.json', ITTEN_LOCK_DIR: '/tmp/run/locks', ITTEN_PARENT: String(process.pid) });
    expect(ITTEN).toMatchObject({ kind: 'design', input: 'page', entry: 'inspector/inspect.js', offline: false, readsSecrets: false, startsProcesses: true });
  });

  it("looks for the browsers where Playwright keeps them", () => {
    expect(browsersFolder({}, '/Users/someone', '/x/itten')).toBe('/Users/someone/Library/Caches/ms-playwright');
    expect(browsersFolder({ PLAYWRIGHT_BROWSERS_PATH: '/opt/browsers' }, '/Users/someone', '/x/itten')).toBe('/opt/browsers');
    expect(browsersFolder({ PLAYWRIGHT_BROWSERS_PATH: '0' }, '/Users/someone', '/x/itten')).toBe('/x/itten/node_modules/playwright-core/.local-browsers');
  });
});

describe("reading Itten's report", () => {
  it('takes each finding on the element its selector names', () => {
    const r = readReport(JSON.stringify(FINDINGS));
    expect(r).toMatchObject({ status: 'complete', unread: 0 });
    expect('findings' in r && r.findings.map((f) => `${f.severity} ${f.rule} ${f.file}`)).toEqual(['medium spacing-scale body > h1', 'high overflow body > div', 'info measure main > p']);
  });

  it('is findings when an error or a warning fails, and pass when only info is left', () => {
    expect(parsed(1, FINDINGS)).toMatchObject({ status: 'findings', counts: { high: 1, medium: 1, info: 1 } });
    const info = ittenReport([{ check: 'measure', severity: 'info', sel: 'p', message: 'Long lines.' }]);
    expect(parsed(0, info)).toMatchObject({ status: 'pass', counts: { info: 1 } });
    expect(parsed(0, ittenReport([]))).toMatchObject({ status: 'pass', findings: [] });
    expect(parsed(0, ittenReport([])).partial).toBeUndefined();
  });

  it('says what was left out of a partial run, so silence vouches for nothing', () => {
    const r = parsed(3, ittenReport([], { status: 'partial', reason: '--wait-for #app never matched' }));
    expect(r).toMatchObject({ status: 'pass', partial: '--wait-for #app never matched' });
  });

  it('never passes on a report it cannot read, whatever the exit code said', () => {
    for (const [code, report] of [[0, undefined], [0, '{"schema":"report/1","status":"compl'], [1, 'not json'], [0, { schema: 'report/9' }]] as const) {
      const r = parsed(code, report, ['', '0 errors, 0 warnings, 0 info. Report: /tmp/run/report.html']);
      expect(r.status).toBe('error');
      expect(r.findings).toEqual([]);
    }
    expect(parsed(1, 'not json', ['2 failing at --fail-on warning.']).error).toBe('The design check ended with exit 1, saying something failed, but the report is not JSON, so there is nothing to rely on: 2 failing at --fail-on warning.');
  });

  it('tells a refusal, a page that did not answer, a crash and a wrong argument apart', () => {
    const refused = ittenReport([], { status: 'refused', reason: 'http://127.0.0.1:4173/ answered 404' });
    expect(parsed(2, refused).error).toBe('The design check judged nothing: http://127.0.0.1:4173/ answered 404');
    expect(parsed(75, ittenReport([], { status: 'refused', reason: 'the server reset the connection', blocked: true })).error).toBe('The page gave no answer, or answered with a server error, so nothing was judged; trying again may work: the server reset the connection');
    expect(parsed(70, undefined, ['inspect.js: the run failed: browserType.launch: Executable does not exist']).error).toBe('The design check failed (exit 70): inspect.js: the run failed: browserType.launch: Executable does not exist');
    expect(parsed(64, undefined, ['inspect.js: --system itten.system.json is not a valid system file: space: must be an array', 'Usage: node itten/inspector/inspect.js <url>']).error).toBe('The design check was given a wrong argument or file (exit 64): inspect.js: --system itten.system.json is not a valid system file: space: must be an array');
    expect(parsed(124, undefined).error).toBe("A watchdog stopped a run that made no progress; nothing was judged");
    expect(parsed(9, FINDINGS).error).toBe('The design check ended with exit 9, which it never uses: no message');
    expect(parsed(null, FINDINGS).error).toBe('The design check ended without an exit code');
    for (const code of [2, 75, 70, 64, 124, 9, null]) expect(parsed(code, FINDINGS).status).toBe('error');
  });
});

// A script that cannot be read is not one that can be run.
describe('an unreadable itten', () => {
  it('is missing, and says why', async () => {
    const dir = temp('i');
    const script = join(dir, 'inspect.js');
    writeFileSync(script, '// itten');
    chmodSync(script, 0o000);
    expect(await look({ PATH: '/usr/bin:/bin', TRIMATES_ITTEN: script })).toEqual({ status: 'missing', why: `TRIMATES_ITTEN is set to ${script}, which is not a file Trimates can read; it names the Itten script to run instead of the bundled one` });
  });
});
