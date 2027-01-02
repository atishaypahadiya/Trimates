import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkLocks } from './check.js';
import { lockText } from './run/lock.js';
import { erlangReport, type FakeInspectorPlan, fakeErlang, fakeInspector, fakeItten, NO_BUNDLE, report1 } from './test/fake-inspectors.js';

const made: string[] = [];
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-check-')));
  made.push(d);
  return d;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const CSP = { by: 'kerckhoffs' as const, check: 'csp-missing', file: 'server.js' };
const SLOW = { by: 'erlang' as const, check: 'no-timeout', file: 'api/pay.js' };
const TRY = { by: 'kerckhoffs' as const, check: 'object-ownership', plan: { id: 'object-ownership-1', parts: [{ kind: 'shows' as const, steps: [{ id: 'page', by: 'nobody' as const, send: 'GET /' }], ask: { step: 'page', status: 500 } }] } };
const BACK = erlangReport([{ check: 'no-timeout', severity: 'warning', file: 'api/pay.js', line: 4, message: 'fetch has no timeout.' }]);

function setup(o: { lock?: string; files?: Record<string, string>; kerckhoffs?: FakeInspectorPlan; erlang?: FakeInspectorPlan; env?: Record<string, string> } = {}) {
  const folder = temp();
  for (const [f, text] of Object.entries({ 'server.js': '', 'api/pay.js': '', 'trimates.lock.json': o.lock ?? lockText(undefined, { read: [CSP, SLOW], tries: [] }), ...o.files })) {
    mkdirSync(dirname(join(folder, f)), { recursive: true });
    writeFileSync(join(folder, f), text);
  }
  const k = fakeInspector(temp(), { report: report1([]), exit: 0, ...o.kerckhoffs });
  const e = fakeErlang(temp(), { report: erlangReport([]), exit: 0, ...o.erlang });
  const run = () => checkLocks({ folder, env: { ...process.env, ...k.vars, ...e.vars, ...o.env }, home: temp(), trimatesHome: temp(), bundled: NO_BUNDLE });
  return { folder, k, e, run };
}
const ITTEN = 'Design (Itten): no locks.';

describe('trimates check', () => {
  it('says in a line for each tool that its locks hold, and exits 0', async () => {
    const { run, k, e } = setup();
    expect(await run()).toEqual({ exit: 0, lines: ['Security (Kerckhoffs): 1 lock holds.', ITTEN, 'Load (Erlang): 1 lock holds.'] });
    expect([k.calls().length, e.calls().length]).toEqual([1, 1]);
  });

  it('exits 1 for a mistake that is back, and says where', async () => {
    const { run } = setup({ erlang: { report: BACK, exit: 1 } });
    expect(await run()).toEqual({ exit: 1, lines: ['Security (Kerckhoffs): 1 lock holds.', ITTEN, 'Load (Erlang): 1 lock is broken.', '  no-timeout is back in api/pay.js, line 4'] });
  });

  describe('on a clone without its old commits', () => {
    const SHALLOW = 'the commits before the oldest in this shallow clone were never fetched, so a key committed in them was not looked for';
    const short = (...list: string[]) => {
      const r = structuredClone(report1([])) as unknown as { kerckhoffs: Record<string, unknown> };
      return { report: { ...r, kerckhoffs: { ...r.kerckhoffs, scope: { partly: list.length, short: list } } }, exit: 3 };
    };
    const lock = (unread?: string[]) => lockText(undefined, { read: [{ ...CSP, ...(unread ? { unread } : {}) }], tries: [] });
    const TOLD = ["the old commits weren't there"];
    it('holds a lock that says so itself, and says it again', async () => {
      const { run } = setup({ lock: lock(TOLD), kerckhoffs: short(SHALLOW) });
      expect(await run()).toEqual({ exit: 0, lines: ['Security (Kerckhoffs): 1 lock holds.', "  not read, as when the lock was written: the old commits weren't there", ITTEN, 'Load (Erlang): no locks.'] });
    });
    it.each([
      ['a lock that says nothing of it', undefined, [SHALLOW]],
      ['a lock where more was left out than it says', TOLD, [SHALLOW, 'this loop was followed for one round only: api/pay.js:3']],
      ['a lock where the reading ran out of time', ['its time was over'], ['its time was over: api/pay.js:3']],
    ])('cannot tell of %s', async (_, told, left) => {
      const { run } = setup({ lock: lock(told), kerckhoffs: short(...left) });
      const r = await run();
      expect(r.exit).toBe(2);
      expect(r.lines[1]).toContain('Trimates read only part of the code');
    });
  });

  it('starts no tool that has no lock, and names the locks only a run can try', async () => {
    const { run, k, e } = setup({ lock: lockText(undefined, { read: [], tries: [TRY] }) });
    expect(await run()).toEqual({ exit: 0, lines: ['Security (Kerckhoffs): no locks.', ITTEN, 'Load (Erlang): no locks.', 'Not tried, since that takes a running copy of the app: object-ownership-1.'] });
    expect([k.calls().length, e.calls().length]).toEqual([0, 0]);
  });

  it.each([
    ['is gone', (f: string) => rmSync(join(f, 'api/pay.js')), 'it is gone or has another name'],
    ['has another name', (f: string) => renameSync(join(f, 'api/pay.js'), join(f, 'api/paid.js')), 'it is gone or has another name'],
    ['is a link', (f: string) => (rmSync(join(f, 'api/pay.js')), symlinkSync('../server.js', join(f, 'api/pay.js'))), 'it is not a plain file'],
    ['lies behind a link', (f: string) => (renameSync(join(f, 'api'), join(f, 'other')), symlinkSync('other', join(f, 'api'))), 'it is not a plain file'],
    ['is excluded by name', (f: string) => writeFileSync(join(f, 'erlang.config.json'), '{"exclude":["api/pay.js"]}'), 'erlang.config.json leaves it out'],
    ['is excluded in a file that starts with a byte order mark', (f: string) => writeFileSync(join(f, 'erlang.config.json'), '\ufeff{"exclude":["api/pay.js"]}'), 'erlang.config.json leaves it out'],
    ['may be excluded by a file that is no JSON', (f: string) => writeFileSync(join(f, 'erlang.config.json'), '{'), 'erlang.config.json could not be read, and it may leave it out'],
    ['may be excluded by a file that cannot be read', (f: string) => mkdirSync(join(f, 'erlang.config.json')), 'erlang.config.json could not be read, and it may leave it out'],
    ['is in an excluded folder', (f: string) => writeFileSync(join(f, 'erlang.config.json'), '{"exclude":["./api/"]}'), 'erlang.config.json leaves it out'],
  ] as [string, (f: string) => void, string][])('could not tell, and exits 2, when the file of a lock %s', async (_what, change, why) => {
    const { run, folder } = setup();
    change(folder);
    expect(await run()).toEqual({ exit: 2, lines: ['Security (Kerckhoffs): 1 lock holds.', ITTEN, 'Load (Erlang): Trimates could not tell of 1.', `  no-timeout in api/pay.js: ${why}`] });
  });

  it.each([
    ['failed', { report: undefined, exit: 70 }],
    ['read only a part', { report: erlangReport([], { status: 'partial', reason: 'a file could not be read' }), exit: 3 }],
  ] as [string, FakeInspectorPlan][])('could not tell when a tool %s', async (_what, erlang) => {
    const r = await setup({ erlang }).run();
    expect(r.exit).toBe(2);
    expect(r.lines).toContain('Load (Erlang): Trimates could not tell of 1.');
    expect(r.lines.at(-1)).toMatch(/^ {2}no-timeout in api\/pay\.js: ./);
  });

  it('sees a mistake that is back in a file whose name the screen would not be shown whole', async () => {
    const file = 'madeupfolder42/pay.js';
    const report = erlangReport([{ check: 'no-timeout', severity: 'warning', file, line: 4, message: 'm' }]);
    const r = await setup({ lock: lockText(undefined, { read: [{ ...SLOW, file }], tries: [] }), files: { [file]: '' }, erlang: { report, exit: 1 }, env: { SHOP_TOKEN: 'madeupfolder42' } }).run();
    expect(r.exit).toBe(1);
    expect(r.lines.join('\n')).not.toContain('madeupfolder42');
  });

  it('exits 1 when one lock is broken and of another it could not tell, and says both', async () => {
    const { run, folder } = setup({ erlang: { report: BACK, exit: 1 } });
    rmSync(join(folder, 'server.js'));
    expect(await run()).toEqual({ exit: 1, lines: ['Security (Kerckhoffs): Trimates could not tell of 1.', '  csp-missing in server.js: it is gone or has another name', ITTEN, 'Load (Erlang): 1 lock is broken.', '  no-timeout is back in api/pay.js, line 4'] });
  });

  it('exits 2 for a lock file that is wrong or not there, and starts nothing', async () => {
    const wrong = setup({ lock: '{"format":"trimates-lock/1"}' });
    expect(await wrong.run()).toEqual({ exit: 2, lines: ['trimates.lock.json is wrong: it may hold format, read and tries, and nothing else. A newer Trimates may have written it: update Trimates and check again. No lock was checked.'] });
    expect(wrong.k.calls()).toEqual([]);
    rmSync(join(wrong.folder, 'trimates.lock.json'));
    expect(await wrong.run()).toEqual({ exit: 2, lines: ['There is no trimates.lock.json in this folder, so nothing was checked.'] });
  });
});

// With Itten's own reader, which opens no page.
describe('trimates check of a design lock', () => {
  const INSPECT = join(import.meta.dirname, '../../packages/itten/inspector/inspect.js');
  const LABEL = { by: 'itten' as const, check: 'label-loose', file: 'login.ejs' };
  const FIELD = { by: 'itten' as const, check: 'field-text-phone', file: 'site.css' };
  const TINT = { by: 'itten' as const, check: 'checkbox-blue', file: 'site.css' };
  const CSS = ':root { --brand: #b4322a; accent-color: var(--brand); }\n.field { font-size: 14px; }\n@media (pointer: coarse) { .field { font-size: 16px; } }\n';
  const PAGE = '<link href="/site.css">\n<label for="email">Email</label>\n<input class="field" id="email">\n<input type="checkbox">\n';
  const NOT = 'Not locked: what only an open page shows, such as text that is too faint. /run looks at that again.';
  const SAFE = ['Security (Kerckhoffs): no locks.'];
  const LAST = ['Load (Erlang): no locks.', NOT];
  const go = async (files: Record<string, string>, o: { git?: boolean; itten?: string } = {}) => {
    const { folder, run } = setup({ lock: lockText(undefined, { read: [LABEL, FIELD, TINT], tries: [] }), files: { 'site.css': CSS, 'login.ejs': PAGE, ...files }, env: { TRIMATES_ITTEN: o.itten ?? INSPECT } });
    if (o.git !== false) execFileSync('git', ['init', '-q', folder]);
    return run();
  };

  it('says that all hold, and what no lock can hold', async () => {
    expect(await go({})).toEqual({ exit: 0, lines: [...SAFE, 'Design (Itten): 3 locks hold.', ...LAST] });
  });
  it('stays silent after good changes to what mended it', async () => {
    expect(await go({ 'site.css': CSS.replace('16px', '18px').replace('pointer: coarse', 'max-width: 700px'), 'login.ejs': PAGE.replace('<label for="email">Email</label>\n<input class="field" id="email">', '<label>Your address <input class="field"></label>') })).toMatchObject({ exit: 0 });
  });
  it('exits 1 for one that is back, and says where', async () => {
    expect(await go({ 'login.ejs': PAGE.replace(' for="email"', '') })).toEqual({ exit: 1, lines: [...SAFE, 'Design (Itten): 2 locks hold, 1 lock is broken.', '  label-loose is back in login.ejs, line 2', ...LAST] });
  });
  it('exits 2 for what it cannot tell, with the place and why', async () => {
    expect(await go({ 'login.ejs': PAGE.replace('class="field"', 'class="<%= cls %>"') })).toEqual({ exit: 2, lines: [...SAFE, 'Design (Itten): 2 locks hold, Trimates could not tell of 1.', '  field-text-phone in site.css: a class, a style or an id is worked out as the app runs, see login.ejs, line 3', ...LAST] });
  });
  it('cannot tell in a folder whose files git does not list, nor with a copy of Itten that has no reader', async () => {
    const off = await go({}, { git: false });
    expect([off.exit, off.lines[2]]).toEqual([2, '  label-loose in login.ejs: git could not list the files of this folder']);
    const old = await go({}, { itten: fakeItten(temp(), {}).program });
    expect([old.exit, old.lines[2]]).toEqual([2, '  label-loose in login.ejs: Trimates cannot read the code for it: that part is missing from this copy']);
  });
  it('reads a source file named after secrets, says nothing out of it, and keeps one shut that is no program', async () => {
    expect(await go({ 'src/secrets.ts': "export const phrase = 'blue-door-7741';\n" })).toEqual({ exit: 0, lines: [...SAFE, 'Design (Itten): 3 locks hold.', ...LAST] });
    const shut = await go({ 'src/secrets.ts': 'PHRASE=blue-door-7741\n' });
    expect([shut.exit, shut.lines[2]]).toEqual([2, '  label-loose in login.ejs: Trimates read only part of the code: src/secrets.ts could not be read']);
    expect(JSON.stringify(shut)).not.toContain('blue-door');
  });
  it('is not misled by a file that git lists and that is gone', async () => {
    const { folder, run } = setup({ lock: lockText(undefined, { read: [LABEL], tries: [] }), files: { 'login.ejs': PAGE, 'old.ejs': '<p>' }, env: { TRIMATES_ITTEN: INSPECT } });
    execFileSync('git', ['init', '-q', folder]);
    execFileSync('git', ['-C', folder, 'add', '-A']);
    rmSync(join(folder, 'old.ejs'));
    expect((await run()).exit).toBe(0);
  });
});

describe('trimates check that is stopped', () => {
  it.each([['once', 0], ['twice, as fast as a wrapper passes it on', 2]])('leaves no report and no inspector behind, stopped %s', async (_, more) => {
    const { folder, e, k } = setup({ erlang: { hang: true, ignoreTerm: true } });
    const tmp = temp();
    const child = spawn(process.execPath, [join(import.meta.dirname, '../dist/cli.js'), 'check'], { cwd: folder, env: { ...process.env, ...k.vars, ...e.vars, TMPDIR: tmp, HOME: temp(), TRIMATES_HOME: temp() }, stdio: 'ignore' });
    const ended = new Promise((done) => child.once('exit', done));
    const reports = () => readdirSync(tmp).filter((n) => n.startsWith('trimates-report-'));
    while (child.exitCode === null && !reports().some((n) => existsSync(join(tmp, n, 'report.json')) && e.calls().length)) await new Promise((done) => setTimeout(done, 20));
    child.kill('SIGINT');
    for (let n = 0; n < more; n++) { await new Promise((done) => setTimeout(done, 3)); child.kill('SIGINT'); }
    expect(await ended).toBe(130);
    expect(reports()).toEqual([]);
    const { pid } = e.calls()[0]!;
    await expect.poll(() => { try { process.kill(pid, 0); return true; } catch { return false; } }).toBe(false);
  });
});
