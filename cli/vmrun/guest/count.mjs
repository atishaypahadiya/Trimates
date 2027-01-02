// What a request costs as the tables grow, counted and not timed, on the copy's own Postgres:
//   node count.mjs <recipe.live.json> <result>
// Each route gets one ordinary GET at a time. The tables it reads are then filled with copies of rows they hold, and
// it is asked again. Nothing the project wrote leaves with the result: names of tables and columns, and numbers.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createBrotliDecompress, createGunzip } from 'node:zlib';

export const FEW = 1000;
export const MANY = 3000;
// So many rows that reading a whole table and finding a few in it by an index are told apart by the planner.
const PLENTY = 20_000;
const MAX_TABLES = 40;
const MAX_FILLED = 300_000;
const REQUEST_MS = 60_000;
const BUDGET_MS = 6 * 60_000;
// On the few rows the copy starts with, an answer is quick or does not come.
const FIRST_MS = 15_000;
// So many requests in a row with no answer, and the app is taken to be gone.
const SILENT = 3;
const NO_TIME = 'the time for it ran out';
const HELD_MS = 60_000;
const MAX_BODY = 256 * 1024 * 1024;
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export class NotOurs extends Error {}

const parsed = (v) => {
  try {
    return /^postgres(?:ql)?:\/\//i.test(v) ? new URL(v) : undefined;
  } catch {
    return undefined;
  }
};

const ours = new WeakSet();
// The app may give its database another encoding, in which a letter of ours swallows the quote after it.
const ENV = { ...process.env, PGCLIENTENCODING: 'UTF8' };
const run = (psql, url, sql, ms) => spawnSync(psql, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', url], { input: sql, encoding: 'utf8', env: ENV, timeout: ms, maxBuffer: 1 << 27 });

// The one way to a database that rows may be written to. It must be the one Trimates made in this copy: on this
// machine, at the address it was made at, the address every setting of the app names, and holding the mark Trimates
// left in it. url is never the app's own setting.
export function claim({ url, env = {}, mark, psql = 'psql' }) {
  const own = parsed(url);
  if (!own || own.hostname !== '127.0.0.1') throw new NotOurs('the database is not on 127.0.0.1');
  const port = (u) => u.port || '5432';
  for (const [name, value] of Object.entries(env)) {
    const at = parsed(String(value));
    if (at && !(LOCAL.has(at.hostname) && port(at) === port(own) && at.pathname === own.pathname && !/[?&](?:host|hostaddr|port|dbname|service)=/i.test(at.search))) throw new NotOurs(`${name} names another database than the copy's own`);
    if (/^(?:PG|DB_|DATABASE_|POSTGRES_)HOST(?:ADDR)?$/.test(name) && !LOCAL.has(String(value))) throw new NotOurs(`${name} names another machine than the copy's own`);
  }
  if (!/^[0-9a-f]{32}$/.test(mark ?? '')) throw new NotOurs('there is no mark to know the copy\'s own database by');
  const r = run(psql, url, `select current_setting('trimates.copy', true), host(inet_server_addr())`, 10_000);
  if (r.status !== 0) throw new NotOurs('the database could not be asked whether it is the copy\'s own');
  if (r.stdout.trim() !== `${mark}|127.0.0.1`) throw new NotOurs('the database does not hold the mark of the copy\'s own');
  const stats = new URL(url);
  stats.pathname = '/trimates';
  const db = Object.freeze({ url, stats: stats.href, psql });
  ours.add(db);
  return db;
}

function sql(db, text, { ms = 60_000, on = db.url } = {}) {
  if (!ours.has(db)) throw new NotOurs('rows go only to a database that was claimed');
  const r = run(db.psql, on, text, ms);
  if (r.status !== 0) throw new Error(/ERROR:\s*(.*)/.exec(r.stderr ?? '')?.[1]?.slice(0, 200) ?? 'the database gave no answer');
  return r.stdout;
}
export const rowsOf = (db, query, o) => JSON.parse(sql(db, `select coalesce(json_agg(t), '[]') from (${query}) t`, o).trim() || '[]');

const name = (s) => `"${String(s).replace(/"/g, '""')}"`;
// The app may turn standard_conforming_strings off in its own database, and a backslash in one of its rows would then
// end a plain quote early. This form reads the same either way.
export const text = (s) => `E'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
const full = (t) => `${name(t.schema)}.${name(t.table)}`;

export function tableOf(db, schema, table) {
  const [found] = rowsOf(db, `select c.oid::int as oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = ${text(schema)} and c.relname = ${text(table)} and c.relkind = 'r'`);
  if (!found) return undefined;
  const { oid } = found;
  return {
    schema,
    table,
    columns: rowsOf(db, `select a.attname as name, format_type(a.atttypid, null) as type, a.attnum as n, a.atttypmod as mod, a.attgenerated <> '' as made, pg_get_serial_sequence(${text(full({ schema, table }))}, a.attname) as seq from pg_attribute a where a.attrelid = ${oid} and a.attnum > 0 and not a.attisdropped order by a.attnum`),
    unique: rowsOf(db, `select i.indkey::int2[] as cols, i.indisprimary as key from pg_index i where i.indrelid = ${oid} and (i.indisunique or i.indisexclusion)`),
    links: rowsOf(db, `select k.conkey as cols, k.confkey as theirs, p.relname as parent, n.nspname as schema from pg_constraint k join pg_class p on p.oid = k.confrelid join pg_namespace n on n.oid = p.relnamespace where k.conrelid = ${oid} and k.contype = 'f'`),
  };
}
export const allTables = (db) => rowsOf(db, `select n.nspname as schema, c.relname as table from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%' limit 300`).map((t) => tableOf(db, t.schema, t.table)).filter(Boolean);
export const rowsWith = (db, t, c, value) => rowsOf(db, `select * from ${full(t)} where ${name(c.name)} = ${text(value)} limit 2`);
const countOf = (db, t) => Number(sql(db, `select count(*) from ${full(t)}`).trim());

// A value for a copy that no row has yet, by the column's type, or undefined for a type with no such value.
function fresh(c) {
  const col = `t.${name(c.name)}`;
  if (/^(?:smallint|integer|bigint|numeric)$/.test(c.type)) return `(m.${name(c.name)} + r.n)`;
  if (c.type === 'uuid') return 'gen_random_uuid()';
  if (/^(?:text|character varying|character)$/.test(c.type)) return c.mod > 4 ? `left(${col}, greatest(0, ${c.mod - 4} - 14)) || '-' || r.tag` : `${col} || '-' || r.tag`;
  if (/^timestamp/.test(c.type)) return `${col} + r.n * interval '1 microsecond'`;
  return undefined;
}

// Fills a table up to a number of rows with copies of its own, each new only where it must be. What a row belongs to
// stays, so one owner's rows grow with the table; spread shares the copies out over the rows of the parents instead.
// more: so many beside those there are, instead. set: columns given one value in every copy, by name.
export function fill(db, t, upTo, { spread = false, more = 0, set = {} } = {}) {
  const had = countOf(db, t);
  if (!had) return { rows: 0, why: 'it is empty in the copy' };
  const need = more ? Math.min(more, had) : upTo - had;
  if (need <= 0) return { rows: had };
  const linked = new Set(t.links.flatMap((l) => l.cols));
  const changed = new Map(Object.entries(set).map(([c, v]) => [c, `${text(v)}::${t.columns.find((x) => x.name === c).type}`]));
  for (const u of t.unique) {
    const cols = u.cols.map((n) => t.columns.find((c) => c.n === n));
    if (cols.some((c) => !c)) return { rows: had, why: 'one of its rules is on more than plain columns' };
    if (cols.some((c) => changed.has(c.name))) continue;
    const c = cols.find((x) => !linked.has(x.n) && !x.made && fresh(x));
    if (!c) return { rows: had, why: 'one of its rules lets no copy of a row in' };
    changed.set(c.name, fresh(c));
  }
  const parents = [];
  if (spread) for (const [i, l] of t.links.entries()) if (l.cols.length === 1 && !t.unique.some((u) => u.cols.includes(l.cols[0]) && u.cols.length === 1)) {
    const c = t.columns.find((x) => x.n === l.cols[0]);
    const parent = tableOf(db, l.schema, l.parent);
    const theirs = parent?.columns.find((x) => x.n === l.theirs[0]);
    if (!c || !theirs || changed.has(c.name)) continue;
    parents.push(`cross join (select array_agg(v) as v from (select ${name(theirs.name)} as v from ${full(parent)} limit 1000) x) p${i}`);
    changed.set(c.name, `coalesce(p${i}.v[1 + r.n % greatest(1, cardinality(p${i}.v))], t.${name(c.name)})`);
  }
  const cols = t.columns.filter((c) => !c.made);
  const top = [...changed].filter(([, v]) => v.startsWith('(m.')).map(([c]) => `max(${name(c)}) as ${name(c)}`);
  try {
    sql(db, `set statement_timeout = '60s';
insert into ${full(t)} (${cols.map((c) => name(c.name)).join(', ')}) overriding system value
select ${cols.map((c) => changed.get(c.name) ?? `t.${name(c.name)}`).join(', ')}
from (select x.*, row_number() over (order by g) as n, to_hex((extract(epoch from clock_timestamp()) * 1000)::bigint % 1048576) || to_hex(row_number() over (order by g)) as tag from (select o.ctid as at, g from ${full(t)} o cross join generate_series(1, ${Math.ceil(need / had)}) g order by g limit ${need}) x) r
join ${full(t)} t on t.ctid = r.at
${top.length ? `cross join (select ${top.join(', ')} from ${full(t)}) m` : ''}
${parents.join('\n')};
${[...changed.keys()].map((c) => [c, t.columns.find((x) => x.name === c).seq]).filter(([, s]) => s).map(([c, s]) => `select setval(${text(s)}::regclass, greatest((select max(${name(c)}) from ${full(t)}), (select last_value from ${s})));\n`).join('')}analyze ${full(t)};`, { ms: 90_000 });
  } catch (error) {
    return { rows: had, why: `the database let no copies in (${error.message})` };
  }
  const rows = countOf(db, t);
  return { rows, added: rows - had };
}

const seenBy = (db) => new Map(rowsOf(db, `select s.queryid::text as id, s.query, s.calls, s.rows from pg_stat_statements s join pg_database d on d.oid = s.dbid join pg_roles r on r.oid = s.userid where d.datname = ${text(new URL(db.url).pathname.slice(1))} and r.rolname = current_user`, { on: db.stats }).map((s) => [s.id, s]));

// What every browser offers. It is kept beside each size, so that a reader can tell an app that was not asked for a
// compressed answer from one that was and sent it as it is.
export const ASKED = 'gzip, br';
const isText = (type) => /^(?:text\/|application\/(?:json|javascript|xml)\b|[\w.-]+\/[\w.-]+\+(?:json|xml)\b)/i.test(type);
const sentOf = (a) => ({ bytes: a.bytes, text: isText(a.type), packed: a.encoded, asked: ASKED });
const MAX_PAGE = 2 * 1024 * 1024;
const MAX_FILES = 30;
const A_PATH = /^\/[\w./@~+%-]{1,200}$/;

// The scripts and styles that the app's own start page loads, from the app itself: what a phone waits for first.
// whole: every one the page names came, to its end.
export async function pageFiles(base, headers = {}, until = Infinity, most = MAX_FILES) {
  let at = '/';
  let page;
  for (let hops = 0; hops < 3; hops++) {
    page = await get(base, at, headers, FIRST_MS, true);
    if (!(page.status >= 300 && page.status < 400 && page.to)) break;
    const to = new URL(page.to, new URL(at, base));
    if (to.origin !== new URL(base).origin) break;
    at = to.pathname + to.search;
  }
  if (page.status !== 200 || !/^text\/html\b/i.test(page.type)) return { files: [], whole: false };
  const paths = new Set();
  // What stands past the part that was kept, or past where the answer broke off, may name more files.
  let whole = page.whole === true && page.bytes <= MAX_PAGE;
  for (const [tag, name] of (page.body ?? '').replace(/<!--[^]*?-->/g, '').matchAll(/<(script|link)\b[^>]*>/gi)) {
    const attr = (key) => new RegExp(`\\s${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);
    if (name.toLowerCase() === 'link' && !/\b(?:stylesheet|modulepreload)\b/i.test(attr('rel') ?? '')) continue;
    const from = attr(name.toLowerCase() === 'link' ? 'href' : 'src');
    let url;
    try { url = from && new URL(from, new URL(at, base)); } catch {}
    if (url?.origin !== new URL(base).origin) continue;
    if (A_PATH.test(url.pathname)) paths.add(url.pathname + url.search);
    else whole = false;
  }
  const files = [];
  for (const path of [...paths].slice(0, most)) {
    if (Date.now() > until) break;
    const a = await get(base, path, { ...headers, 'accept-encoding': ASKED }, FIRST_MS);
    // An app that answers every path with its page has no such file.
    if (a.status === 200 && !/^text\/html\b/i.test(a.type)) files.push({ path: path.split('?')[0], ...sentOf(a) });
    whole &&= a.whole === true;
  }
  return { files, whole: whole && files.length === paths.size };
}

// Whether something of a live stream can be read while it is still open, by a caller that offers to take it compressed:
// one that is packed and never flushed has sent its first bytes, and says nothing.
export function flows(base, path, headers = {}, ms = 4000) {
  return new Promise((done) => {
    let req;
    const end = (said) => { clearTimeout(late); done(said); req.destroy(); };
    const late = setTimeout(() => end(false), ms);
    req = request(new URL(path, base), { method: 'GET', agent: false, headers: { 'user-agent': 'trimates', accept: 'text/event-stream', ...headers, 'accept-encoding': ASKED } }, (res) => {
      const how = res.headers['content-encoding'];
      const read = how === 'gzip' ? res.pipe(createGunzip()) : how === 'br' ? res.pipe(createBrotliDecompress()) : res;
      for (const s of new Set([res, read])) s.on('error', () => end(false));
      read.on('data', (d) => d.length && end(true));
      read.on('end', () => end(false));
    });
    req.on('error', () => end(false));
    req.end();
  });
}

export function get(base, path, headers = {}, ms = REQUEST_MS, keep = false) {
  return new Promise((done) => {
    const url = new URL(path, base);
    // A stream of events starts its answer and never ends it, and may send something often enough to look alive.
    const late = setTimeout(() => { done({ status: 0, bytes: 0, type: '', encoded: false, to: '', open: begun }); req.destroy(); }, ms);
    let begun = false;
    const req = request(url, { method: 'GET', agent: false, headers: { 'user-agent': 'trimates', accept: 'text/html,application/json;q=0.9,*/*;q=0.8', ...headers } }, (res) => {
      let bytes = 0;
      const kept = [];
      begun = true;
      const answer = () => { clearTimeout(late); done({ status: res.statusCode ?? 0, whole: res.complete, bytes, type: String(res.headers['content-type'] ?? ''), encoded: Boolean(res.headers['content-encoding']), to: String(res.headers.location ?? ''), ...(res.statusCode === 429 ? { again: againIn(res.headers) } : {}), ...(keep ? { body: Buffer.concat(kept).toString('utf8') } : {}) }); };
      res.on('data', (d) => { bytes += d.length; if (keep && bytes <= MAX_PAGE) kept.push(d); if (bytes > MAX_BODY) res.destroy(); });
      res.on('end', answer);
      res.on('error', answer);
      res.on('close', answer);
    });
    req.on('error', () => { clearTimeout(late); done({ status: 0, bytes: 0, type: '', encoded: false, to: '' }); });
    req.end();
  });
}

// An app may allow each address so many requests a minute, and what ran before the counting has used them up.
const MAX_WAIT_MS = 90_000;
// All waits of a run together: half of its time, so that what is asked after them still has the other half.
const MOST_WAITS_MS = BUDGET_MS / 2;
// So many waits that did not help, and none is tried any more.
const IN_VAIN = 2;
// In how many milliseconds the app says to come back, in the forms its limiter may say it; undefined where it does not.
function againIn(h) {
  const s = (v) => (/^\s*\d+(?:\.\d+)?\s*$/.test(v ?? '') ? Number(v) : undefined);
  const at = (v) => { const n = s(v); return n === undefined || n < 1e9 ? n : (n < 1e12 ? n : n / 1000) - Date.now() / 1000; };
  const date = Date.parse(h['retry-after'] ?? '');
  const told = s(h['retry-after']) ?? (Number.isNaN(date) ? undefined : (date - Date.now()) / 1000) ?? at(h['ratelimit-reset']) ?? s(/\b(?:reset|t)=(\d+)/.exec(h.ratelimit ?? '')?.[1]) ?? at(h['x-ratelimit-reset']);
  return told === undefined ? undefined : Math.max(0, told) * 1000 + 250;
}

// lets: { until, left, vain }: the end of the run, what is left for waits, and how many did not help.
export const waits = (until, left = MOST_WAITS_MS) => ({ until, left, vain: 0 });
export async function getWhenLet(base, path, headers, ms, lets) {
  const first = await get(base, path, headers, ms);
  if (first.status !== 429 || first.again === undefined) return first;
  if (lets.vain >= IN_VAIN || first.again > Math.min(MAX_WAIT_MS, lets.left) || Date.now() + first.again > lets.until) return { ...first, spent: true };
  lets.left -= first.again;
  await sleep(first.again);
  const then = await get(base, path, headers, ms);
  if (then.status === 429) lets.vain++;
  return { ...then, waited: true };
}

// signIn: an answer that says to sign in first, which no request here can. To somebody signed in, a 403 says something
// else: most often that it is for people with more rights.
export function refusal({ status, to, open, spent }, signedIn = false) {
  if (open) return { endless: true, why: 'it began an answer and did not end it' };
  if (status >= 200 && status < 300) return undefined;
  if (status === 403 && signedIn) return { rights: true, why: 'it turned away the person made here, who was signed in (403)' };
  if (status === 401 || status === 403 || (status >= 300 && status < 400 && /(?:log|sign)[-_]?in|auth/i.test(to))) return { signIn: true, why: `it asks for a sign-in (${status})` };
  return status ? { why: `it answered ${status}${status === 429 ? `, too many requests${spent ? ', and there was no time left to wait for it' : ''}` : ''}` } : { silent: true, why: 'it did not answer' };
}

const READS = /^\s*(?:select|with|\()/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Asked twice, and of each statement the smaller count is taken: a job of the app's that runs beside one of them is not
// the request's.
async function cost(db, base, path, headers, ms, lets) {
  const took = [];
  let answer;
  for (let i = 0; i < 2; i++) {
    let before = seenBy(db);
    answer = await getWhenLet(base, path, headers, ms, lets);
    // What the app did during a wait is not this request's.
    if (answer.waited && answer.status !== 429) {
      before = seenBy(db);
      answer = await get(base, path, headers, ms);
    }
    const no = refusal(answer, Boolean(headers.cookie || headers.authorization));
    if (no) return no;
    await sleep(100);
    took.push(new Map([...seenBy(db)].map(([id, s]) => [id, { query: s.query, calls: s.calls - (before.get(id)?.calls ?? 0), rows: s.rows - (before.get(id)?.rows ?? 0) }]).filter(([, s]) => s.calls > 0)));
  }
  const asked = [...took[0]].flatMap(([id, a]) => {
    const b = took[1].get(id);
    return b ? [{ id, query: a.query, calls: Math.min(a.calls, b.calls), rows: Math.min(a.rows, b.rows) }] : [];
  });
  return { bytes: answer.bytes, asked };
}

// Which tables a statement reads and how: every row of it, or only those an index finds; by which of its own columns; how
// many rows it keeps. gave: how many rows it gave when it was asked. A limit is at least that, so where a table keeps no
// more for the usual caller, the limit does not end the reading early.
const ALL_FIRST = new Set(['Sort', 'Aggregate', 'Hash', 'WindowAgg']);
export function readsIn(plan, gave = 0) {
  const out = [];
  const walk = (node, joins, above) => {
    const type = node['Node Type'];
    const limit = type === 'Limit' ? 'limit' : ALL_FIRST.has(type) ? undefined : above && (type === 'Nested Loop' || / Join$/.test(type)) ? 'join' : above;
    const cond = [node['Hash Cond'], node['Join Filter'], node['Merge Cond']].filter(Boolean);
    const here = cond.length ? [...joins, ...cond] : joins;
    if (node['Relation Name']) out.push({ schema: node.Schema ?? 'public', table: node['Relation Name'], whole: (type === 'Seq Scan' || (/^Index/.test(type) && !node['Index Cond'])) && limit !== 'join' && !(limit && gave < node['Plan Rows']), cond: [node['Index Cond'], node['Recheck Cond']].filter(Boolean).join(' '), keeps: node['Plan Rows'], own: [node.Filter, node['Index Cond'], node['Recheck Cond']].filter(Boolean).join(' '), joins: joins.join(' '), alias: node.Alias ?? node['Relation Name'] });
    for (const k of node.Plans ?? []) walk(k, here, limit);
  };
  walk(plan, [], undefined);
  return out;
}
const wordIn = (where, word) => new RegExp(`(?<![\\w".])"?${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?(?![\\w"(])`).test(where.replace(/'(?:[^']|'')*'/g, "''"));
export const askedBy = (read, columns) => columns.filter((c) => {
  const word = `"?${read.alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?\\."?${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?(?![\\w"])`;
  return wordIn(read.own, c) || new RegExp(`(?<![\\w"])${word}`).test(`${read.own} ${read.joins}`);
});

function rawPlan(db, query) {
  if (!READS.test(query) || /;\s*\S/.test(query)) return undefined;
  try {
    return JSON.parse(sql(db, `explain (generic_plan, verbose, format json) ${query}`))[0].Plan;
  } catch {
    return undefined;
  }
}
const planOf = (db, query, gave) => ((plan) => plan && readsIn(plan, gave))(rawPlan(db, query));

// Whether a limit cuts rows sorted by nothing that is different in each: which of two equal ones is left out is then
// chance. Only where the plan shows the sort: an index that gives the order says nothing here.
const PASSES = new Set(['Result', 'Gather Merge', 'Subquery Scan', 'LockRows', 'ProjectSet']);
export function endsLoose(plan, tables) {
  let node = plan;
  while (node && node['Node Type'] !== 'Limit') node = node.Plans?.length === 1 ? node.Plans[0] : undefined;
  node = node?.Plans?.[0];
  while (node && PASSES.has(node['Node Type'])) node = node.Plans?.[0];
  if (!node || !/Sort$/.test(node['Node Type'])) return false;
  const keys = node['Sort Key'].map((k) => k.replace(/ (?:ASC|DESC|NULLS FIRST|NULLS LAST|USING \S+)/g, '').replace(/[()"]/g, '').split('.').slice(-2).join('.').toLowerCase());
  return !readsIn(node).some((r) => tables.find((t) => t.schema === r.schema && t.table === r.table)?.unique.some((u) => u.cols.every((c) => {
    const column = tables.find((t) => t.schema === r.schema && t.table === r.table).columns.find((x) => x.n === c)?.name.toLowerCase();
    return column && (keys.includes(`${r.alias.toLowerCase()}.${column}`) || keys.includes(column));
  })));
}

// The rows a :name in a path can stand for, the oldest and the newest, which are those given to a person made here: of the table the part before it names, its key, or the column so named.
export function idsFor(db, path, tables) {
  const parts = path.split('/');
  const picks = [];
  for (const [i, p] of parts.entries()) {
    if (!p.startsWith(':')) continue;
    const word = (parts[i - 1] ?? '').replace(/-/g, '_').toLowerCase();
    const forms = new Set([word, `${word}s`, word.replace(/s$/, ''), word.replace(/ies$/, 'y'), word.replace(/es$/, '')].filter(Boolean));
    const t = tables.find((x) => forms.has(x.table.toLowerCase()) || forms.has(x.table.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()));
    const key = t?.unique.find((u) => u.key && u.cols.length === 1);
    const col = t?.columns.find((c) => c.name.toLowerCase() === p.slice(1).replace(/\W.*$/, '').toLowerCase()) ?? t?.columns.find((c) => c.n === key?.cols[0]);
    if (!col) return [];
    picks.push(rowsOf(db, `select ${name(col.name)}::text as v from ${full(t)} where ${name(col.name)} is not null order by ctid limit 3`).concat(rowsOf(db, `select ${name(col.name)}::text as v from ${full(t)} where ${name(col.name)} is not null order by ctid desc limit 3`)).map((r) => r.v));
  }
  const tries = Math.max(0, ...picks.map((p) => p.length));
  return Array.from({ length: tries }, (_, n) => { let k = 0; return parts.map((p) => (p.startsWith(':') ? encodeURIComponent(picks[k][n % picks[k++].length] ?? '') : p)).join('/'); });
}

// Each statement by the number Postgres gives it, never by its words: how often it ran, and the rows it gave each time.
const numbers = (c) => ({ bytes: c.bytes, statements: c.asked.filter((s) => READS.test(s.query)).slice(0, 60).map((s) => ({ id: s.id, calls: s.calls, rows: Math.round(s.rows / s.calls) })) });

// session: how one of the two people made in the copy signs in, where there is one.
const HOLDER = 'trimates-hold';
// One request while the tables it reads are locked, which is a database that does not answer. No time is measured: a
// request with a limit of its own ends, and one without waits for as long as they are held.
// reached: whether a query of someone else's was seen to wait for them.
export async function hold(db, tables, base, path, { headers, ms = HELD_MS } = {}) {
  const held = `select count(*)::int as n from pg_locks l join pg_stat_activity a using (pid) where a.application_name = ${text(HOLDER)} and l.mode = 'AccessExclusiveLock' and l.granted and l.relation is not null`;
  const waiting = `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and application_name <> ${text(HOLDER)}`;
  const ask = (q) => rowsOf(db, q, { ms: 10_000 })[0].n;
  ask(held);
  const holder = spawn(db.psql, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db.url], { stdio: ['pipe', 'ignore', 'ignore'], env: { ...ENV, PGAPPNAME: HOLDER } });
  holder.on('error', () => {});
  holder.stdin.on('error', () => {});
  holder.stdin.end(`set lock_timeout = '10s'; begin; lock table ${tables.map(full).join(', ')} in access exclusive mode; select pg_sleep(${Math.ceil(ms / 1000) + 60});`);
  try {
    let locked = false;
    for (let i = 0; i < 60 && !locked; i++) if (!(locked = ask(held) >= tables.length)) await sleep(200);
    if (!locked) return { held: false, reached: false, ended: false };
    let ended = false;
    const req = request(new URL(path, base), { agent: false, headers: { 'user-agent': 'trimates', accept: 'text/html,application/json;q=0.9,*/*;q=0.8', ...headers } }, (res) => { res.resume(); res.on('close', () => { ended = true; }); });
    req.on('error', () => { ended = true; });
    req.end();
    let reached = false;
    let last = 0;
    for (const until = Date.now() + ms; Date.now() < until && !ended; await sleep(300)) {
      last = ask(waiting);
      reached ||= last > 0;
    }
    // Still waiting, and not for the tables: for something else.
    const still = ended || ask(waiting) > 0;
    const gone = ended;
    req.destroy();
    return { held: true, reached: reached && still, ended: gone };
  } finally {
    // Its connection, and not only psql: the sleep would hold the tables without it.
    rowsOf(db, `select pg_terminate_backend(pid) as n from pg_stat_activity where application_name = ${text(HOLDER)}`, { ms: 10_000 });
    holder.kill();
  }
}

export async function count({ url: base, routes, env = {}, mark, database, psql, session, chief, slow = false, budget = BUDGET_MS, patience = FIRST_MS, keep = () => {} }) {
  const headersOf = (s) => ({ ...(s?.cookie ? { cookie: s.cookie } : {}), ...(s?.bearer ? { authorization: `Bearer ${s.bearer}` } : {}) });
  const own = headersOf(session);
  // What turned an ordinary person away is asked as somebody with admin rights, and told as that.
  const headersFor = (one) => (one.admin ? headersOf(chief) : own);
  const until = Date.now() + budget;
  const lets = waits(until);
  const db = claim({ url: database, env, mark, psql });
  const all = allTables(db);
  const out = [];
  const open = [];
  const reads = new Map();
  const tables = {};
  // What is known so far, for when this is stopped from outside before its end.
  const save = () => keep({ format: 'trimates-count/1', tables, routes: out.map((o) => (o.why || o.many ? o : { ...o, why: NO_TIME })) });
  // Half of the time is for the same routes with more rows.
  const firstUntil = Date.now() + budget / 2;
  let silent = 0;
  let streams = 0;
  for (const route of routes) {
    const [method, path] = [route.slice(0, route.indexOf(' ')), route.slice(route.indexOf(' ') + 1)];
    const one = { route };
    out.push(one);
    if (method !== 'GET' || /[*[\](){}?]/.test(path)) { one.why = 'only plain reading routes are asked'; continue; }
    if (silent >= SILENT || Date.now() > firstUntil + MOST_WAITS_MS - lets.left) { one.why = silent >= SILENT ? 'the app had stopped answering' : NO_TIME; continue; }
    const tries = path.includes('/:') ? idsFor(db, path, all) : [path];
    if (!tries.length) { one.why = 'no row in the copy says what its id could be'; continue; }
    let best;
    for (const at of tries) {
      let c = await cost(db, base, at, headersFor(one), patience, lets);
      if (c.rights && chief && !best) {
        one.admin = true;
        c = await cost(db, base, at, headersFor(one), patience, lets);
        if (!c.asked) delete one.admin;
      }
      delete c.rights;
      silent = c.silent ? silent + 1 : 0;
      if (c.endless && streams++ < 3) one.flows = await flows(base, at, headersFor(one));
      if (c.silent || c.endless) { delete c.silent; delete c.endless; if (!best) Object.assign(one, c); break; }
      if (!c.asked) { if (!best) Object.assign(one, c); if (c.signIn && !session) break; continue; }
      const total = c.asked.reduce((n, s) => n + s.rows, 0);
      if (!best || total > best.total) best = { at, c, total };
    }
    if (!best) continue;
    delete one.why;
    delete one.signIn;
    if (!best.c.asked.length) { one.why = 'it asked the database nothing, or kept its answer'; }
    one.first = numbers(best.c);
    one.tables = [];
    for (const s of best.c.asked) for (const r of planOf(db, s.query) ?? []) {
      const key = `${r.schema}.${r.table}`;
      if (!one.tables.includes(key)) one.tables.push(key);
      reads.set(key, all.find((t) => t.schema === r.schema && t.table === r.table));
    }
    one.unread = best.c.asked.some((s) => READS.test(s.query) && !planOf(db, s.query)) || undefined;
    open.push({ one, at: best.at, asked: best.c.asked });
    save();
  }
  save();
  const gave = new Map();
  const grow = (upTo, o) => {
    // A parent first, so there are rows to share the copies out over.
    const list = [...reads].filter(([, t]) => t).slice(0, MAX_TABLES);
    if (o?.spread) for (const [, t] of list) for (const l of t.links) { const p = all.find((x) => x.schema === l.schema && x.table === l.parent); if (p) fill(db, p, FEW); }
    for (const [key, t] of list) {
      const was = tables[key]?.was ?? countOf(db, t);
      const to = was > FEW ? was * (upTo / FEW) : upTo;
      const got = to > MAX_FILLED ? { rows: was, why: 'it holds too many rows already' } : fill(db, t, to, o);
      tables[key] = { was, rows: got.rows, ...(got.why ?? tables[key]?.why ? { why: got.why ?? tables[key].why } : {}) };
    }
  };
  for (const [size, upTo] of [['few', FEW], ['many', MANY]]) {
    grow(upTo);
    for (const { one, at } of open) {
      if (one.why || Date.now() > until) { one.why ??= NO_TIME; continue; }
      const c = await cost(db, base, at, headersFor(one), REQUEST_MS, lets);
      if (!c.asked) { one.why = `with ${upTo.toLocaleString('en-US')} rows ${c.why}`; continue; }
      one[size] = numbers(c);
      gave.set(one, new Map(c.asked.map((s) => [s.id, Math.round(s.rows / s.calls)])));
      save();
    }
  }
  for (const { one, at } of open) {
    if (Date.now() > until) break;
    const a = await getWhenLet(base, at, { ...headersFor(one), 'accept-encoding': ASKED }, REQUEST_MS, lets);
    if (!refusal(a)) one.sent = sentOf(a);
  }
  const page = Date.now() < until ? await pageFiles(base, own, until) : { files: [] };
  if (Date.now() < until) {
    grow(PLENTY, { spread: true });
    for (const { one, asked } of open) {
      const loose = asked.filter((s) => gave.get(one)?.get(s.id) > 1 && endsLoose(rawPlan(db, s.query), all)).map((s) => s.id);
      if (loose.length) one.loose = loose;
      one.reads = asked.flatMap((s) => planOf(db, s.query, gave.get(one)?.get(s.id)) ?? []).slice(0, 60).map((r) => {
        const t = reads.get(`${r.schema}.${r.table}`);
        return { table: `${r.schema}.${r.table}`, by: askedBy(r, t?.columns.map((c) => c.name) ?? []), found: askedBy({ ...r, own: r.cond, joins: '' }, t?.columns.map((c) => c.name) ?? []), whole: r.whole, keeps: r.keeps, rows: tables[`${r.schema}.${r.table}`]?.rows ?? 0 };
      });
    }
  }
  // Last, since the app may not come back from it.
  let held;
  const first = open.find(({ one }) => one.tables.length && one.tables.every((t) => reads.get(t)));
  if (slow && first) {
    try {
      held = { route: first.one.route, seconds: HELD_MS / 1000, ...(await hold(db, first.one.tables.map((t) => reads.get(t)), base, first.at, { headers: headersFor(first.one) })) };
    } catch {}
  }
  return { format: 'trimates-count/1', tables, routes: out, ...(page.files.length ? { page: { files: page.files } } : {}), ...(held ? { held } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , live, out, signedIn, asAdmin] = process.argv;
  const { PG_URL } = await import('./start.mjs');
  const r = JSON.parse(readFileSync(live, 'utf8'));
  let result;
  const held = (f) => {
    try {
      return JSON.parse(readFileSync(f, 'utf8'));
    } catch {}
  };
  const [session, chief] = [held(signedIn), held(asAdmin)];
  try {
    result = await count({ keep: (so) => writeFileSync(out, JSON.stringify(so)), url: r.url, routes: r.count.routes, env: r.env, mark: r.mark, database: PG_URL, session, chief, slow: r.count.slow === true });
  } catch (error) {
    result = { format: 'trimates-count/1', why: error instanceof NotOurs ? `nothing was filled: ${error.message}` : 'the counting stopped', tables: {}, routes: [] };
    process.stderr.write(`count: ${error.message}\n`);
  }
  writeFileSync(out, JSON.stringify(result));
}
