import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FAULTS, type Look, type Looks, type SeenPage, type Who } from '../run/design-looks.js';
import { DESIGN_CHECKS } from '../run/lock.js';
import { editsOf, takeReady } from './ready.js';
import { designHarm } from './design-harm.js';
import { readReport, type Shape } from './report.js';
import { type AppSizes, countOf, type InspectorAdapter, type InspectorResult, MEASURED, namedPlaces, noCounts, type PagesRead, placesOf, type RunOutput, SIZES, type Spot } from './types.js';

// Itten 0.5.3, read at its v0.5.3 commit (a2b199f) in packages/itten (inspector/inspect.js, inspector/usage.js,
// docs/CONTRACT.md, the schemas) and run inside Trimates' fence on a page served on 127.0.0.1, 2026-12-18.
// Not on npm and not a program: inspector/inspect.js is committed without the executable bit (100644) and
// documented as
//   node <itten>/inspector/inspect.js <url> [flags]
// so it is linked onto PATH as itten and run with the node on PATH, by its real path: Itten runs as a command
// only when its argv[1], resolved, is its own file.
//   --version        "itten 0.5.3 <commit>"; runs git on its own checkout, within the 2s look.
//   <url> --no-engines --no-motion --out <dir>
// The URL must be http or https and already served: Itten starts no server. It renders the page in
// Playwright's headless Chromium, in its ordinary mode: the key widths and those beside each breakpoint, contrast,
// fonts and 200% text. --no-motion, because the motion checks click the page's buttons, and this is the person's own
// running app, where one may delete or send something. --no-engines, because WebKit and Firefox took it to 150 s on
// Itten's own test print. A small page takes 30 s, a long one minutes, so it has a limit of its own.
// Network: Itten's own code makes none; the browser loads the page and all it asks for, third parties too.
// The fence lets it reach the page's own port on this computer and nothing else, which it ran under.
// Writes: report.json, report.html and crops/ in --out (default ./itten-report, so always given, in the run's
// own folder); <itten>/dist/timings.json unless ITTEN_TIMINGS; a timing lock in ~/.local/state/itten/locks
// unless ITTEN_LOCK_DIR; browser profiles in the temporary folder. There is no fix flag: fixes are another
// command, inspector/fix.js, never run here.
// Programs: the browsers, from Playwright's folder, and git for the version line.
// The system file: itten.system.json in the project, which Itten's action also uses when present.
// Exit codes: 0 complete with no failing finding (info never fails), 1 failing findings (complete or
// partial), 2 refused, 3 partial with none, 64 bad usage or input (a system file that is not valid), 70
// internal failure, 75 the page gave no answer or a server error, 124 the watchdog stopped it.
// Elements are { sel, label, text, rect }: the schema's names, not the contract's "selector".
export const SYSTEM_FILE = 'itten.system.json';

// Where Playwright keeps its browsers: PLAYWRIGHT_BROWSERS_PATH, 0 meaning inside its own package.
export function browsersFolder(env: NodeJS.ProcessEnv, home: string, code: string): string {
  const set = env.PLAYWRIGHT_BROWSERS_PATH;
  if (set === '0') return join(code, 'node_modules', 'playwright-core', '.local-browsers');
  return set || join(home, 'Library', 'Caches', 'ms-playwright');
}

export const ITTEN: InspectorAdapter = {
  id: 'itten',
  name: 'Itten',
  kind: 'design',
  description: 'Design linter for rendered pages: content that sticks out, spacing and type off the scale, lines too long, at phone, tablet and desktop widths.',
  binary: 'itten',
  entry: 'inspector/inspect.js',
  input: 'page',
  offline: false,
  readsSecrets: false,
  startsProcesses: true,
  programs: ({ env, home, code }) => [browsersFolder(env, home, code)],
  envFor: (scratch) => ({ ITTEN_TIMINGS: join(scratch, 'timings.json'), ITTEN_LOCK_DIR: join(scratch, 'locks'), ITTEN_PARENT: String(process.pid) }),
  timeoutMs: 300_000,
  scope: 'Layout, spacing, type, lines, contrast, fonts and 200% text, from 320 to 1920 px in Chromium. Nothing on the page was clicked, so motion and what only shows after a click were not checked, nor were other browsers.',
  // --out is a folder, and report.json is written in it.
  args: ({ out, folder, url }) => [url ?? '', '--no-engines', '--no-motion', '--out', dirname(out), ...(existsSync(join(folder, SYSTEM_FILE)) ? ['--system', SYSTEM_FILE] : [])],
  parse: parseItten,
};

// The whole running app, for a run: inspector/pages.js beside inspect.js. It opens at most ten pages, those the first one
// links to and those given with --also, clicks and types nothing, leaves out an address that may change something, and
// reads each at 390 and 1280 px. --src is the folder it runs in, read for where a cause is written and never written to;
// --files lists what it may read there, since the fence starts no git that could say what is ignored.
// --seconds ends the list early, and the report says so; the limit above it is for a page that hangs.
export const PAGES_MOST = 10;
const PAGES_SECONDS = 150;
export const ITTEN_PAGES: InspectorAdapter = {
  ...ITTEN,
  entry: 'inspector/pages.js',
  timeoutMs: 300_000,
  scope: `At most ${PAGES_MOST} pages of the running app at 390 and 1280 px in Chromium: fields, labels, buttons, tables and faint text, held to the sizes the app itself uses. The first page was also looked at closely, from 320 to 1920 px: what sticks out or is cut off, text at 200%, dark mode. Nothing was clicked, no key but Tab was pressed and nobody was signed in, so what shows only then was not checked.`,
  args: ({ out, target, url, also, files }) => [url ?? '', '--out', dirname(out), ...(files ? ['--src', target, '--files', files] : []), '--seconds', String(PAGES_SECONDS), ...(also ?? []).flatMap((p) => ['--also', p])],
  parse: parsePages,
};

// The pages of a copy in the VM, each read twice at 390 and 1280 px, for a run that puts a design edit in: inspector/look.js
// beside pages.js. It opens the paths of --also and follows no link.
export const LOOK_SECONDS = 600;
export const ITTEN_LOOK: InspectorAdapter = {
  ...ITTEN,
  entry: 'inspector/look.js',
  envFor: (scratch, send) => ({ ...ITTEN.envFor!(scratch), ...(send ? { ITTEN_SEND: `${send.name}: ${send.value}` } : {}) }),
  timeoutMs: LOOK_SECONDS * 1000,
  memoryBytes: 2 * 1024 ** 3,
  args: ({ out, target, url, also, files }) => [url ?? '', '--out', dirname(out), ...(files ? ['--src', target, '--files', files] : []), ...(also ?? []).flatMap((p) => ['--also', p])],
  parse: parseLook,
};

// The code alone, for the locks of mended design mistakes: inspector/held.js beside inspect.js. It starts no browser and
// nothing else, and needs no page.
const { programs: _programs, timeoutMs: _timeout, scope: _scope, ...PLAIN } = ITTEN;
export const ITTEN_HELD: InspectorAdapter = {
  ...PLAIN,
  entry: 'inspector/held.js',
  readsSecretSources: DESIGN_CHECKS,
  input: 'folder',
  offline: true,
  startsProcesses: false,
  envFor: () => ({ ITTEN_PARENT: String(process.pid) }),
  args: ({ out, target, files, locks }) => [target, ...(locks ? ['--locks', locks] : []), ...(files ? ['--files', files] : []), '--out', dirname(out)],
};

// The closer look at the first page, in a run: what the page sends is held back there too. Only beside pages.js, since an
// older copy of Itten refuses a flag it does not know.
export const ITTEN_CLOSE: InspectorAdapter = { ...ITTEN, args: (o) => [...ITTEN.args(o), '--get-only'] };

// An older copy of Itten, named by TRIMATES_ITTEN, has no such script, and a run then reads the one page.
export const pagesScript = (path: string) => besideInspect(path, 'pages.js');
export function besideInspect(path: string, name: 'pages.js' | 'look.js' | 'held.js'): string | undefined {
  try {
    const script = join(dirname(realpathSync(path)), name);
    return existsSync(script) ? script : undefined;
  } catch {
    return undefined;
  }
}

const lastSaid = (lines: string[]) =>
  lines
    .filter((l) => l.trim() && !l.startsWith('Usage:'))
    .slice(-2)
    .join(' ')
    .slice(0, 400);

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const line = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const lines = (v: unknown, most: number) => (Array.isArray(v) ? v.slice(0, most).flatMap((x) => line(x, 300) ?? []) : []);

const plain = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100_000;
const KIND = /^[a-z][a-z0-9 -]{0,39}$/;
const SPOTS_MOST = 60;
// Without the word "work", or with one part that cannot be read, nobody is asked to write an edit for it.
function spotsOf(i: Record<string, unknown>): Spot[] | undefined {
  if (i.open !== 'work' || i.fix || i.offer || !Array.isArray(i.spots) || !i.spots.length || i.spots.length > SPOTS_MOST) return undefined;
  const spots = i.spots.map((v): Spot | undefined => {
    const s = obj(v);
    const b = obj(s.beside);
    const beside = typeof b.words === 'string' && typeof b.kind === 'string' && KIND.test(b.kind) && plain(b.h) ? { words: b.words.slice(0, 300), kind: b.kind, h: b.h } : undefined;
    if (typeof s.words !== 'string' || typeof s.kind !== 'string' || !KIND.test(s.kind) || typeof s.page !== 'string' || (s.beside !== undefined && !beside)) return undefined;
    const file = line(s.file, 500);
    return { words: s.words.slice(0, 300), kind: s.kind, page: s.page.slice(0, 2000), ...(plain(s.h) ? { h: s.h } : {}), ...(plain(s.size) ? { size: s.size } : {}), ...(plain(s.by) ? { by: s.by } : {}), ...(file && Number.isInteger(s.line) && (s.line as number) > 0 ? { file, line: s.line as number } : {}), ...(beside ? { beside } : {}) };
  });
  return spots.every((s) => s !== undefined) ? spots : undefined;
}

const SIZES_MOST = 40;
const COLOUR = /^#[0-9a-f]{6}(?: at \d{1,3}%)?$/i;
function sizesOf(json: string | undefined): AppSizes {
  let m: Record<string, unknown>;
  try {
    m = obj(obj(JSON.parse(json ?? '')).measures);
  } catch {
    return {};
  }
  const list = <T>(v: unknown, is: (x: unknown) => x is T) => (Array.isArray(v) ? v.slice(0, SIZES_MOST).flatMap((x) => ((o) => (is(o.value) ? [{ value: o.value, count: count(o.count) }] : []))(obj(x))) : []);
  return { ...Object.fromEntries(SIZES.flatMap((k) => ((xs) => (xs.length ? [[k, xs]] : []))(list(m[k], plain)))), ...((xs) => (xs.length ? { textColours: xs } : {}))(list(m.textColours, (x): x is string => typeof x === 'string' && COLOUR.test(x))) };
}

const UNHELD = 'it would leave some of its places open, and Trimates has no name for each one, so the edit could not be held to what it says';

const takeDesign: Shape = (written, read) => {
  const i = obj(written.itten);
  const f = takeReady('itten')(written, read);
  const [head, change, rest, unready, note] = [line(i.head, 200), line(i.change, 400), line(i.rest, 400), line(i.unready, 400), line(obj(i.offer).note, 160)];
  const cause = obj(i.cause);
  const s = obj(i.shown);
  const size = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100_000;
  const what = MEASURED.find((m) => m === s.what);
  const shown = s.kind === 'page' && what && size(s.value) && Array.isArray(s.scale) && s.scale.length > 0 && s.scale.length <= 60 && s.scale.every(size) ? { kind: 'page' as const, what, value: s.value, scale: s.scale } : undefined;
  const put = note ? editsOf(obj(i.offer).edits) : undefined;
  const named = put && !f.ready ? namedPlaces(obj(i.offer)) : {};
  // One that leaves something open and names none of it could pass as a part whatever it left.
  const loose = Boolean(put && !f.ready && rest && !named.mends);
  const edits = loose ? undefined : put;
  const seen = obj(i.seen);
  const { elements } = obj(written.where);
  const spots = spotsOf(i);
  const all = obj(i.everywhere);
  const places = placesOf({ all: all.places, seen: all.seen, forms: all.forms });
  const on = Array.isArray(elements) ? elements.slice(0, 200).flatMap((e) => line(obj(e).sel, 500) ?? []) : [];
  const harm = designHarm(f.rule);
  return {
    ...f,
    ...(harm ? { harm } : {}),
    ...(shown ? { shown } : {}),
    ...(line(cause.file, 500) && Number.isInteger(cause.line) && (cause.line as number) > 0 ? { cause: { file: line(cause.file, 500)!, line: cause.line as number } } : {}),
    ...(edits && !edits.some((e) => 'was' in e) ? { offer: { changes: note!, may: [], edits } } : {}),
    ...(head ? { design: { head, change: change ?? '', pages: lines(i.pages, PAGES_MOST), ...(rest ? { rest } : {}), ...(unready ? { unready } : loose ? { unready: UNHELD } : {}), ...(places && f.ready ? { places } : {}), ...named } } : {}),
    ...(spots ? { work: { spots, sizes: {} } } : {}),
    ...(on.length ? { on } : {}),
    ...('dark' in seen && Object.keys(seen).length === 1 ? { dark: true as const } : {}),
  };
};

const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, 100_000) : 0);

// Itten's own sentence, which names these pages in one line.
const TURNED_AWAY = /\bthe app turned away our own requests\b/i;

function pagesIn(json: string | undefined): PagesRead | undefined {
  let p: Record<string, unknown>;
  let unread: number;
  let away: string[];
  try {
    const report = obj(JSON.parse(json ?? ''));
    p = obj(report.pages);
    away = lines(report.turnedAway, PAGES_MOST);
    unread = count(report.unread);
  } catch {
    return undefined;
  }
  const left = obj(p.left);
  return Array.isArray(p.read) ? { read: lines(p.read, PAGES_MOST), door: lines(p.door, PAGES_MOST), failed: lines(p.failed, 2 * PAGES_MOST).filter((f) => !away.length || !TURNED_AWAY.test(f)), ...(away.length ? { turnedAway: away } : {}), ...(lines(p.held, PAGES_MOST).length ? { held: lines(p.held, PAGES_MOST) } : {}), left: { acts: count(left.acts), more: count(left.more), time: count(left.time) }, ...(unread ? { unread } : {}) } : undefined;
}

const text = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length <= max;
const size = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1_000_000;
const all = (v: unknown, ok: (x: Record<string, unknown>) => boolean) => Array.isArray(v) && v.length <= LOOK_MOST && v.every((x) => ok(obj(x)));
// The page under the browser writes these, whatever look.js takes: past what it may hold, the look is refused and nothing measured.
const LOOK_MOST = 2000;
const LOOK_WIDTHS = 2;
const isWho = (v: unknown): v is Who => ((w) => text(w.tag, 100) && text(w.classes, 10_000) && text(w.words, 60))(obj(v));
const isPage = (v: unknown): v is SeenPage => {
  const p = obj(v);
  return text(p.page, 2000) && text(p.landed, 2000) && size(p.width) && size(p.status)
    && all(p.faults, (f) => FAULTS.some((c) => c === f.check) && isWho(f.who) && size(f.by))
    && all(p.controls, (c) => isWho(c.who) && size(c.w) && size(c.h) && typeof c.focus === 'boolean' && (c.boxed === undefined || typeof c.boxed === 'boolean') && (c.look === undefined || text(c.look)))
    && all(p.rows, (r) => isWho(r.a) && isWho(r.b) && size(r.by))
    && all(p.lines, (l) => isWho(l.who) && size(l.chars))
    && (p.texts === undefined || all(p.texts, (t) => isWho(t.who) && text(t.look)))
    && (p.ratios === undefined || all(p.ratios, (r) => (r.of === 'text' || r.of === 'edge') && text(r.words, 60) && (r.field === undefined || text(r.field, 200)) && size(r.has) && size(r.least)));
};
const isLook = (v: unknown): v is Look => {
  const l = obj(v);
  return Array.isArray(l.seen) && l.seen.every(isPage) && (l.turnedAway === undefined || (Array.isArray(l.turnedAway) && l.turnedAway.length <= LOOK_MOST && l.turnedAway.every((p) => text(p, 2000))))
    && all(l.found, (f) => text(f.check, 100) && text(f.cause, 10_000) && (f.file === undefined || text(f.file)) && text(f.head) && Array.isArray(f.pages) && f.pages.every((p) => text(p, 2000)) && (f.on === undefined || all(f.on, (p) => text(p.page, 2000) && text(p.words, 60) && (p.field === undefined || text(p.field, 200)))) && [f.places, f.stays, f.own].every((w) => w === undefined || (Array.isArray(w) && w.length <= LOOK_MOST && w.every((x) => text(x, 60)))));
};

// One part that is not what it writes, and none of it is taken: half a measurement would call an edit harmless.
export function parseLook(run: RunOutput): Omit<InspectorResult, 'ms' | 'raw'> {
  let looks: unknown;
  let seconds: unknown;
  try {
    const report = obj(JSON.parse(run.report ?? ''));
    looks = report.looks;
    seconds = obj(report.allowance).seconds;
  } catch {}
  const allowance = Number.isInteger(seconds) && (seconds as number) > 0 && (seconds as number) <= 120 ? { allowance: { seconds: seconds as number } } : {};
  const r = { ...parseItten(run), ...allowance };
  if (r.status === 'error') return r;
  if (!Array.isArray(looks) || looks.length !== 2 || !looks.every(isLook) || looks.some((l) => l.seen.length > LOOK_WIDTHS * Math.max(1, run.also?.length ?? 0))) return { status: 'error', counts: noCounts(), findings: [], error: 'The design check did not say what it measured, so there is nothing to compare', ...allowance };
  return { ...r, looks: looks as unknown as Looks };
}

export function parsePages(run: RunOutput): Omit<InspectorResult, 'ms' | 'raw'> {
  const { partial, ...r } = parseItten(run);
  if (r.status === 'error') return r;
  const pages = pagesIn(run.report);
  if (!pages) return { status: 'error', counts: noCounts(), findings: [], error: 'The design check did not say which pages it read, so there is nothing to rely on' };
  // Which pages could not be read is in pages, one by one.
  const unread = partial && /(?:^|; )(\d+ findings? in the report could not be read)$/.exec(partial)?.[1];
  const sizes = sizesOf(run.report);
  return { ...r, findings: r.findings.map((f) => (f.work ? { ...f, work: { ...f.work, sizes } } : f)), pages, ...(unread ? { partial: unread } : {}) };
}

export function parseItten(run: RunOutput): Omit<InspectorResult, 'ms' | 'raw'> {
  const error = (why: string) => ({ status: 'error' as const, counts: noCounts(), findings: [], error: why });
  const { code } = run;
  const report = run.report === undefined ? { error: run.reportError ?? 'no report was written' } : readReport(run.report, takeDesign);
  const reason = 'error' in report ? undefined : report.reason;
  if (code === 64) return error(`The design check was given a wrong argument or file (exit 64): ${lastSaid(run.lines) || 'no message'}`);
  if (code === 70) return error(`The design check failed (exit 70): ${lastSaid(run.lines) || 'no message'}`);
  if (code === 75 && reason && TURNED_AWAY.test(reason)) return error("The app turned away Trimates' requests for a while, so nothing was measured; trying again later may work");
  if (code === 75) return error(`The page gave no answer, or answered with a server error, so nothing was judged; trying again may work${reason ? `: ${reason}` : ''}`);
  if (code === 124) return error("A watchdog stopped a run that made no progress; nothing was judged");
  if (code !== 0 && code !== 1 && code !== 2 && code !== 3) return error(code === null ? 'The design check ended without an exit code' : `The design check ended with exit ${code}, which it never uses: ${lastSaid(run.lines) || 'no message'}`);
  // Itten writes "refused" first and the real report last, so one that cannot be read vouches for nothing,
  // whatever the exit code said.
  if ('error' in report) return error(`The design check ended with exit ${code}${code === 1 ? ', saying something failed,' : ''} but ${report.error}, so there is nothing to rely on: ${lastSaid(run.lines) || 'no message'}`);
  if (report.status === 'refused' || code === 2) return error(`The design check judged nothing: ${reason ?? (lastSaid(run.lines) || 'no reason given')}`);
  const failing = report.findings.some((f) => f.severity !== 'info');
  const notes = [...(report.status === 'partial' ? [reason ?? 'not every check ran'] : []), ...(report.unread ? [`${report.unread} finding${report.unread === 1 ? '' : 's'} in the report could not be read`] : [])];
  return {
    status: failing || code === 1 ? 'findings' : 'pass',
    counts: countOf(report.findings),
    findings: report.findings,
    ...(notes.length ? { partial: notes.join('; ') } : {}),
  };
}
