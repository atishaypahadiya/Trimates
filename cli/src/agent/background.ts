import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { scrub } from '../term/errors.js';
import { commandEnv, KILL_GRACE_MS, maskEnv } from '../tools/shell.js';

export type JobStatus = 'running' | 'done' | 'failed' | 'stopped';

export type Job = {
  // A shell the model started, a call to a coding agent, or an inspector's scan; absent means a shell.
  kind?: 'shell' | 'agent' | 'inspector';
  id: string;
  label: string;
  command: string;
  cwd: string;
  pid: number;
  // The job leads its own process group, so stopping it stops everything it started.
  pgid: number;
  status: JobStatus;
  exitCode: number | null;
  startedAt: number;
  endedAt?: number;
  // Whether the model has heard how it ended, through a tool; if not, the next message tells it.
  reported: boolean;
};

// What the output ring keeps: the newest lines, within both limits.
export const MAX_LINES = 2000;
export const MAX_BYTES = 512 * 1024;
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

class Output {
  lines: string[] = [];
  // Lines dropped off the front, so a reader's place survives them.
  dropped = 0;
  bytes = 0;
  partial = '';
  constructor(private readonly env: NodeJS.ProcessEnv) {}

  take(chunk: string) {
    const parts = (this.partial + chunk).split('\n');
    this.partial = parts.pop()!;
    for (const line of parts) this.push(line);
    // A progress bar redraws one line with \r and no \n; only its latest state is kept.
    if (this.partial.length > 8192) {
      this.push(this.partial);
      this.partial = '';
    }
  }
  flush() {
    if (this.partial) this.push(this.partial);
    this.partial = '';
  }
  private push(raw: string) {
    const line = maskEnv(scrub(raw.replace(ANSI, '').split('\r').filter(Boolean).at(-1) ?? '', this.env));
    this.lines.push(line);
    this.bytes += line.length + 1;
    while (this.lines.length > MAX_LINES || this.bytes > MAX_BYTES) {
      this.bytes -= this.lines.shift()!.length + 1;
      this.dropped++;
    }
  }
  // Every line from one counted from the start, with the line still being written.
  from(n: number): { lines: string[]; next: number; skipped: number } {
    const start = Math.max(n, this.dropped);
    const lines = this.lines.slice(start - this.dropped);
    const live = this.partial ? scrub(this.partial.replace(ANSI, '').split('\r').filter(Boolean).at(-1) ?? '', this.env) : '';
    return { lines: live ? [...lines, live] : lines, next: this.dropped + this.lines.length, skipped: start - n };
  }
}

type Entry = { job: Job; out: Output; cursor: number; closed: Promise<void>; killer?: NodeJS.Timeout };

// Every job any manager is running, so a Trimates that exits for any reason leaves none behind.
const everyEntry = new Set<Entry>();
let exitHook = false;
function killEverything() {
  for (const e of everyEntry) {
    try {
      process.kill(-e.job.pgid, 'SIGKILL');
    } catch {}
  }
}

// Shell commands that keep running while the conversation goes on: dev servers, test watchers, long builds.
export class BackgroundShells extends EventEmitter<{ change: []; end: [Job] }> {
  private readonly entries = new Map<string, Entry>();
  private next = 1;

  constructor(private readonly env: NodeJS.ProcessEnv) {
    super();
    if (!exitHook) {
      exitHook = true;
      process.once('exit', killEverything);
    }
  }

  start(options: { command: string; cwd: string; label?: string; shell?: string; env?: NodeJS.ProcessEnv }): Job {
    const child = spawn(options.shell ?? '/bin/sh', ['-c', options.command], {
      cwd: options.cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: commandEnv(options.env ?? this.env),
    });
    const job: Job = {
      id: `bg-${this.next++}`,
      label: options.label?.trim() || labelFor(options.command),
      command: options.command,
      cwd: options.cwd,
      pid: child.pid ?? -1,
      pgid: child.pid ?? -1,
      status: 'running',
      exitCode: null,
      startedAt: Date.now(),
      reported: false,
    };
    const out = new Output(this.env);
    let resolveClosed!: () => void;
    const entry: Entry = { job, out, cursor: 0, closed: new Promise((r) => (resolveClosed = r)) };
    this.entries.set(job.id, entry);
    everyEntry.add(entry);
    const take = (chunk: Buffer) => {
      out.take(chunk.toString('utf8'));
      this.emit('change');
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const finish = (code: number | null, error?: Error) => {
      if (job.endedAt) return;
      if (error) out.take(`${error.message}\n`);
      out.flush();
      clearTimeout(entry.killer);
      job.endedAt = Date.now();
      job.exitCode = code;
      job.status = job.status === 'stopped' ? 'stopped' : code === 0 ? 'done' : 'failed';
      everyEntry.delete(entry);
      // Anything the command left running in its group goes with it.
      try {
        process.kill(-job.pgid, 'SIGKILL');
      } catch {}
      resolveClosed();
      this.emit('end', job);
      this.emit('change');
    };
    child.on('error', (error) => finish(null, error));
    child.on('close', (code) => finish(code));
    this.emit('change');
    return job;
  }

  get(id: string): Job | undefined {
    return this.entries.get(id)?.job;
  }

  list(): Job[] {
    return [...this.entries.values()].map((e) => e.job);
  }

  running(): Job[] {
    return this.list().filter((j) => j.status === 'running');
  }

  // What the job wrote since the last read, and moves the reader past it.
  read(id: string): { lines: string[]; skipped: number } | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    const { lines, next, skipped } = entry.out.from(entry.cursor);
    entry.cursor = next;
    if (entry.job.status !== 'running') entry.job.reported = true;
    return { lines, skipped };
  }

  // The last lines, for the screen; the reader's place does not move.
  tail(id: string, n: number): string[] {
    const entry = this.entries.get(id);
    if (!entry) return [];
    return entry.out.from(0).lines.slice(-n);
  }

  // Resolves when a line matching pattern is written, the job ends, the time is up or signal aborts.
  async wait(id: string, options: { pattern?: RegExp; timeoutMs: number; signal: AbortSignal }): Promise<'matched' | 'ended' | 'timeout' | 'aborted'> {
    const entry = this.entries.get(id);
    if (!entry) return 'ended';
    // Whatever has not been read yet counts, so a line written just before the wait is not missed.
    const matches = () => !!options.pattern && entry.out.from(entry.cursor).lines.some((l) => options.pattern!.test(l));
    if (matches()) return 'matched';
    if (entry.job.status !== 'running') return 'ended';
    return new Promise((resolve) => {
      const done = (why: 'matched' | 'ended' | 'timeout' | 'aborted') => {
        clearTimeout(timer);
        this.off('change', check);
        options.signal.removeEventListener('abort', onAbort);
        resolve(why);
      };
      const check = () => {
        if (matches()) done('matched');
        else if (entry.job.status !== 'running') done('ended');
      };
      const onAbort = () => done('aborted');
      const timer = setTimeout(() => done('timeout'), options.timeoutMs);
      this.on('change', check);
      options.signal.addEventListener('abort', onAbort, { once: true });
      if (options.signal.aborted) onAbort();
    });
  }

  // SIGTERM to the whole group, then SIGKILL if it is still there after the grace period.
  async stop(id: string, graceMs = KILL_GRACE_MS): Promise<Job | undefined> {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (entry.job.status !== 'running') return entry.job;
    entry.job.status = 'stopped';
    try {
      process.kill(-entry.job.pgid, 'SIGTERM');
    } catch {}
    entry.killer = setTimeout(() => {
      try {
        process.kill(-entry.job.pgid, 'SIGKILL');
      } catch {}
    }, graceMs);
    this.emit('change');
    await entry.closed;
    return entry.job;
  }

  // Stops every running job; resolves with how many there were once they are gone.
  async shutdown(graceMs = KILL_GRACE_MS): Promise<number> {
    const running = this.running();
    await Promise.all(running.map((j) => this.stop(j.id, graceMs)));
    return running.length;
  }

  // For a Trimates that is going away now and cannot wait.
  killAll() {
    for (const j of this.running()) {
      j.status = 'stopped';
      try {
        process.kill(-j.pgid, 'SIGTERM');
      } catch {}
    }
  }
}

// A short name for a job: the command and its first operand, as "npm run dev" or "pytest".
export function labelFor(command: string): string {
  const words = command.trim().split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
  const first = words[0] ?? command;
  const sub = words.slice(1).filter((w) => !w.startsWith('-')).slice(0, first === 'npm' || first === 'pnpm' || first === 'yarn' ? 2 : 1);
  const label = [first, ...sub].join(' ');
  return label.length > 40 ? `${label.slice(0, 39)}…` : label;
}

export const elapsed = (job: Job, now = Date.now()) => Math.max(0, Math.round(((job.endedAt ?? now) - job.startedAt) / 1000));
