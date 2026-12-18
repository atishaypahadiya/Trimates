import { closeSync, mkdtempSync, openSync, readSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { agentEnv } from '../agents/env.js';
import type { Fence } from '../sandbox/fence.js';
import { launch } from '../sandbox/launch.js';
import { scrub } from '../term/errors.js';
import { holdsSecrets, isSecret, projectRoot, tidy } from '../tools/paths.js';
import { maskEnv } from '../tools/shell.js';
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

// The folder its own code is in: the one above its program's (bin/kerckhoffs.js is in the checkout). Never
// as wide as the home folder: then only the program's own folder.
function ownCode(path: string, home: string): string {
  let real = path;
  try {
    real = realpathSync(path);
  } catch {}
  const above = dirname(dirname(real));
  return holdsSecrets(above, home) || isSecret(above, home) ? dirname(real) : above;
}

function readCapped(file: string): { report?: string; reportError?: string } {
  try {
    const size = statSync(file).size;
    if (size > MAX_REPORT_BYTES) return { reportError: `the report is ${Math.round(size / 1024 / 1024)} MB, more than Trimates reads` };
    const fd = openSync(file, 'r');
    try {
      const buf = Buffer.alloc(size);
      readSync(fd, buf, 0, size, 0);
      return { report: buf.toString('utf8') };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    return { reportError: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'no report was written' : `the report could not be read (${(error as Error).message})` };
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
  const code = ownCode(request.path, home);
  const fence: Fence = {
    protect: [projectRoot(target), request.trimatesHome],
    home,
    hide: [request.trimatesHome],
    readable: adapter.readsSecrets ? [target, code] : [code],
    offline: adapter.offline,
  };
  const clean = (s: string) => maskEnv(scrub(s, request.env));
  const run = launch({
    argv: [request.path, ...adapter.args({ target: '.', out })],
    cwd: target,
    env: agentEnv(request.env),
    redact: request.env,
    fence,
    timeoutMs: request.timeoutMs ?? INSPECT_TIMEOUT_MS,
    ...(request.signal ? { signal: request.signal } : {}),
    ...(request.onLine ? { onLine: request.onLine } : {}),
  });
  const done = run.done.then((r): InspectorResult => {
    const report = readCapped(out);
    rmSync(outDir, { recursive: true, force: true });
    const raw = r.dropped ? [`[the first ${r.dropped} lines were dropped]`, ...r.lines] : r.lines;
    if (r.error) return failed(`${adapter.name} could not be run: ${r.error}`, r.ms, raw);
    if (r.stopped) return failed(`${adapter.name} was stopped after ${(r.ms / 1000).toFixed(1)}s, before it finished.`, r.ms, raw);
    if (r.timedOut) return failed(`${adapter.name} did not finish within ${Math.round((request.timeoutMs ?? INSPECT_TIMEOUT_MS) / 1000)}s and was stopped.`, r.ms, raw);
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
