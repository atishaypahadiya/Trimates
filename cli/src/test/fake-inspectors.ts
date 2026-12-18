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
  // A host to look up, as a scanner that called out would.
  lookup?: string;
  hang?: boolean;
  ignoreTerm?: boolean;
  child?: boolean;
  delayMs?: number;
};

export type FakeInspectorCall = { argv: string[]; cwd: string; env: Record<string, string | undefined>; pid: number; childPid?: number; out?: string };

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
  const c = require('node:child_process').spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
  c.unref();
  call.childPid = c.pid;
}
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + '\\n');
const said = [...(plan.lines ?? [])];
for (const target of plan.writeTo ?? []) {
  try { fs.writeFileSync(target, 'x'); said.push('write ' + target + ': done'); } catch (e) { said.push('write ' + target + ': ' + e.code); }
}
for (const target of plan.readFrom ?? []) {
  try { fs.readFileSync(target); said.push('read ' + target + ': done'); } catch (e) { said.push('read ' + target + ': ' + e.code); }
}
const finish = () => setTimeout(() => {
  if (out && plan.rawReport !== undefined) fs.writeFileSync(out, plan.rawReport);
  else if (out && plan.report !== undefined) fs.writeFileSync(out, JSON.stringify(plan.report, null, 2));
  for (const l of said) process.stdout.write(l + '\\n');
  if (plan.hang) setInterval(() => {}, 1000);
  else process.exitCode = plan.exit ?? 0;
}, plan.delayMs ?? 0);
if (plan.lookup) require('node:dns').lookup(plan.lookup, (e) => { said.push('lookup ' + plan.lookup + ': ' + (e ? e.code : 'done')); finish(); });
else finish();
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
