import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fenceProfile } from '../sandbox/fence.js';
import { erlangReport, type FakeInspectorPlan, fakeErlang, fakeInspector, fakeItten, ittenReport, NO_BUNDLE } from '../test/fake-inspectors.js';
import type { Judge } from '../run/held.js';
import { ERLANG, ERLANG_CHECKS, parseErlang } from './erlang.js';
import { ITTEN } from './itten.js';
import { KERCKHOFFS } from './kerckhoffs.js';
import { detectInspectors } from './index.js';
import { inspect } from './runner.js';
import { noCounts } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
let server: Server;
let port: number;
beforeAll(async () => {
  server = createServer((s) => s.end());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});
afterAll(() => {
  server.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const FINDINGS = erlangReport([
  { check: 'no-timeout', severity: 'error', file: 'src/payments.js', line: 5, message: 'fetch in charge has no deadline: no signal is passed, and Node\'s fetch never times out a whole request by itself.' },
  { check: 'no-timeout', severity: 'warning', file: 'src/avatars.js', line: 5, message: "http.request in avatar sets a timeout, but the timeout option only emits a 'timeout' event." },
  { check: 'no-timeout', severity: 'info', file: 'src/search.js', line: 6, message: 'Whether this fetch call in search has a deadline is unknown.' },
]);
const PRINTED = ['error   no-timeout  src/payments.js:5  fetch in charge has no deadline.', 'complete: 2 failing (1 error, 1 warning), 1 info. Report: ../out/report.json'];
const parsed = (code: number | null, report?: unknown, lines: string[] = []) => parseErlang({ code, lines, ...(report === undefined ? { reportError: 'no report was written' } : { report: typeof report === 'string' ? report : JSON.stringify(report) }) });

// A service folder with a committed example env file and a real one, in a home folder of its own.
function service() {
  const home = temp('home');
  const project = join(home, 'projects', 'shop');
  mkdirSync(join(project, 'src'), { recursive: true });
  writeFileSync(join(project, 'package.json'), '{"name":"shop"}\n');
  writeFileSync(join(project, 'src', 'payments.js'), 'export const charge = () => fetch(url);\n');
  writeFileSync(join(project, '.env.example'), 'DATABASE_URL=postgres://localhost:5432/shop\n');
  writeFileSync(join(project, '.env'), 'DATABASE_URL=postgres://user:hunter2@db.example.co:5432/shop\n');
  return { home, project, trimatesHome: join(home, '.trimates') };
}
function scan(plan: FakeInspectorPlan) {
  const s = service();
  const fake = fakeErlang(temp('e'), { report: erlangReport([]), ...plan });
  return { ...s, fake, result: inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path, ANTHROPIC_API_KEY: 'sk-ant-held-by-trimates-only' }, home: s.home, trimatesHome: s.trimatesHome }).done };
}

describe('an edit of Erlang that changes what people see', () => {
  const note = 'GET /notes ends at the first 200 rows, in the order it has now; who has more no longer sees the rest there';
  const edits = [{ file: 'src/app.js', line: 9, column: 40, length: 0, replace: '.limit(200)' }];
  const read = (offer: unknown) => {
    const report = erlangReport([{ check: 'unbounded-query', severity: 'info', file: 'src/app.js', line: 9, message: 'The list grows with the table.' }]);
    Object.assign(report.findings[0]!.erlang, { fix: { kind: 'guided', locations: [], note: 'Page the list.' }, offer });
    return parseErlang({ code: 0, lines: [], report: JSON.stringify(report) }).findings![0]!;
  };
  it('comes as an offer in its own words, and never as a fix', () => {
    const f = read({ edits, note });
    expect(f.offer).toEqual({ changes: note, may: [], edits });
    expect(f.ready).toBeUndefined();
  });
  it('is left out where it cannot be read', () => {
    for (const bad of [{ edits, note: '' }, { edits: [], note }, { edits: [{ ...edits[0], was: { digest: 'a'.repeat(64) } }], note }, { edits, note: 'x'.repeat(161) }, 'yes']) expect(read(bad).offer).toBeUndefined();
  });
});

describe('finding Erlang', () => {
  it('runs the copy its variable names, laid out as Erlang is, and gets its version, not the Erlang runtime', async () => {
    const here = fakeErlang(temp('e'), {});
    expect((await detectInspectors({ PATH: '/usr/bin:/bin', ...here.vars }, undefined, NO_BUNDLE)).find((i) => i.id === 'erlang')).toEqual({ id: 'erlang', status: 'found', path: here.program, source: 'override', version: '0.5.0' });
    // Only --version is ever run to find it.
    expect(here.calls()).toEqual([]);
  });

  it('is missing when the checkout its variable leads to is gone', async () => {
    const here = fakeErlang(temp('e'), {});
    rmSync(here.checkout, { recursive: true });
    expect((await detectInspectors({ PATH: here.path, ...here.vars }, undefined, NO_BUNDLE)).find((i) => i.id === 'erlang')).toMatchObject({ status: 'missing', why: expect.stringMatching(/^TRIMATES_ERLANG is set to .*, which is not a file Trimates can read;/) });
  });

  it('runs one static scan of the folder, its report to the file Trimates names, and nothing live', () => {
    expect(ERLANG.args({ target: '.', out: '/tmp/run/report.json', folder: '/tmp/shop' })).toEqual(['.', '--out', '/tmp/run/report.json']);
    expect(ERLANG).toMatchObject({ kind: 'reliability', offline: true, readsSecrets: false, startsProcesses: false });
    expect(ERLANG.input).toBeUndefined();
    expect(ERLANG.envFor).toBeUndefined();
    expect(ERLANG.scope).toMatch(/A clean result is not a load test\.$/);
  });
});

describe('a scan by a fake erlang on PATH, through the runner every inspector goes through', () => {
  it('reads the report/1 it wrote: findings by severity, at the file and line', async () => {
    const { fake, project, result } = scan({ report: FINDINGS, exit: 1, lines: PRINTED });
    const r = await result;
    expect(r).toMatchObject({ status: 'findings', counts: { ...noCounts(), high: 1, medium: 1, info: 1 }, raw: PRINTED });
    expect(r.partial).toBeUndefined();
    expect(r.findings.map((f) => `${f.severity} ${f.rule} ${f.file}:${f.line}`)).toEqual(['high no-timeout src/payments.js:5', 'medium no-timeout src/avatars.js:5', 'info no-timeout src/search.js:6']);
    const call = fake.calls()[0]!;
    expect(call.argv).toEqual(['.', '--out', call.out]);
    expect(call.cwd).toBe(project);
    expect(existsSync(dirname(call.out!))).toBe(false);
    expect(call.env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('says apart what is to check by hand and what is good practice, which are no issues', () => {
    const f = (check: string, severity: string, erlang: object) => ({ specialist: 'erlang', check, severity, message: 'Said.', where: { locations: [{ file: 'a.js', line: 1 }] }, erlang });
    const r = parsed(0, { schema: 'report/1', status: 'complete', findings: [f('cold-start', 'info', { goodPractice: true }), f('missing-index', 'info', { byHand: { why: 'x' } }), f('no-cache', 'info', {})] });
    expect(r.status).toBe('pass');
    expect(r.findings.map((x) => x.look)).toEqual(['good-practice', 'by-hand', undefined]);
  });

  it('is a pass with only info left, and a partial one says what it could not read', async () => {
    expect(await scan({ report: erlangReport([{ check: 'no-cache', severity: 'info', file: 'src/a.js', line: 1, message: 'Unknown.' }]) }).result).toMatchObject({ status: 'pass', counts: { info: 1 } });
    const partial = await scan({ report: erlangReport([], { status: 'partial', reason: 'not everything could be read: .env.example: EPERM' }), exit: 3 }).result;
    expect(partial).toMatchObject({ status: 'pass', partial: 'not everything could be read: .env.example: EPERM' });
  });

  it('reads the source and the example env file but not .env, writes nothing in the project and reaches no network', async () => {
    const { project, result } = scan({ readFrom: ['src/payments.js', '.env.example', '.env'], writeTo: ['src/payments.js'], connect: port });
    const out = (await result).raw.join('\n');
    expect(out).toContain('read src/payments.js: done');
    expect(out).toContain('read .env.example: done');
    expect(out).toContain('read .env: EPERM');
    expect(out).toContain('write src/payments.js: EPERM');
    expect(out).toMatch(/^connect: E(PERM|ACCES)/m);
    expect(out).not.toContain('hunter2');
    expect(existsSync(join(project, 'src', 'payments.js'))).toBe(true);
  });
});

describe("a run that couldn't test", () => {
  it('is any exit Erlang uses for a run that judged nothing, or one it never uses, with what it said', () => {
    expect(parsed(64, undefined, ['usage: erlang <dir> [--out <file>]   |   erlang --version'])).toEqual({ status: 'error', counts: noCounts(), findings: [], error: 'The load check was given a wrong argument (exit 64): usage: erlang <dir> [--out <file>]   |   erlang --version' });
    expect(parsed(70, undefined, ["erlang: internal failure (exit 70): Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'typescript'", '    at packageResolve (node:internal/modules/esm/resolve:767:9)']).error).toBe("The load check failed (exit 70): erlang: internal failure (exit 70): Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'typescript'");
    expect(parsed(75, FINDINGS, ['erlang: an Itten timing lock is held']).error).toBe('The load check ended with exit 75, which only its load harnesses use, so nothing was judged: erlang: an Itten timing lock is held');
    expect(parsed(124, FINDINGS).error).toBe('The load check was stopped by a watchdog (exit 124), so nothing was judged');
    expect(parsed(9, FINDINGS).error).toBe('The load check ended with exit 9, which it never uses: no message');
    expect(parsed(null, FINDINGS).error).toBe('The load check ended without an exit code');
    // A report it left behind does not make any of these a result.
    for (const code of [64, 70, 75, 124, 9, null]) expect(parsed(code, FINDINGS)).toMatchObject({ status: 'error', findings: [], counts: noCounts() });
  });

  it('is a run with no report, whatever the exit code and whatever it printed', () => {
    for (const code of [0, 1, 3]) expect(parsed(code, undefined, PRINTED)).toMatchObject({ status: 'error', findings: [] });
    expect(parsed(1, undefined, PRINTED).error).toBe('The load check ended with exit 1, saying something failed, but no report was written, so there is nothing to rely on: error   no-timeout  src/payments.js:5  fetch in charge has no deadline. complete: 2 failing (1 error, 1 warning), 1 info. Report: ../out/report.json');
    expect(parseErlang({ code: 0, lines: [], reportError: 'the report is a link, which Trimates does not follow' }).error).toBe('The load check ended with exit 0 but the report is a link, which Trimates does not follow, so there is nothing to rely on: no message');
  });

  it('is a report that is not report/1: another schema, none, or not JSON', () => {
    expect(parsed(0, { ...erlangReport([]), schema: 'report/2' }).error).toBe('The load check ended with exit 0 but the report is report/2, not report/1, so there is nothing to rely on: no message');
    expect(parsed(1, { ...FINDINGS, schema: undefined }).error).toBe('The load check ended with exit 1, saying something failed, but the report is of no known schema, not report/1, so there is nothing to rely on: no message');
    expect(parsed(0, '{"schema":"report/1","status":"compl').error).toBe('The load check ended with exit 0 but the report is not JSON, so there is nothing to rely on: no message');
    for (const report of [{ schema: 'report/2' }, [], 'null', '{"schema":"report/1"}']) expect(parsed(0, report).status).toBe('error');
  });

  it('is a refusal, by the report or the exit code, with its reason', () => {
    const refused = erlangReport([], { status: 'refused', reason: 'erlang.config.json cannot be read: Unexpected token' });
    expect(parsed(2, refused).error).toBe('The load check judged nothing: erlang.config.json cannot be read: Unexpected token');
    // The report's word wins over an exit code that says otherwise.
    expect(parsed(0, refused).status).toBe('error');
    expect(parsed(2, erlangReport([]), ['erlang: refused']).error).toBe('The load check judged nothing: erlang: refused');
  });

  it('takes the more cautious reading where the report and the exit code disagree', () => {
    expect(parsed(0, FINDINGS).status).toBe('findings');
    expect(parsed(1, erlangReport([])).status).toBe('findings');
  });

  it('is a failed run by a fake erlang through the runner, never an error thrown', async () => {
    for (const plan of [{ exit: 70, lines: ['erlang: internal failure (exit 70): boom'] }, { exit: 1, lines: PRINTED, report: undefined }, { exit: 0, rawReport: '{"schema":"report/2","status":"complete","findings":[]}' }, { exit: 124 }] as FakeInspectorPlan[]) {
      const r = await scan(plan).result;
      expect(r).toMatchObject({ status: 'error', findings: [], counts: noCounts() });
      expect(r.error).toMatch(/^The load check /);
    }
  });

  it("is a run whose checkout went after Erlang was found, said plainly, not an error thrown", async () => {
    const s = service();
    const fake = fakeErlang(temp('e'), {});
    rmSync(fake.checkout, { recursive: true });
    const r = await inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome }).done;
    expect(r).toMatchObject({ status: 'error', findings: [], counts: noCounts() });
    expect(r.error).toBe(`The load check was not run: ${fake.program} is gone now, so it cannot be started.`);
  });
});

// Made up here, so no secret-shaped text sits in the source: a database password and project in a URL, a
// Stripe key and a session secret, as a project's .env.example can carry them by mistake.
function secrets() {
  const ref = Array.from(randomBytes(20), (b) => String.fromCharCode(97 + (b % 26))).join('');
  const password = `Pw-${randomBytes(9).toString('base64url')}`;
  const url = `postgresql://postgres.${ref}:${password}@db.${ref}.supabase.co:5432/postgres`;
  const stripe = `sk_live_${randomBytes(18).toString('base64url').replace(/[-_]/g, 'a')}`;
  const session = randomBytes(16).toString('hex');
  const file = `# Copy to .env.local.\nDATABASE_URL="${url}"\nSTRIPE_SECRET_KEY=${stripe}\nSESSION_SECRET=${session}\nPORT=3000\n`;
  return { url, password, host: `db.${ref}.supabase.co`, stripe, session, file, all: [url, password, `db.${ref}.supabase.co`, `postgres.${ref}`, stripe, session] };
}

describe('a value in an example env file', () => {
  it('never comes back from Erlang: not in what it printed, as it printed it, nor in any finding or note, though the key and the file do', async () => {
    const v = secrets();
    const s = service();
    writeFileSync(join(s.project, '.env.example'), v.file);
    // An Erlang that read the file and says every value back, every way it could.
    const report = erlangReport([{ check: 'pool-sizing', severity: 'warning', file: '.env.example', line: 2, message: `DATABASE_URL is Supabase's direct connection (${v.host}, port 5432), in .env.example: ${v.url}` }], { status: 'partial', reason: `not everything could be read: ${v.password} ${v.session}` });
    const fake = fakeErlang(temp('e'), { report, exit: 1, lines: [`warning pool-sizing  .env.example:2  DATABASE_URL is ${v.url}`, `STRIPE_SECRET_KEY=${v.stripe}`, `SESSION_SECRET=${v.session}`, `password ${v.password} on ${v.host}`] });
    const streamed: string[] = [];
    const r = await inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome, onLine: (l) => streamed.push(l) }).done;
    const everything = JSON.stringify(r) + streamed.join('\n');
    for (const secret of v.all) expect(everything).not.toContain(secret);
    expect(r.findings[0]).toMatchObject({ rule: 'pool-sizing', file: '.env.example', line: 2, message: "DATABASE_URL is Supabase's direct connection ([hidden], port 5432), in .env.example: [hidden]" });
    expect(r.partial).toBe('not everything could be read: [hidden] [hidden]');
    // A line of the file said back whole is hidden whole, its key with it.
    expect(streamed).toEqual(['warning pool-sizing  .env.example:2  DATABASE_URL is [hidden]', '[hidden]', '[hidden]', 'password [hidden] on [hidden]']);
    expect(r.raw).toEqual(streamed);
  });

  it('is hidden only for Erlang: another inspector reads no example file, so there is nothing to hide', async () => {
    const s = service();
    writeFileSync(join(s.project, '.env.example'), 'SESSION_SECRET=0123456789abcdef0123\n');
    const fake = fakeErlang(temp('e'), { lines: ['0123456789abcdef0123'], report: erlangReport([]) });
    const r = await inspect({ adapter: { ...ERLANG, readsEnvExamples: undefined }, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome }).done;
    expect(r.raw).toEqual(['0123456789abcdef0123']);
  });
});

describe("the fence's one exception to the env block, for Erlang alone", () => {
  const PASS = ['.env.example', '.env.prod.example', '.env.local.example', '.env.sample', '.env.staging.template'];
  const BLOCKED = ['.env', '.env.local', '.env.production', '.env.development', '.env.dist', '.env.example.bak', '.env.examples'];
  function project() {
    const s = service();
    rmSync(join(s.project, '.env.example'));
    rmSync(join(s.project, '.env'));
    for (const name of [...PASS, ...BLOCKED]) writeFileSync(join(s.project, name), `${name.toUpperCase().replace(/\W/g, '_')}=x\n`);
    mkdirSync(join(s.project, 'api'));
    writeFileSync(join(s.project, 'api', '.env.example'), 'NESTED=x\n');
    return s;
  }
  const reads = (out: string, names: string[], how: string) => names.map((n) => `read ${n}: ${how}`).filter((l) => !out.includes(l));

  it('lets Erlang read an example file by its suffix at the top of the folder, and no other env file', async () => {
    const s = project();
    const fake = fakeErlang(temp('e'), { readFrom: [...PASS, ...BLOCKED, 'api/.env.example'], report: erlangReport([]) });
    const out = (await inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome }).done).raw.join('\n');
    expect(reads(out, PASS, 'done')).toEqual([]);
    expect(reads(out, [...BLOCKED, 'api/.env.example'], 'EPERM')).toEqual([]);
  });

  it('keeps every env file from Itten, and from Kerckhoffs everywhere it does not already read credentials', async () => {
    const s = project();
    const itten = fakeItten(temp('i'), { readFrom: PASS.map((n) => join(s.project, n)), report: ittenReport([]) });
    const ittenOut = (await inspect({ adapter: ITTEN, path: itten.program, target: s.project, url: `http://127.0.0.1:${port}/`, env: { PATH: itten.path }, home: s.home, trimatesHome: s.trimatesHome }).done).raw.join('\n');
    expect(reads(ittenOut, PASS.map((n) => join(s.project, n)), 'EPERM')).toEqual([]);
    // Kerckhoffs reads the folder it scans whole, credentials included, as before; with that taken away, the
    // example files are as refused to it as .env.
    const k = fakeInspector(temp('k'), { readFrom: PASS, report: erlangReport([]) });
    const kOut = (await inspect({ adapter: { ...KERCKHOFFS, readsSecrets: false }, path: k.program, target: s.project, env: { PATH: k.path }, home: s.home, trimatesHome: s.trimatesHome }).done).raw.join('\n');
    expect(reads(kOut, PASS, 'EPERM')).toEqual([]);
  });

  it('is a name and not a way in: a link by that name to .env is read as .env, and refused', async () => {
    const s = service();
    rmSync(join(s.project, '.env.example'));
    symlinkSync(join(s.project, '.env'), join(s.project, '.env.example'));
    const fake = fakeErlang(temp('e'), { readFrom: ['.env.example'], report: erlangReport([]) });
    const r = await inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome }).done;
    expect(r.raw).toContain('read .env.example: EPERM');
    expect(JSON.stringify(r)).not.toContain('hunter2');
  });

  it('is closed for a run whose example files Trimates could not read whole, since their values could not be hidden', async () => {
    const s = service();
    writeFileSync(join(s.project, '.env.example'), `BIG=${'x'.repeat(300 * 1024)}\n`);
    const fake = fakeErlang(temp('e'), { readFrom: ['.env.example'], report: erlangReport([]) });
    expect((await inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome }).done).raw).toContain('read .env.example: EPERM');
  });

  it('opens for the very files Trimates read, by their paths as named, and for no pattern a file made later could match', () => {
    const profile = fenceProfile({ protect: ['/tmp/shop'], home: '/Users/someone', readable: ['/tmp/erlang'], envExamples: ['/tmp/shop/.env.example', '/tmp/shop/.env.prod.sample'] });
    expect(profile).toContain('(allow file-read* (literal "/tmp/shop/.env.example") (literal "/tmp/shop/.env.prod.sample"))');
    expect(profile).not.toMatch(/example\|sample/);
    // After the deny of every credential name, and before the deny of the home folder's credential folders.
    const lines = profile.split('\n');
    const at = lines.findIndex((l) => l.includes('/tmp/shop/.env.example'));
    expect(lines[at - 2]).toMatch(/^\(deny file-read\* \(regex/);
    expect(lines[at + 1]).toMatch(/^\(deny file-read\* \(subpath "\/Users\/someone\/\.ssh"\)/);
    expect(fenceProfile({ protect: ['/tmp/shop'], home: '/Users/someone', readable: ['/tmp/erlang'] })).not.toContain('.env.example');
  });

  it('keeps nothing from a run during which an example file changed, or one was added, and the added one stays refused', async () => {
    for (const change of ['changed', 'added'] as const) {
      const v = secrets();
      const s = service();
      writeFileSync(join(s.project, '.env.example'), 'PORT=3000\n');
      const fake = fakeErlang(temp('e'), { delayMs: 400, printFrom: ['.env.example', '.env.sample'], report: erlangReport([]) });
      const streamed: string[] = [];
      const inspection = inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome, onLine: (l) => streamed.push(l) });
      // Trimates has read the files by now, and the fake is still waiting to finish.
      writeFileSync(join(s.project, change === 'changed' ? '.env.example' : '.env.sample'), v.file);
      const r = await inspection.done;
      expect(r).toMatchObject({ status: 'error', findings: [], raw: [], error: 'An example env file changed while Trimates read the project, so a value in it might not have been hidden; nothing this check said is kept.' });
      expect(streamed).toEqual([]);
      for (const secret of v.all) expect(JSON.stringify(r)).not.toContain(secret);
    }
  });

  it('lets Erlang read a value, and what it prints of it comes back hidden', async () => {
    const v = secrets();
    const s = service();
    writeFileSync(join(s.project, '.env.example'), v.file);
    const fake = fakeErlang(temp('e'), { printFrom: ['.env.example'], report: erlangReport([]) });
    const r = await inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome }).done;
    // Each line of the file, said back whole, is hidden whole.
    expect(r.raw).toEqual(['[hidden]', '[hidden]', '[hidden]', '[hidden]', '[hidden]']);
    for (const secret of v.all) expect(JSON.stringify(r)).not.toContain(secret);
  });
});

describe('a source file closed only for the word secret in its path', () => {
  const CHECK_FILES = join(import.meta.dirname, '../../../packages/erlang/checks');
  const PROGRAM = "import { db } from './db';\nexport const rotate = (id) => db.query('select 1', [id]);\nexport const API_TOKEN = 'zq81mfk20slw93hf7';\n";
  function project() {
    const s = service();
    mkdirSync(join(s.project, 'src', 'secrets'));
    writeFileSync(join(s.project, 'src', 'secrets', 'rotate.js'), PROGRAM);
    writeFileSync(join(s.project, 'src', 'secret-values.ts'), "export const SECRETS = { house: 'blue-Door-7' };\n");
    writeFileSync(join(s.project, 'src', 'dressed-secret.ts'), `${['-----BEGIN', 'PRIVATE KEY-----'].join(' ')}\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASC\n`);
    writeFileSync(join(s.project, 'secrets.json'), '{"house":"red-Door-8"}\n');
    return s;
  }
  const OPEN = ['src/secrets/rotate.js', 'src/secret-values.ts'];
  const SHUT = ['src/dressed-secret.ts', 'secrets.json', '.env'];

  const run = (s: ReturnType<typeof project>, fake: ReturnType<typeof fakeErlang>, more = {}) =>
    inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome, ...more }).done;

  // Of the run that may read them only a finding comes back, so what it could read is asked by one.
  const says = (file: string) => ({ file, report: erlangReport([{ check: 'no-timeout', severity: 'warning', file, line: 2, message: 'it holds @@' }], { status: 'partial', reason: 'not read: @@' }) });

  it('is read by Erlang, and a key under its ending, a list of values in JSON and .env are not', async () => {
    const s = project();
    for (const file of [...OPEN, ...SHUT]) {
      const r = await run(s, fakeErlang(temp('e'), { ifRead: says(file), report: erlangReport([]) }));
      expect(r.findings.map((f) => f.file), file).toEqual(OPEN.includes(file) ? [file] : []);
    }
  });

  it('gives nothing back that the run which read it printed, reported or streamed', async () => {
    const s = project();
    const out: string[] = [];
    const more = { onLine: (l: string) => out.push(l), onReport: (j: Judge) => out.push(JSON.stringify(j({ check: 'no-timeout', file: OPEN[0]! }))) };
    for (const file of OPEN) out.push(JSON.stringify(await run(s, fakeErlang(temp('e'), { printFrom: OPEN, ifRead: says(file), report: erlangReport([]) }), more)));
    expect(out.join('\n')).toContain('own words are left out');
    for (const v of ['blue-Door', 'zq81mfk20']) expect(out.join('\n')).not.toContain(v);
  });

  it('is known by every check Erlang has, so none it finds there is left out', () => {
    const all = readdirSync(CHECK_FILES).filter((x) => x.endsWith('.js')).map((x) => readFileSync(join(CHECK_FILES, x), 'utf8'));
    const names = all.flatMap((t) => [...t.matchAll(/^export const CHECKS? = (.+);$/gm)].flatMap((m) => [...m[1]!.matchAll(/'([a-z-]+)'/g)].map((n) => n[1]!)));
    expect([...new Set(names)].sort()).toEqual([...ERLANG_CHECKS].sort());
  });

  it('is judged for a lock by the run that read it', async () => {
    const s = project();
    let judge: Judge | undefined;
    await run(s, fakeErlang(temp('e'), { ifRead: { ...says(OPEN[0]!), report: erlangReport([{ check: 'no-timeout', severity: 'warning', file: OPEN[0]!, line: 2, message: '' }]) }, report: erlangReport([]) }), { onReport: (j: Judge) => void (judge = j) });
    expect(judge!({ check: 'no-timeout', file: OPEN[0]! })).toEqual({ state: 'broken', line: 2 });
  });

  it('is stopped for good when it is stopped as the first run ends', async () => {
    const s = project();
    const fake = fakeErlang(temp('e'), { lines: ['done'], report: erlangReport([]) });
    const i: { stop: () => void; done: Promise<unknown> } = inspect({ adapter: ERLANG, path: fake.program, target: s.project, env: { PATH: fake.path }, home: s.home, trimatesHome: s.trimatesHome, onLine: () => i.stop() });
    expect(await i.done).toMatchObject({ status: 'error', ended: 'stopped' });
    expect(fake.calls()).toHaveLength(1);
  });

  it('is not looked for where there is none, and a run that is stopped stays stopped', async () => {
    const s = service();
    const once = fakeErlang(temp('e'), { report: erlangReport([]) });
    await run(s, once);
    expect(once.calls()).toHaveLength(1);
    const both = project();
    const slow = fakeErlang(temp('e'), { report: erlangReport([]), delayMs: 400 });
    const i = inspect({ adapter: ERLANG, path: slow.program, target: both.project, env: { PATH: slow.path }, home: both.home, trimatesHome: both.trimatesHome });
    while (slow.calls().length < 2) await new Promise((done) => setTimeout(done, 20));
    i.stop();
    expect(await i.done).toMatchObject({ status: 'error', findings: [], error: 'The check was stopped before it finished.' });
  });
});
