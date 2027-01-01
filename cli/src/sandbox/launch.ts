import { spawn, spawnSync } from 'node:child_process';
import { scrub } from '../term/errors.js';
import { KILL_GRACE_MS, maskEnv, SENSITIVE_VAR } from '../tools/shell.js';
import { type Fence, fenceProfile } from './fence.js';

// What a call keeps of its output: the newest lines, within both limits.
export const MAX_LINES = 2000;
export const MAX_BYTES = 512 * 1024;
// How often the processes under a call are counted while it runs, so one that outlives its parent is known.
const TRACK_MS = 1000;
// Absolute paths, so a PATH of the program's or the person's cannot swap them.
const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
const PS = '/bin/ps';

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const KEY_MARKER = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY-----/g;
const KEY_BEGINS = new RegExp(KEY_BEGIN.source, 'g');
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

// Each process under root, found through ps: pid, process group and the memory it holds.
function tree(root: number): { pid: number; pgid: number; bytes: number }[] {
  // Asked while Trimates is being stopped too, where no signal can end a ps that never answers.
  const r = spawnSync(PS, ['-A', '-o', 'pid=,ppid=,pgid=,rss='], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' });
  if (r.status !== 0) return [];
  const rows = r.stdout
    .split('\n')
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((v) => v.length === 4 && v.every(Number.isFinite)) as [number, number, number, number][];
  const out: ReturnType<typeof tree> = [];
  const seen = new Set([root]);
  const rootRow = rows.find(([pid]) => pid === root);
  if (rootRow) out.push({ pid: root, pgid: rootRow[2], bytes: rootRow[3] * 1024 });
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid, pgid, kb] of rows)
      if (seen.has(ppid) && !seen.has(pid)) {
        seen.add(pid);
        out.push({ pid, pgid, bytes: kb * 1024 });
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
const after = new Set<() => void>();

function hookExit() {
  if (exitHook) return;
  exitHook = true;
  process.once('exit', () => {
    for (const r of running) r.kill();
    for (const f of after) f();
  });
}
// Done as Trimates exits, once nothing it started is left to undo it.
export function atExit(f: () => void): void {
  after.add(f);
  hookExit();
}

// What a program says, as it may reach the model, the screen or a saved conversation: key shapes and
// Trimates' keys scrubbed, NAME=value lines of credential-like names hidden, and the value of every such
// variable in the person's environment hidden wherever it shows up on its own.
export function redact(text: string, env: NodeJS.ProcessEnv): string {
  let out = maskEnv(scrub(text, env));
  for (const [name, value] of Object.entries(env)) if (value && value.length >= 8 && SENSITIVE_VAR.test(name)) out = out.split(value).join('[hidden]');
  return out;
}

// What a program printed, line by line, as it may reach the model, the screen or a saved conversation:
// hidden, then redacted, and a private key, which spans lines and has a key's shape on none of them, one line
// that says it was hidden from its first line to its last. undefined for a line that is not kept. Without env,
// a private key alone is taken out: what a held line is until the rest is known.
export function scrubber(env: NodeJS.ProcessEnv | undefined, hide?: (text: string) => string): (line: string) => string | undefined {
  let inKey = false;
  const scrub = (text: string) => (env ? redact(hide ? hide(text) : text, env) : text);
  // A key's lines are found on what was printed: hiding or redacting first could mask a marker, and let the rest
  // through. One line can end a key and begin another, so the last marker on it says whether a key goes on.
  return (clean) => {
    const last = [...clean.matchAll(KEY_MARKER)].at(-1)?.[1];
    if (inKey) {
      if (last) inKey = last === 'BEGIN';
      return undefined;
    }
    if (!KEY_BEGIN.test(clean)) return scrub(clean);
    inKey = last === 'BEGIN';
    // A held line is hidden only later, when a value that ran on into the key would no longer be whole: nothing
    // before the key is kept.
    if (!env) return '[private key hidden]';
    // Hidden whole before it is cut, so a value that runs on into the key is not cut in two. Where hiding masked a
    // key's first line, the cut would fall at a later key, or where the value began is not known: nothing is kept.
    const whole = scrub(clean);
    const begins = (s: string) => [...s.matchAll(KEY_BEGINS)].length;
    const kept = begins(whole) === begins(clean) ? KEY_BEGIN.exec(whole) : null;
    return `${kept ? whole.slice(0, kept.index) : ''}[private key hidden]`;
  };
}

// Lines held as printed, as they may be shown once what is to be hidden in them is known.
export function shownLines(lines: string[], env: NodeJS.ProcessEnv, hide?: (text: string) => string): string[] {
  const scrub = scrubber(env, hide);
  return lines.flatMap((l) => scrub(l) ?? []);
}

export type LaunchSpec = {
  // The program and its arguments; inside the fence when one is given.
  argv: string[];
  cwd: string;
  // What the program gets; redact is what its output is scrubbed against, the person's own environment.
  env: NodeJS.ProcessEnv;
  redact: NodeJS.ProcessEnv;
  // Run on each line before redact, while what it hides is still whole: a key inside it would otherwise be
  // masked first and the rest no longer match.
  hide?: (text: string) => string;
  // Keeps each line as printed, cleaned of control characters and of any private key but neither hidden nor
  // redacted, and sends none on as it comes: for a program whose values to hide are known only once it has
  // ended. Its lines must go through shownLines before anything reads them.
  hold?: boolean;
  stdin?: string;
  fence?: Fence;
  timeoutMs: number;
  // More than this held by it and all under it together, seen once a second, ends them all at once.
  memoryBytes?: number;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
  // Runs once the program and all it started are gone, whatever way it ended.
  cleanup?: () => void;
};

export type LaunchResult = { lines: string[]; dropped: number; code: number | null; timedOut: boolean; stopped: boolean; overMemory?: boolean; ms: number; error?: string };

export type Launched = { pid: number | undefined; done: Promise<LaunchResult>; stop: () => void };

export const failedLaunch = (error: string): Launched => ({ pid: undefined, done: Promise.resolve({ lines: [], dropped: 0, code: null, timedOut: false, stopped: false, ms: 0, error }), stop: () => {} });

// Runs a program in its own process group, its output cleaned and scrubbed line by line into a capped ring,
// stopped by timeout, abort or stop() with SIGTERM then SIGKILL, and nothing it started left behind.
export function launch(spec: LaunchSpec): Launched {
  hookExit();
  const { timeoutMs } = spec;
  const startedAt = Date.now();
  const request = { env: spec.redact, signal: spec.signal, onLine: spec.onLine };
  const cleanup = () => spec.cleanup?.();
  const argv = spec.fence ? [SANDBOX_EXEC, '-p', fenceProfile(spec.fence), ...spec.argv] : spec.argv;
  const fail = (error: string) => failedLaunch(error);
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(argv[0]!, argv.slice(1), { cwd: spec.cwd, detached: true, stdio: [spec.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'], env: spec.env });
  } catch (error) {
    cleanup();
    return fail((error as Error).message);
  }

  const lines: string[] = [];
  let dropped = 0;
  let bytes = 0;
  let partial = '';
  // A held line still has a private key taken out as it comes: the ring may drop the line it began on.
  const scrub = scrubber(spec.hold ? undefined : request.env, spec.hide);
  const push = (raw: string) => {
    const line = scrub(cleanLine(raw));
    if (line === undefined) return;
    lines.push(line);
    bytes += line.length + 1;
    while (lines.length > MAX_LINES || bytes > MAX_BYTES) {
      bytes -= lines.shift()!.length + 1;
      dropped++;
    }
    if (!spec.hold) request.onLine?.(line);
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
    if (!root) return 0;
    let held = 0;
    for (const p of tree(root)) {
      pids.add(p.pid);
      groups.add(p.pgid);
      held += p.bytes;
    }
    return held;
  };
  let overMemory = false;
  const tracker = setInterval(() => {
    if (track() <= (spec.memoryBytes ?? Infinity)) return;
    overMemory = true;
    killAll('SIGKILL');
  }, TRACK_MS);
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

  const done = new Promise<LaunchResult>((resolve) => {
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
      resolve({ lines, dropped, code, timedOut, stopped, ...(overMemory ? { overMemory } : {}), ms: Date.now() - startedAt, ...(error ? { error: error.message } : {}) });
    };
    child.on('error', (error) => finish(null, error));
    child.on('close', (code) => finish(code));
  });

  if (child.stdin) {
    child.stdin.on('error', () => {});
    child.stdin.end(spec.stdin);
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
