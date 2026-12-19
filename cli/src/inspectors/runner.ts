import { closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onPath } from '../agents/detect.js';
import { agentEnv } from '../agents/env.js';
import type { Fence } from '../sandbox/fence.js';
import { launch, redact } from '../sandbox/launch.js';
import { holdsSecrets, isSecret, projectRoot, tidy } from '../tools/paths.js';
import { type Finding, type InspectorAdapter, type InspectorResult, noCounts } from './types.js';

// How long one inspection may run unless the config says otherwise.
export const INSPECT_TIMEOUT_MS = 120_000;
// The most of a report that is read; one larger is not this kind of report.
export const MAX_REPORT_BYTES = 32 * 1024 * 1024;

export type InspectRequest = {
  adapter: InspectorAdapter;
  // The program as detection found it on PATH.
  path: string;
  // The folder to inspect, absolute; the inspection runs in it.
  target: string;
  // The person's environment; the inspector gets it less Trimates' own keys and settings.
  env: NodeJS.ProcessEnv;
  home: string;
  trimatesHome: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
};

export type Inspection = { pid: number | undefined; done: Promise<InspectorResult>; stop: () => void };

// Why a folder cannot be inspected: a credential folder, or one a whole-tree read from would reach one
// (the home folder or any folder above it). undefined when it can.
export function refusedFolder(dir: string, home: string): string | undefined {
  if (isSecret(dir, home)) return `${tidy(dir, home)} is a credential folder, which Trimates never reads`;
  if (holdsSecrets(dir, home)) return `${tidy(dir, home)} holds the home folder's credentials; inspect a project folder`;
  return undefined;
}

// The folder its own code is in: the checkout above its program (bin/kerckhoffs.js) when that checkout's
// package.json names the program, else the program's own folder alone.
function ownCode(path: string, binary: string): string {
  let real = path;
  try {
    real = realpathSync(path);
  } catch {}
  const above = dirname(dirname(real));
  try {
    if ((JSON.parse(readFileSync(join(above, 'package.json'), 'utf8')) as { name?: unknown }).name === binary) return above;
  } catch {}
  return dirname(real);
}

// What it may start: its own program, and the interpreter its #! line names, found on its PATH when the
// line goes through env. Nothing else, so nothing can carry what it read past the fence.
export function ownPrograms(path: string, env: NodeJS.ProcessEnv): string[] {
  const programs = [path];
  try {
    const fd = openSync(path, 'r');
    const head = Buffer.alloc(256);
    const n = readSync(fd, head, 0, 256, 0);
    closeSync(fd);
    const line = head.subarray(0, n).toString('utf8').split('\n')[0]!;
    if (line.startsWith('#!')) {
      const [interpreter, arg] = line.slice(2).trim().split(/\s+/);
      if (interpreter) programs.push(interpreter);
      if (interpreter && /\/env$/.test(interpreter) && arg) {
        const found = onPath(arg, env);
        if (found) programs.push(found);
      }
    }
  } catch {}
  return programs;
}

// The report as written: a regular file of this user's with one name, read without following a link. Trimates
// reads it outside the fence, so it must not be a way to make Trimates read something else.
export function readReportFile(file: string): { report?: string; reportError?: string } {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { reportError: code === 'ENOENT' ? 'no report was written' : code === 'ELOOP' ? 'the report is a link, which Trimates does not follow' : `the report could not be opened (${code})` };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.()) return { reportError: 'the report is not a plain file of its own' };
    if (st.size > MAX_REPORT_BYTES) return { reportError: `the report is ${Math.round(st.size / 1024 / 1024)} MB, more than Trimates reads` };
    const buf = Buffer.alloc(st.size);
    readSync(fd, buf, 0, st.size, 0);
    return { report: buf.toString('utf8') };
  } catch (error) {
    return { reportError: `the report could not be read (${(error as NodeJS.ErrnoException).code ?? 'error'})` };
  } finally {
    closeSync(fd);
  }
}

const failed = (error: string, ms = 0, raw: string[] = []): InspectorResult => ({ status: 'error', counts: noCounts(), findings: [], error, ms, raw });

// One read-only run of an inspector, inside the fence: it writes nothing but its report, in a folder of
// Trimates' own that goes when the run does, reads no credential outside the folder it inspects, and, when
// it is offline, reaches no network. Its output and its findings are scrubbed as a tool's are.
export function inspect(request: InspectRequest): Inspection {
  const { adapter, target, home } = request;
  const refused = refusedFolder(target, home);
  if (refused) return { pid: undefined, done: Promise.resolve(failed(`${adapter.name} was not run: ${refused}.`)), stop: () => {} };

  const outDir = mkdtempSync(join(tmpdir(), 'trimates-report-'));
  const out = join(outDir, 'report.json');
  const code = ownCode(request.path, adapter.binary);
  const env = agentEnv(request.env);
  const fence: Fence = {
    protect: [projectRoot(target), request.trimatesHome],
    home,
    hide: [request.trimatesHome],
    readable: adapter.readsSecrets ? [target, code] : [code],
    offline: adapter.offline,
    noLinks: true,
    ...(adapter.startsProcesses ? {} : { exec: ownPrograms(request.path, env) }),
  };
  // A report is the scanned project's words: no control character of it reaches the model or a screen as itself.
  // eslint-disable-next-line no-control-regex
  const clean = (s: string) => redact(s, request.env).replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  const run = launch({
    argv: [request.path, ...adapter.args({ target: '.', out, folder: target })],
    cwd: target,
    env,
    redact: request.env,
    fence,
    timeoutMs: request.timeoutMs ?? INSPECT_TIMEOUT_MS,
    ...(request.signal ? { signal: request.signal } : {}),
    ...(request.onLine ? { onLine: request.onLine } : {}),
  });
  const done = run.done.then((r): InspectorResult => {
    const report = readReportFile(out);
    rmSync(outDir, { recursive: true, force: true });
    const raw = r.dropped ? [`[the first ${r.dropped} lines were dropped]`, ...r.lines] : r.lines;
    if (r.error) return failed(`${adapter.name} could not be run: ${r.error}`, r.ms, raw);
    if (r.stopped) return { ...failed(`${adapter.name} was stopped after ${(r.ms / 1000).toFixed(1)}s, before it finished.`, r.ms, raw), ended: 'stopped' };
    if (r.timedOut) return { ...failed(`${adapter.name} did not finish within ${Math.round((request.timeoutMs ?? INSPECT_TIMEOUT_MS) / 1000)}s and was stopped.`, r.ms, raw), ended: 'timedOut' };
    let parsed: Omit<InspectorResult, 'ms' | 'raw'>;
    try {
      parsed = adapter.parse({ code: r.code, lines: r.lines, ...report });
    } catch (error) {
      parsed = { status: 'error', counts: noCounts(), findings: [], error: `${adapter.name}'s output could not be read (${(error as Error).message})` };
    }
    const findings: Finding[] = parsed.findings.map((f) => ({ ...f, rule: clean(f.rule), file: clean(f.file), message: clean(f.message), ...(f.snippet ? { snippet: clean(f.snippet) } : {}) }));
    return {
      ...parsed,
      findings,
      ...(parsed.partial ? { partial: clean(parsed.partial) } : {}),
      ...(parsed.error ? { error: clean(parsed.error) } : {}),
      ms: r.ms,
      raw,
    };
  });
  return { pid: run.pid, done, stop: run.stop };
}
