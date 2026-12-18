import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// What a fake inspector does when it runs. report: what it writes to --out, as an object (JSON) or text as
// it is; none writes nothing. lines: what it prints. The rest tries what an inspector must never manage:
// writes, credential reads, the network, a child left behind.
export type FakeInspectorPlan = {
  version?: string | 'hang';
  report?: unknown;
  rawReport?: string;
  lines?: string[];
  exit?: number;
  writeTo?: string[];
  readFrom?: string[];
  // A port on 127.0.0.1 to connect to, as a scanner that called out would.
  connect?: number;
  hang?: boolean;
  ignoreTerm?: boolean;
  child?: boolean;
  delayMs?: number;
  // Makes the report a link to this path instead of writing one.
  linkReportTo?: string;
};

export type FakeInspectorCall = { argv: string[]; cwd: string; env: Record<string, string | undefined>; pid: number; childPid?: number; childError?: string; out?: string; linkError?: string };

function source(plan: FakeInspectorPlan, log: string): string {
  return `#!${process.execPath}
const fs = require('node:fs');
const plan = ${JSON.stringify(plan)};
const args = process.argv.slice(2);
if (args[0] === '--version') {
  if (plan.version === 'hang') setInterval(() => {}, 1000);
  else console.log(plan.version ?? 'kerckhoffs 0.6.0 0123456789abcdef0123456789abcdef01234567');
  return;
}
if (plan.ignoreTerm) process.on('SIGTERM', () => {});
const out = args[args.indexOf('--out') + 1];
const call = { argv: args, cwd: process.cwd(), pid: process.pid, out,
  env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY, TRIMATES_HOME: process.env.TRIMATES_HOME, NO_COLOR: process.env.NO_COLOR } };
if (plan.child) {
  try {
    const c = require('node:child_process').spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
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
for (const target of plan.readFrom ?? []) {
  try { fs.readFileSync(target); said.push('read ' + target + ': done'); } catch (e) { said.push('read ' + target + ': ' + e.code); }
}
const finish = () => setTimeout(() => {
  if (plan.linkReportTo) {}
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

// A fake kerckhoffs in dir, which goes first on the PATH a test gives Trimates.
export function fakeInspector(dir: string, plan: FakeInspectorPlan, binary = 'kerckhoffs'): { calls: () => FakeInspectorCall[]; path: string; program: string } {
  mkdirSync(dir, { recursive: true });
  const log = join(dir, 'calls.jsonl');
  const program = join(dir, binary);
  writeFileSync(program, source(plan, log));
  chmodSync(program, 0o755);
  return {
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeInspectorCall) : []),
    // The fake first, then the system's own programs; never the person's PATH, where a real one may be.
    path: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin`,
    program,
  };
}

// A report/1 as Kerckhoffs writes it, with findings in finding/1.
export function report1(findings: { check: string; severity: 'error' | 'warning' | 'info'; file?: string; line?: number; message: string; endpoint?: string; resource?: string }[], extra: Record<string, unknown> = {}) {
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
      where: f.file ? { locations: [{ file: f.file, ...(f.line ? { line: f.line } : {}) }] } : f.endpoint ? { endpoints: [{ method: f.endpoint.split(' ')[0], route: f.endpoint.split(' ')[1] }] } : { resources: [{ kind: 'table', name: f.resource }] },
    })),
    ...extra,
  };
}
