import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { proveLive } from '../run/live-proof.js';
import { runTool } from '../tools/index.js';
import type { ToolContext } from '../tools/types.js';
import { type FakeInspectorPlan, fakeErlang, fakeInspector, report1 } from '../test/fake-inspectors.js';
import { ERLANG, parseErlang } from './erlang.js';
import { parseItten } from './itten.js';
import { KERCKHOFFS, parseKerckhoffs } from './kerckhoffs.js';
import { editsOf, MAX_EDIT_TEXT, MAX_EDITS } from './ready.js';
import { inspect } from './runner.js';
import type { ReadyEdit } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const edit: ReadyEdit = { file: 'src/a.js', line: 2, column: 3, length: 4, replace: 'const' };
const auto = (edits: unknown[]) => ({ kind: 'auto', edits, note: 'words of the tool' });
const reportOf = (tool: string, fix: unknown, check = 'some-check', more: Record<string, unknown> = {}) => {
  const r = report1([{ check, severity: 'error', file: 'src/a.js', line: 2, message: 'x' }]);
  return JSON.stringify({ ...r, specialist: tool, findings: r.findings.map((f) => ({ ...f, specialist: tool, [tool]: { fix, ...more } })) });
};

describe("a tool's own edits", () => {
  it('are taken over from the report of each of the three, and none of its note', () => {
    for (const [tool, parse] of [['kerckhoffs', parseKerckhoffs], ['erlang', parseErlang], ['itten', parseItten]] as const) {
      const [f] = parse({ code: 1, lines: [], report: reportOf(tool, auto([edit, { create: 'db/2_x.sql', content: 'select 1;\n' }, { remove: 'old.js' }])) }).findings;
      expect(f!.ready, tool).toEqual([edit, { create: 'db/2_x.sql', content: 'select 1;\n' }, { remove: 'old.js' }]);
      expect(JSON.stringify(f)).not.toContain('words of the tool');
      expect(parse({ code: 1, lines: [], report: reportOf(tool, { kind: 'guided', locations: [], note: 'x', edits: [edit] }) }).findings[0]!.ready, tool).toBeUndefined();
      // Another tool's name on the edits is not this tool's word.
      expect(parse({ code: 1, lines: [], report: reportOf('other', auto([edit])) }).findings[0]!.ready, tool).toBeUndefined();
    }
  });

  it('are never taken for a check about a secret, by its name or by its fields', () => {
    const ready = (check: string, more = {}) => parseKerckhoffs({ code: 1, lines: [], report: reportOf('kerckhoffs', auto([edit]), check, more) }).findings[0]!.ready;
    expect(ready('cookie-flags')).toEqual([edit]);
    for (const check of ['secret-in-repo', 'secret-in-history', 'secret-in-bundle', 'secret-public-prefix', 'google-api-key', 'live-key-in-tests']) expect(ready(check), check).toBeUndefined();
    expect(ready('new-check', { basis: 'name' })).toBeUndefined();
    expect(ready('new-check', { secret: { kind: 'token' } })).toBeUndefined();
  });

  it('are taken all or not at all: one that is not an edit, or too many or too long, leaves none', () => {
    expect(editsOf([edit])).toEqual([edit]);
    for (const bad of [
      [],
      'edits',
      [edit, null],
      [edit, { ...edit, line: 0 }],
      [edit, { ...edit, column: 1.5 }],
      [edit, { ...edit, length: -1 }],
      [edit, { ...edit, replace: 7 }],
      [edit, { ...edit, run: 'npm i' }],
      [{ ...edit, create: 'b.js', content: '' }],
      [{ create: 'b.js' }],
      [{ remove: '' }],
      [{ remove: 'a\nb.js' }],
      Array.from({ length: MAX_EDITS + 1 }, (_, i) => ({ ...edit, line: i + 1 })),
      [{ ...edit, replace: 'x'.repeat(MAX_EDIT_TEXT + 1) }],
      [{ ...edit, length: MAX_EDIT_TEXT + 1 }],
      [{ create: 'b.js', content: 'x'.repeat(MAX_EDIT_TEXT + 1) }],
      Array.from({ length: 11 }, (_, i) => ({ create: `${i}.js`, content: 'x'.repeat(MAX_EDIT_TEXT) })),
    ])
      expect(editsOf(bad), JSON.stringify(bad).slice(0, 80)).toBeUndefined();
  });

  it('are not taken from the report a VM wrote, which ran the code under test', () => {
    const live = JSON.parse(reportOf('kerckhoffs', auto([edit]), 'nosniff')) as { findings: Record<string, unknown>[] };
    const report = JSON.stringify({ ...live, kerckhoffs: { live: { requests: 3, notes: [], probed: [] } }, findings: live.findings.map((f) => ({ ...f, detection: ['live'] })) });
    const r = proveLive(report, 1, [], (s) => s, { started: '', ownerOf: () => '' });
    expect('findings' in r && r.findings.map((f) => [f.rule, f.ready])).toEqual([['nosniff', undefined]]);
  });

  it('are dropped by the runner when they hold a value it hides, and kept whole when they do not', async () => {
    const value = `${'plain'}Looking${'Value'}77`;
    const home = temp('home');
    const target = temp('project');
    writeFileSync(join(target, '.env'), `SESSION=${value}\n`);
    const kept = { ...edit, replace: "app.use(helmet());\n\tnext();\n" };
    const base = JSON.parse(reportOf('kerckhoffs', auto([kept]), 'nosniff')) as { findings: { kerckhoffs: unknown }[] };
    const holding = { ...base.findings[0]!, kerckhoffs: { fix: auto([{ ...edit, replace: `x = '${value}'` }]) } };
    const plan: FakeInspectorPlan = { report: { ...base, findings: [base.findings[0]!, holding] }, exit: 1 };
    const { program } = fakeInspector(temp('bin'), plan);
    const r = await inspect({ adapter: KERCKHOFFS, path: program, target, env: { PATH: process.env.PATH }, home, trimatesHome: join(home, '.trimates') }).done;
    expect(r.findings.map((f) => f.ready)).toEqual([[kept], undefined]);
    expect(JSON.stringify(r)).not.toContain(value);
  });

  it('are dropped by the runner with the whole offer they are in, when a word of it holds a value it hides', async () => {
    const value = `${'plain'}Looking${'Value'}77`;
    const home = temp('home');
    const target = temp('project');
    const base = JSON.parse(reportOf('erlang', auto([edit]), 'unbounded-query')) as { findings: object[] };
    const holding = { ...base.findings[0]!, erlang: { fix: auto([{ ...edit, replace: `x = '${value}'` }]) } };
    const { program } = fakeErlang(temp('bin'), { report: { ...base, findings: [base.findings[0]!, holding] }, exit: 1 });
    const r = await inspect({ adapter: ERLANG, path: program, target, env: { PATH: process.env.PATH, SHOP_SECRET: value }, home, trimatesHome: join(home, '.trimates') }).done;
    expect(r.findings.map((f) => [f.offer?.edits, f.ready])).toEqual([[[edit], undefined], [undefined, undefined]]);
    expect(JSON.stringify(r)).not.toContain(value);
  });

  it('do not go on to the screen or a saved conversation with what a tool call tells', async () => {
    const { program } = fakeInspector(temp('bin'), { report: JSON.parse(reportOf('kerckhoffs', auto([edit]), 'nosniff')), exit: 1 });
    const target = temp('project');
    const home = temp('home');
    const ran = await inspect({ adapter: KERCKHOFFS, path: program, target, env: { PATH: process.env.PATH }, home, trimatesHome: join(home, '.trimates') }).done;
    expect(ran.findings[0]!.ready).toEqual([edit]);
    ran.findings.push({ ...ran.findings[0]!, rule: 'unbounded-query', offer: { changes: 'c', why: 'w', may: [], edits: [edit] } });
    const ctx = {
      cwd: target,
      home,
      setCwd: () => {},
      signal: new AbortController().signal,
      env: {},
      inspectors: { root: target, trimatesHome: join(home, '.trimates'), timeoutMs: 1000, found: async () => ({ id: 'kerckhoffs', status: 'found', path: program, version: '1' }), runs: { inspect: () => ({ run: { status: 'done' }, done: Promise.resolve(ran) }) } },
      permit: { rules: { mode: 'ask' }, ask: async () => 'yes', declined: () => {} },
    } as unknown as ToolContext;
    const { outcome } = await runTool({ id: 'c', name: 'run_inspector', input: { inspector: 'kerckhoffs' } }, ctx);
    expect(outcome.findings?.map((f) => f.rule)).toEqual(['nosniff', 'unbounded-query']);
    expect(JSON.stringify(outcome)).not.toMatch(/"(?:ready|offer|edits)"/);
  });
});
