import type { Finding } from '../inspectors/types.js';

// What vmrun/guest/count.mjs counted on a copy, and what it says of Erlang's reports. Numbers of rows, queries and
// bytes, never a time: a VM on a busy Mac is slow for reasons that are not the app's.

export type Statement = { id: string; calls: number; rows: number };
type Numbers = { bytes: number; statements: Statement[] };
type Read = { table: string; by: string[]; found: string[]; whole: boolean; keeps: number; rows: number };
export type Route = { route: string; why?: string; signIn?: true; admin?: true; loose?: string[]; tables: string[]; first?: Numbers; few?: Numbers; many?: Numbers; sent?: { bytes: number; text: boolean; packed: boolean }; reads: Read[] };
// One request, sent while the tables it reads were held: whether a query was seen to wait, and whether it gave up.
type Held = { route: string; held: boolean; reached: boolean; ended: boolean; seconds: number };
// slow: also hold what one request reads, for a report of a pool whose queries may wait for ever.
export type CountInput = { routes: string[]; slow?: true };
export type Counted = { held?: Held; why?: string; tables: Record<string, { rows: number; why?: string }>; routes: Route[] };
export type CountSaid = { state: 'seen' | 'not-seen' | 'not-tried'; reason: string; on: string[] };

const MAX_ROUTES = 60;
export const COUNTS: ReadonlySet<string> = new Set(['unbounded-query', 'n-plus-one', 'missing-index', 'oversized-payload', 'no-timeout']);
export const waitsForQueries = (f: Finding) => f.rule === 'no-timeout' && f.about?.waits === 'pg';
export const countable = (f: Finding) => !f.notRun && COUNTS.has(f.rule) && (f.rule !== 'missing-index' || Boolean(f.about?.table && f.about.columns?.length)) && (f.rule !== 'oversized-payload' || f.about?.payload === 'uncompressed') && (f.rule !== 'no-timeout' || waitsForQueries(f));

const PLAIN = /^GET \/[^*[\](){}?#\s]{0,200}$/;
// The routes the reports are on come first, then the app's others: a missing index names a table and no route.
export const routesToAsk = (findings: Finding[], routes: string[]) => [...new Set([...findings.flatMap((f) => f.routes ?? []), ...routes])].filter((r) => PLAIN.test(r)).slice(0, MAX_ROUTES);

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const str = (v: unknown): v is string => typeof v === 'string' && v.length <= 300;
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

function numbers(v: unknown): Numbers | undefined {
  const o = obj(v);
  if (!o || !num(o.bytes) || !Array.isArray(o.statements)) return undefined;
  const statements = list(o.statements, 100).map(obj);
  return statements.every((s) => s && str(s.id) && num(s.calls) && num(s.rows)) ? { bytes: o.bytes, statements: statements as unknown as Statement[] } : undefined;
}

// Written by a machine that ran the project's code, so only what has the expected form is taken. say: hides and escapes.
export function readCount(text: string, say: (s: string) => string): Counted | undefined {
  let o: Record<string, unknown> | undefined;
  try {
    o = obj(JSON.parse(text));
  } catch {
    return undefined;
  }
  if (o?.format !== 'trimates-count/1') return undefined;
  const tables = Object.fromEntries(Object.entries(obj(o.tables) ?? {}).slice(0, 100).flatMap(([k, v]) => {
    const t = obj(v);
    return t && num(t.rows) ? [[k, { rows: t.rows, ...(str(t.why) ? { why: say(t.why) } : {}) }]] : [];
  }));
  const routes = list(o.routes, MAX_ROUTES).flatMap((v): Route[] => {
    const r = obj(v);
    if (!r || !str(r.route) || !PLAIN.test(r.route)) return [];
    const [first, few, many, sent] = [numbers(r.first), numbers(r.few), numbers(r.many), obj(r.sent)];
    return [{
      route: r.route,
      ...(str(r.why) ? { why: say(r.why) } : {}),
      ...(r.signIn === true ? { signIn: true } : {}),
      ...(r.admin === true ? { admin: true } : {}),
      tables: list(r.tables, 100).filter(str),
      ...(list(r.loose, 100).some(str) ? { loose: list(r.loose, 100).filter(str) } : {}),
      ...(first ? { first } : {}),
      ...(few ? { few } : {}),
      ...(many ? { many } : {}),
      ...(sent && num(sent.bytes) ? { sent: { bytes: sent.bytes, text: sent.text === true, packed: sent.packed === true } } : {}),
      reads: list(r.reads, 100).flatMap((x): Read[] => {
        const t = obj(x);
        return t && str(t.table) && num(t.keeps) && num(t.rows) && typeof t.whole === 'boolean' ? [{ table: t.table, by: list(t.by, 100).filter(str), found: list(t.found, 100).filter(str), whole: t.whole, keeps: t.keeps, rows: t.rows }] : [];
      }),
    }];
  });
  const h = obj(o.held);
  const held = h && str(h.route) && PLAIN.test(h.route) && num(h.seconds) ? { route: h.route, held: h.held === true, reached: h.reached === true, ended: h.ended === true, seconds: h.seconds } : undefined;
  return { ...(held ? { held } : {}), ...(str(o.why) ? { why: say(o.why) } : {}), tables, routes };
}

const n = (x: number) => Math.round(x).toLocaleString('en-US');
const bare = (table: string) => table.split('.').at(-1)!.toLowerCase();
// The tables were filled to three times as many rows between the two countings: what grows with them comes near that,
// and what a limit holds does not move. Between the two it may be a limit that was reached, which says neither.
const GROWS = 2.5;
const STAYS = 1.1;
const FULL = 1000;
// One owner's share of a table filled for all of them is still many.
const MOVED = 100;
// A loop over fixed things is short, and sends as many at any size.
const LOOPS = 10;

// The statements that grew between the two countings: their number at the start, or with few rows, and with many.
export function grewIn({ first, few, many }: Route, what: 'calls' | 'rows'): (readonly [number, number, string])[] {
  if (!first || !few || !many) return [];
  // A query for each item of a page stops growing at the page's size, so it is held against the project's own few rows.
  const from = (what === 'calls' ? first : few).statements;
  return from
    .flatMap((a) => many.statements.filter((b) => b.id === a.id).map((b) => [a[what], b[what], a.id] as const))
    .filter(([a, b]) => b >= GROWS * Math.max(1, a) && b >= (what === 'calls' ? LOOPS : MOVED))
    .sort((a, b) => b[1] - a[1]);
}

function growth(f: Finding, r: Route, claims: number, counted: Counted): CountSaid | string {
  const { first, few, many } = r;
  if (!first || !few || !many) return r.why ?? 'it was not asked with more rows';
  const what = f.rule === 'n-plus-one' ? 'calls' : 'rows';
  const pairs = few.statements.flatMap((a) => many.statements.filter((b) => b.id === a.id).map((b) => [a[what], b[what]] as const));
  const grew = grewIn(r, what);
  const unit = what === 'calls' ? 'times the same query was sent' : 'rows one query gave';
  // Fewer grew than there are reports on this route: which of them it is cannot be told.
  const as = r.admin ? ', asked by an administrator of the copy' : '';
  if (grew.length >= claims) return { state: 'seen', reason: `${unit}: ${n(grew[0]![0])} and, with more rows in the tables, ${n(grew[0]![1])}${as}`, on: [r.route] };
  if (grew.length) return `only ${grew.length} of the ${claims} queries reported there grew with the tables`;
  const short = r.tables.find((t) => counted.tables[t]?.why || (counted.tables[t]?.rows ?? 0) < FULL);
  if (!r.tables.length || short) return `${short ? bare(short) : 'its tables'} could not be filled${short && counted.tables[short]?.why ? `: ${counted.tables[short]!.why}` : ''}`;
  const top = Math.max(0, ...pairs.map(([, b]) => b));
  if (pairs.length !== few.statements.length || pairs.length !== many.statements.length || pairs.some(([a, b]) => b > a * STAYS)) return 'the counts moved, and not with the rows in the tables';
  if (what === 'calls' && top > 1) return `it sent the same query ${n(top)} times however many rows there were`;
  return { state: 'not-seen', reason: `${unit}: ${n(top)}, and the same with three times the rows in the tables${as}`, on: [r.route] };
}

function index(f: Finding, counted: Counted): CountSaid | string {
  const [table, column] = [bare(f.about!.table!), f.about!.columns![0]!.toLowerCase()];
  const at = counted.routes.flatMap((r) => r.reads.filter((x) => bare(x.table) === table && x.by.some((c) => c.toLowerCase() === column)).map((x) => ({ r, x })));
  // Few of many rows, and all of them read to find those. A table read whole for most of its rows needs no index.
  const whole = at.filter(({ x }) => x.whole && x.rows >= 10 * FULL && x.keeps < x.rows / 10);
  if (whole.length) return { state: 'seen', reason: `with ${n(whole[0]!.x.rows)} rows in ${table}, Postgres plans to read every one to find about ${n(whole[0]!.x.keeps)}`, on: [...new Set(whole.map(({ r }) => r.route))] };
  const own = f.routes ?? [];
  const mine = at.filter(({ r }) => own.includes(r.route));
  if (own.length && own.every((o) => mine.some(({ r }) => r.route === o)) && mine.every(({ x }) => x.found.some((c) => c.toLowerCase() === column) && x.rows >= 10 * FULL)) return { state: 'not-seen', reason: `with ${n(mine[0]!.x.rows)} rows in ${table}, Postgres finds them by an index`, on: own };
  return at.length ? `no request showed whether ${table} needs it` : `no request that was answered looks in ${table} by ${f.about!.columns![0]}`;
}

function packed(counted: Counted): CountSaid | string {
  // Below this an app that compresses rightly leaves an answer as it is.
  const big = counted.routes.filter((r) => r.sent?.text && (r.sent.packed || r.sent.bytes >= 4096));
  const plain = big.filter((r) => !r.sent!.packed);
  if (!big.length) return 'no answer was a text long enough to compress';
  if (!plain.length) return { state: 'not-seen', reason: 'every long text it sent was compressed', on: big.map((r) => r.route) };
  if (plain.length < big.length) return 'some of its long texts were compressed and some were not';
  return { state: 'seen', reason: `asked for a compressed answer, it sent ${n(Math.max(...plain.map((r) => r.sent!.bytes)))} bytes of text as they are`, on: plain.map((r) => r.route) };
}

function waits(all: Finding[], counted: Counted): CountSaid | string {
  const h = counted.held;
  if (!h?.held) return 'no table a request reads could be held';
  if (all.filter(waitsForQueries).length > 1) return 'more than one pool is reported, and which one the request used is not known';
  if (!h.reached) return `with its table held, ${h.route} was not seen to wait for Postgres`;
  if (h.ended) return { state: 'not-seen', reason: `with its table held, ${h.route} gave up by itself within ${n(h.seconds)} seconds`, on: [h.route] };
  return { state: 'seen', reason: `with its table held, ${h.route} was still waiting for Postgres after ${n(h.seconds)} seconds`, on: [h.route] };
}

// all: every report that could be counted, since two on one route have to be told apart.
export function judgeCount(f: Finding, all: Finding[], counted: Counted): CountSaid {
  const none = (reason: string): CountSaid => ({ state: 'not-tried', reason, on: [] });
  if (counted.why) return none(counted.why);
  if (f.rule === 'missing-index' || f.rule === 'oversized-payload' || f.rule === 'no-timeout') {
    const said = f.rule === 'missing-index' ? index(f, counted) : f.rule === 'no-timeout' ? waits(all, counted) : packed(counted);
    return typeof said === 'string' ? none(said) : said;
  }
  if (!f.routes?.length) return none('it is on no route that could be asked');
  const said = f.routes.map((route) => {
    const r = counted.routes.find((x) => x.route === route);
    return r ? growth(f, r, all.filter((o) => o.rule === f.rule && o.routes?.includes(route)).length, counted) : 'only plain reading routes are asked';
  });
  const told = said.filter((s): s is CountSaid => typeof s !== 'string');
  const seen = told.filter((s) => s.state === 'seen');
  if (seen.length) return { ...seen[0]!, on: seen.flatMap((s) => s.on) };
  return told.length === said.length ? { ...told[0]!, on: told.flatMap((s) => s.on) } : none(said.find((s): s is string => typeof s === 'string')!);
}

export const behindSignIn = (counted: Counted) => counted.routes.filter((r) => r.signIn).length;
