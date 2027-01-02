import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { startOf } from './locate.js';
import { agentEnv } from '../agents/env.js';
import type { Fence } from '../sandbox/fence.js';
import { checkouts, gitFence, gitLine } from '../sandbox/git-programs.js';
import { atExit, launch, redact, shownLines } from '../sandbox/launch.js';
import type { RunWorktree } from '../run/types.js';
import { heldIn, type Judge } from '../run/held.js';
import { holdsSecrets, isSecret, projectRoot, tidy } from '../tools/paths.js';
import { envFileValues, exampleValues, hiding, hidingShapes, locatedValues, unchanged } from './env-examples.js';
import { offerTexts } from '../run/offers.js';
import { textsOf } from './ready.js';
import { cleanParts } from './report.js';
import { type SecretSources, secretSources, withSecretSources } from './secret-sources.js';
import { cleanPages, type Finding, type InspectorAdapter, type InspectorResult, namedPlaces, noCounts, type Parsed, type Spot } from './types.js';
import { capital, theCheck } from '../ui/theme.js';
import { cleanLooks } from '../run/design-looks.js';

// How long one inspection may run unless the config says otherwise.
export const INSPECT_TIMEOUT_MS = 120_000;
// The most of a report that is read; one larger is not this kind of report.
export const MAX_REPORT_BYTES = 32 * 1024 * 1024;

export type InspectRequest = {
  adapter: InspectorAdapter;
  // The script detection found: the bundled copy, or the one TRIMATES_<NAME> names.
  path: string;
  // The folder to inspect, absolute; the inspection runs in it. For an inspector of pages, the project the
  // page is from, which it reads its settings in.
  target: string;
  // The page, for an inspector of pages.
  url?: string;
  // A header to send with every request for the page, whose value is hidden wherever it is said.
  send?: { name: string; value: string };
  // Paths the code names, for an inspector that reads several pages.
  also?: readonly string[];
  // The only files of target it may read for the code, from its top, for an inspector that is given them.
  files?: readonly string[];
  // The locks to tell of, for an inspector that is given them.
  locks?: readonly { check: string; file: string }[];
  // The person's environment; the inspector gets it less Trimates' own keys and settings.
  env: NodeJS.ProcessEnv;
  home: string;
  trimatesHome: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
  // What answers by the report as it was written, in words of Trimates' own. The report itself never leaves here. A result
  // that is partial or an error comes first: what was not read is not known to hold.
  onReport?: (judge: Judge) => void;
  // When target is a run's worktree, or a folder in one: git's record of it and the repository's own .git,
  // which it may read for history and write to neither, and the checkout's top, whose .git leads to them.
  worktree?: Pick<RunWorktree, 'gitDir' | 'commonDir'> & { path?: string };
};

export type Inspection = { pid: number | undefined; done: Promise<InspectorResult>; stop: () => void };

// Why a folder cannot be inspected: a credential folder, or one a whole-tree read from would reach one
// (the home folder or any folder above it). undefined when it can.
// A report is the scanned project's words: no secret of the person's, and no control character as itself, reaches
// the model or a screen from it.
export const reportText = (s: string, env: NodeJS.ProcessEnv) =>
  // eslint-disable-next-line no-control-regex
  redact(s, env).replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

export function refusedFolder(dir: string, home: string): string | undefined {
  if (isSecret(dir, home)) return `${tidy(dir, home)} is a credential folder, which Trimates never reads`;
  if (holdsSecrets(dir, home)) return `${tidy(dir, home)} holds the home folder's credentials; inspect a project folder`;
  return undefined;
}

// The names this computer goes by in an address. Seatbelt's localhost is these, so the fence can hold the
// browser to them; any other name could be anywhere.
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

// A page an inspector may load: http or https, on this computer, with no credentials in it. Anywhere else
// would put a browser on the network at an address the model chose. Its port is all the network the run gets.
export function pageAddress(url: string | undefined): { url: string; port: number } | { error: string } {
  if (!url) return { error: 'it needs the address of a page, such as http://localhost:5173/' };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { error: `${url.slice(0, 200)} is not an address` };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: `it loads http and https pages, not ${u.protocol.slice(0, 20)} ones` };
  if (u.username || u.password) return { error: 'the address has a name or password in it, which Trimates does not send' };
  if (!LOOPBACK.has(u.hostname)) return { error: `it runs only on pages served on this computer (localhost, 127.0.0.1 or [::1]), and ${u.hostname.slice(0, 200)} is not one` };
  return { url: u.href, port: u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80 };
}

// The folder its own code is in: the checkout above its program (bin/kerckhoffs.js) when that checkout's
// package.json names the program, a scope before the name or not (@atishaypahadiya/erlang), else the
// program's own folder alone.
export function ownCode(path: string, binary: string): string {
  let real = path;
  try {
    real = realpathSync.native(path);
  } catch {}
  const above = dirname(dirname(real));
  try {
    const name = (JSON.parse(readFileSync(join(above, 'package.json'), 'utf8')) as { name?: unknown }).name;
    if (typeof name === 'string' && name.replace(/^@[^/]+\//, '') === binary) return above;
  } catch {}
  return dirname(real);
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

const realDir = (path: string): string | undefined => {
  try {
    const real = realpathSync.native(path);
    return statSync(real).isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
};

// git's record of a worktree and the repository's own .git, as the worktree's .git file leads to them, when
// they are the pair the run was given. The fence opens both to reading whatever their files are named, so
// the folder's own files must not be able to name anything else, and neither may be a credential folder.
export function worktreeGit(target: string, given: Pick<RunWorktree, 'gitDir' | 'commonDir'> & { path?: string }, home: string): { gitDir: string; commonDir: string } | { error: string } {
  const top = given.path ?? target;
  const [realTarget, realTop] = [realDir(target) ?? target, realDir(top) ?? top];
  if (realTarget !== realTop && !realTarget.startsWith(`${realTop}/`)) return { error: 'the folder to inspect is not in the run’s checkout' };
  const named = gitLine(join(top, '.git'))?.match(/^gitdir:\s*(.+?)\s*$/)?.[1];
  if (!named) return { error: "the worktree's .git is not a plain file that names git's record of it" };
  const gitDir = realDir(resolve(top, named));
  if (!gitDir || gitDir !== realDir(given.gitDir)) return { error: "the worktree's .git names a record other than the run's" };
  const common = gitLine(join(gitDir, 'commondir'))?.trim();
  if (!common) return { error: "git's record of the worktree does not name its repository" };
  const commonDir = realDir(resolve(gitDir, common));
  if (!commonDir || commonDir !== realDir(given.commonDir)) return { error: "git's record of the worktree names a repository other than the run's" };
  const refused = refusedFolder(gitDir, home) ?? refusedFolder(commonDir, home);
  return refused ? { error: refused } : { gitDir, commonDir };
}

// The folders of the repository's .git whose files can have a credential's name: git's stores of refs and
// reflogs (rotate-secret). Object names are hex, and HEAD, config, packed-refs and info/ are read as any file
// is. A checkout can sit inside .git (a bare repository with its worktrees in it), so .git is not opened whole.
// A link here could lead anywhere, so only a folder of its own counts.
function historyStores(commonDir: string): string[] {
  return ['refs', 'logs', 'reftable'].map((d) => join(commonDir, d)).filter((d) => {
    try {
      return lstatSync(d).isDirectory();
    } catch {
      return false;
    }
  });
}

const failed = (error: string, ms = 0, raw: string[] = []): InspectorResult => ({ status: 'error', counts: noCounts(), findings: [], error, ms, raw });

// A report can quote a file that no one else is to see, so none outlives Trimates: not when it ends in the middle of a run,
// and not past the next start where it was killed.
const REPORT_DIR = 'trimates-report-';
const reportDirs = new Set<string>();
// One that cannot be removed is no reason for an inspection to fail.
const remove = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
};
const gone = (dir: string) => {
  remove(dir);
  reportDirs.delete(dir);
};
let swept = false;
function reportDir(): string {
  if (!swept) {
    swept = true;
    atExit(() => reportDirs.forEach(gone));
    for (const name of readdirSync(tmpdir()).filter((n) => n.startsWith(REPORT_DIR))) {
      const at = join(tmpdir(), name);
      const st = lstatSync(at, { throwIfNoEntry: false });
      // Another Trimates may be at work in a newer one.
      if (st?.isDirectory() && st.uid === process.getuid?.() && Date.now() - st.mtimeMs > 24 * 60 * 60 * 1000) remove(at);
    }
  }
  const dir = mkdtempSync(join(tmpdir(), REPORT_DIR));
  reportDirs.add(dir);
  return dir;
}

// One read-only run of an inspector, inside the fence: it writes nothing but its report, in a folder of
// Trimates' own that goes when the run does, reads no credential outside the folder it inspects, and, when
// it is offline, reaches no network. Its output and its findings are scrubbed as a tool's are.
export function inspect(request: InspectRequest): Inspection {
  const { adapter, target } = request;
  if (!adapter.readsSecretSources) return inspectOnce(request);
  const checks = adapter.readsSecretSources;
  // Told once, by the run whose word stands: the one that read more, where it judged.
  let judge: Judge | undefined;
  const { onReport, ...asked } = request;
  const first = inspectOnce({ ...asked, onReport: (j) => void (judge = j) });
  let now = first;
  let stopped = false;
  const wasStopped = (ms: number): InspectorResult => ({ ...failed('The check was stopped before it finished.', ms), ended: 'stopped' });
  const both = first.done.then(async (shut): Promise<InspectorResult> => {
    if (stopped && shut.status !== 'error') return wasStopped(shut.ms);
    const sources = shut.status === 'error' ? undefined : secretSources(target);
    if (!sources?.files.length) return shut;
    // Nothing it prints leaves here.
    const { onLine: _, ...quiet } = asked;
    let opened: Judge | undefined;
    now = inspectOnce({ ...quiet, onReport: (j) => void (opened = j) }, sources);
    const open = await now.done;
    if (open.ended === 'stopped') return wasStopped(shut.ms + open.ms);
    if (open.status !== 'error') judge = opened;
    return withSecretSources({ folder: target, name: adapter.name, checks, shut, open });
  });
  const done = both.then((r) => {
    if (judge) onReport?.(judge);
    return r;
  });
  return {
    pid: first.pid,
    done,
    stop: () => {
      stopped = true;
      now.stop();
    },
  };
}

function inspectOnce(request: InspectRequest, sources?: SecretSources): Inspection {
  const { adapter, target, home } = request;
  const notRun = (why: string): Inspection => ({ pid: undefined, done: Promise.resolve(failed(`${capital(theCheck(adapter))} was not run: ${why}.`)), stop: () => {} });
  const refused = refusedFolder(target, home);
  if (refused) return notRun(refused);
  const git = request.worktree ? worktreeGit(target, request.worktree, home) : undefined;
  if (git && 'error' in git) return notRun(git.error);
  const history = git ? [git.gitDir, git.commonDir] : [];
  const stores = git ? [git.gitDir, ...historyStores(git.commonDir)] : [];
  const theirs = git ? checkouts(git.commonDir) : [];
  const page = adapter.input === 'page' ? pageAddress(request.url) : undefined;
  if (page && 'error' in page) return notRun(page.error);
  // It was found when Trimates started, and its folder can have moved or gone since: the fence would then only
  // say it could not start it.
  const start = existsSync(request.path) ? startOf(request.path) : undefined;
  if (!start) return notRun(`${request.path} is gone now, so it cannot be started`);

  // Read before it starts, so no line it prints reaches the screen with a value in it. One that reads
  // credentials has every env file's values hidden, and, once it has ended, the value at each place its
  // findings give: its lines are held until then (cli/CONTRACT.md).
  const examples = adapter.readsEnvExamples ? exampleValues(target) : undefined;
  const known = [...(examples && 'values' in examples ? examples.values : []), ...(adapter.readsSecrets ? envFileValues(target) : []), ...(request.send ? [request.send.value] : [])];
  const hold = adapter.readsSecrets;
  // Values first, while each is still whole, then what is left of a key's shape.
  const withShapes = (hide: (s: string) => string) => (hold ? (s: string) => hidingShapes(hide(s)) : hide);
  const hideValues = withShapes(hiding(known.sort((a, b) => b.length - a.length)));
  const outDir = reportDir();
  const out = join(outDir, 'report.json');
  const files = request.files && join(outDir, 'files.json');
  if (files) writeFileSync(files, JSON.stringify(request.files), { mode: 0o600 });
  const locks = request.locks && join(outDir, 'locks.json');
  if (locks) writeFileSync(locks, JSON.stringify(request.locks), { mode: 0o600 });
  const code = ownCode(request.path, adapter.binary);
  const env = { ...agentEnv(request.env), ...adapter.envFor?.(outDir, request.send) };
  // A script is read by node, not started: node is the one program that is.
  const own = [start[0]!];
  const programs = adapter.programs?.({ env: request.env, home, code });
  const gits = [target, ...theirs].map((dir) => gitFence(dir, home, request.env));
  const fence: Fence = {
    // Its own checkout too: Itten writes its timings there unless told otherwise. A worktree's .git is a file,
    // so the repository it leads to is not inside the project and is protected on its own: it can sit in a
    // temporary folder the fence leaves writable.
    protect: [projectRoot(target), request.trimatesHome, code, ...history, ...theirs, ...gits.flatMap((g) => g.protect)],
    links: gits.flatMap((g) => g.links),
    home,
    hide: [request.trimatesHome],
    // History is read by ref and object, and a ref can have a credential's name (rotate-secret).
    readable: adapter.readsSecrets ? [target, code, ...stores] : [code],
    offline: adapter.offline,
    ...(page ? { onlyPort: page.port } : {}),
    noLinks: true,
    // Only the files Trimates has read whole itself, so each value in them is known and hidden.
    ...(examples && 'files' in examples && examples.files.length ? { envExamples: examples.files.map((f) => join(target, f.name)) } : {}),
    ...(sources ? { sources: [...sources.files, ...sources.folders].map((f) => join(target, f)) } : {}),
    ...(!adapter.startsProcesses ? { exec: own } : programs ? { exec: own, execUnder: programs } : {}),
  };
  const cleanWith = (hide: (s: string) => string) => (s: string) => reportText(hide(s), request.env);
  const limit = request.timeoutMs ?? adapter.timeoutMs ?? INSPECT_TIMEOUT_MS;
  const run = launch({
    argv: [...start, ...adapter.args({ target: '.', out, folder: target, ...(page ? { url: page.url } : {}), ...(request.also ? { also: request.also } : {}), ...(files ? { files } : {}), ...(locks ? { locks } : {}) })],
    cwd: target,
    env,
    redact: request.env,
    hide: hideValues,
    hold,
    fence,
    timeoutMs: limit,
    ...(adapter.memoryBytes ? { memoryBytes: adapter.memoryBytes } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
    // One that reads example env files has its lines held until the files are known not to have changed.
    ...(request.onLine && !adapter.readsEnvExamples && !hold ? { onLine: request.onLine } : {}),
  });
  const result = run.done.then((r): InspectorResult => {
    const report = readReportFile(out);
    if (report.report !== undefined) request.onReport?.((lock) => heldIn(report.report!, lock));
    gone(outDir);
    // Held lines are as printed: each is retold and hidden here, with what the run made known, before any is read.
    const shown = (findings: Finding[], hide: (s: string) => string) => {
      const lines = hold ? shownLines(adapter.retell ? adapter.retell(r.lines, findings) : r.lines, request.env, hide) : r.lines;
      return r.dropped ? [`[the first ${r.dropped} lines were dropped]`, ...lines] : lines;
    };
    const raw = shown([], hideValues);
    if (r.error) return failed(`${capital(theCheck(adapter))} could not be run: ${r.error}`, r.ms, raw);
    if (r.stopped) return { ...failed(`${capital(theCheck(adapter))} was stopped after ${(r.ms / 1000).toFixed(1)}s, before it finished.`, r.ms, raw), ended: 'stopped' };
    if (r.overMemory) return { ...failed(`${capital(theCheck(adapter))} used more than ${adapter.memoryBytes! >= 1024 ** 3 ? `${adapter.memoryBytes! / 1024 ** 3} GB` : `${Math.round(adapter.memoryBytes! / 1024 ** 2)} MB`} of memory and was stopped.`, r.ms, raw), ended: 'memory' };
    if (r.timedOut) return { ...failed(`${capital(theCheck(adapter))} did not finish within ${Math.round(limit / 1000)}s and was stopped.`, r.ms, raw), ended: 'timedOut' };
    let parsed: Parsed;
    try {
      parsed = adapter.parse({ code: r.code, lines: r.lines, ...(request.also ? { also: request.also } : {}), ...report });
    } catch (error) {
      parsed = { status: 'error', counts: noCounts(), findings: [], error: `${capital(theCheck(adapter))} gave an output that could not be read (${(error as Error).message})` };
    }
    const { located, notRead, ...judged } = parsed;
    const hideAll = hold && located?.length ? withShapes(hiding([...known, ...locatedValues(target, located)].sort((a, b) => b.length - a.length))) : hideValues;
    const clean = cleanWith(hideAll);
    // An edit with a value in it cannot be hidden in part and still be the same edit.
    const safe = (s: string) => redact(hideAll(s), request.env) === s;
    const cleanSpot = (s: Spot): Spot => ({ ...s, words: clean(s.words), kind: clean(s.kind), page: clean(s.page), ...(s.file ? { file: clean(s.file) } : {}), ...(s.beside ? { beside: { ...s.beside, words: clean(s.beside.words), kind: clean(s.beside.kind) } } : {}) });
    const findings: Finding[] = judged.findings.map(({ ready, offer, ...f }) => ({ ...f, ...(ready && textsOf(ready).every(safe) ? { ready } : {}), ...(offer && offerTexts(offer).every(safe) ? { offer } : {}), rule: clean(f.rule), file: clean(f.file), message: clean(f.message), ...cleanParts(f, clean), ...(f.snippet ? { snippet: clean(f.snippet) } : {}), ...(f.design ? { design: { ...f.design, head: clean(f.design.head), change: clean(f.design.change), pages: f.design.pages.map(clean), ...(f.design.rest ? { rest: clean(f.design.rest) } : {}), ...(f.design.unready ? { unready: clean(f.design.unready) } : {}), ...namedPlaces(f.design, clean) } } : {}), ...(f.work ? { work: { ...f.work, spots: f.work.spots.map(cleanSpot) } } : {}) }));
    return {
      ...judged,
      findings,
      ...(judged.partial ? { partial: clean(judged.partial) } : {}),
      ...(notRead?.every((u) => [u.why, ...u.files].every((x) => clean(x) === x)) ? { notRead } : {}),
      ...(judged.pages ? { pages: cleanPages(judged.pages, clean) } : {}),
      ...(judged.looks ? { looks: cleanLooks(judged.looks, clean, page?.port) } : {}),
      ...(located?.length ? { located } : {}),
      ...(judged.error ? { error: clean(judged.error) } : {}),
      ms: r.ms,
      raw: shown(judged.findings, hideAll),
    };
  });
  const done = !adapter.readsEnvExamples && !hold
    ? result
    : result.then((r): InspectorResult => {
        // A file changed or added while it ran can hold a value Trimates never saw, so none of it is kept.
        const kept = examples && 'files' in examples && examples.files.length && !unchanged(target, examples.files) ? failed(`An example env file changed while Trimates read the project, so a value in it might not have been hidden; nothing this check said is kept.`, r.ms) : r;
        for (const line of kept.raw) request.onLine?.(line);
        return kept;
      });
  return { pid: run.pid, done, stop: run.stop };
}
