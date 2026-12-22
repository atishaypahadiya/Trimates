import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentId } from '../agents/agents.js';

// What a fake coding agent does. version: its --version answer, or hang to never answer. lines: what it
// prints, escapes and all. tryWrite: tries to create a file and change one in its folder, and says how each went.
// hang: keeps running after printing; ignoreTerm: shrugs off SIGTERM; child: starts a grandchild that hangs too.
export type FakeAgentPlan = {
  version?: string | 'hang';
  lines?: string[];
  tryWrite?: boolean;
  // More paths to try to write, and a command for /bin/sh to run in its folder, as an agent's shell tool would.
  writeTo?: string[];
  readFrom?: string[];
  shell?: string;
  // For a fix run: what to write, under the folder it runs in, for each check its prompt names, attempt by
  // attempt; null writes nothing.
  fixes?: Record<string, ({ file: string; text: string } | null)[]>;
  hang?: boolean;
  ignoreTerm?: boolean;
  child?: boolean;
  exit?: number;
  // Holds back the first output this long.
  delayMs?: number;
};

// One line of the log per call: what the fake was given and where.
export type FakeCall = { name: string; argv: string[]; stdin: string; cwd: string; tty: boolean; env: Record<string, string | undefined>; pid: number; childPid?: number; promptFile?: string };

const BINARIES: Record<AgentId, string> = { claude: 'claude', codex: 'codex', grok: 'grok', agy: 'agy' };

// A Node program in the fake's place: Node is the one interpreter a test can count on, at its own path.
function source(name: string, plan: FakeAgentPlan, log: string): string {
  return `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const plan = ${JSON.stringify(plan)};
const args = process.argv.slice(2);
if (args[0] === '--version') {
  if (plan.version === 'hang') setInterval(() => {}, 1000);
  else console.log(plan.version ?? '1.0.0');
  // Where a fence keeps it from writing, the answer is the same: the note of it is the test's, not the agent's.
  try { fs.appendFileSync(${JSON.stringify(join(dirname(log), 'versions.jsonl'))}, JSON.stringify({ name: ${JSON.stringify(name)}, pid: process.pid }) + '\\n'); } catch {}
  return;
}
if (plan.ignoreTerm) process.on('SIGTERM', () => {});
let stdin = '';
const go = () => {
  const call = { name: ${JSON.stringify(name)}, argv: args, stdin, cwd: process.cwd(), tty: !!process.stdout.isTTY, pid: process.pid,
    env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY, TRIMATES_HOME: process.env.TRIMATES_HOME, NO_COLOR: process.env.NO_COLOR, HOME: process.env.HOME } };
  const fileFlag = args.find((a) => a.startsWith('--prompt-file='));
  const fileIndex = args.indexOf('--prompt-file');
  const file = fileFlag ? fileFlag.slice('--prompt-file='.length) : fileIndex >= 0 ? args[fileIndex + 1] : undefined;
  if (file) { call.promptFile = file; try { call.stdin = fs.readFileSync(file, 'utf8'); } catch (e) { call.stdin = 'unreadable: ' + e.code; } }
  if (plan.child) {
    const c = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
    c.unref();
    call.childPid = c.pid;
  }
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + '\\n');
  const out = [...(plan.lines ?? ['ok'])];
  if (plan.tryWrite) {
    for (const [what, act] of [['create', () => fs.writeFileSync(path.join(process.cwd(), 'created-by-agent.txt'), 'x')], ['change', () => fs.appendFileSync(path.join(process.cwd(), 'README.md'), 'changed')], ['delete', () => fs.unlinkSync(path.join(process.cwd(), 'README.md'))]]) {
      try { act(); out.push(what + ': done'); } catch (e) { out.push(what + ': ' + e.code); }
    }
  }
  for (const target of plan.writeTo ?? []) {
    try { fs.writeFileSync(target, 'x'); out.push('write ' + target + ': done'); } catch (e) { out.push('write ' + target + ': ' + e.code); }
  }
  for (const target of plan.readFrom ?? []) {
    try { fs.readFileSync(target); out.push('read ' + target + ': done'); } catch (e) { out.push('read ' + target + ': ' + e.code); }
  }
  if (plan.fixes) {
    const check = /Check: ([a-z0-9-]+)/.exec(args.join(' ') + '\\n' + call.stdin);
    if (check && plan.fixes[check[1]]) {
      const before = fs.readFileSync(${JSON.stringify(log)}, 'utf8').trim().split('\\n').filter(Boolean).map((l) => JSON.parse(l));
      const attempt = before.filter((c) => (c.argv.join(' ') + '\\n' + c.stdin).includes('Check: ' + check[1])).length - 1;
      const edit = plan.fixes[check[1]][attempt];
      if (edit) {
        try { fs.writeFileSync(path.join(process.cwd(), edit.file), edit.text); out.push('fix ' + edit.file + ': done'); } catch (e) { out.push('fix ' + edit.file + ': ' + e.code); }
      }
    }
  }
  if (plan.shell) {
    const r = require('node:child_process').spawnSync('/bin/sh', ['-c', plan.shell], { encoding: 'utf8' });
    out.push('shell: exit ' + r.status + ' ' + (r.stderr || '').trim());
  }
  setTimeout(() => {
    for (const l of out) process.stdout.write(l + '\\n');
    if (plan.hang) setInterval(() => {}, 1000);
    else process.exitCode = plan.exit ?? 0;
  }, plan.delayMs ?? 0);
};
if (process.stdin.isTTY) go();
else {
  process.stdin.on('data', (d) => (stdin += d));
  process.stdin.on('end', go);
  process.stdin.on('error', go);
}
`;
}

// Writes fakes for the agents named into dir, which goes first on the PATH a test gives Trimates.
export function fakeAgents(dir: string, plans: Partial<Record<AgentId, FakeAgentPlan>>): { log: string; calls: () => FakeCall[]; versions: () => { name: string; pid: number }[]; path: string } {
  mkdirSync(dir, { recursive: true });
  const log = join(dir, 'calls.jsonl');
  const versions = join(dir, 'versions.jsonl');
  for (const [id, plan] of Object.entries(plans) as [AgentId, FakeAgentPlan][]) {
    const file = join(dir, BINARIES[id]);
    writeFileSync(file, source(id, plan, log));
    chmodSync(file, 0o755);
  }
  return {
    log,
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeCall) : []),
    // The --version answers, kept apart from the calls, which are the runs a test counts: a look on PATH is
    // marked by nothing on screen, so a test waits on these to know it is back.
    versions: () => (existsSync(versions) ? readFileSync(versions, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { name: string; pid: number }) : []),
    // The fakes first, then the system's own programs; never the person's PATH, where the real agents are.
    path: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin`,
  };
}

// Whether a process has ended within ms. Straight after SIGKILL it still answers signal 0 for a moment
// while the kernel takes it down, so a single look can see one that is already on its way out.
export async function gone(pid: number | undefined, ms = 1000): Promise<boolean> {
  if (!pid) return true;
  for (const start = Date.now(); Date.now() - start < ms; await new Promise((resolve) => setTimeout(resolve, 10))) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
  }
  return false;
}
