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

// Where a route is written: a framework's file for its path, or the line that names its method and the longest
// end of its path, since a router mounted elsewhere holds only the end.
export function routePlace(files: Source[], route: string): { file: string; line: number } | undefined {
  const [method, path] = route.split(' ') as [string, string];
  const own = files.find(({ file }) => {
    const m = /(?:^|\/)app\/(.*\/)?route\.[jt]sx?$/.exec(file);
    const p = /(?:^|\/)pages\/(api\/.*)\.[jt]sx?$/.exec(file);
    const at = m ? `/${m[1] ?? ''}` : p ? `/${p[1]!.replace(/\/index$/, '')}` : undefined;
    return at !== undefined && shape(at) === shape(path);
  });
  if (own) {
    const i = own.lines.findIndex((l) => new RegExp(`export\\b.*\\b${method}\\b`).test(l));
    return { file: own.file, line: i < 0 ? 1 : i + 1 };
  }
  const parts = path.split('/').filter(Boolean);
  for (let from = 0; from <= parts.length; from++) {
    const end = `/${parts.slice(from).join('/')}`;
    if (from === parts.length && parts.length) return undefined;
    const quoted = ["'", '"', '`'].map((q) => `${q}${end}${q}`);
    const called = new RegExp(`\\.(?:${method.toLowerCase()}|all|on|route)\\(|method:|url:`);
    const hits = files.flatMap(({ file, lines }) => lines.flatMap((l, i) => (quoted.some((q) => l.includes(q)) && called.test(l) ? [{ file, line: i + 1, exact: l.includes(`.${method.toLowerCase()}(`) }] : [])));
    const best = hits.filter((h) => h.exact);
    const one = best.length ? best : hits;
    if (one.length === 1) return { file: one[0]!.file, line: one[0]!.line };
    // Two routers with the same end: naming either could tick the wrong one.
    if (one.length) return undefined;
  }
  return undefined;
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
    if (!items.some((i) => i.what === what && i.file === place?.file)) items.push({ trade, what, ask, ...(place ? { file: place.file, line: line ?? 1 } : {}) });
  };
  const isFile = new Set(files.map((f) => f.file));
  for (const f of results[trade]?.findings ?? []) if (!f.notRun && isFile.has(f.file)) add(`${f.rule} at ${f.file}:${f.line ?? 1}`, ASKS[trade].report, f);
  if (trade !== 'itten') for (const r of new Set(results.kerckhoffs?.routes ?? [])) add(r, ASKS[trade].route, routePlace(files, r));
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
