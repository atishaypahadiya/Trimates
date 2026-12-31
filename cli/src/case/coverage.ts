import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { InspectorResult } from '../inspectors/types.js';
import { secretName } from '../tools/paths.js';
import { NOISE } from '../tools/walk.js';
import type { Inspector } from '../ui/theme.js';
import type { Reader } from './reader.js';

// One thing a trade must have looked at. Trimates makes the list and ticks it; no model can do either. Without
// a place it cannot be ticked, and is named in the report.
export type Item = { trade: Inspector; what: string; ask: string; file?: string; line?: number };

export type Source = { file: string; lines: string[] };

const MAX_SOURCES = 5000;
const MAX_SOURCE_BYTES = 500_000;
const MAX_ITEMS = 150;
// A handler is not looked at when only its first line was shown.
const DEPTH = 10;

const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html|sql|prisma)$/;
const TEST = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|fixtures?|examples?)\/|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/;
const PAGE = /(?:^|\/)app\/(?:.*\/)?page\.[jt]sx?$|(?:^|\/)pages\/(?!api\/)(?!_).*\.(?:[jt]sx|vue|astro)$|\.html$|(?:^|\/)routes\/.*\+page\.svelte$/;
const RENDERS = /\.(?:[jt]sx|vue|svelte|astro|html)$/;
const OUTSIDE = /\b(?:fetch|axios(?:\.\w+)?|got(?:\.\w+)?)\(\s*[`'"]https?:/;

export function sources(at: string): Source[] {
  const out: Source[] = [];
  const queue = [''];
  while (queue.length && out.length < MAX_SOURCES) {
    const dir = queue.shift()!;
    for (const e of readdirSync(join(at, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.') || NOISE.has(e.name) || secretName(e.name)) continue;
      const file = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) queue.push(file);
      else if (e.isFile() && SOURCE.test(file) && !TEST.test(file) && statSync(join(at, file)).size <= MAX_SOURCE_BYTES) out.push({ file, lines: readFileSync(join(at, file), 'utf8').split('\n') });
    }
  }
  return out;
}

export const renders = (files: Source[]) => files.some((s) => RENDERS.test(s.file));

const shape = (path: string) => path.replace(/\/$/, '').replace(/\/(?:\([^)]*\)|@[^/]+)(?=\/|$)/g, '').replace(/:[^/]+|\[+[^\]]*\]+|\*/g, '*');

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bare = (file: string) => file.replace(/\.[^./]+$/, '').replace(/\/index$/, '');
const QUOTED = /(['"`])(\/[^'"`\s]*)\1/g;

type Call = { file: string; line: number; exact: boolean; router: string };

// What one list of files was already read for: a large app has hundreds of routes, and each asks the same of it.
type Read = { text: string; mounts: { line: string; shapes: string[] }[]; imports: { from: string; names: string[] }[] };
const readings = new WeakMap<Source, Read>();
const callsSeen = new WeakMap<Source[], Map<string, Call[]>>();

function readingOf(source: Source): Read {
  const had = readings.get(source);
  if (had) return had;
  const { file, lines } = source;
  const read: Read = {
    text: lines.join('\n'),
    mounts: lines.flatMap((line) => (/\.(?:use|route|register)\(/.test(line) ? [{ line, shapes: [...line.matchAll(QUOTED)].map((q) => `${shape(q[2]!)}/`) }] : [])).filter((m) => m.shapes.length),
    imports: lines.flatMap((l) => {
      const from = /(?:\bfrom\s*|\brequire\(\s*)['"](\.[^'"]+)['"]/.exec(l);
      if (!from) return [];
      return [{ from: bare(posix.join(posix.dirname(file), from[1]!)), names: (l.slice(0, from.index).match(/[\w$]+/g) ?? []).filter((w) => !['import', 'const', 'let', 'var', 'as', 'type', 'default'].includes(w)) }];
    }),
  };
  readings.set(source, read);
  return read;
}

// Where a path is given to a method, with types before it or on the next line too. route('/a', router) is left out:
// it mounts a router and is no route itself.
function callsOf(files: Source[], method: string, path: string): Call[] {
  const seen = callsSeen.get(files) ?? new Map<string, Call[]>();
  callsSeen.set(files, seen);
  const key = `${method} ${path}`;
  const had = seen.get(key);
  if (had) return had;
  const m = method.toLowerCase();
  const call = new RegExp(`(\\w+)?\\s*\\.(${m}|all|on|route(?=\\([^,)]*\\)))(?:<[^()]*>)?\\(\\s*(['"\`])${escaped(path)}\\3|(?:method|url):[^\\n]*(['"\`])${escaped(path)}\\4`, 'g');
  const quoted = ["'", '"', '`'].map((q) => `${q}${path}${q}`);
  const calls = files.flatMap((source) => {
    const { text } = readingOf(source);
    if (!quoted.some((q) => text.includes(q))) return [];
    return [...text.matchAll(call)].map((hit) => {
      const start = hit.index + (hit[1] ? hit[0].indexOf(hit[1]) : hit[0].length - hit[0].trimStart().length);
      return { file: source.file, line: text.slice(0, start).split('\n').length, exact: hit[2] === m, router: hit[1] ?? '' };
    });
  });
  seen.set(key, calls);
  return calls;
}

// Whether some line mounts this router at the end of what its own path leaves out.
function mountedAt(files: Source[], call: Call, before: string): boolean {
  const end = `${shape(before)}/`;
  const own = bare(call.file);
  return files.some((source) => {
    const { mounts, imports } = readingOf(source);
    const here = mounts.filter((m) => m.shapes.some((s) => end.endsWith(s)));
    if (!here.length) return false;
    const names = source.file === call.file ? [call.router] : imports.flatMap((i) => (i.from === own ? i.names : []));
    return names.some((n) => {
      if (!n) return false;
      const given = new RegExp(`[(,\\s]${escaped(n)}\\s*[,)(]`);
      return here.some((m) => given.test(m.line));
    });
  });
}

// Where a route is written: a framework's file for its path, or the call that names its method and the longest
// end of its path, since a router mounted elsewhere holds only the end. Every place it can be, when the mount
// does not settle it: naming one of them could tick the wrong one.
export function routePlaces(files: Source[], route: string): { file: string; line: number }[] {
  const [method, path] = route.split(' ') as [string, string];
  const own = files.find(({ file }) => {
    const m = /(?:^|\/)app\/(.*\/)?route\.[jt]sx?$/.exec(file);
    const p = /(?:^|\/)pages\/(api\/.*)\.[jt]sx?$/.exec(file);
    const at = m ? `/${m[1] ?? ''}` : p ? `/${p[1]!.replace(/\/index$/, '')}` : undefined;
    return at !== undefined && shape(at) === shape(path);
  });
  if (own) {
    const i = own.lines.findIndex((l) => new RegExp(`export\\b.*\\b${method}\\b`).test(l));
    return [{ file: own.file, line: i < 0 ? 1 : i + 1 }];
  }
  const parts = path.split('/').filter(Boolean);
  const placed = (calls: Call[]) => calls.map(({ file, line }) => ({ file, line }));
  for (let from = 0; from <= parts.length; from++) {
    const hits = callsOf(files, method, `/${parts.slice(from).join('/')}`);
    const exact = hits.filter((h) => h.exact);
    const calls = exact.length ? exact : hits;
    if (!calls.length) continue;
    if (!from) return placed(calls);
    const mounted = calls.filter((c) => mountedAt(files, c, `/${parts.slice(0, from).join('/')}`));
    // Every router has a '/', so that alone says nothing of whose it is.
    if (mounted.length || from < parts.length) return placed(mounted.length ? mounted : calls);
  }
  return [];
}

const ASKS = {
  kerckhoffs: { route: 'who may call it, whose rows it gives or changes, and what of the request it trusts', table: 'who may read and write its rows', report: 'whether the report holds' },
  erlang: { route: 'what grows with users or rows, and who waits while it runs', outside: 'what happens when the other side is slow or down', report: 'whether the report holds' },
  itten: { page: 'what a person sees while it loads, when it fails and when there is nothing', report: 'whether the report holds' },
} as const;

// left: how many more there were than a list holds.
export function coverageFor(trade: Inspector, files: Source[], results: Partial<Record<Inspector, InspectorResult>>): { items: Item[]; left: number } {
  const items: Item[] = [];
  const add = (what: string, ask: string, place?: { file: string; line?: number }) => {
    const line = place?.line;
    if (!items.some((i) => i.what === what && i.file === place?.file && i.line === (place && (line ?? 1)))) items.push({ trade, what, ask, ...(place ? { file: place.file, line: line ?? 1 } : {}) });
  };
  const isFile = new Set(files.map((f) => f.file));
  for (const f of results[trade]?.findings ?? []) if (!f.notRun && isFile.has(f.file)) add(`${f.rule} at ${f.file}:${f.line ?? 1}`, ASKS[trade].report, f);
  if (trade !== 'itten')
    for (const r of new Set(results.kerckhoffs?.routes ?? [])) {
      const places = routePlaces(files, r);
      if (!places.length) add(r, ASKS[trade].route);
      for (const p of places) add(r, ASKS[trade].route, p);
    }
  for (const { file, lines } of files) {
    if (trade === 'itten' && PAGE.test(file)) add(`page ${posix.normalize(file)}`, ASKS.itten.page, { file, line: 1 });
    if (trade === 'kerckhoffs' && file.endsWith('.sql'))
      lines.forEach((l, i) => {
        const t = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?["`]?([\w."`]+)/i.exec(l);
        if (t) add(`table ${t[1]!.replace(/["`]/g, '')}`, ASKS.kerckhoffs.table, { file, line: i + 1 });
      });
    if (trade === 'erlang') lines.forEach((l, i) => OUTSIDE.test(l) && add(`outside call at ${file}:${i + 1}`, ASKS.erlang.outside, { file, line: i + 1 }));
  }
  return { items: items.slice(0, MAX_ITEMS), left: Math.max(0, items.length - MAX_ITEMS) };
}

export function lookedAt(item: Item, readers: readonly Reader[]): boolean {
  if (!item.file) return false;
  return readers.some((r) => {
    try {
      const line = item.line ?? 1;
      return r.sawLines(item.file!, line, Math.min(line + DEPTH, r.length(item.file!)));
    } catch {
      return false;
    }
  });
}
