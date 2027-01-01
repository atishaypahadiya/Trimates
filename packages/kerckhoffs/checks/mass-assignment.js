// mass-assignment (INP-02): the request body, whole, bound into a create
// or update, so the client chooses which fields it sets: status: "paid",
// role: "admin", owner_id of someone else.
//
// Read per route handler, and across client files, with lib/body.js:
//   - a write call (insert, update, upsert, create, save, findByIdAndUpdate,
//     a chained .set, new Model(...), Object.assign onto a record) with the
//     body as an argument, spread into one ({ ...req.body, owner_id }), or
//     as the value of data: (Prisma);
//   - the body minus a block-list (const { id, ...changes } = req.body),
//     which is reported the same way: a block-list misses the field nobody
//     thought of.
// In client code, a whole form (Object.fromEntries(new FormData(form)))
// passed to a database client's insert, update or upsert.
// A body that goes through a zod object first is what that names, and is not
// reported, unless it lets the other fields through (passthrough, loose,
// catchall). One that goes through anything else first, and one kept whole
// under a single key, are left to a person.

import { KEEPS_NO_ROW, MODELS, PAYMENTS, specOf } from '../lib/app/known.js';
import { isTakenAway, isTally } from '../lib/app/left.js';
import { notReadFindings, untoldFindings } from '../lib/route-frameworks.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { jsFiles, middlewareOf, readJs, routesIn } from '../lib/routes.js';
import { closing, parts, isName, isPunct, tokenize } from '../lib/js.js';
import { bodyIn, wholeBodyAt } from '../lib/body.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { judgeApps, writes, dataOp, endpointOf, opaque, place, find, isCaller } from '../lib/app/judge.js';
import { schemaOf } from '../lib/app/schema.js';
import { alts, isStr, settled, UNDEF } from '../lib/app/values.js';
import { kept as quietOf, quiet, restsOn } from '../lib/app/quiet.js';
import { apps } from '../lib/app/index.js';
import { checked } from '../lib/extension.js';
import { weigh } from '../lib/app/weigh.js';
import { byHand } from '../lib/by-hand.js';
import { PLAIN } from '../lib/plain.js';
import { refusedBefore, refusedIn } from '../lib/refusal.js';
import { keepReason } from '../lib/reasons.js';
import { aside, proved } from '../lib/quiet.js';
import { callsIn, follower } from '../lib/follow.js';
import { restrictedTo } from '../lib/guards.js';

export const CHECK = 'mass-assignment';
export const REASONS = quiet(CHECK, {
  'writes-nothing': { says: 'it was followed to its end, and changes no kept row', nothing: true },
  'names-its-fields': { says: 'each field of the row is named where it is written', breaks: ['whole-body'] },
  'sets-no-fields': { says: 'it is given no row: it only takes rows away', nothing: true },
  'named-in-sql': { says: 'the query itself names the columns it writes', breaks: ['named-by-the-body'] },
  'holds-no-body': { says: 'what it writes was followed, and the body the request sends is not it', breaks: ['whole-body'] },
  'fields-listed': { says: 'the write takes only the fields in a list', breaks: ['left-out'] },
  'schema-names-the-fields': { says: 'the body went through a schema that lets nothing by but what it names', breaks: ['raw-body', 'loosened'] },
  'keys-held-to-a-list': { says: 'each key was looked for in a list of the app\'s own', breaks: ['any-key', 'keys-of-a-row'] },
  'one-value': { says: 'what was sent is kept as one value, and names no column', breaks: ['whole-body', 'body-as-text'] },
}, (r, e) => PAYMENTS.test(specOf(e.v) ?? '') || KEEPS_NO_ROW.test(specOf(e.v) ?? '') || MODELS.test(specOf(e.v) ?? '') || isTally(e) || isTakenAway(e));
const WRITES = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|create|createMany|save|findByIdAndUpdate|findOneAndUpdate|bulkCreate|build|merge)$/;
const CLIENT = /\.(?:vue|svelte)$/;

// Write calls in from..to whose arguments hold the whole body:
// [{ at, line, column, name, rest, how }].
// What the call that the body went through first leaves of it: 'named' where a
// zod object, or pick() with a list, keeps the fields it names and drops the
// rest; 'whole' where nothing is dropped; or why that could not be told.
const PARSES = ['parse', 'safeParse', 'parseAsync', 'safeParseAsync'];
const KEEPS = /^(?:strict|strip|partial|deepPartial|required|omit|pick|extend|safeExtend|refine|superRefine|optional|nullable|describe|meta|readonly|brand)$/;
const LETS = ['passthrough', 'loose', 'looseObject', 'catchall'];
function leftOf(follow, ctx, by) {
  const { tokens } = ctx;
  const name = tokens[by.at].value;
  const start = isName(tokens[by.start], 'await') ? by.start + 1 : by.start;
  if (name === 'parse' && isName(tokens[by.at - 2], 'JSON')) return 'whole';
  if (PARSES.includes(name) && isPunct(tokens[by.at - 1], '.')) {
    let own = ctx;
    let [a, b] = [start, by.at - 2];
    if (a === b) { const def = follow.define(ctx, tokens[a].value); if (!def?.range) return UNREAD; own = def.ctx; [a, b] = def.range; }
    const all = own.tokens.slice(a, b + 1);
    if (all.some((t) => isName(t, LETS))) return 'whole';
    const close = isName(own.tokens[a], ['z', 'zod']) && /^zod(?:\/|$)/.test(follow.define(own, own.tokens[a].value)?.ext ?? '') && isName(own.tokens[a + 2], ['object', 'strictObject']) ? closing(own.tokens, a + 3) : -1;
    if (close < 0) return UNREAD;
    for (let k = close + 1; k <= b; k++) {
      if (isPunct(own.tokens[k], ';')) break;
      if (!isPunct(own.tokens[k], '.') || !KEEPS.test(own.tokens[k + 1]?.value ?? '') || !isPunct(own.tokens[k + 2], '(')) return UNREAD;
      k = closing(own.tokens, k + 2);
    }
    return 'named';
  }
  if (name === 'pick' && /^(?:lodash|lodash-es|lodash\.pick|lodash\/pick|radash|es-toolkit)/.test(follow.define(ctx, start === by.at ? name : tokens[start].value)?.ext ?? '')) return 'named';
  return `it went through ${name}() first, and which fields that leaves was not followed`;
}
const UNREAD = 'a schema checks it first, and which fields that leaves was not read';

const ONE = 'it is given to one field, and whether that takes a value or a whole record was not seen';

function bodyWrites(tokens, from, to, body, req) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    let call = null;
    if (WRITES.test(t.value) && isPunct(tokens[i - 1], '.')) call = `.${t.value}()`;
    else if (t.value === 'set' && isPunct(tokens[i - 1], '.') && isPunct(tokens[i - 2], ')')) call = '.set()';
    else if (t.value === 'assign' && isName(tokens[i - 2], 'Object')) call = 'Object.assign()';
    else if (isName(tokens[i - 1], 'new') && /^[A-Z]/.test(t.value) && !/^(?:Error|URL|Date|Map|Set|Promise|Response|Request|Headers|FormData|URLSearchParams|RegExp|Array|Object)$/.test(t.value)) call = `new ${t.value}()`;
    if (!call) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = parts(tokens, i + 1, close);
    // Object.assign(target, body): the body is a source, not the target.
    for (const [a, b] of call === 'Object.assign()' ? args.slice(1) : args) {
      const hit = wholeBodyAt(tokens, a, b, body, req);
      if (hit) { out.push({ at: i, line: tokens[i].line, column: tokens[i].column, call, ...hit, on: i }); break; }
    }
  }
  return out;
}

const isBody = (w) => ['body', 'query'].includes(w.src?.in) && !(w.src.text && !w.src.parsed);
const isWhole = (w) => isBody(w) && !w.src.path.length;
const parsesJson = (f) => f.name === 'parse' || !!f.node && JSON.stringify(f.node, (k, v) => (k === 'loc' ? undefined : v)).includes('"name":"JSON"');
// What a schema lets through beside the fields it names.
function lets(s, depth = 0) {
  if (!s?.type || depth > 6) return { why: 'the schema that checks its body could not be read' };
  if (s.type === 'any' || s.type === 'record' && !s.named || s.extra === 'loose') return { loose: true };
  if (s.type === 'array') return lets(schemaOf(s.of), depth + 1);
  if (s.type === 'union' || s.type === 'all') { const each = (s.read ?? s.of.map((v) => schemaOf(v))).map((q) => lets(q, depth + 1)); return each.find((q) => q?.loose) ?? each.find((q) => q?.why) ?? null; }
  // z.string().transform(JSON.parse): a body inside the body.
  if (s.changed && s.type === 'string' && parsesJson(s.changed)) return { loose: true };
  if (s.type !== 'object') return null;
  return s.open ? { why: 'the schema that checks its body could not be read' } : null;
}
// Given two objects, they keep the fields of both.
const KEEPS_ALL = /^(?:merge|mergeDeep|deepmerge|assign|assignIn|extend|defaults|defaultsDeep|clone|cloneDeep|plainToInstance|plainToClass|defu)$/;
// if (!Object.keys(body).every((k) => ALLOWED.includes(k))) return 400
const keysSeen = (v, facts) => [...facts].some((f) => (f.eq ?? [f.v]).some((q) => q && find(q, (w) => ['every', 'filter', 'some', 'find'].includes(w.name) && !!find(w, (k) => k.name === 'keys' || k.name === 'key')) && find(q, (w) => w === v)));
function fromKeys(s, facts) {
  const [key, w] = s.deps;
  const from = w && (find(w, isWhole, opaque) ?? find(key, isWhole, opaque));
  // for (const key of Object.keys(parsed)): only what its schema names.
  if (from && (from.schema && !lets(from.schema) || [...facts, ...s.facts ?? []].some((f) => f.is === 'kept' && f.of === from && !lets(f.schema)))) return null;
  return from && !listedKey(key, [...facts, ...s.facts ?? []]) ? { hit: true, path: [] } : null;
}
// hset(key, row) and not hset(key, field, value).
const fieldsGiven = (trace, v) => trace.events.some((e) => e.type === 'call' && /^hm?set$/.test(e.v.name ?? '') && e.v.args?.length === 2 && settled(e.v.args[1]) === v);
// Rows a Prisma write keeps inside a row.
const NESTED = /^(?:create|createMany|update|upsert|connectOrCreate|updateMany)$/;
// What a row given to a write holds of the request, whole: { hit } naming
// how, { why } when that could not be told, or null.
function wholeRow(row, op, trace, facts, depth = 0, seen = new Set(), why = [], spread = false) {
  for (const { v } of alts(settled(row))) {
    if (seen.has(v)) continue;
    seen.add(v);
    if (v.k === 'arr' && depth < 8) { for (const w of v.items) { const r = wholeRow(w, op, trace, facts, depth + 1, seen, why); if (r) return r; } continue; }
    if (v.k === 'obj') {
      for (const s of v.spread) {
        // for (const key in body) row[key] = body[key]
        if (s.computed) { const got = fromKeys(s, facts); if (got) return got; why.push(['keys-held-to-a-list', [...facts, ...s.facts ?? []].find((f) => listedKey(s.deps[0], [f])) ?? s]); continue; }
        const r = wholeRow(s, op, trace, facts, depth + 1, seen, why, true);
        if (r) return r;
      }
      if (depth < 8 && !op.sql) for (const w of v.props.values()) { const o = settled(w); if (o.k === 'obj') for (const [k, q] of o.props) if (NESTED.test(k)) { const inner = settled(q); const r = wholeRow(inner.k === 'obj' && inner.props.has('data') ? inner.props.get('data') : q, op, trace, facts, depth + 1, seen, why); if (r) return r; } }
      continue;
    }
    if (v.k !== 'x') continue;
    if (v.name === 'slice' && v.pure && v.recv?.src?.path.length && op.keyed !== true && !op.sql) { const r = wholeRow(v.recv, op, trace, facts, depth + 1, seen, why); if (r) return r; continue; }
    if (!v.src) {
      if (v.name === 'fromEntries') {
        const all = find(v, (w) => isWhole(w) || isBody(w) && w.src.path.at(-1) === '*', (w) => opaque(w) || !!w.src?.path.length) ?? find(v, (w) => w.name === 'URLSearchParams' && !!find(w, (q) => q.src?.in === 'body'));
        if (all && !all.schema) return find(v, (w) => w.name === 'filter' || w.k === 'fn') ? { why: 'which of the request\'s fields it writes could not be told' } : { hit: true, path: [] };
        continue;
      }
      // Only what the class exposes: plainToInstance(Dto, body, { excludeExtraneousValues: true })
      if (v.call && (v.args ?? []).some((a) => settled(a).props?.get('excludeExtraneousValues')?.v === true)) { why.push(['schema-names-the-fields', v]); continue; }
      // produce(user, (draft) => { Object.assign(draft, body); })
      if (v.call && v.name === 'produce' && trace.events.some((e) => e.type === 'call' && e.v.name === 'assign' && !e.v.args?.[0]?.src && (e.v.args ?? []).slice(1).some((a) => isWhole(settled(a)) && !settled(a).schema))) return { hit: true, path: [] };
      if (v.call && !v.pure && !dataOp(v)) { const all = (v.args ?? []).map((a) => settled(a)).find((a) => a.k === 'x' && isWhole(a) && !a.schema); if (all && KEEPS_ALL.test(v.name ?? '')) return { hit: true, path: [] }; if (all) return { why: `what ${v.name ?? 'a call'}() keeps of the request's fields could not be told` };
        // snakecaseKeys({ ...body, updatedBy }), snakecaseKeys(body.profile): a row in, a row out.
        if (depth < 8) for (const a of v.args ?? []) if (!isStr(settled(a)) && wholeRow(a, op, trace, facts, depth + 1, seen, [])) return { why: `what ${v.name ?? 'a call'}() keeps of the request's fields could not be told` }; }
      continue;
    }
    if (!isBody(v)) continue;
    // hset(key, body.profile), { ...user, ...body.profile }: each of its keys is a field.
    const fields = spread || /^hm?set$/.test(op.verb) && op.keyed && !!op.given && fieldsGiven(trace, v);
    if (v.src.path.length && !fields && (op.keyed || v.src.key || op.sql)) { why.push(['one-value', v]); continue; }
    const dropped = trace.events.find((e) => e.type === 'drop' && e.on === v && listedKey(e.key, e.facts, false));
    if (dropped) { why.push(['keys-held-to-a-list', [...dropped.facts].find((f) => listedKey(dropped.key, [f], false))]); continue; }
    const held = [...facts].find((f) => f.v?.k === 'x' && f.t && ['includes', 'has'].includes(f.v.name) && !(f.v.recv && find(f.v.recv, notWritten)) && (f.v.args ?? []).some((a) => a.name === 'key' && (a.deps ?? []).includes(v)));
    if (held) { why.push(['keys-held-to-a-list', held]); continue; }
    const kept = [...facts].find((f) => f.is === 'kept' && (f.of === v || f.of.src.in === v.src.in && !f.of.src.path.length && !v.src.path.length) && !lets(f.schema));
    if (kept) { why.push(['schema-names-the-fields', kept, v]); continue; }
    if (keysSeen(v, facts)) return { why: 'which of the request\'s fields it refuses could not be told' };
    if (!v.schema && !v.src.valid) return { hit: true, rest: !!v.src.omit, path: v.src.path };
    const more = lets(v.schema);
    if (more?.why) return more;
    if (more) return { hit: true, rest: !!v.src.omit, path: v.src.path, loose: true };
    why.push(['schema-names-the-fields', v]);
  }
  return null;
}
// What was sent, and the columns of a row: hasOwn(user, key) lets role by.
const notWritten = (w) => !!w.src || !!w.call && !!dataOp(w);
// Whether a key was looked for in a list the app wrote, and found (or not).
function listedKey(key, facts, there = true) {
  const near = (q) => q === key || !!find(q, (w) => w === key);
  return [...facts].some((f) => f.v?.k === 'x' && f.t === there && (['includes', 'has', 'some', 'hasOwn', 'hasOwnProperty'].includes(f.v.name) && !(f.v.recv && find(f.v.recv, notWritten)) && !(/^hasOwn/.test(f.v.name) && (f.v.args ?? []).some((a) => !near(a) && find(a, notWritten)))) && (f.v.args ?? []).some(near));
}

function judge(r, on, push) {
  const written = writes(r.trace);
  if (!written.length) { if (r.trace.opaque) on.unsure(r.trace.opaque); else on.safe('writes-nothing', r); }
  for (const { e, op } of on.each(written)) {
    // Sequelize: user.update(body, { fields: ['name', 'bio'] })
    const only = (e.v.args ?? []).slice(1).map((a) => settled(settled(a).props?.get('fields') ?? UNDEF)).find((q) => q.k === 'arr');
    if (only && !only.open && only.items.every(isStr)) { on.safe('fields-listed', e); continue; }
    const whole = op.sql && /\bset\s+\?(?!\?)/i.test(op.sql) ? op.given.flatMap((v) => (v.k === 'arr' ? v.items.slice(0, 1) : [])) : null;
    const rows = whole ? whole : op.sql ? op.given.flatMap((v) => (v.k === 'tpl' ? v.parts : v.k === 'x' && v.args ? v.args : [])).filter((q) => q.k === 'x' && q.call && q.args?.length === 1).map((q) => q.args[0]) : op.rows;
    // What stands before the where: all of an upsert, which may have none.
    const sets = (v) => { const n = v.parts.findIndex((p) => typeof p === 'string' && /\bwhere\b/i.test(p)); return n < 0 ? v.parts : v.parts.slice(0, Math.max(1, n)); };
    const texts = op.sql ? [...op.given, ...op.links.flatMap((l) => l.args ?? []).map((q) => settled(settled(q).props?.get('sql') ?? UNDEF))] : [];
    if (texts.some((v) => v.k === 'tpl' && sets(v).some((p) => typeof p !== 'string' && find(p, (w) => w.name === 'key' && !!find(w, isWhole))))) on.unsure('it writes columns named by the request\'s own fields, and which it may name could not be told');
    // insert into users select * from jsonb_populate_record(null::users, $1)
    if (op.sql && /\bjsonb?_(?:populate_record(?:set)?|to_record(?:set)?)\s*\(/i.test(op.sql) && op.given.some((v) => find(v, (w) => ['param', 'body', 'query'].includes(w.src?.in)))) { on.unsure('the columns it writes are the keys of a value it is given, and which those are could not be told'); continue; }
    const why = [];
    for (const row of rows) {
      const w = wholeRow(row, op, r.trace, e.facts, 0, new Set(), why);
      if (!w) continue;
      if (w.why) { on.unsure(w.why); continue; }
      // A text under the caller's own key is their record. Of any other, what reads it is not known.
      if (op.keyed && !op.columns && (e.v.args ?? []).some((a) => settled(a).json) && !find(e.v.args[0], isCaller)) { on.unsure('it keeps the whole body as one text, and what is read out of that could not be told'); continue; }
      const locations = [place(e), ...(e.file === r.file && e.line === r.line ? [] : [{ file: r.file, line: r.line }])];
      const what = `${w.rest ? 'the body minus a block-list' : w.path.length ? `the whole of body.${w.path.join('.')}` : 'the whole body'}${w.loose ? ', through a schema that keeps fields it does not name,' : ''}`;
      push(r.file, fingerprint(CHECK, r.file, `${r.method} ${r.path}`), locations, { endpoints: [endpointOf(r)] }, routeMessage(r, what, `.${op.call}()`, `${e.file}:${e.line}`, refusedBefore(r.trace, r.trace.events.indexOf(e), [400, 403])), r.framework);
      on.hit(e);
      return true;
    }
    const takes = op.sql ? /^\s*(?:delete|truncate)\b/i.test(op.sql) : !rows.length;
    if (!why.length && takes) why.push(['sets-no-fields', r]);
    if (!why.length) why.push([op.sql ? 'named-in-sql' : op.keyed || rows.every((q) => alts(settled(q)).every(({ v }) => v.k === 'c' || v.k === 'tpl' || !!v.op || v.name === 'toString' || v.name === 'stringify')) ? 'one-value' : rows.some((q) => alts(settled(q)).some(({ v }) => v.k === 'obj')) ? 'names-its-fields' : 'holds-no-body', e]);
    for (const [key, ...by] of why) on.safe(key, by.find((q) => restsOn(q)) ?? e);
  }
}

const routeMessage = (r, what, call, at, turned = null) => `${r.method} ${r.path} passes ${what} to ${call} (${at}), and ${turned ? `${turned.says}: whether that is for a field that is not the sender's to set was not judged` : 'nothing that takes the fields out that are not its own was found before that'}. Where each field is written as a column of its own, a request can add status, role, a price or another user's id. List the fields this action may set and read only those; set the rest on the server.`;

// A NestJS method hands what it was sent to a service of the project, and
// that writes it or does not: followed by its parameter, from call to call.
// { w, ctx } of the write that takes it whole, 'lost' where a call on
// something that was not found takes it, or null.
function wholeIn(follow, ctx, [from, to], given, seen = new Set()) {
  const { tokens } = ctx;
  let lost = null;
  const body = { wholes: new Map([...given.names].map((n) => [n, { line: tokens[from].line, column: tokens[from].column, rest: false }])), fields: new Map(), direct: [], through: new Map() };
  if (given.req) { const own = bodyIn(tokens, from, to, given.req); for (const [n, v] of own.wholes) body.wholes.set(n, v); body.through = own.through; }
  const within = follow.classAround(ctx, from);
  const calls = callsIn(tokens, from, to);
  const own = new Map(calls.map((c) => [c.at, follow.target(ctx, c, within)]));
  for (const w of bodyWrites(tokens, from, to, body, given.req)) {
    const def = own.get(w.on);
    // createHmac('sha256', key).update(body) writes nothing.
    const hashes = isName(tokens[w.on], 'update') && tokens.slice(Math.max(from, w.on - 30), w.on).some((t) => isName(t, ['createHmac', 'createHash', 'createSign', 'createVerify']));
    if (def?.range && !def.ext || w.picks || hashes) continue;
    return { w, ctx };
  }
  for (const c of calls) {
    const args = parts(tokens, ...c.args);
    const hits = args.map(([a, b]) => wholeBodyAt(tokens, a, b, body, given.req));
    if (!hits.some((h) => h && !h.picks && !h.one)) continue;
    const def = own.get(c.at);
    if (!def?.range || def.cls) { if (!def?.ext && c.chain[0] === 'this') lost ??= 'lost'; continue; }
    const id = `${def.ctx.file}:${def.range[0]}`;
    if (seen.has(id) || seen.size > 40) continue;
    seen.add(id);
    const at = def.ctx.tokens;
    if (!isPunct(at[def.range[0]], '(')) continue;
    const shut = closing(at, def.range[0]);
    const names = parts(at, def.range[0], shut).flatMap(([a], i) => (hits[i] && at[a]?.type === 'name' ? [at[a].value] : []));
    if (!names.length) continue;
    const got = wholeIn(follow, def.ctx, [shut + 1, def.range[1]], { names, req: null }, seen);
    if (got && got !== 'lost') return got;
    lost ??= got;
  }
  return lost;
}
// Whether a pipe of the project gives back what it was handed: it checks the
// body, and drops nothing of it.
function handsBack(follow, ctx, range) {
  for (let i = range[0]; i <= range[1]; i++) {
    const def = ctx.tokens[i].type === 'name' && !isPunct(ctx.tokens[i - 1], '.') ? follow.define(ctx, ctx.tokens[i].value) : null;
    const fn = def?.cls ? follow.member(def, 'transform') : null;
    if (!fn) continue;
    const { tokens } = fn.ctx;
    const name = tokens.slice(fn.range[0] + 1).find((t) => t.type === 'name')?.value;
    for (let k = fn.range[0]; k < fn.range[1]; k++) if (isName(tokens[k], 'return') && isName(tokens[k + 1], name) && !['.', '(', '['].some((p) => isPunct(tokens[k + 2], p))) return true;
  }
  return false;
}
// What a pipe on @Body() leaves: 'named' for a zod object that drops the rest.
function leftByPipe(follow, checked) {
  if (checked.some(({ ctx, range }) => handsBack(follow, ctx, range))) return UNREAD;
  for (const { ctx, range } of checked) for (let i = range[0]; i <= range[1]; i++) {
    if (ctx.tokens[i].type !== 'name' || isPunct(ctx.tokens[i - 1], '.')) continue;
    const def = follow.define(ctx, ctx.tokens[i].value);
    if (!def?.range || def.cls) continue;
    const all = def.ctx.tokens.slice(def.range[0], def.range[1] + 1);
    if (isName(all[0], ['z', 'zod']) && isName(all[2], ['object', 'strictObject']) && !all.some((t) => isName(t, LETS))) return 'named';
  }
  return UNREAD;
}
function byService(follow, ctx, r, push, describe, proved, untold) {
  const { from, to, req, checked } = r.handler;
  const got = wholeIn(follow, ctx, [from, to], { names: [], req });
  if (!got) return;
  const about = { check: CHECK, file: ctx.file, line: r.line, route: `${r.method} ${r.path}` };
  const left = checked.length ? leftByPipe(follow, checked) : 'whole';
  if (left === 'named' && proved(about, 'the schema it goes through keeps the fields it names and drops the rest', { file: ctx.file, line: r.line })) return;
  if (got === 'lost') { untold.push({ r, file: ctx.file }); return; }
  const at = { file: got.ctx.file, line: got.w.line, column: got.w.column };
  const said = push(ctx.file, fingerprint(CHECK, ctx.file, `${r.method} ${r.path}`), [at, ...(at.file === ctx.file && at.line === r.line ? [] : [{ file: ctx.file, line: r.line }])], { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }] },
    routeMessage(r, describe({ ...got.w, name: null }), got.w.call, `${at.file}:${at.line}`));
  if (got.w.one) aside(said, ONE); else if (left !== 'whole') aside(said, left); else if (r.handler.unread) aside(said, 'a class or a decorator of its own stands between, and which fields that leaves was not read');
}

const RUNS_IT = /admin|staff|role|owner|manager|super_?user/i;

export function run(root) {
  const findings = [];
  const follow = follower(root);
  const notes = [];
  const gaps = [];
  const untold = [];
  const push = (file, fp, locations, where, message, framework = null) => findings[findings.push(keepReason(weigh(framework, finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fp,
    message,
    floor: 'security',
    detection: ['static'],
    rules: ['INP-02'],
    where: { ...where, locations },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-915'],
      asvs: ['v5.0.0-15.3.3'],
      top10: ['A08:2025'],
      fix: { kind: 'guided', locations, note: 'Name the fields this action may set, read only those from the request (const { items } = req.body, or a schema that lists them and drops the rest), and set everything else on the server: the owner from the session, the status and totals from server logic.' },
    }, file),
  }), PLAIN[CHECK]), PLAIN[CHECK])) - 1];

  const describe = (w) => (w.rest ? `the body minus a block-list (${w.name})` : w.name ? `the whole body (${w.name})` : 'the whole body');
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const ctx = follow.own(file, text, tokens);
    const { routes, uses } = routesIn(file, text, tokens);
    const inRoutes = [];
    for (const r of routes) {
      if (r.kind === 'nest') { if (r.handler) byService(follow, ctx, r, push, describe, proved, untold); continue; }
      if (!r.handler) continue;
      const { from, to, req } = r.handler;
      inRoutes.push([from, to]);
      const body = bodyIn(tokens, from, to, req);
      const all = bodyWrites(tokens, from, to, body, req);
      const left = new Map(all.filter((x) => x.by).map((x) => [x, leftOf(follow, ctx, x.by)]));
      const named = all.filter((x) => left.get(x) === 'named');
      for (const x of named) proved({ check: CHECK, file, line: r.line, route: `${r.method} ${r.path}` }, 'the schema it goes through keeps the fields it names and drops the rest', { file, line: tokens[x.by.at].line });
      const open = all.filter((x) => !named.includes(x));
      const w = open.find((x) => !x.one && !x.picks && (!x.by || left.get(x) === 'whole')) ?? open.find((x) => x.by) ?? open.find((x) => x.one) ?? open[0];
      if (!w) continue;
      if (w.picks && proved({ check: CHECK, file, line: r.line, route: `${r.method} ${r.path}` }, 'what was sent only picks the record, and none of it is written', { file, line: tokens[w.at].line })) continue;
      const locations = [{ file, line: w.line, column: w.column }];
      const bound = w.name ? body.wholes.get(w.name) ?? w.by : null;
      if (bound && bound.line !== w.line) locations.push({ file, line: bound.line, column: bound.column });
      push(file, fingerprint(CHECK, file, `${r.method} ${r.path}`), locations, { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }] },
        routeMessage(r, describe(w), w.call, `${file}:${w.line}`, refusedIn(follow, ctx, [from, w.at], [400, 403])));
      if (middlewareOf(r, uses).some((m) => m.name && RUNS_IT.test(m.name)) || restrictedTo(follow, ctx, from, w.at)) byHand(findings.at(-1), 'only somebody who is given that right gets here, and whether any field of the record is not theirs to set could not be told');
      else if (w.one || w.by && left.get(w) !== 'whole') aside(findings.at(-1), w.one ? ONE : left.get(w));
    }
    // Client code and code outside routes: a whole form into a write.
    if (!/new\s+FormData/.test(text)) return;
    const body = bodyIn(tokens, 0, tokens.length - 1, null);
    let n = 0;
    for (const w of bodyWrites(tokens, 0, tokens.length - 1, body, null)) {
      const left = w.by ? leftOf(follow, ctx, w.by) : null;
      if (left === 'named' && proved({ check: CHECK, file, line: w.line }, 'the schema it goes through keeps the fields it names and drops the rest', { file, line: tokens[w.by.at].line })) continue;
      if (inRoutes.some(([a, b]) => w.at >= a && w.at <= b)) continue;
      if (w.picks && proved({ check: CHECK, file, line: w.line }, 'what was sent only picks the record, and none of it is written', { file, line: w.line })) continue;
      const locations = [{ file, line: w.line, column: w.column }];
      const bound = w.name ? body.wholes.get(w.name) : null;
      if (bound && bound.line !== w.line) locations.push({ file, line: bound.line, column: bound.column });
      push(file, fingerprint(CHECK, file, 'form', String(++n)), locations, {},
        `${file}:${w.line} passes a whole form (${w.name ?? 'Object.fromEntries(new FormData(...))'}) to ${w.call}, so whoever submits it chooses the columns: a field added in the browser's tools is written too. Insert only the fields the form is for, and enforce the rest on the server or in row-level security (WITH CHECK).`);
      if (w.one || left && left !== 'whole') aside(findings.at(-1), w.one ? ONE : left);
    }
  });
  // Vue and Svelte components are read as tokens where they can be; a file
  // that cannot is noted. (.jsx and .tsx are read above, with JSX.)
  for (const file of walk(root, (n) => CLIENT.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    if (!/new\s+FormData/.test(text)) return;
    let tokens;
    try { tokens = tokenize(text); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    const body = bodyIn(tokens, 0, tokens.length - 1, null);
    let n = 0;
    for (const w of bodyWrites(tokens, 0, tokens.length - 1, body, null)) {
      if (w.picks && proved({ check: CHECK, file, line: w.line }, 'what was sent only picks the record, and none of it is written', { file, line: w.line })) continue;
      const locations = [{ file, line: w.line, column: w.column }];
      push(file, fingerprint(CHECK, file, 'form', String(++n)), locations, {},
        `${file}:${w.line} passes a whole form to ${w.call}, so whoever submits it chooses the columns. Insert only the fields the form is for, and enforce the rest on the server or in row-level security (WITH CHECK).`);
      if (w.one || w.by) aside(findings.at(-1), w.one ? ONE : UNREAD);
    }
  });
  const meta = { rule: 'INP-02', strength: 'MUST', cwe: ['CWE-915'], asvs: ['v5.0.0-15.3.3'], top10: ['A08:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether the request body is written whole', (r, unknown, on) => judge(r, on, push), null, REASONS));
  findings.push(...untoldFindings(root, CHECK, meta, untold, 'hand the whole body to something whose code was not found', 'it hands the whole body to something whose code was not found'));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes write the request body whole'));
  return { findings, run: { notes, quiet: quietOf(apps(root), CHECK) }, incomplete: gaps };
}
