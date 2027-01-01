import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll } from 'vitest';

type Later = { file: string; has: string; report: unknown };
// What a fake inspector does when it runs. report: what it writes to --out, as an object (JSON) or text as
// it is; none writes nothing. lines: what it prints. The rest tries what an inspector must never manage:
// writes, credential reads, the network, a child left behind.
export type FakeInspectorPlan = {
  version?: string | 'hang';
  report?: unknown;
  // Another report, once a file it reads holds this text: an inspector that no longer finds what a fix mended. Of several the last that fits.
  then?: Later | Later[];
  // Another report where it may read this file, its text put for @@ in it.
  ifRead?: { file: string; report: unknown };
  rawReport?: string;
  lines?: string[];
  exit?: number;
  writeTo?: string[];
  readFrom?: string[];
  // Files whose every line it prints, as one that read a value would say it back.
  printFrom?: string[];
  // A port on 127.0.0.1 to connect to, as a scanner that called out would.
  connect?: number;
  hang?: boolean;
  ignoreTerm?: boolean;
  child?: boolean;
  delayMs?: number;
  // Makes the report a link to this path instead of writing one.
  linkReportTo?: string;
  // The program a child is, instead of /bin/sleep: a stand-in for a browser.
  childProgram?: string;
  // --out is a folder that report.json goes in, as Itten's is.
  outFolder?: boolean;
};

export type FakeInspectorCall = { argv: string[]; files?: string[]; cwd: string; env: Record<string, string | undefined>; pid: number; childPid?: number; childError?: string; out?: string; linkError?: string; argv1: string };

function source(plan: FakeInspectorPlan, log: string, interpreter = process.execPath): string {
  return `#!${interpreter}
const fs = require('node:fs');
const plan = ${JSON.stringify(plan)};
const args = process.argv.slice(2);
if (args[0] === '--version') {
  if (plan.version === 'hang') setInterval(() => {}, 1000);
  else console.log(plan.version ?? 'kerckhoffs 0.6.0 0123456789abcdef0123456789abcdef01234567');
  return;
}
if (plan.ignoreTerm) process.on('SIGTERM', () => {});
const out = plan.outFolder ? args[args.indexOf('--out') + 1] + '/report.json' : args[args.indexOf('--out') + 1];
const call = { argv: args, ...(args.includes('--files') ? { files: JSON.parse(fs.readFileSync(args[args.indexOf('--files') + 1], 'utf8')) } : {}), argv1: process.argv[1], cwd: process.cwd(), pid: process.pid, out,
  env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY, TRIMATES_HOME: process.env.TRIMATES_HOME, NO_COLOR: process.env.NO_COLOR, ITTEN_TIMINGS: process.env.ITTEN_TIMINGS, ITTEN_SEND: process.env.ITTEN_SEND, ITTEN_LOCK_DIR: process.env.ITTEN_LOCK_DIR } };
if (plan.child) {
  try {
    const c = require('node:child_process').spawn(plan.childProgram ?? '/bin/sleep', ['60'], { stdio: 'ignore' });
    c.unref();
    call.childPid = c.pid;
  } catch (e) { call.childError = e.code; }
}
if (plan.linkReportTo) { try { fs.symlinkSync(plan.linkReportTo, out); } catch (e) { call.linkError = e.code; } }
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + '\\n');
const said = [...(plan.lines ?? [])];
for (const target of plan.writeTo ?? []) {
  try { fs.writeFileSync(target, 'x'); said.push('write ' + target + ': done'); } catch (e) { said.push('write ' + target + ': ' + e.code); }
}
for (const target of plan.printFrom ?? []) {
  try { said.push(...fs.readFileSync(target, 'utf8').split('\\n').filter(Boolean)); } catch (e) { said.push('print ' + target + ': ' + e.code); }
}
for (const target of plan.readFrom ?? []) {
  try { fs.readFileSync(target); said.push('read ' + target + ': done'); } catch (e) { said.push('read ' + target + ': ' + e.code); }
}
let read;
try { read = plan.ifRead && fs.readFileSync(plan.ifRead.file, 'utf8'); } catch {}
const finish = () => setTimeout(() => {
  const later = out && [plan.then ?? []].flat().findLast((t) => fs.readFileSync(t.file, 'utf8').includes(t.has));
  if (plan.linkReportTo) {}
  else if (out && later) fs.writeFileSync(out, JSON.stringify(later.report, null, 2));
  else if (out && read !== undefined) fs.writeFileSync(out, JSON.stringify(plan.ifRead.report).replaceAll('@@', JSON.stringify(read).slice(1, -1)));
  else if (out && plan.rawReport !== undefined) fs.writeFileSync(out, plan.rawReport);
  else if (out && plan.report !== undefined) fs.writeFileSync(out, JSON.stringify(plan.report, null, 2));
  for (const l of said) process.stdout.write(l + '\\n');
  if (plan.hang) setInterval(() => {}, 1000);
  else process.exitCode = plan.exit ?? 0;
}, plan.delayMs ?? 0);
if (plan.connect) {
  const sock = require('node:net').connect(plan.connect, '127.0.0.1');
  sock.on('connect', () => { said.push('connect: done'); sock.destroy(); finish(); });
  sock.on('error', (e) => { said.push('connect: ' + e.code); finish(); });
} else finish();
`;
}

// Where no bundled inspectors are, so a test finds only the fakes it names, even in a checkout that has run
// npm run bundle.
export const NO_BUNDLE = '/nonexistent/trimates-test/inspectors';

// Where a fake writes down how it was called: a folder of its own, since the fence keeps an inspector from
// writing in its own code's folder. Each goes when the test file ends: a worker thread never sees the
// process exit, so a cleanup waiting for that left one behind per fake on every run.
const logDirs: string[] = [];
afterAll(() => {
  for (const dir of logDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function logFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'trimates-fake-log-'));
  logDirs.push(dir);
  return join(dir, 'calls.jsonl');
}

// A fake kerckhoffs in dir, which the variable in vars has Trimates run instead of its bundled one.
export function fakeInspector(dir: string, plan: FakeInspectorPlan, binary = 'kerckhoffs'): { calls: () => FakeInspectorCall[]; path: string; program: string; vars: Record<string, string> } {
  mkdirSync(dir, { recursive: true });
  const log = logFile();
  const program = join(dir, binary);
  writeFileSync(program, source(plan, log));
  chmodSync(program, 0o755);
  return {
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeInspectorCall) : []),
    // The fake first, then the system's own programs; never the person's PATH, where a real one may be.
    path: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin`,
    program,
    vars: { [`TRIMATES_${binary.toUpperCase()}`]: program },
  };
}

// A fake itten in dir: a script linked onto PATH and not executable, as Itten's inspect.js is, so it runs
// only through the node on PATH, which comes next on it.
// pages, look, held: what the scripts beside it do, which read the whole app, measure it and read its code for a lock; left out, it is a copy that has none.
export function fakeItten(dir: string, plan: FakeInspectorPlan & { pages?: FakeInspectorPlan; look?: FakeInspectorPlan; held?: FakeInspectorPlan }): { calls: () => FakeInspectorCall[]; pagesCalls: () => FakeInspectorCall[]; lookCalls: () => FakeInspectorCall[]; path: string; program: string; script: string; vars: Record<string, string> } {
  mkdirSync(join(dir, 'checkout', 'inspector'), { recursive: true });
  mkdirSync(join(dir, 'bin'), { recursive: true });
  const log = logFile();
  const script = join(dir, 'checkout', 'inspector', 'inspect.js');
  const { pages, look, held, ...one } = plan;
  const pagesLog = logFile();
  const lookLog = logFile();
  writeFileSync(script, source({ version: 'itten 0.5.3 d5679c7d5a55c8d2f7dc464239d55e2591732082', outFolder: true, ...one }, log, '/usr/bin/env node'));
  if (pages) writeFileSync(join(dir, 'checkout', 'inspector', 'pages.js'), source({ outFolder: true, ...pages }, pagesLog, '/usr/bin/env node'));
  if (look) writeFileSync(join(dir, 'checkout', 'inspector', 'look.js'), source({ outFolder: true, ...look }, lookLog, '/usr/bin/env node'));
  if (held) writeFileSync(join(dir, 'checkout', 'inspector', 'held.js'), source({ outFolder: true, ...held }, logFile(), '/usr/bin/env node'));
  chmodSync(script, 0o644);
  writeFileSync(join(dir, 'checkout', 'package.json'), JSON.stringify({ name: 'itten', private: true }));
  const program = join(dir, 'bin', 'itten');
  if (!existsSync(program)) symlinkSync(script, program);
  return {
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeInspectorCall) : []),
    pagesCalls: () => (existsSync(pagesLog) ? readFileSync(pagesLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeInspectorCall) : []),
    lookCalls: () => (existsSync(lookLog) ? readFileSync(lookLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeInspectorCall) : []),
    path: `${join(dir, 'bin')}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    program,
    script,
    vars: { TRIMATES_ITTEN: program },
  };
}

// A fake erlang in dir, laid out as Erlang is: bin/erlang.js, executable, in a checkout whose package.json
// names it with a scope, linked onto PATH as erlang.
export function fakeErlang(dir: string, plan: FakeInspectorPlan): { calls: () => FakeInspectorCall[]; path: string; program: string; checkout: string; vars: Record<string, string> } {
  const checkout = join(dir, 'checkout');
  mkdirSync(join(checkout, 'bin'), { recursive: true });
  mkdirSync(join(dir, 'bin'), { recursive: true });
  const log = logFile();
  const script = join(checkout, 'bin', 'erlang.js');
  writeFileSync(script, source({ version: 'erlang 0.5.0 (commit 66beba7d5e575bd8826f0ce04d5170928f697617): load and resilience checks (not the Erlang runtime)', ...plan }, log));
  chmodSync(script, 0o755);
  writeFileSync(join(checkout, 'package.json'), JSON.stringify({ name: '@atishaypahadiya/erlang', private: true, bin: { erlang: 'bin/erlang.js' } }));
  const program = join(dir, 'bin', 'erlang');
  if (!existsSync(program)) symlinkSync(script, program);
  return {
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeInspectorCall) : []),
    path: `${join(dir, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin`,
    program,
    checkout,
    vars: { TRIMATES_ERLANG: program },
  };
}

// A report/1 as Erlang writes it: each finding at a line of the service's source, with a suggested fix.
export function erlangReport(findings: { check: string; severity: 'error' | 'warning' | 'info'; file: string; line: number; message: string }[], extra: Record<string, unknown> = {}) {
  return {
    schema: 'report/1',
    specialist: 'erlang',
    version: '0.5.0',
    status: 'complete',
    subject: '.',
    started: '2026-12-18T12:00:00Z',
    erlang: { scope: { config: null, exclude: [], notes: [] }, checks: {} },
    findings: findings.map((f) => ({
      schema: 'finding/1',
      specialist: 'erlang',
      check: f.check,
      severity: f.severity,
      fingerprint: `${f.check}|${f.file}`,
      message: f.message,
      measured: [],
      floor: null,
      detection: ['static'],
      rules: ['TMO-01'],
      where: { locations: [{ file: f.file, line: f.line, column: 3, symbol: 'handler' }] },
      erlang: { strength: 'MUST', fix: { kind: 'auto', edits: [{ file: f.file, line: f.line, column: 20, length: 0, replace: ', { signal: AbortSignal.timeout(10_000) }' }], note: '10 s is a starting value.' } },
    })),
    ...extra,
  };
}

// A report/1 as Itten writes it: each finding on the elements of the page, by sel.
export function ittenReport(findings: { check: string; severity: 'error' | 'warning' | 'info'; sel: string; message: string }[], extra: Record<string, unknown> = {}) {
  return {
    schema: 'report/1',
    specialist: 'itten',
    version: '0.5.3',
    status: 'complete',
    subject: 'http://127.0.0.1:4173/',
    started: '2026-12-18T12:00:00Z',
    summary: { error: findings.filter((f) => f.severity === 'error').length, warning: findings.filter((f) => f.severity === 'warning').length, info: findings.filter((f) => f.severity === 'info').length },
    findings: findings.map((f, i) => ({
      schema: 'finding/1',
      specialist: 'itten',
      check: f.check,
      severity: f.severity,
      fingerprint: `${f.check}|${f.sel}`,
      message: f.message,
      measured: [],
      floor: null,
      detection: ['rendered'],
      where: { elements: [{ sel: f.sel, label: f.sel.split(' ').pop(), rect: [0, 0, 100, 20] }] },
      itten: { id: `i${String(i + 1).padStart(3, '0')}`, count: 1, seen: { light: '320' }, first: 'light', title: f.check, rule: 'LAY-03', crops: [] },
    })),
    ...extra,
  };
}

// A report/1 as Kerckhoffs writes it, with findings in finding/1.
// kerckhoffs is the finding's extension: for a secret, { secret: { issuer, kind, test, prefix, length }, basis, variable }.
export function report1(findings: { check: string; severity: 'error' | 'warning' | 'info'; file?: string; line?: number; column?: number; message: string; endpoint?: string; resource?: string; kerckhoffs?: Record<string, unknown> }[], extra: Record<string, unknown> = {}) {
  return {
    schema: 'report/1',
    specialist: 'kerckhoffs',
    version: '0.6.0',
    status: 'complete',
    subject: '.',
    started: '2026-12-18T12:00:00Z',
    findings: findings.map((f) => ({
      schema: 'finding/1',
      specialist: 'kerckhoffs',
      check: f.check,
      severity: f.severity,
      fingerprint: `${f.check}|${f.file ?? f.endpoint ?? f.resource}`,
      message: f.message,
      measured: [],
      floor: null,
      detection: ['static'],
      where: f.file ? { locations: [{ file: f.file, ...(f.line ? { line: f.line } : {}), ...(f.column ? { column: f.column } : {}) }] } : f.endpoint ? { endpoints: [{ method: f.endpoint.split(' ')[0], route: f.endpoint.split(' ')[1] }] } : { resources: [{ kind: 'table', name: f.resource }] },
      ...(f.kerckhoffs ? { kerckhoffs: f.kerckhoffs } : {}),
    })),
    ...extra,
  };
}
