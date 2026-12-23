// What a followed route says about the questions the route checks ask: is
// the caller known here, what does this call write, is it limited. Every
// answer is yes, no, or that it could not be told and why; a check reports
// the last by route (notJudged), and never as safe.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { projectOf } from '../refs.js';
import { finding, fingerprint } from '../../core/finding.js';
import { checked } from '../extension.js';
import { apps } from './index.js';
import { alts, chain, within, shape, isStr, settled, x, keepEither, holdsAny, reaches } from './values.js';
import { specOf, HARMLESS } from './known.js';

// ---- Where values come from ----

// Headers that say nothing of who is asking.
const NOT_CREDENTIAL = /^(?:content-.*|accept.*|user-agent|host|origin|referer|sec-.*|cf-.*|x-forwarded-.*|x-real-ip|forwarded|true-client-ip|x-client-ip|if-.*|range|cache-control|x-request-id|x-requested-with|connection|upgrade.*|traceparent|dnt|x-timezone|x-locale|via)$/;
const SECRETISH = /token|secret|signature|\bsig\b|hmac|otp|passw|\bcode\b|\bpin\b|api_?key|\bkey\b|nonce|ticket|invite|magic|challenge|credential|assertion/i;
const DECODE = /decode|parse|split|atob|base64|unsafe/i;

const isInput = (v) => v.k === 'x' && !!v.src && !v.verified;
// Something the caller proves who they are with.
export function credential(v) {
  if (v.cred || v.k === 'ctx' || v.k === 'hreq' || v.session) return true;
  if (!isInput(v)) return false;
  const { in: where, path } = v.src;
  if (where === 'cookie') return true;
  if (where === 'header') return !path.length || !NOT_CREDENTIAL.test(path[0]);
  return SECRETISH.test(path.at(-1) ?? '');
}
const opens = (v) => v.k === 'ctx' || v.k === 'hreq' || !!v.cred;
const hasCredential = reaches(credential);
const showsCredential = reaches(credential, (v) => outside(v));
// Bytes compared one by one are a signature or a key, however they were
// unpacked. Elsewhere atob() may be the claims of a token nobody checked.
const showsBytes = reaches(credential, (v) => outside(v) && !/^(?:atob|slice|split|trim|substring|replace|replaceAll|at|map)$/.test(v.name ?? ''));
const showsInput = reaches(isInput, (v) => outside(v));
export const hasInput = reaches(isInput);
// Of the request's other parts than its body and its path.
const ownCredential = reaches((v) => credential(v) && v.src?.in !== 'body' && v.src?.in !== 'param');
const askedWith = reaches((v) => credential(v) && v.src?.in !== 'body');
export const find = (v, f, stop = null) => { for (const w of within(v, (q) => opens(q) || !!stop?.(q))) if (f(w)) return w; return null; };
// A digest or an encoding of a value still says which value it was.
const CARRIES = /^(?:digest|update|createHash|createHmac|encode|encodeInto|from|getRandomValues|alloc|concat|copy|Uint8Array|Uint16Array|Uint32Array|DataView|Buffer|TextEncoder|Sha256|sha256|sha512|sha1|md5|hash|toHex|encodeHex|bytesToHex|hex)$/;
const outside = (v) => v.k === 'x' && v.call && !v.pure && !CARRIES.test(v.name ?? '');

// Whether a value could only come back good from a check of what the caller
// sent: 'yes', 'decoded' (read, not checked), or null.
const isVerified = reaches((w) => !!w.verified);
const proved = new WeakMap();
export function proof(v) {
  if (!proved.has(v)) proved.set(v, prove(v));
  return proved.get(v);
}
function prove(v) {
  if (!holdsAny(v)) return null;
  if (isVerified(v)) return 'yes';
  let decoded = false;
  for (const w of within(v, opens)) {
    if (w.session) return 'yes';
    if (!outside(w)) continue;
    const given = [...(w.args ?? []), ...(w.recv && !w.recv.ext ? [w.recv] : [])];
    if (!given.some(hasCredential)) continue;
    if (DECODE.test(w.name ?? '') || w.url || HARMLESS.test(specOf(w) ?? '') || ofText(w)) decoded = true; else return 'yes';
  }
  return decoded ? 'decoded' : null;
}
// A method of the text the request sent (startsWith, slice, match) checks its
// shape, unless it is held against something the request did not send.
function ofText(w) {
  let v = w.recv;
  while (v && !v.src) v = v.recv ?? (v.deps?.length === 1 ? v.deps[0] : null);
  return !!v && !(w.args ?? []).some((a) => a.k !== 'c' && a.k !== 're' && a.k !== 'fn' && !fromRequest(a));
}
const callers = new WeakMap();
export function isCaller(v) {
  if (!callers.has(v)) callers.set(v, proof(v) === 'yes' && !!find(v, (w) => w.verified || w.session || outside(w) && [...(w.args ?? []), w.recv].some(ownCredential)));
  return callers.get(v);
}

export const namesCaller = reaches(isCaller);
// A look-up of the caller with something else (their place in a team, a share
// they were given), made one way or another.
keepEither('caller', (f) => (f.is === 'caller' || f.t && (f.eq ?? [f.v]).some((v) => v && namesCaller(v)) ? f : null));

const FAILS = /^(?:err|error|errors|issues|expired|invalid|revoked|banned)$/i;
const fromRequest = showsInput;
const constant = (v) => v.k === 'c';

// What one fact says of the caller: { how, by } or null.
function authFrom(f) {
  if (f.is === 'auth' && f.ways?.some((w) => w.empty)) return authFrom({ ...f, ways: f.ways.filter((w) => !w.empty) });
  if (f.is === 'auth' && f.ways) return { how: f.ways.map((w) => w.how).join(' or '), by: x({ name: 'either', deps: f.ways.map((w) => w.by).filter(Boolean) }), kind: f.ways.every((w) => w.kind === 'secret') ? 'secret' : f.ways.find((w) => w.kind !== 'secret').kind };
  if (f.is === 'auth') return f.against && constant(f.against) && !f.against.v ? null : { how: f.how, by: f.by ?? null, kind: f.against ? 'secret' : f.how === 'verified' ? 'token' : 'middleware' };
  if (f.is === 'ip') { const h = f.from && find(f.from, (w) => w.src?.in === 'header'); return h && !/^cf-connecting-ip$/.test(h.src.path[0] ?? '') ? null : { how: 'an address allow-list', kind: 'secret' }; }
  if (f.eq) {
    if (!f.t) return null;
    const [a, b] = f.eq;
    // The differences of two texts, added up: none.
    const sum = f.eq.find((v) => v.k === 'x' && v.op === '|');
    const pair = sum && find(sum, (w) => w.op === '^')?.deps;
    if (pair) return pair.some(showsBytes) && pair.some((v) => !fromRequest(v)) ? { how: 'a shared secret', by: sum, kind: 'secret' } : null;
    for (const [p, q] of [[a, b], [b, a]]) {
      if (constant(q) && (q.v === '' || q.v === null || q.v === undefined)) continue;
      if (p.name === 'length') continue;
      if (proof(p) === 'yes') return { how: 'a check of the caller', by: p, kind: 'user' };
      // Compared with something the request did not send.
      if (showsCredential(p) && !fromRequest(q)) return { how: 'a shared secret', by: p, kind: 'secret' };
    }
    return null;
  }
  if (!f.v) return null;
  const { v, t } = f;
  if (!t) return FAILS.test(v.name ?? '') && v.recv && proof(v.recv) === 'yes' ? { how: 'a check of the caller', by: v.recv, kind: 'user' } : null;
  if (FAILS.test(v.name ?? '')) return null;
  if (v.k === 'x' && v.pure && ['includes', 'has', 'some'].includes(v.name) && v.args?.some(showsCredential) && v.recv && !fromRequest(v.recv)) return { how: 'a list of keys', by: v, kind: 'secret' };
  return proof(v) === 'yes' ? { how: 'a check of the caller', by: v, kind: 'user' } : null;
}

// (header ?? '') === env.KEY: with no header, only a secret left unset lets
// anyone by. Beside a real proof that is no way in; alone it proves nothing.
const isEnv = reaches((v) => !!v.env);
const unset = (f) => !!f.eq && f.t && f.eq.some((v) => v.k === 'c' && (v.v === '' || v.v === undefined || v.v === null)) && f.eq.some((v) => v.k !== 'c' && isEnv(v) && !hasInput(v));
keepEither('auth', (f) => { const a = authFrom(f) ?? (unset(f) ? { how: 'a secret that is not set', by: null, kind: 'secret', empty: true } : null); return a && { key: f.key, fact: f, ...a }; });
keepEither('limit', (f) => (f.is === 'limit' && !f.some ? f : null));
export const authIn = (facts) => { for (const f of facts) { const a = authFrom(f); if (a) return a; } return null; };

const AUTHISH = /auth|session|user|login|signed|guard|protect|require|verify|token|jwt|permission|role|access|admin|identity|principal|credential/i;
const PLAIN = /^(?:logger|cors|compress|etag|cache|timing|serveStatic|poweredBy|requestId|metrics|i18n|locale|language|static|helmet|swagger|openapi|docs?|favicon|sentry|trace|tracing|observability|honeybadger|prometheus)/i;

// The calls of a trace that are given a credential and may decide on it.
function asks(trace) {
  trace.asks ??= trace.events.map((e, i) => ({ e, i })).filter(({ e }) => {
    if (e.type !== 'call' || dataOp(e.v)) return false;
    const { v } = e;
    return (v.missing || AUTHISH.test(`${v.name ?? ''} ${specOf(v) ?? ''}`)) && (v.args ?? []).some(askedWith);
  });
  return trace.asks;
}
// Whether the caller is known where these facts hold: { ok, how, kind },
// { maybe } with the reason it could not be told, or { none }.
const decided = new WeakMap();
export function authAt(trace, facts, before = Infinity) {
  if (!decided.has(trace)) decided.set(trace, new Map());
  const by = decided.get(trace);
  const key = `${before}`;
  if (!by.has(facts)) by.set(facts, {});
  return (by.get(facts)[key] ??= decide(trace, facts, before));
}
function decide(trace, facts, before) {
  let decoded = null;
  for (const f of facts) { const a = authFrom(f); if (a) return { ok: true, ...a }; if (f.v && f.t && proof(f.v) === 'decoded') decoded = f; }
  for (const f of facts) {
    if (f.is === 'maybe' && !PLAIN.test(f.name ?? '')) return { maybe: f.why };
    if (f.v && f.t && find(f.v, (w) => w.missing)) return { maybe: find(f.v, (w) => w.missing).why };
    // A test of something this reader does not know, refused when it fails.
    if (f.v && f.t && f.v.k === 'x' && find(f.v, (w) => outside(w) && AUTHISH.test(w.name ?? ''))) return { maybe: `what ${find(f.v, (w) => outside(w) && AUTHISH.test(w.name ?? '')).name}() checks could not be followed` };
  }
  for (const { i, e } of asks(trace)) {
    if (i >= before) break;
    if (e.facts.every((f) => facts.has?.(f.key) ?? true)) return { maybe: `whether ${e.v.name ?? 'a call'}() at ${e.file}:${e.line} refuses a caller it does not know could not be told` };
  }
  if (trace.opaque) return { maybe: trace.opaque };
  return { none: true, decoded: !!decoded };
}

const COMPARES = { '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b };
// The caller's role looked up in a table of ranks and found to be above the
// lowest of them.
function ranked(f) {
  const holds = f.v && COMPARES[f.v.op];
  if (!holds) return false;
  const [a, b] = f.v.deps;
  const rank = [a, b].find((v) => v.picked);
  if (!rank || ![a, b].some(constant) || proof(rank.picked) !== 'yes') return false;
  const passes = rank.alts.map(({ v }) => constant(v) && holds(rank === a ? v.v : a.v, rank === a ? b.v : v.v) === f.t);
  return passes.includes(false);
}

const ADMINISH = /^(?:is_?)?(?:admin|staff|superuser|super_?admin|owner|moderator|root|operator|maintainer)/i;
// Whether only an administrator gets here: by a role checked on the caller.
export const adminAt = (facts, path = '') => /(?:^|\/)(?:admin|staff|internal|backoffice)(?:\/|$)/i.test(path) || facts.some((f) => (f.eq && f.t && f.eq.some((v) => isStr(v) && ADMINISH.test(v.v)) && f.eq.some((v) => proof(v) === 'yes'))
  || (f.v && f.t && find(f.v, (w) => ADMINISH.test(w.name ?? '') || (w.args ?? []).some((a) => isStr(a) && ADMINISH.test(a.v))) && proof(f.v) === 'yes')
  || (f.is === 'auth' && !!f.against)
  || ranked(f)
  || (f.how === 'either' && f.ways.every((w) => w.fact && adminAt([w.fact]))));

// ---- Data ----

const DB = /^(?:drizzle-orm(?:\/.*)?|@prisma\/.*|\.prisma\/.*|kysely(?:-.*)?|mongoose|mongodb|pg|pg-promise|postgres|slonik|mysql2?(?:\/.*)?|better-sqlite3|sqlite3?|node:sqlite|bun:sqlite|bun|@libsql\/.*|@neondatabase\/.*|@supabase\/.*|@planetscale\/.*|typeorm|sequelize|knex|objection|@mikro-orm\/.*|firebase-admin(?:\/.*)?|@google-cloud\/(?:firestore|datastore)|@aws-sdk\/(?:client|lib)-dynamodb|faunadb|@upstash\/redis|ioredis|redis|convex(?:\/.*)?|dexie|nedb|@vercel\/(?:postgres|kv)|@databases\/.*|surrealdb|edgedb|gel|@electric-sql\/.*|drizzle-.*)$/;
const DB_NAME = /^(?:db|database|prisma|drizzle|knex|sql|pool|conn|connection|supabase\w*|orm|em|tx|trx|pg|mongo|sqlite|repo|repository|\w*(?:Repo|Repository|Collection|Db|DB|Dao|DAO|Prisma|Supabase|Pool))$/;
const WRITE = /^(?:insert|insertOne|insertMany|insertInto|insertAndFetch|update|updateOne|updateMany|updateTable|updateManyAndReturn|upsert|delete|deleteOne|deleteMany|deleteFrom|remove|destroy|create|createMany|createManyAndReturn|save|findByIdAndUpdate|findByIdAndDelete|findOneAndUpdate|findOneAndDelete|findOneAndReplace|findByIdAndRemove|replaceOne|bulkWrite|bulkCreate|softDelete|hset|incr|setDoc|addDoc|updateDoc|deleteDoc)$/;
const READ = /^(?:select|selectFrom|selectDistinct|from|find|findOne|findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|findById|findByPk|findAll|findAndCountAll|get|getAll|first|all|one|oneOrNone|many|count|aggregate|collection|doc|scan|hgetall)$/;
const RUNS = /^(?:query|execute|exec|run|raw|unsafe|prepare|all|get|first|none|one|any|many|manyOrNone|oneOrNone|result|\$queryRaw|\$executeRaw|\$queryRawUnsafe|\$executeRawUnsafe|sql|values|batch)$/;
export const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\)\s*)?(?:insert|update|delete|upsert|merge|truncate|replace\s+into)\b/i;
const ANY_SQL = /^\s*(?:select|insert|update|delete|with|merge|replace|truncate)\b[\s\S]*\b(?:from|into|set|values|where|table)\b|^\s*select\b/i;
const HASHES = /^(?:createHash|createHmac|createSign|createVerify|createCipheriv|createDecipheriv|digest)$/;

const kept = new WeakMap();
// What a call does to stored data: { write, verb, table, columns, sql,
// links, rows, given } or null when it is no data access.
export function dataOp(v) {
  if (v.k !== 'x') return null;
  if (!kept.has(v)) kept.set(v, readOp(v));
  return kept.get(v);
}
function readOp(v) {
  const links = chain(v);
  const names = links.map((l) => l.name ?? '');
  if (names.some((n) => HASHES.test(n))) return null;
  const spec = links.map((l) => l.v.ext?.spec).find(Boolean) ?? null;
  const calls = links.filter((l) => l.args);
  const texts = calls.filter((l) => RUNS.test(l.name ?? '') || l.v.tagged).flatMap((l) => l.args.slice(0, 1).flatMap((a) => alts(a.k === 'x' && (a.tagged || a.call) ? a.args?.[0] ?? a : a).map((q) => shape(q.v)))).filter(Boolean);
  const sql = texts.find((t) => ANY_SQL.test(t)) ?? null;
  const env = links[0].v.env || links[0].v.k === 'x' && links[0].v.name === 'env';
  const isDb = sql || (spec ? DB.test(spec) : names.some((n) => DB_NAME.test(n))) || (env && names.some((n) => /^(?:prepare|batch)$/.test(n))) || (env && calls.some((l) => ['put', 'delete'].includes(l.name)) && !names.some((n) => /limit/i.test(n)));
  if (!isDb) return null;
  // auth.admin.createUser and friends are the auth service, not a table.
  if (names.includes('auth') && !sql) return null;
  const verb = sql ? sql.trim().match(/\b(insert|update|delete|upsert|merge|truncate|replace|select)\b/i)[1].toLowerCase() : null;
  const writer = calls.find((l) => WRITE.test(l.name ?? '')) ?? (env ? calls.find((l) => ['put', 'delete'].includes(l.name)) : null);
  const write = sql ? WRITE_SQL.test(sql) : !!writer;
  if (!write && !sql && !calls.some((l) => READ.test(l.name ?? ''))) return null;
  const { table, columns } = tableOf(links, sql);
  return { write, verb: verb ?? writer?.name ?? 'select', table, columns, sql, links, spec, call: writer?.name ?? calls.at(-1)?.name ?? 'query', rows: write ? rowsOf(calls, sql) : [], given: calls.flatMap((l) => l.args) };
}

// The table a data access names, and its columns where the code declares
// them (Drizzle).
function tableOf(links, sql) {
  if (sql) { const m = sql.match(/\b(?:from|into|update|join)\s+(?:only\s+)?["`[]?(?:[A-Za-z_][\w$]*["`\]]?\.)?["`[]?([A-Za-z_][\w$]*)/i); return { table: m?.[1].toLowerCase() ?? null, columns: null }; }
  for (const l of links) for (const a of l.args ?? []) {
    if (a.k !== 'x' || !a.call) continue;
    if (/(?:Table|table|collection|model|createTable)$/.test(a.name ?? '') && isStr(a.args?.[0])) {
      const c = settled(a.args[1] ?? a.args[0]);
      return { table: a.args[0].v.toLowerCase(), columns: c.k === 'obj' ? [...c.props].flatMap(([k, w]) => [k, ...(w.k === 'x' ? chain(w).flatMap((q) => (q.args && isStr(q.args[0]) ? [q.args[0].v] : [])) : [])]) : null };
    }
  }
  const named = links.find((l) => ['from', 'collection', 'table', 'insertInto', 'updateTable', 'deleteFrom', 'selectFrom'].includes(l.name) && isStr(l.args?.[0]));
  if (named) return { table: named.args[0].v.toLowerCase(), columns: null };
  // prisma.user.update, db.query.users.findFirst
  const i = links.findIndex((l, j) => l.args && j > 1 && !links[j - 1].args);
  const n = links[i - 1]?.name;
  return { table: n && !DB_NAME.test(n) ? n.toLowerCase() : null, columns: null };
}

// The rows a write is given: { v } the value of a row or of one bound
// parameter, how it is passed.
function rowsOf(calls, sql) {
  const out = [];
  const row = (v) => { for (const a of alts(settled(v))) { if (a.v.k === 'arr') a.v.items.forEach(row); else out.push(a.v); } };
  for (const l of calls) {
    if (sql) { for (const a of l.args) if (a.k !== 'tpl' && !isStr(a)) row(a); for (const a of l.args) if (a.k === 'tpl') for (const p of a.parts) if (typeof p !== 'string') out.push(p); continue; }
    if (['values', 'set', 'insert', 'insertOne', 'insertMany', 'create', 'createMany', 'createManyAndReturn', 'save', 'upsert', 'bulkCreate', 'update', 'updateOne', 'updateMany', 'findByIdAndUpdate', 'findOneAndUpdate', 'replaceOne', 'updateAndFetch', 'insertAndFetch', 'add', 'addDoc', 'setDoc', 'updateDoc', 'onConflictDoUpdate', 'merge', 'onDuplicateKeyUpdate'].includes(l.name)) {
      for (const a of l.args) for (const q of alts(settled(a))) {
        const o = q.v;
        if (o.k === 'obj' && ['data', 'create', 'update', '$set', '$push', 'set'].some((k) => o.props.has(k)) && (o.props.has('data') || o.props.has('where') || o.props.has('target') || o.props.has('$set') || o.props.has('$push') || o.props.has('set'))) for (const k of ['data', 'create', 'update', '$set', '$push', 'set']) { if (o.props.has(k)) row(o.props.get(k)); } else if (!(o.k === 'x' && o.call && !o.src && !o.conv)) row(o);
      }
    }
  }
  return out;
}

// Each statement once, at its longest: prepare().bind().run() is one.
export function operations(trace) {
  if (trace.operations) return trace.operations;
  const inner = new Set();
  for (const e of trace.events) if (e.type === 'call') for (let at = e.v.recv; at; at = at.recv) inner.add(at);
  trace.operations = trace.events.map((e, i) => ({ e, i })).filter(({ e }) => e.type === 'call' && !inner.has(e.v)).map(({ e, i }) => ({ e, i, op: dataOp(e.v) }));
  return trace.operations;
}
export const accesses = (trace) => operations(trace).filter((o) => o.op);
export const writes = (trace) => accesses(trace).filter((o) => o.op.write);
// What a route's handler writes itself: middleware before it writes for
// every route (a migration, a visit counter). A trail of what happened is
// kept whoever asks.
const TRAIL = /audit|(?:^|_)logs?(?:$|_)|activit|analytic|metric|telemetry|visit|(?:^|_)hits?(?:$|_)|page_?view|rate_?limit|throttle/i;
export const ownWrites = (trace) => writes(trace).filter(({ e, op }) => e.own && !TRAIL.test(op.table ?? ''));

// ---- Limits ----

const LIMIT_WORD = /limit|throttle|slowdown|slow_down/i;
const REFUSES = (e) => (e.type === 'respond' && e.v.status?.k === 'c' ? e.v.status.v : e.type === 'throw' ? e.v.status ?? (e.v.props?.get?.('status')?.k === 'c' ? e.v.props.get('status').v : 500) : null);
export const refusals = (trace) => trace.events.map((e) => ({ e, status: REFUSES(e) })).filter((r) => r.status >= 400);

// The limiter calls of a trace: [{ e, key, name }].
export function limiterCalls(trace) {
  return trace.events.filter((e) => e.type === 'call').flatMap((e) => {
    const links = chain(e.v);
    const last = links.at(-1);
    const from = specOf(e.v);
    const known = /ratelimit|rate-limit|rate-limiter/i.test(from ?? '');
    const named = links.slice(0, -1).some((l) => LIMIT_WORD.test(l.name ?? '')) && /^(?:limit|consume|check|hit|take|isAllowed|allow|increment|incr|tryAcquire|acquire|attempt|removeTokens|get|penalty|fetch|ratelimit|rateLimit)$/i.test(last.name ?? '');
    const plain = !e.v.recv && LIMIT_WORD.test(e.v.name ?? '') && !e.v.made;
    if (!(known && /^(?:limit|consume|blockUntilReady|penalty)$/.test(last.name ?? '')) && !named && !plain) return [];
    const arg = last.args?.[0];
    return [{ e, name: links.slice(-2).map((l) => l.name).filter(Boolean).join('.'), key: arg?.k === 'obj' ? arg.props.get('key') ?? arg.props.get('identifier') ?? arg : arg ?? null }];
  });
}

const CONFIG = (f) => f.is === 'cors' || f.is === 'headers' || f.is === 'bodylimit' || (f.v ? !hasInput(f.v) : f.eq ? !f.eq.some(hasInput) : true);
// Whether requests are counted and refused before index i of the trace.
export function limitedAt(trace, facts, before = Infinity) {
  const f = [...facts].find((q) => q.is === 'limit' && !q.some);
  if (f) return { ok: true, key: f.key, name: f.name };
  for (const c of limiterCalls(trace)) {
    if (trace.events.indexOf(c.e) >= before) continue;
    // Called and its answer not looked at: it stops nothing.
    const used = trace.events.some((e) => (e.type === 'respond' || e.type === 'throw') && e.facts.some((q) => [q.v, ...(q.eq ?? [])].some((v) => v && find(v, (w) => w === c.e.v)))) || c.e.v.missing;
    // It may be called only when it is configured; not only when the request asks.
    if (used && [...c.e.facts].every((q) => CONFIG(q) || facts.has?.(q.key))) return { ok: true, key: c.key, name: c.name };
  }
  if (refusals(trace).some((r) => r.status === 429)) return { ok: true, name: 'its own count' };
  for (const q of facts) if (q.is === 'maybe' && !PLAIN.test(q.name ?? '')) return LIMIT_WORD.test(`${q.name ?? ''} ${q.spec ?? ''}`) ? { ok: true, name: q.name } : { maybe: q.why };
  if (trace.opaque) return { maybe: trace.opaque };
  return { none: true };
}

// ---- Projects ----

const platform = new Map();
// Whether a project runs on Cloudflare, which sets cf-connecting-ip itself.
export function onCloudflare(root, file) {
  const key = `${root}\0${projectOf(root, file) ?? '.'}`;
  if (!platform.has(key)) {
    const dir = projectOf(root, file) ?? '.';
    platform.set(key, ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'].some((f) => existsSync(join(root, dir, f))));
  }
  return platform.get(key);
}

// ---- Reporting ----

export const inputName = (v) => `${v.src.in === 'param' ? 'params' : v.src.in}${v.src.path.length ? `.${v.src.path.join('.')}` : ''}`;
// The ways a route answers a request it did what was asked for.
export const answers = (trace) => trace.events.filter((e) => e.type === 'respond' && !(e.v.status?.k === 'c' && e.v.status.v >= 400));
// Why a route cannot be judged by its own code: all it does is pass the
// request on whole to something this reader cannot see into.
export function handsOver(trace) {
  const all = answers(trace);
  const to = all.find((e) => e.v.k === 'x' && e.v.call && (e.v.args ?? []).some((a) => a.cred || a.k === 'hreq'));
  return to && all.every((e) => e.v.k === 'x') ? `it passes the request on to ${chain(to.v).slice(-2).map((l) => l.name).filter(Boolean).join('.')}(), which is not read` : null;
}
export const endpointOf = (r, asAll = 'POST') => ({ method: r.method === 'ALL' ? asAll : r.method, route: r.path });
export const place = (e) => ({ file: e.file, line: e.line, ...(e.column ? { column: e.column } : {}) });

// Runs a judge over every route: judge(r, unknown) reports what it finds
// and says so with true, and calls unknown(why) for what it could not tell.
// A route is reported once, however many apps it is mounted in. Returns the info
// findings that name each route left unjudged, and why.
export function judgeApps(root, check, meta, says, judge, more = null) {
  const found = apps(root);
  if (!found.used.length) return [];
  const open = found.unread.map((u) => ({ ...u }));
  for (const r of found.routes) for (const each of [r, ...(r.also ?? [])]) {
    const whys = new Set();
    if (each.trace.spent) whys.add(each.trace.spent);
    if (judge(each, (why) => whys.add(why))) { whys.clear(); break; }
    if (whys.size && !open.some((o) => o.file === r.file && o.line === r.line && o.method === r.method && o.path === r.path)) open.push({ framework: r.framework, method: r.method, path: r.path, file: r.file, line: r.line, why: [...whys][0] });
  }
  more?.(found, open);
  return notJudged(root, check, meta, says, open);
}

function notJudged(root, check, meta, says, open) {
  const by = new Map();
  for (const o of open) { const key = `${o.framework}\0${projectOf(root, o.file) ?? '.'}`; if (!by.has(key)) by.set(key, []); by.get(key).push(o); }
  return [...by].map(([key, list]) => {
    const [framework, project] = key.split('\0');
    const say = (o) => `${[o.method, o.path].filter(Boolean).join(' ') || 'a route'} (${o.file}:${o.line}): ${o.why}`;
    const locations = list.slice(0, 50).map((o) => ({ file: o.file, line: o.line }));
    return finding({
      specialist: 'kerckhoffs', check, severity: 'info',
      fingerprint: fingerprint(check, 'not-judged', project, framework.toLowerCase()),
      message: `${check} did not judge ${says} for ${list.length === 1 ? 'one' : list.length} of the ${framework} routes in ${project === '.' ? 'this project' : project}: ${list.slice(0, 5).map(say).join('; ')}${list.length > 5 ? `; and ${list.length - 5} more, listed in notJudged` : ''}. Nothing here says they are safe: check them by hand.`,
      floor: 'security', detection: ['static'], rules: [meta.rule], where: { locations },
      extension: checked({ strength: meta.strength, cwe: meta.cwe, ...(meta.asvs ? { asvs: meta.asvs } : {}), top10: meta.top10, notJudged: { what: 'routes', framework, routes: list.map((o) => ({ ...(o.method ? { method: o.method } : {}), ...(o.path ? { path: o.path } : {}), file: o.file, line: o.line, why: o.why.slice(0, 300) })) } }, list[0].file),
    });
  });
}
