import type { Finding } from '../inspectors/types.js';
import type { AccountsMade } from './accounts.js';
import { type Counted, grewIn, judgeCount, type Route, type Statement, textsOf } from './count.js';

// What was counted of a finding before any fix, kept so that the same can be counted with the fix in, also by a run that
// continues this one. grew: the queries that grew, by the number Postgres gives each; ids: every query of the route.
// rows: what those that grew gave in all; bytes: of the whole answer.
type Sizes = { first: number; few: number; many: number };
export type CountProof = {
  of: Of;
  on: string[];
  reason: string;
  who: string;
  routes: { route: string; admin?: true; ids: string[]; grew: string[]; number: Sizes; rows: Sizes; bytes: Sizes; tables: string[] }[];
  tables: Record<string, number>;
  // small: it holds, and costs a caller next to nothing. streams: the routes whose answer never ends and could be read.
  small?: true;
  streams?: string[];
};
const OFS = ['rows', 'calls', 'index', 'packed', 'waits'] as const;
type Of = (typeof OFS)[number];
// number: of rows or calls, at each of the two sizes of the tables. loose: what stands last before the end is not fixed.
type Pair = { few: number; many: number };
export type CountedAgain = { of: Of; before: Pair; after: Pair; loose?: true };
export type AgainSaid = { state: 'fixed'; on: string[]; counted: CountedAgain } | { state: 'still' | 'unsure'; reason: string };

const OF: Record<string, Of> = { 'unbounded-query': 'rows', 'n-plus-one': 'calls', 'missing-index': 'index', 'oversized-payload': 'packed', 'no-timeout': 'waits' };
const SIZES = ['first', 'few', 'many'] as const;
const n = (x: number) => Math.round(x).toLocaleString('en-US');

// Who the requests were sent as, in words that are the same for the same kind of person in every copy.
export const whoIn = (a: AccountsMade | undefined): string => (a?.people ? [a.people, a.way ?? '', [...a.given].sort().join(' '), (a.rights ?? []).join(' ')].join('|') : 'nobody');

const idsOf = (r: Route) => [...new Set(SIZES.flatMap((s) => r[s]?.statements.map((x) => x.id) ?? []))];
const sizes = (r: Route, of: (statements: Statement[], s: (typeof SIZES)[number]) => number): Sizes => Object.fromEntries(SIZES.map((s) => [s, of(r[s]?.statements ?? [], s)])) as Sizes;
const most = (r: Route, ids: readonly string[], what: (s: Statement) => number) => sizes(r, (all) => Math.max(0, ...all.filter((s) => ids.includes(s.id)).map(what)));
const given = (s: Statement) => s.calls * s.rows;

const NONE: Sizes = { first: 0, few: 0, many: 0 };
// A script or a style of the start page, which reads no table and is asked once.
const fileIn = (counted: Counted, route: string) => textsOf(counted).find((t) => t.file && t.route === route);

// What a count proved of a finding, or undefined: a report it did not see, or could not judge, stays what it was.
export function countProof(f: Finding, all: Finding[], counted: Counted, who: string): CountProof | undefined {
  const said = judgeCount(f, all, counted);
  const of = OF[f.rule];
  if (said.state !== 'seen' || !of) return undefined;
  const routes: CountProof['routes'] = said.on.flatMap((route) => {
    const r = counted.routes.find((x) => x.route === route);
    const file = r ? undefined : fileIn(counted, route);
    if (file) return [{ route, ids: [], grew: [], number: NONE, rows: NONE, bytes: { first: file.sent.bytes, few: file.sent.bytes, many: file.sent.bytes }, tables: [] }];
    if (!r) return [];
    const ids = idsOf(r);
    const grew = of === 'rows' || of === 'calls' ? grewIn(r, of).map(([, , id]) => id) : [];
    const mine = grew.length ? grew : ids;
    return [{ route, ...(r.admin ? { admin: true as const } : {}), ids, grew, number: most(r, mine, (s) => (of === 'calls' ? s.calls : s.rows)), rows: most(r, mine, given), bytes: sizes(r, (_, s) => r[s]?.bytes ?? 0), tables: r.tables }];
  });
  if (!routes.length) return undefined;
  const tables = Object.fromEntries([...new Set(routes.flatMap((r) => r.tables))].flatMap((t) => (counted.tables[t] ? [[t, counted.tables[t]!.rows]] : [])));
  const streams = counted.routes.filter((r) => r.flows).map((r) => r.route);
  return { of, on: said.on, reason: said.reason, who, routes, tables, ...(said.small ? { small: true as const } : {}), ...(of === 'packed' && streams.length ? { streams } : {}) };
}

// A fix that holds leaves nothing of this to chance: anything that could not be counted the same way is no answer.
const NEAR = 0.9;
const unsure = (reason: string): AgainSaid => ({ state: 'unsure', reason: `counted again, it could not be told: ${reason}` });
const still = (reason: string): AgainSaid => ({ state: 'still', reason: `counted again with the change in, ${reason}` });
const bare = (table: string) => table.split('.').at(-1)!;

// mended: every counted finding that a change now in the code is for, f among them. all: every report that could be counted.
export function countAgain(f: Finding, before: CountProof, mended: Finding[], all: Finding[], after: Counted | undefined, who: string): AgainSaid {
  if (!after) return unsure('the VM sent no counts back');
  if (after.why) return unsure(after.why);
  if (who !== before.who) return unsure('the copy could not be asked as the same kind of person as before');
  const grows = before.of === 'rows' || before.of === 'calls';
  const numbers: { before: Sizes; after: Sizes; loose: boolean }[] = [];
  for (const b of before.routes) {
    const r = after.routes.find((x) => x.route === b.route);
    if (!r && before.of === 'packed' && fileIn(after, b.route)) { numbers.push({ before: NONE, after: NONE, loose: false }); continue; }
    if (!r) return unsure(`${b.route} was not asked`);
    if (r.why || !r.first || !r.few || !r.many) return unsure(`${b.route}: ${r.why ?? 'it was not asked with more rows'}`);
    if (Boolean(r.admin) !== Boolean(b.admin)) return unsure('the copy could not be asked as the same kind of person as before');
    for (const t of b.tables) {
      const [had, has] = [before.tables[t] ?? 0, after.tables[t]];
      if (!r.tables.includes(t) || !has) return unsure(`${b.route} no longer reads ${bare(t)}`);
      // Empty both times is the same table twice: what grew did not come from it.
      if (before.tables[t] === 0 && has.rows === 0) continue;
      if (has.why || has.rows < had * NEAR) return unsure(`${bare(t)} held ${n(has.rows)} rows, and ${n(had)} before${has.why ? `: ${has.why}` : ''}`);
    }
    const read = grows ? endsNow(b, r, before.of as 'rows' | 'calls', mended.filter((m) => m.rule === f.rule && m.routes?.includes(b.route)).length) : readsOn(b, r);
    if ('state' in read) return read;
    numbers.push({ before: b.number, after: read.number, loose: r.loose?.some((id) => read.ids.includes(id)) === true });
  }
  if (!grows) {
    const said = judgeCount({ ...f, routes: before.on }, all, after);
    if (said.state === 'seen') return still(said.reason);
    if (said.state !== 'not-seen') return unsure(said.reason);
    // Packed and never flushed, a live stream stands still, and the page that waits for it says nothing.
    for (const route of before.streams ?? []) {
      const now = after.routes.find((r) => r.route === route)?.flows;
      if (now === false) return still(`the live answer of ${route} no longer arrives while it is open`);
      if (now === undefined) return unsure(`the live answer of ${route} was not looked at again`);
    }
    const untold = before.on.find((route) => !said.on.includes(route));
    if (untold) return unsure(`${untold} was not looked at again`);
  }
  const worst = [...numbers].sort((a, b) => b.before.many - a.before.many)[0];
  if (!worst) return unsure('none of its routes was asked');
  const pair = ({ few, many }: Sizes): Pair => ({ few, many });
  return { state: 'fixed', on: before.on, counted: { of: before.of, before: pair(worst.before), after: pair(worst.after), ...(numbers.some((x) => x.loose) ? { loose: true as const } : {}) } };
}

type Was = CountProof['routes'][number];

// For a finding that no query should have changed for: the same rows still come.
function readsOn(b: Was, r: Route): AgainSaid | { number: Sizes; ids: string[] } {
  const ids = idsOf(r);
  const rows = most(r, ids, given);
  if (SIZES.some((s) => rows[s] < b.rows[s] * NEAR)) return still(`${b.route} gave ${n(rows.many)} rows, and ${n(b.rows.many)} before`);
  return { number: most(r, ids, (s) => s.rows), ids };
}

// Fewer queries grow by as many as were mended, and what came in their place still brings the rows to the page.
function endsNow(b: Was, r: Route, what: 'rows' | 'calls', mended: number): AgainSaid | { number: Sizes; ids: string[] } {
  const unit = what === 'calls' ? 'times' : 'rows';
  const now = grewIn(r, what);
  const fresh = now.find(([, , id]) => !b.grew.includes(id));
  const worst = fresh ?? (now.length > b.grew.length - mended ? now[0] : undefined);
  if (worst) return still(`a query of ${b.route} still ${what === 'calls' ? 'ran' : 'gave'} ${n(worst[0])} ${unit}, and ${n(worst[1])} with more rows in the tables`);
  const left = new Set(now.map(([, , id]) => id));
  const steady = (size: 'few' | 'many') => r[size]!.statements.filter((s) => !left.has(s.id));
  const [few, many] = [steady('few'), steady('many')];
  if (few.length !== many.length || few.some((a) => !many.some((s) => s.id === a.id && s[what] <= a[what] * 1.1 && s[what] >= a[what] * NEAR))) return unsure(`the counts of ${b.route} moved, and not with the rows in the tables`);
  const ids = idsOf(r).filter((id) => !b.ids.includes(id));
  const rows = most(r, ids, given);
  const gone = SIZES.find((s) => b.rows[s] > 0 && !rows[s]);
  if (gone) return still(`${b.route} gave no rows where it gave ${n(b.rows[gone])} before`);
  // A count of the rows is one row at any size, and no list.
  if (b.rows.many > 1 && rows.many <= 1) return still(`${b.route} gave one row where it gave ${n(b.rows.many)} before`);
  const bytes = sizes(r, (_, s) => r[s]!.bytes);
  const short = still(`the answer of ${b.route} holds less of each row than before`);
  if (what === 'calls' && SIZES.some((s) => bytes[s] < b.bytes[s] * NEAR)) return short;
  const each = (rs: Sizes, bs: Sizes) => (rs.few > rs.first ? (bs.few - bs.first) / (rs.few - rs.first) : undefined);
  const [was, is] = [each(b.rows, b.bytes), each(rows, bytes)];
  if (what === 'rows' && was !== undefined && is !== undefined && was > 1 && is < was / 2) return short;
  return { number: most(r, ids, (s) => (what === 'calls' ? s.calls : s.rows)), ids };
}

const UNIT: Partial<Record<Of, string>> = { rows: 'rows', calls: 'queries' };
const pairSaid = (of: Of, p: Pair) => `${n(p.few)} ${UNIT[of]}, and ${n(p.many)} with more in the tables`;
// On a page of a fixed size the queries reach its size with the first more rows.
const evenSaid = (of: Of, p: Pair) => (p.few === p.many ? `${n(p.few)} ${UNIT[of]}, and ${n(p.many)} with more` : pairSaid(of, p));
export function countedSaid(p: CountProof): string {
  const at = [...p.routes].sort((a, b) => b.number.many - a.number.many)[0]!;
  return UNIT[p.of] ? `Counted on a copy, ${at.route}: ${pairSaid(p.of, at.number)}` : `Counted on a copy: ${p.reason}`;
}
const MENDED: Partial<Record<Of, string>> = { index: 'Postgres now finds them by an index', packed: 'every long text was sent compressed', waits: 'the request now gives up by itself' };
export const againSaid = (c: CountedAgain): string =>
  `Counted again: ${UNIT[c.of] ? evenSaid(c.of, c.after) : MENDED[c.of]}${c.loose ? '. Its order does not say which of two equal rows comes first, so around the end of the list they can change places' : ''}`;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const str = (v: unknown, max = 300): v is string => typeof v === 'string' && v.length <= max && !/\p{C}/u.test(v);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ROUTE = /^GET \/[\x21-\x7e]{0,200}$/;
const strings = (v: unknown, test = (s: string) => s !== ''): string[] | undefined => (Array.isArray(v) && v.length <= 200 && v.every((x) => str(x) && test(x)) ? (v as string[]) : undefined);
const sizesOf = (v: unknown): Sizes | undefined => ((o) => (num(o.first) && num(o.few) && num(o.many) ? { first: o.first, few: o.few, many: o.many } : undefined))(obj(v));
const pairOf = (v: unknown): Pair | undefined => ((o) => (num(o.few) && num(o.many) ? { few: o.few, many: o.many } : undefined))(obj(v));

// Read back from a record: whole or not at all, since a part of it would let a worse fix hold.
export function countProofOf(v: unknown): CountProof | undefined {
  const o = obj(v);
  const on = strings(o.on, (r) => ROUTE.test(r));
  const of = OFS.find((x) => x === o.of);
  const tables = Object.entries(obj(o.tables));
  if (!of || !on?.length || !str(o.reason, 500) || !str(o.who, 2000) || !Array.isArray(o.routes) || !o.routes.length || o.routes.length > 60 || tables.length > 100 || !tables.every(([k, x]) => str(k) && num(x))) return undefined;
  const routes = o.routes.map((x) => {
    const r = obj(x);
    const [ids, grew, read, number, rows, bytes] = [strings(r.ids), strings(r.grew), strings(r.tables), sizesOf(r.number), sizesOf(r.rows), sizesOf(r.bytes)];
    return str(r.route) && ROUTE.test(r.route) && ids && grew && read && number && rows && bytes ? { route: r.route, ...(r.admin === true ? { admin: true as const } : {}), ids, grew, number, rows, bytes, tables: read } : undefined;
  });
  const streams = o.streams === undefined ? [] : strings(o.streams, (r) => ROUTE.test(r));
  if (!streams) return undefined;
  return routes.every((r) => r !== undefined) ? { of, on, reason: o.reason, who: o.who, routes, tables: Object.fromEntries(tables) as Record<string, number>, ...(o.small === true ? { small: true as const } : {}), ...(streams.length ? { streams } : {}) } : undefined;
}
export function countedAgainOf(v: unknown): CountedAgain | undefined {
  const o = obj(v);
  const [of, before, after] = [OFS.find((x) => x === o.of), pairOf(o.before), pairOf(o.after)];
  return of && before && after ? { of, before, after, ...(o.loose !== undefined ? { loose: true as const } : {}) } : undefined;
}
