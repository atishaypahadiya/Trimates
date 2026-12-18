import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scrub } from '../term/errors.js';
import { KILL_GRACE_MS, maskEnv } from '../tools/shell.js';
import { ADAPTERS, MAX_ARGV_PROMPT } from './adapters.js';
import type { AgentId } from './agents.js';
import { agentEnv } from './env.js';

// How long one call may run unless the config says otherwise.
export const AGENT_TIMEOUT_MS = 120_000;
// What a call keeps of its output: the newest lines, within both limits.
export const MAX_LINES = 2000;
export const MAX_BYTES = 512 * 1024;
// How often the processes under a call are counted while it runs, so one that outlives its parent is known.
const TRACK_MS = 1000;
// Absolute paths, so a PATH of the agent's or the person's cannot swap them.
const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
const SCRIPT = '/usr/bin/script';
const PS = '/bin/ps';

export type AgentRequest = {
  agent: AgentId;
  // The program as detection found it on PATH.
  path: string;
  prompt: string;
  cwd: string;
  // The person's environment; the agent gets it less Trimates' own keys and settings (src/agents/env.ts).
  env: NodeJS.ProcessEnv;
  // Folders the agent may not write in, whatever it is told: the project and Trimates' own home.
  protect: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
  // Each line as it comes, cleaned and scrubbed.
  onLine?: (line: string) => void;
};

export type AgentResult = { lines: string[]; dropped: number; code: number | null; timedOut: boolean; stopped: boolean; ms: number; error?: string };

export type AgentHandle = { pid: number | undefined; done: Promise<AgentResult>; stop: () => void };

// One way to run an agent; tests and the app share this one, which runs the real program.
export interface CodingAgentRunner {
  start(request: AgentRequest): AgentHandle;
}

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

// A line as a terminal would show it: escapes gone, a carriage return's redraw kept as its last state, each
// backspace taking the character before it (script echoes the end of input as ^D and rubs it out), and no
// other control characters.
export function cleanLine(raw: string): string {
  let line = raw.replace(ANSI, '');
  line = line.split('\r').filter(Boolean).at(-1) ?? '';
  while (/[^\x08]\x08/.test(line)) line = line.replace(/[^\x08]\x08/, '');
  return line.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}

// Seatbelt's quoting: a path is a string literal.
const quote = (path: string) => `"${path.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// Everything is allowed but writing under the protected folders, by the agent and every program it starts.
// Paths are resolved first: Seatbelt sees the real path a write goes to, so a link cannot get around it.
export function fenceProfile(protect: string[]): string {
  const real = [
    ...new Set(
      protect.flatMap((p) => {
        try {
          return [realpathSync(p)];
        } catch {
          return [];
        }
      }),
    ),
  ];
  const deny = real.map((p) => ` (subpath ${quote(p)})`).join('');
  return `(version 1)(allow default)${real.length ? `(deny file-write*${deny})` : ''}`;
}

// Each process under root, found through ps: pid and process group.
function tree(root: number): { pid: number; pgid: number }[] {
  const r = spawnSync(PS, ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8' });
  if (r.status !== 0) return [];
  const rows = r.stdout
    .split('\n')
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((v) => v.length === 3 && v.every(Number.isFinite)) as [number, number, number][];
  const out: { pid: number; pgid: number }[] = [];
  const seen = new Set([root]);
  const rootRow = rows.find(([pid]) => pid === root);
  if (rootRow) out.push({ pid: root, pgid: rootRow[2] });
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid, pgid] of rows)
      if (seen.has(ppid) && !seen.has(pid)) {
        seen.add(pid);
        out.push({ pid, pgid });
        grew = true;
      }
  }
  return out;
}

const signal = (target: number, sig: NodeJS.Signals) => {
  try {
    process.kill(target, sig);
  } catch {}
};

// Every call still running, so a Trimates that exits for any reason leaves no agent behind.
const running = new Set<{ kill: () => void }>();
let exitHook = false;

export class ProcessRunner implements CodingAgentRunner {
  start(request: AgentRequest): AgentHandle {
    if (!exitHook) {
      exitHook = true;
      process.once('exit', () => {
        for (const r of running) r.kill();
      });
    }
    const adapter = ADAPTERS[request.agent];
    const timeoutMs = request.timeoutMs ?? AGENT_TIMEOUT_MS;
    const startedAt = Date.now();
    // Nothing that looks like a key leaves for another program, in argv, a file or stdin.
    const prompt = scrub(request.prompt, request.env);
    const fail = (error: string): AgentHandle => ({ pid: undefined, done: Promise.resolve({ lines: [], dropped: 0, code: null, timedOut: false, stopped: false, ms: 0, error }), stop: () => {} });
    if (adapter.via === 'argv' && prompt.length > MAX_ARGV_PROMPT) return fail(`The prompt is ${prompt.length} characters; at most ${MAX_ARGV_PROMPT} can go to this agent. Ask a shorter question.`);

    // A prompt that must be a file sits alone in a folder only this user can open, and goes when the call does.
    let promptDir: string | undefined;
    let promptFile: string | undefined;
    if (adapter.via === 'file') {
      promptDir = mkdtempSync(join(tmpdir(), 'trimates-prompt-'));
      promptFile = join(promptDir, 'prompt.txt');
      writeFileSync(promptFile, prompt, { mode: 0o600 });
    }
    const cleanup = () => {
      if (promptDir) rmSync(promptDir, { recursive: true, force: true });
      promptDir = undefined;
    };

    const args = adapter.args({ prompt, timeoutMs, ...(promptFile ? { promptFile } : {}) });
    const program = [...(adapter.pty ? [SCRIPT, '-q', '/dev/null'] : []), request.path, ...args];
    const argv = adapter.fence ? [SANDBOX_EXEC, '-p', fenceProfile(request.protect), ...program] : program;
    const env = agentEnv(request.env);
    for (const name of adapter.dropEnv ?? []) delete env[name];

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(argv[0]!, argv.slice(1), { cwd: request.cwd, detached: true, stdio: [adapter.via === 'stdin' ? 'pipe' : 'ignore', 'pipe', 'pipe'], env });
    } catch (error) {
      cleanup();
      return fail((error as Error).message);
    }

    const lines: string[] = [];
    let dropped = 0;
    let bytes = 0;
    let partial = '';
    const push = (raw: string) => {
      const line = maskEnv(scrub(cleanLine(raw), request.env));
      lines.push(line);
      bytes += line.length + 1;
      while (lines.length > MAX_LINES || bytes > MAX_BYTES) {
        bytes -= lines.shift()!.length + 1;
        dropped++;
      }
      request.onLine?.(line);
    };
    const take = (chunk: Buffer) => {
      const parts = (partial + chunk.toString('utf8')).split('\n');
      partial = parts.pop()!;
      for (const p of parts) push(p);
    };
    child.stdout!.on('data', take);
    child.stderr!.on('data', take);

    // Every process seen under the call, kept after its parent dies: script's child leads a session of its own,
    // outside the call's process group, and anything can start a process that outlives it.
    const pids = new Set<number>();
    const groups = new Set<number>();
    const root = child.pid;
    const track = () => {
      if (!root) return;
      for (const p of tree(root)) {
        pids.add(p.pid);
        groups.add(p.pgid);
      }
    };
    const tracker = setInterval(track, TRACK_MS);
    tracker.unref();
    const killAll = (sig: NodeJS.Signals) => {
      track();
      if (root) groups.add(root);
      for (const g of groups) signal(-g, sig);
      for (const p of pids) signal(p, sig);
    };
    const entry = { kill: () => killAll('SIGKILL') };
    running.add(entry);

    let stopped = false;
    let timedOut = false;
    let finished = false;
    let killer: NodeJS.Timeout | undefined;
    const stop = () => {
      if (killer || finished) return;
      killAll('SIGTERM');
      killer = setTimeout(() => killAll('SIGKILL'), KILL_GRACE_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const onAbort = () => {
      stopped = true;
      stop();
    };
    request.signal?.addEventListener('abort', onAbort, { once: true });
    if (request.signal?.aborted) onAbort();

    const done = new Promise<AgentResult>((resolve) => {
      const finish = (code: number | null, error?: Error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearTimeout(killer);
        clearInterval(tracker);
        request.signal?.removeEventListener('abort', onAbort);
        if (partial) push(partial);
        // Whatever the call started and left behind goes with it.
        killAll('SIGKILL');
        running.delete(entry);
        cleanup();
        resolve({ lines, dropped, code, timedOut, stopped, ms: Date.now() - startedAt, ...(error ? { error: error.message } : {}) });
      };
      child.on('error', (error) => finish(null, error));
      child.on('close', (code) => finish(code));
    });

    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    }
    track();
    return {
      pid: root,
      done,
      stop: () => {
        stopped = true;
        stop();
      },
    };
  }
}
