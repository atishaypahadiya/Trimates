// input-bounds (INP-01): a quantity or amount from the request used with
// no lower and upper bound. -3 items lower the total; 10^9 credits
// overflow it.
//
// Two shapes, in JavaScript and TypeScript route handlers and schemas:
//   - a body field named like a quantity or amount (quantity, qty, count,
//     amount, price, tip, discount, seats, units, credits, points, days,
//     nights, guests, percent, and _cents or Cents forms; lib/body.js),
//     used in a write, a payment create or arithmetic. Where the handler
//     compares it at both ends (if (quantity < 1 || quantity > 99) return
//     ...) or clamps it (Math.min and Math.max), it is left to a person;
//   - a schema (z.object({ ... })) giving such a field a number type
//     without both a lower bound (min, gte, gt, positive, nonnegative)
//     and an upper one (max, lte, lt).
// A single comparison is reported too, since the rule asks for both. Two that
// refuse nothing, or were not followed to a refusal, are left to a person. A database check constraint is a second
// line, not the server-side check the rule asks for.
//
// Outside Hono and Fastify a handler kept apart from its route is read too, for
// a number that is worth something and that nothing holds from below
// (lib/controllers.js); one behind a schema is judged where that is written.
//
// Said to be checked by hand, where no Hono or Fastify app is followed: a
// field of a schema that only the upper bound is missing from, unless it
// gives its sender something (GIVES); a schema that reads what a call or a
// model gave back, or that nothing uses; a handler that staff alone reach.
// So is a schema of the app's own answers (lib/schema-use.js).

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn } from '../lib/routes.js';
import { closing, parts, isName, isPunct, flat } from '../lib/js.js';
import { bodyIn } from '../lib/body.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { dataOp, judgeApps, opaque, operations, place, find } from '../lib/app/judge.js';
import { namedBy, takers } from '../lib/app/hosts.js';
import { apps, schemaUse } from '../lib/app/index.js';
import { projectOf } from '../lib/refs.js';
import { schemaOf, writtenAs } from '../lib/app/schema.js';
import { specOf } from '../lib/app/known.js';
import { isTally, oneServer, ofBinding } from '../lib/app/left.js';
import { kept, quiet, restsOn } from '../lib/app/quiet.js';
import { letsThrough, sizedBy } from '../lib/lets-through.js';
import { UNDEF, alts, settled, unfold } from '../lib/app/values.js';
import { checked } from '../lib/extension.js';
import { frameworkAt, servesOtherwise, weigh } from '../lib/app/weigh.js';
import { byHand } from '../lib/by-hand.js';
import { follower } from '../lib/follow.js';
import { PLAIN } from '../lib/plain.js';
import { refusedBefore, refusedIn } from '../lib/refusal.js';
import { keepReason } from '../lib/reasons.js';
import { aside, proved } from '../lib/quiet.js';
import { before, boundTo } from '../lib/guards.js';
import { eitherOf } from '../lib/proofs.js';
import { ASIDE } from '../lib/aside.js';
import { isAside } from '../lib/aside.js';
import { usedFor } from '../lib/schema-use.js';
import { ErrorText } from '../lib/error-text.js';
import { handlers, heldBelow, loose as openBelow, onPath } from '../lib/controllers.js';
import { meaningIn, means } from '../lib/said.js';
import { usesNumber } from '../lib/sentences.js';

export const CHECK = 'input-bounds';
// Money has parts of a whole, and no 99 that fits it.
const MONEY = /(?:amount|price|total|sum|cost|fee|balance)$/i;
const BOUNDED = /^(?:quantity|qty|count|amount|price|tip|discount|seats|units|credits|points|days|nights|guests|percent|percentage)(?:_?cents|Cents)?$|^(?:amount|price|tip|total)_?cents$|Cents$/i;
// What a followed route's fields may be named besides: seatCount.
const COUNTED = /^[a-z]\w*(?:Count|Qty|Quantity|_count|_qty|_quantity)$/;
const counted = (k) => BOUNDED.test(k) || COUNTED.test(k);
const WRITES = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|create|createMany|save|findByIdAndUpdate|findOneAndUpdate|set|query|execute|exec|run|none|one|any)$/;
const COMPARE = new Set(['<', '>', '<=', '>=']);
const ARITH = new Set(['*', '+', '-', '/', '|', '*=', '+=', '-=']);
const LOWER = /^(?:min|gte|gt|positive|nonnegative|nonpositive)$/;
const UPPER = /^(?:max|lte|lt|finite|safe)$/;
// The other names libraries have for them, read where an app is followed, and
// where one number alone can be what they bound.
const LEAST = /^(?:minValue|gtValue|toMinValue|greater|moreThan)$/;
const MOST = /^(?:maxValue|ltValue|toMaxValue|less|lessThan|negative)$/;

// More of these is worth something to whoever sends it.
const GIVES = /discount|percent|credits?|points|tip/i;
const NO_CEILING = 'only the upper bound is missing: a huge value costs whoever sends it or is refused by the database, and whether it does more here was not seen';
const READ_FOR = {
  given: 'the schema reads what another call gave back, and whether a caller can choose that was not seen',
  built: 'the schema reads an object the app puts together itself, and whether a number of the caller goes into it unbounded was not seen',
  model: 'the schema reads what a language model answers, and whether the number is used without another check was not seen',
  fragment: 'the file does not bring in the library it names, so it cannot run as it is and may be shown as text',
  unused: 'nothing that was read uses this schema',
};
const STAFF = /^(?:require|ensure|check|verify|assert|only|is|authori[sz]e)\w*(?:Admin|Owner|Staff|Seller|Manager)/i;

const extension = (locations, note) => checked({ strength: 'MUST', cwe: ['CWE-20', 'CWE-1284'], asvs: ['v5.0.0-2.2.1', 'v5.0.0-2.2.2'], top10: ['A05:2025'], fix: { kind: 'guided', locations, note } });

// Occurrences of a body value in tokens from..to: indices where the value
// ends (the local name, or the field of req.body.field).
function occurrences(tokens, from, to, req, value) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || t.value !== value.name) continue;
    if (value.local) { if (!isPunct(tokens[i - 1], '.') && !isPunct(tokens[i + 1], ':')) out.push(i); continue; }
    if (isPunct(tokens[i - 1], '.') && isName(tokens[i - 2], 'body') && isName(tokens[i - 4], req)) out.push(i);
  }
  return out;
}

// The start of the expression ending at i (req.body.x starts at req).
const startOf = (tokens, i, value) => (value.local ? i : i - 4);

function boundedIn(tokens, from, to, occ, value) {
  let compares = 0;
  for (const i of occ) {
    const s = startOf(tokens, i, value);
    if ((tokens[i + 1]?.type === 'punct' && COMPARE.has(tokens[i + 1].value)) || (tokens[s - 1]?.type === 'punct' && COMPARE.has(tokens[s - 1].value))) compares++;
  }
  if (compares >= 2) return true;
  // A clamp: Math.min(...) and Math.max(...) whose arguments hold it.
  const inside = (fn) => {
    for (let k = from; k <= to; k++) {
      if (!isName(tokens[k], 'Math') || !isName(tokens[k + 2], fn) || !isPunct(tokens[k + 3], '(')) continue;
      const c = closing(tokens, k + 3);
      if (occ.some((i) => i > k + 3 && i < c)) return true;
    }
    return false;
  };
  return inside('min') && inside('max');
}

// The other side of the comparison at token k, up to the next && or ||.
function besideOp(tokens, k, ahead, [a, b]) {
  let e = k;
  for (let d = 0; ;) { const n = ahead ? e + 1 : e - 1; const t = tokens[n]; if (n < a || n > b || !d && (isPunct(t, '&&') || isPunct(t, '||') || isPunct(t, ahead ? ')' : '('))) break; if (['(', '['].some((p) => isPunct(t, p))) d++; else if ([')', ']'].some((p) => isPunct(t, p))) d--; e = n; }
  return ahead ? [k + 1, e] : [e, k - 1];
}

// Where the handler leaves for a value below one end and for one above the
// other, before token `use`; or where what is used is the value held between
// two by Math.min and Math.max. Null where neither is so.
function heldBetween(tokens, from, use, occ, value, sent) {
  const ends = { low: null, high: null };
  // An end that the caller sends too holds nothing.
  const theirs = ([a, b], deep = 0) => flat(tokens, a, b).some((t, k, all) => { if (t.type !== 'name' || isPunct(all[k - 1], '.') || isPunct(all[k - 1], '?.')) return false; if (sent.has(t.value)) return true; const init = deep < 2 ? boundTo({ tokens }, from, a, t.value) : null; return !!init && theirs(init, deep + 1); });
  for (const { cond } of before({ tokens }, from, use).ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const not = isPunct(tokens[a], '!') && isPunct(tokens[a + 1], '(') && closing(tokens, a + 1) === b;
    if (tokens.slice(a, b + 1).some((t) => isPunct(t, not ? '||' : '&&'))) continue;
    for (const i of occ) {
      if (i < a || i > b) continue;
      const after = tokens[i + 1]?.type === 'punct' && COMPARE.has(tokens[i + 1].value) ? tokens[i + 1].value : null;
      const ahead = tokens[startOf(tokens, i, value) - 1];
      const op = after ?? (ahead?.type === 'punct' && COMPARE.has(ahead.value) ? { '<': '>', '<=': '>=', '>': '<', '>=': '<=' }[ahead.value] : null);
      if (op && !theirs(besideOp(tokens, after ? i + 1 : startOf(tokens, i, value) - 1, !!after, [a, b]))) ends[(op[0] === '<') !== not ? 'low' : 'high'] ??= tokens[i].line;
    }
  }
  if (ends.low && ends.high) return ends.high;
  const inside = (fn) => tokens.some((t, k) => k >= from && k < use && isName(t, 'Math') && isName(tokens[k + 2], fn) && isPunct(tokens[k + 3], '(') && use < closing(tokens, k + 3));
  const clamp = tokens.findIndex((t, k) => k >= from && k < use && isName(t, 'Math') && isPunct(tokens[k + 3], '(') && use < closing(tokens, k + 3));
  const others = clamp < 0 ? [] : tokens.slice(clamp, closing(tokens, clamp + 3)).map((t, k) => clamp + k).filter((k) => tokens[k].type === 'name' && !occ.some((i) => k >= startOf(tokens, i, value) && k <= i));
  return inside('min') && inside('max') && !others.some((k) => theirs([k, k])) ? tokens[use].line : null;
}

function usedIn(tokens, from, to, occ, value) {
  for (const i of occ) {
    const s = startOf(tokens, i, value);
    if ((tokens[i + 1]?.type === 'punct' && ARITH.has(tokens[i + 1].value)) || (tokens[s - 1]?.type === 'punct' && ARITH.has(tokens[s - 1].value) && !isPunct(tokens[s - 2], '('))) return i;
  }
  for (let k = from; k <= to; k++) {
    if (tokens[k].type !== 'name' || !WRITES.test(tokens[k].value) || !isPunct(tokens[k - 1], '.') || !isPunct(tokens[k + 1], '(')) continue;
    const c = closing(tokens, k + 1);
    const hit = occ.find((i) => i > k + 1 && i < c);
    if (hit !== undefined) return hit;
  }
  return -1;
}

// The tokens that say something of the number itself: how long a list of them
// is says nothing of each, and an end that is another field of the request is none.
function ownCalls(tokens, a, b) {
  let [from, to] = [a, b];
  for (let i = a; i <= b; i++) {
    if (!isName(tokens[i], 'array') || !isPunct(tokens[i + 1], '(')) continue;
    const end = closing(tokens, i + 1);
    if (end > i + 2 && end <= b) { from = i + 2; to = end - 1; } else if (end === i + 2) { to = i - 1; break; }
  }
  const out = [];
  for (let i = from; i <= to; i++) {
    const end = tokens[i].type === 'name' && isPunct(tokens[i + 1], '(') && [LOWER, UPPER, LEAST, MOST].some((r) => r.test(tokens[i].value)) ? closing(tokens, i + 1) : -1;
    if (end > 0 && end <= to && tokens.slice(i + 2, end).some((t, k, all) => isName(t, 'ref') && isPunct(all[k + 1], '('))) { i = end; continue; }
    out.push(...flat(tokens, i, i));
  }
  return out;
}

// Schema fields: z.object({ name: z.number()... }) -> [{ name, at, lower, upper, schema }].
function schemaFields(tokens, more = false) {
  const out = [];
  for (let i = 0; i + 3 < tokens.length; i++) {
    if (!isName(tokens[i], 'object') || !isPunct(tokens[i - 1], '.') || !isPunct(tokens[i + 1], '(') || !isPunct(tokens[i + 2], '{')) continue;
    const close = closing(tokens, i + 2);
    if (close < 0) continue;
    const schema = isPunct(tokens[i - 4], '=') && tokens[i - 5]?.type === 'name' ? tokens[i - 5].value : `line ${tokens[i].line}`;
    for (const [a, b] of parts(tokens, i + 2, close)) {
      const key = tokens[a];
      if (!(key?.type === 'name' || key?.type === 'str') || !isPunct(tokens[a + 1], ':') || !BOUNDED.test(key.value)) continue;
      // Only the chain on this value, not a nested object's.
      const chain = ownCalls(tokens, a + 2, b).filter((t) => t.type === 'name');
      if (!chain.some((t) => t.value === 'number' || t.value === 'bigint')) continue;
      // points: z.array(z.object({ x: z.number() })): the number is of x.
      let deep = 0;
      const nested = !tokens.slice(a + 2, b + 1).some((t) => { if (isPunct(t, '{')) deep++; else if (isPunct(t, '}')) deep--; return !deep && t.type === 'name' && ['number', 'bigint'].includes(t.value); });
      out.push({ name: key.value, at: a, nested, one: chain.filter((t) => t.value === 'number' || t.value === 'bigint').length === 1, schema, lower: chain.some((t) => LOWER.test(t.value) || more && LEAST.test(t.value)), upper: chain.some((t) => UPPER.test(t.value) || more && MOST.test(t.value)) });
    }
  }
  return out;
}

const READS = /pars|decode|encode|valid|assert|^(?:is|check|cast|run)$/i;
// Whether nothing in the project hands a request to the schema declared above
// token `at`: only its type is taken, an answer is described with it, or a
// schema of which the same holds is made of it. Anything not known for one of
// these is a use.
function onlyDescribes(root, file, tokens, at, met = new Set()) {
  const name = heldIn(tokens, at)?.name;
  if (!name) return false;
  if (met.has(name)) return true;
  met.add(name);
  const places = new Set([...file.replace(/\.\w+$/, '').split('/'), 'index', '.', '..', '']);
  for (const other of jsFiles(root)) {
    let read = null;
    try { read = readJs(root, other, []); } catch {}
    // One that is too odd to read may still be seen not to name it.
    if (!read) { let raw; try { raw = readFileSync(join(root, other), 'utf8'); } catch { return false; } if (raw.includes(name) || /\*\s*as\b/.test(raw)) return false; continue; }
    const { text, tokens: ts } = read;
    // import * as all from './types': gone through by its keys, it may be used
    // without its name.
    for (const [, how, as, spec] of text.matchAll(/(\bimport|\bexport)\s*\*\s*as\s+(\w+)\s+from\s*['"]([^'"]*)['"]/g)) if (places.has(spec.split('/').at(-1).replace(/\.\w+$/, '')) && (how === 'export' || ts.some((t, i) => isName(t, as) && !isPunct(ts[i + 1], '.') && !isName(ts[i - 1], 'as')))) return false;
    if (!text.includes(name)) continue;
    for (let i = 0; i < ts.length; i++) {
      if (!isName(ts[i], name) || isName(ts[i - 1], 'typeof')) continue;
      if (isName(ts[i - 1], 'const') && isPunct(ts[i + 1], '=')) continue;
      if (listed(ts, i)) { if (isName(ts[i + 1], 'as')) return false; continue; }
      if (answered(ts, i) && !readsAnswer(root)) continue;
      const by = heldIn(ts, i);
      if (!by || !(isName(ts[by.from], 'z') || by.from === i) || ts.slice(by.from, by.to).some((t, n) => t.type === 'name' && isPunct(ts[by.from + n + 1], '(') && (READS.test(t.value) || !isPunct(ts[by.from + n - 1], '.')))) return false;
      if (!onlyDescribes(root, other, ts, i, met)) return false;
    }
  }
  return true;
}
// const shapes = { response: orderSchema }, and then shapes.response.parse(body).
const answersRead = new Map();
function readsAnswer(root) {
  if (!answersRead.has(root)) answersRead.set(root, jsFiles(root).some((f) => { try { return /\bresponses?\b(?:\s*(?:\??\.\s*\w+|\[[^\]]*\]))?\s*\??\.\s*(?:safe)?(?:parse|decode|validate)\w*\s*\(/i.test(readFileSync(join(root, f), 'utf8')); } catch { return true; } }));
  return answersRead.get(root);
}
// const orderSchema = z.object({ ... }), at the top of its file, around index i.
function heldIn(tokens, i) {
  let from = i;
  for (let deep = 0; from > 0; from--) {
    const t = tokens[from];
    if (isPunct(t, ')') || isPunct(t, '}') || isPunct(t, ']')) deep++;
    else if (isPunct(t, '(') || isPunct(t, '{') || isPunct(t, '[')) deep--;
    else if (deep <= 0 && t.type === 'name' && ['const', 'let', 'var', 'return', 'function', 'class'].includes(t.value)) break;
  }
  if (!isName(tokens[from], 'const') || tokens[from + 1]?.type !== 'name' || !isPunct(tokens[from + 2], '=')) return null;
  let to = from + 3;
  for (; to < tokens.length; to++) {
    if (isPunct(tokens[to], '(') || isPunct(tokens[to], '{') || isPunct(tokens[to], '[')) { const c = closing(tokens, to); if (c < 0) return null; to = c; continue; }
    if (isPunct(tokens[to], ';') || isPunct(tokens[to], ',') || to > from + 3 && tokens[to].type === 'name' && !isPunct(tokens[to - 1], '.')) break;
  }
  return to > i ? { name: tokens[from + 1].value, from: from + 3, to } : null;
}
// import { orderSchema } from, export { orderSchema }
function listed(tokens, i) {
  let k = i;
  while (k > 0 && (tokens[k].type === 'name' && !['import', 'export'].includes(tokens[k].value) || isPunct(tokens[k], ','))) k--;
  return isPunct(tokens[k], '{') && (isName(tokens[k - 1], 'import') || isName(tokens[k - 1], 'export') || isName(tokens[k - 1], 'type'));
}
// response: { 200: z.array(orderSchema) }. Under that name { response:
// orderSchema.parse(body) } and { response: read(orderSchema, body) } are uses:
// only what makes a schema, or a description of one, may stand around it.
const DESCRIBES = /^(?:resolver|describe\w*|json(?:Content|Response)\w*|zodToJsonSchema|toJSONSchema|\$?ref)$/;
const SCHEMA_ROOT = /^(?:z|v|t|s|yup|joi|type)$/i;
function answered(tokens, i) {
  for (let k = i + 1; isPunct(tokens[k], '.') && tokens[k + 1]?.type === 'name'; ) {
    if (!isPunct(tokens[k + 2], '(')) { k += 2; continue; }
    if (READS.test(tokens[k + 1].value)) return false;
    const c = closing(tokens, k + 2);
    if (c < 0) return false;
    k = c + 1;
  }
  for (let k = i, deep = 0; k > 0; k--) {
    const t = tokens[k];
    if (isPunct(t, ')') || isPunct(t, '}') || isPunct(t, ']')) { deep++; continue; }
    const opens = isPunct(t, '(') || isPunct(t, '{') || isPunct(t, '[');
    if (opens && deep) { deep--; continue; }
    if (deep || !opens && k !== i) continue;
    let b = k - 1;
    while (tokens[b]?.type === 'name' || isPunct(tokens[b], '.')) b--;
    if (opens && isPunct(t, '(') && b < k - 1 && (READS.test(tokens[k - 1].value ?? '') || !SCHEMA_ROOT.test(tokens[b + 1].value ?? '') && !DESCRIBES.test(tokens[k - 1].value ?? ''))) return false;
    if (isPunct(tokens[b], ':') && ['response', 'responses'].includes(tokens[b - 1]?.value)) return true;
  }
  return false;
}

// The first if before index `before` whose condition reads the value v
// (its local name, or req.body.<field>): a token, or null.
function partialCheck(tokens, from, before, v, req) {
  for (let i = from; i < before; i++) {
    if (!isName(tokens[i], 'if') || !isPunct(tokens[i + 1], '(')) continue;
    const ce = closing(tokens, i + 1);
    if (ce < 0 || ce > before) continue;
    for (let k = i + 2; k < ce; k++) {
      if (v.local && isName(tokens[k], v.name) && !isPunct(tokens[k - 1], '.')) return tokens[i];
      if (isName(tokens[k], req) && isName(tokens[k + 2], 'body') && isName(tokens[k + 4], v.field)) return tokens[i];
    }
  }
  return null;
}

// Math.max(...quantities) > 50, refused: none of them is more.
function ofAll(q, op, t, first) {
  // Math.min(...list, 1)
  const lists = q.clamp ? (q.args ?? []).filter((a) => a.name === '...') : [];
  const all = lists.length === 1 && q.args.every((a) => a === lists[0] || a.k === 'c') ? settled(lists[0].deps[0]) : null;
  if (!all) return q;
  const upper = LESS.has(op) === (t === first);
  return (q.clamp === 'max') === upper ? all.k === 'arr' && all.items.length === 1 ? all.items[0] : q.args.length > 1 && all.src ? { ...all, src: { ...all.src, path: [...all.src.path, '[]'] } } : all : q;
}
const LESS = new Set(['<', '<=']);
const MORE = new Set(['>', '>=']);
// Which ends of a number's range hold where these facts do.
// parseInt(body.quantity) was held to 50, and body.quantity itself is counted
// with: '1e9' is 1 to one and a billion to the other.
const BIG = Object.fromEntries([...['lt', 'lte', 'lessThan', 'lessThanOrEqualTo', 'isLessThan', 'isLessThanOrEqualTo'].map((k) => [k, 'less']), ...['gt', 'gte', 'greaterThan', 'greaterThanOrEqualTo', 'isGreaterThan', 'isGreaterThanOrEqualTo'].map((k) => [k, 'more'])]);
const ofRequest = (q) => find(q, (w) => ['body', 'query'].includes(w.src?.in) && !w.verified, opaque);
function endsOf(v, facts, raw = false) {
  const got = { lower: false, upper: false };
  const at = (q) => q.src && `${q.src.in}:${q.src.path.join('.').replaceAll('[]', '*')}`;
  const same = (q) => q === v || q.k === 'any' && q.alts.some((a) => same(a.v)) || (q.k === 'x' && (!!q.src && !!v.src && at(q) === at(v) || (q.conv || q.pure) && !q.op && !(raw && /^parse(?:Int|Float)$/.test(q.name ?? '')) && [...q.deps ?? [], ...q.args ?? []].some((d) => d.k === 'x' && same(d))));
  const read = (f, t) => {
    if (f?.op && f.deps?.length === 2) {
      const [a, b] = f.deps.map((q, i) => ofAll(q, f.op, t, i === 0));
      // quantity > body.maxQuantity: a limit the request set itself.
      if ([a, b].some((q) => !same(q) && find(q, (w) => ['body', 'query'].includes(w.src?.in) && !w.verified, opaque))) return;
      if (LESS.has(f.op)) { if (same(a)) got[t ? 'upper' : 'lower'] = true; if (same(b)) got[t ? 'lower' : 'upper'] = true; }
      if (MORE.has(f.op)) { if (same(a)) got[t ? 'lower' : 'upper'] = true; if (same(b)) got[t ? 'upper' : 'lower'] = true; }
    }
    // new Decimal(price).gt(MAX)
    const how = f?.call && f.args?.length === 1 && BIG[f.name];
    if (how && [f.recv, ...f.recv?.args ?? []].some((q) => q && same(settled(q))) && !find(f.args[0], (w) => ['body', 'query'].includes(w.src?.in) && !w.verified, opaque)) got[(how === 'less') === t ? 'upper' : 'lower'] = true;
    // dec(amount).isPositive()
    if (f?.call && !f.args?.length && [f.recv, ...f.recv?.args ?? []].some((q) => q && same(settled(q))) && (f.name === 'isPositive' && t || /^isNeg(?:ative)?$/.test(f.name) && !t)) got.lower = true;
    if (t && (f?.name === 'inRange' || /^lodash[./-](?:es\/)?inRange$/i.test(f?.ext?.spec ?? '')) && f.args?.length === 3 && same(f.args[0]) && !f.args.slice(1).some((q) => find(q, (w) => ['body', 'query'].includes(w.src?.in) && !w.verified, opaque))) got.lower = got.upper = true;
    if (t && ['includes', 'has'].includes(f?.name) && f.args?.some(same) && !(f.recv && ofRequest(f.recv))) got.lower = got.upper = true;
    // A few digits and nothing else: no sign, and no more than they hold.
    if (t && f?.name === 'test' && f.re && DIGITS.test(f.re.v) && f.args?.some((a) => same(a) || [...a.deps ?? []].some((d) => same(d)))) got.lower = got.upper = true;
  };
  for (const f of facts) {
    const had = got.lower && got.upper;
    note(f);
    if (!had && got.lower && got.upper) got.by = f.asked ?? f;
  }
  return got;
  function note(f) {
    if (f.is === 'fits' && v.src && v.src.in === f.of.src.in) {
      const own = f.of.src.path;
      let s = own.every((k, i) => k === v.src.path[i]) ? f.schema : null;
      for (const k of s ? v.src.path.slice(own.length) : []) s = s?.type === 'array' && /^(?:\[\]|\*|\d+)$/.test(k) ? schemaOf(s.of) : s?.type === 'object' && s.fields.has(k) ? schemaOf(s.fields.get(k)) : null;
      if (s?.type === 'choice') got.lower = got.upper = true;
      if (s?.type === 'number') { got.lower ||= typeof s.min === 'number'; got.upper ||= typeof s.max === 'number' || !!s.max?.v; }
    }
    if (f.eq && f.t && f.eq.some(same) && f.eq.some((q) => q.k === 'c' && typeof q.v !== 'boolean')) got.lower = got.upper = true;
    // count !== saved.items.length, refused: it is what the server counted itself.
    if (f.eq && f.t && f.eq.some(same) && f.eq.some((q) => q.k === 'x' && !same(q) && (q.name === 'length' || !!find(q, (w) => !!dataOp(w))) && !find(q, (w) => ['body', 'query', 'param', 'header'].includes(w.src?.in) && !w.verified, opaque))) got.lower = got.upper = true;
    if (f.v) read(f.v, f.t);
  }
}

// .transform((n) => Math.min(Math.max(n, 1), 20))
const clamped = (f) => {
  const p = f.k === 'fn' && f.node.params[0]?.type === 'Identifier' && f.node.params[0].name;
  if (!p) return false;
  const { body } = f.node;
  const of = (n, name) => n?.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.object.name === 'Math' && n.callee.property.name === name && n.arguments;
  const number = (n) => n.type === 'NumericLiteral' || n.type === 'UnaryExpression' && n.argument.type === 'NumericLiteral' || n.type === 'Identifier' && n.name !== p;
  const rounded = (n) => { for (const k of ['trunc', 'round', 'floor', 'ceil']) { const a = of(n, k); if (a) return rounded(a[0]); } return n; };
  const inner = (n, name) => { const a = of(rounded(n), name); return !!a && a.some(number) && a.find((q) => !number(q)); };
  const e = body.type !== 'BlockStatement' ? body : body.body.length === 1 && body.body[0].type === 'ReturnStatement' ? body.body[0].argument : null;
  return !!e && [['min', 'max'], ['max', 'min']].some(([a, b]) => { const w = inner(e, a); const q = w && inner(w, b); return !!q && rounded(q).name === p; });
};
// z.string().max(8).transform(Number): how long the text was is no end of the
// number made of it.
const TO_NUMBER = /^(?:Number|parseInt|parseFloat|BigInt)$/;
const numbers = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(numbers) : n.type === 'CallExpression' && TO_NUMBER.test(n.callee.name ?? n.callee.property?.name ?? '') || n.type === 'UnaryExpression' && n.operator === '+' || Object.entries(n).some(([k, v]) => k !== 'loc' && numbers(v)));
const madeNumber = (s) => s?.type === 'string' && !!s.changed && (s.changed.k === 'fn' ? numbers(s.changed.node.body) : TO_NUMBER.test(s.changed.name ?? ''));
const ended = (s) => typeof s?.min === 'number' && (typeof s?.max === 'number' || !!s?.max?.v);
const itemsOf = (s, depth = 0) => (s?.type === 'array' && depth < 6 ? itemsOf(schemaOf(s.of), depth + 1) : s);
// { price: { value } }: a number in it that has not both its ends.
const looseInside = (s, depth = 0) => depth > 4 || s.open || [...s.fields.values()].some((v) => { const q = itemsOf(schemaOf(v)); return !q.type || q.type === 'number' && !ended(q) || madeNumber(q) || q.type === 'object' && looseInside(q, depth + 1); });
// The fields met on the way, while the followed routes are gone through.
let looked = null;
const one = (k) => (typeof k === 'string' ? k.replace(/ies$/, 'y').replace(/(?<!s)s$/, '') : k);
const DIGIT = '(?:\\[(?:\\d(?:-\\d)?|\\\\d)+\\]|\\\\d)';
// A dozen digits at the most: with more, or with no end, it bounds nothing.
const DIGITS = new RegExp(`^\\^${DIGIT}(?:${DIGIT}\\??){0,2}(?:${DIGIT}?\\{(?:\\d,)?\\d\\})?\\$$`);
const counting = (v, w) => !DIGITS.test(w.schema.pattern ?? '') && !!find(v, (q) => q.k === 'x' && /^(?:Number|parseInt|parseFloat)$/.test(q.name ?? '') && !!find(q, (p) => p === w));
// body.note is of the body, and does not hand on what else the body holds:
// body[name] may be any of it.
const partial = (w) => !!w.src?.path.length && w.src.path.at(-1) !== '*' && w.recv?.src?.in === w.src.in && w.recv.src.path.length < w.src.path.length;
// Values of the request named for a quantity or an amount, in what a write
// or a payment is given or a sum is made of, with the ends left open.
// shown: told why each value that is not loose is not, and what says so.
function looseIn(value, given, unknown, shown = () => {}) {
  const facts = unfold(given);
  const out = [];
  const test = (w, field, whole) => {
    const s = itemsOf(whole);
    if (s?.type === 'object' && !looseInside(s)) { shown('bounded', s); return; }
    if (s?.type === 'choice' || s?.type === 'boolean' || s?.type === 'string' && (!madeNumber(s) || DIGITS.test(s.pattern ?? '')) || s?.changed && clamped(s.changed)) { shown('one-of-a-few', s); return; }
    if (w.src.valid && s && !s.type) { unknown(`the schema that checks ${field} could not be read`); return; }
    const ends = endsOf(w, facts);
    if (madeNumber(s) ? !ends.lower || !ends.upper : !(ends.lower || typeof s?.min === 'number') || !(ends.upper || typeof s?.max === 'number' || !!s?.max?.v)) out.push({ field, v: w, lower: ends.lower || typeof s?.min === 'number', upper: ends.upper || typeof s?.max === 'number' || !!s?.max?.v }); else shown('bounded', ends.by ?? s);
  };
  // A whole body its schema was meant to hold, and { quantity: body.tickets }.
  const fields = (w, s, depth) => {
    if (depth > 4 || !s) return;
    if (!s.type && !w.src.path.length) unknown('the schema that checks the body could not be read');
    if (s.type === 'union') for (const q of s.read ?? s.of.map((v) => schemaOf(v))) fields(w, q, depth + 1);
    if (s.type === 'record') fields(w, schemaOf(s.of), depth + 1);
    // Every one of them has to hold: an end that one sets is set.
    if (s.type === 'all') {
      const all = s.of.map((v) => schemaOf(v));
      const held = new Set(all.filter((q) => q.type === 'object').flatMap((q) => [...q.fields].filter(([, v]) => ended(schemaOf(v))).map(([k]) => k)));
      for (const q of all) fields(w, q.type === 'object' ? { ...q, fields: new Map([...q.fields].filter(([k]) => !held.has(k))) } : q, depth + 1);
    }
    if (s.type === 'array') fields(w, schemaOf(s.of), depth + 1);
    if (s.type === 'object') for (const [k, q] of s.fields) { const inner = schemaOf(q); if (counted(k) && (itemsOf(inner).type === 'number' || madeNumber(itemsOf(inner)))) test({ ...w, src: { ...w.src, path: [...w.src.path, k] } }, k, inner); else if (counted(k) && !inner.type) unknown(`the schema that checks ${k} could not be read`); else fields({ ...w, src: { ...w.src, path: [...w.src.path, k] } }, inner, depth + 1); }
  };
  const had = new Set();
  const columns = (v, depth) => {
    for (const { v: o } of alts(settled(v))) {
      if (depth > 4 || had.has(o)) continue;
      had.add(o);
      if (o.k === 'arr') o.items.forEach((i) => columns(i, depth + 1));
      if (o.k !== 'obj') continue;
      for (const [k, w] of o.props) { const q = settled(w); if (counted(k) && q.k === 'x' && ['body', 'query'].includes(q.src?.in) && q.src.path.length && !counted(q.src.path.at(-1))) test(q, q.src.path.at(-1), q.schema); else if (/^\$|^(?:data|create|update)$/.test(k)) columns(q, depth + 1);
        // { quantity: { increment: body.by } }
        else if (counted(k) && q.k === 'obj') for (const [how, w2] of q.props) { const p = settled(w2); if (/^\$?(?:increment|decrement|inc|set|multiply)$/.test(how) && p.k === 'x' && ['body', 'query'].includes(p.src?.in) && p.src.path.length && !counted(p.src.path.at(-1))) test(p, p.src.path.at(-1), p.schema); } }
    }
  };
  columns(value, 0);
  // let q = n; if (q > 99) q = 99: what holds of each value it may be.
  const each = [];
  // What a schema was given, whose answer is looked at in its place.
  const cleared = new Set();
  let held = null;
  const walk = (v, clamps) => find(v, (w) => {
    if (w.k === 'any') for (const a of w.alts) if (a.facts.length) each.push(a);
    if (w.clamp && clamps.length < 4) { if (!clamps.length) held = w; for (const a of w.args) walk(a, w.args.some((q) => q !== a && ofRequest(q)) ? clamps : [...clamps, w.clamp]); return false; }
    const last = w.src?.path.at(-1);
    // Object.entries(body.quantities): each of them is a quantity.
    const field = ['body', 'query', 'param'].includes(w.src?.in) && !w.src.dropped && (['[]', '*'].includes(last) ? one(w.src.path.at(-2) ?? '') : last);
    if (w.src && !w.src.dropped && w.src.in === 'body' && w.src.valid) fields(w, w.schema, 0);
    if (!field || !counted(field) || cleared.has(w)) return false;
    const s = itemsOf(w.schema);
    if (w.src.valid && s?.type) for (const d of w.deps ?? []) cleared.add(d);
    if (s?.changed && clamped(s.changed)) { shown('one-of-a-few', s); return false; }
    looked?.add(field);
    if (s?.type === 'choice' || s?.type === 'boolean' || s?.type === 'string' && DIGITS.test(s.pattern ?? '')) { shown('one-of-a-few', s); return false; }
    if (w.src.valid && s && !s.type) { unknown(`the schema that checks ${field} could not be read`); return false; }
    if (s?.type === 'object' && !looseInside(s)) { shown('bounded', s); return false; }
    const ends = endsOf(w, [...facts, ...each.filter((a) => find(a.v, (q) => q === w)).flatMap((a) => [...a.facts])], !!find(value, (q) => q.op === '*' && (q.deps ?? []).some((d) => settled(d) === w), opaque));
    // Of a text, min and max are how long it is.
    const long = s?.type === 'string' && (madeNumber(s) || counting(value, w));
    // /^(?:[1-9]|1[0-9]|20)$/ holds the number itself.
    const inPattern = () => { try { const re = new RegExp(s.pattern); return !re.test('-1') && !re.test('99999999'); } catch { return false; } };
    if (s?.type === 'string' && !(s.pattern && inPattern()) && !long && !ends.lower && !ends.upper && !clamps.length && typeof s.min === 'number' && (typeof s.max === 'number' || s.max?.v)) { unknown(`${field} is a text, and only how long it is was held: what number it says could not be told`); return false; }
    const lower = ends.lower || clamps.includes('max') || !long && typeof s?.min === 'number';
    const upper = ends.upper || clamps.includes('min') || !long && (typeof s?.max === 'number' || !!s?.max?.v);
    if (!lower || !upper) out.push({ field, v: w, lower, upper }); else shown('bounded', ends.by ?? (clamps.length ? held : s));
    return false;
  }, (w) => !!w.clamp || partial(w) || opaque(w));
  walk(value, []);
  return out;
}

// As many rows as the request asks for.
function madeOften(trace, e) {
  return (trace.counts ?? []).filter((q) => q.index <= e.index).flatMap(({ v, facts }) => {
    const w = find(v, (q) => ['body', 'query'].includes(q.src?.in) && counted(q.src.path.at(-1)), opaque);
    if (!w || find(v, (q) => q.clamp === 'min') || typeof w.schema?.max === 'number' || w.schema?.max?.v || w.schema?.type === 'choice' || w.src.valid && w.schema && !w.schema.type) return [];
    return endsOf(w, unfold([...facts, ...e.facts])).upper ? [] : [{ field: w.src.path.at(-1), v: w }];
  });
}

// chat.completions.create({ messages }): what is read there is text. How many
// answers are asked for, and how long, is paid for as much as any quantity.
const TEXTS = /^(?:messages|input|prompt|system|instructions|metadata|user)$/;
const askedOf = (a) => { const o = settled(a); return o.k === 'obj' && [...o.props.keys()].some((k) => TEXTS.test(k)) ? { ...o, id: undefined, props: new Map([...o.props].filter(([k]) => !TEXTS.test(k))) } : a; };
const asksModel = (v) => v.name === 'create' && ['completions', 'messages', 'responses', 'embeddings'].includes(v.recv?.name ?? v.recv?.prop);

// Whether the routes that were followed are all there is to a file: it is in
// a package of theirs, or in one that no server of another kind takes in, by
// its name or by its folder.
const alone = new Map();
function followedWhole(root, file) {
  const { projects, used } = apps(root);
  const dir = projectOf(root, file) ?? '.';
  if (!used.length || projects.has(dir)) return used.length > 0;
  const key = `${root}\0${dir}`;
  if (!alone.has(key)) alone.set(key, ![dir, ...takers(root, dir)].some((d) => !projects.has(d) && servesOtherwise(root, d)) && !namedBy(root, dir).some((d) => !projects.has(d) && servesOtherwise(root, d)));
  return alone.get(key);
}

// { views: { increment: body.by } }, stock: row.stock - body.n: a number of the
// request's, whatever it is called.
const numeric = (d) => { const q = settled(d); return q.k === 'c' && typeof q.v === 'number' || q.k === 'x' && (itemsOf(q.schema)?.type === 'number' || TO_NUMBER.test(q.name ?? '') && !!q.conv); };
const reckoned = (value) => {
  const out = [];
  const sent = (w) => w.k === 'x' && ['body', 'query'].includes(w.src?.in) && w.src.path.length > 0 && !w.src.dropped && !counted(w.src.path.at(-1));
  find(value, (w) => {
    if (w.k === 'x' && (['*', '-', '/'].includes(w.op) || w.op === '+' && (w.deps ?? []).some(numeric))) for (const d of w.deps ?? []) { const q = settled(d); if (sent(q)) out.push(q); else if (q.conv && q.args?.length) { const g = settled(q.args[0]); if (sent(g)) out.push(g); } }
    if (w.k === 'obj') for (const [k, v] of w.props) if (/^\$?(?:increment|decrement|inc|multiply)$/.test(k)) { const q = settled(v); if (sent(q)) out.push(q); else if (q.k === 'obj') for (const v2 of q.props.values()) if (sent(settled(v2))) out.push(settled(v2)); }
    return false;
  }, opaque);
  return out;
};
// UPDATE purses SET held = held - ?: the sum is done by the database.
const reckonedInSql = (op) => {
  let n = 0;
  return [...(op?.sql ?? '').matchAll(/\$\{\}|\?|\$(\d+)/g)].flatMap((m) => {
    const at = m[1] ? m[1] - 1 : n++;
    if (!/[-+*/]\s*\(?\s*$/.test(op.sql.slice(0, m.index))) return [];
    const q = settled(op.rows[at] ?? UNDEF);
    return q.k === 'x' && ['body', 'query'].includes(q.src?.in) && q.src.path.length && !q.src.dropped && !counted(q.src.path.at(-1)) ? [q] : [];
  });
};
const REASONS = quiet(CHECK, {
  bounded: { says: 'the number is held at both ends before it is used', breaks: ['unbound'] },
  'one-of-a-few': { says: 'only a few values are let through, or a few digits', breaks: ['unbound'] },
  'said-of-its-schema': { says: 'the schema it is read with is reported in its place', unbroken: 'it is reported' },
  'no-number': { says: 'nothing written is a number of the request\'s, as far as its name or what is done with it says', nothing: true },
  'writes-nothing': { says: 'it writes nothing and charges nobody', nothing: true },
  // A payment service is the one a sum is sent to.
// and a queue hands it to whoever charges it.
// What another service is told to change is no number of this app's.
}, (r, e) => isTally(e) || e.v?.name === 'fetch' && !e.v.recv && !e.v.missing || oneServer(e) && !(e.type === 'call' && ofBinding(e.v)) && !/^(?:stripe|kafkajs|amqplib|bull(?:mq)?|mqtt)$/.test(specOf(e.v) ?? ''));

// What a request to another service is given counts as used too: a charge.
const sends = (e) => e.v.name === 'fetch' || /^(?:post|put|patch)$/.test(e.v.name ?? '');
const used = (trace) => operations(trace).filter(({ e, op }) => op?.write || !op && (/^(?:create|update|charge|capture)$/.test(e.v.name ?? '') || sends(e)));

// z.object({ stake: z.number() }): the schema says it is a number, and nothing
// but its name would say that it need not have ends.
const openNumber = (value) => {
  let got = null;
  const see = (s, path, depth) => {
    const q = itemsOf(s);
    if (got || !q || depth > 4) return;
    if (q.type === 'number' && !ended(q)) got = path;
    if (q.type === 'object') for (const [k, v] of q.fields) see(schemaOf(v), k, depth + 1);
  };
  find(value, (w) => { if (['body', 'query'].includes(w.src?.in) && w.src.valid && !w.src.dropped) see(w.schema, w.src.path.at(-1) ?? 'the body', 0); return !!got; }, (w) => partial(w) || opaque(w));
  return got;
};

const numbered = (op, facts) => {
  for (const row of op?.rows ?? []) for (const { v: o } of alts(settled(row))) for (const [k, w] of o.k === 'obj' ? o.props : []) {
    const q = settled(w);
    if (!op.numbers?.includes(k) || /_?id$/i.test(k) || q.k !== 'x' || !['body', 'query'].includes(q.src?.in) || !q.src.path.length) continue;
    const s = itemsOf(q.schema);
    const ends = endsOf(q, facts);
    if (!(s && ended(s)) && s?.type !== 'choice' && s?.type !== 'boolean' && !(ends.lower && ends.upper)) return k;
  }
  return null;
};

function judge(r, unknown, schemas, on = REASONS.on(r, unknown)) {
  const all = used(r.trace);
  if (!all.length) on.safe('writes-nothing', r);
  for (const { e, op } of on.each(all)) {
    const doubts = [];
    const shown = [];
    const given = op ? op.rows : asksModel(e.v) ? e.v.args.map(askedOf) : e.v.args ?? [];
    const facts = (v) => (r.trace.pushed?.has(v) ? [...e.facts, ...r.trace.pushed.get(v)] : e.facts);
    const found = [...given.flatMap((v) => looseIn(v, facts(v), (why) => doubts.push(why), (key, by) => shown.push([key, by]))), ...madeOften(r.trace, e)];
    const at = (l) => l.v.src.valid && l.v.schema && schemas.has(l.field);
    const loose = found.filter((l) => !at(l));
    if (loose.length) return on.hit({ e, loose });
    for (const w of [...given.flatMap(reckoned), ...reckonedInSql(op)]) {
      const ends = endsOf(w, unfold(facts(w)));
      const s = w.schema;
      if ((ends.lower || typeof s?.min === 'number') && (ends.upper || typeof s?.max === 'number')) shown.push(['bounded', ends.by ?? s]); else if (s?.type === 'choice') shown.push(['one-of-a-few', s]);
      else doubts.push(`${w.src.path.at(-1)} of the request is reckoned with at ${e.file}:${e.line}, and no lower and upper bound of it was seen`);
    }
    for (const why of doubts) on.unsure(why);
    if (doubts.length) continue;
    if (found.length) on.safe('said-of-its-schema', e);
    for (const [key, by] of shown) on.safe(key, [writtenAs(by), by].find((v) => restsOn(v)) ?? r);
    const open = !found.length && !shown.length && given.map(openNumber).find(Boolean);
    if (open) { on.unsure(`${open} is a number with no lower and upper bound, used at ${e.file}:${e.line}: whether it needs them could not be told from its name`); continue; }
    // integer('stake'): the project's own table says it is a number.
    const kept = !found.length && !shown.length && numbered(op, unfold(e.facts));
    if (kept) { on.unsure(`${kept} goes into a column of numbers at ${e.file}:${e.line}, and no lower and upper bound of it was seen`); continue; }
    if (!found.length && !shown.length) on.safe('no-number', e);
  }
  return null;
}

// What the followed routes write of the request's numbers, and which of them
// no check on the way holds at both ends.
function survey(root) {
  const loose = new Set();
  const seen = looked = new Set();
  // What only narrows a question counts too: Math.min(days, 90) in a select.
  for (const r of apps(root).routes) for (const { e, op } of [...used(r.trace), ...operations(r.trace).filter((o) => o.op && !o.op.write)]) for (const v of op ? op.write ? op.rows : op.given : asksModel(e.v) ? e.v.args.map(askedOf) : e.v.args ?? []) for (const l of looseIn(v, e.facts, () => loose.add(null))) loose.add(l.field);
  looked = null;
  return { loose, seen };
}

export function run(root) {
  let written = null;
  const follow = follower(root);
  const findings = [];
  const notes = [];
  const gaps = [];
  // sides: the end that is held for every one of them, where that was read. What
  // refuses it is then known, and it is not named as something open.
  // A refusal that asks only about other fields by name is not where the number is held.
  const ofThem = (turned, names) => { const at = turned && meaningIn('refuses', turned.says); const fields = at && letsThrough(root, at.file, at.line)?.fields; return !fields || fields.some((f) => names.some((n) => n.split('.').includes(f))) ? turned : null; };
  const report = (r, names, use, locations, why = null, sides = {}, said = null, turned = ofThem(said, names), sized = said && !turned && !sides.lower && !sides.upper && names.length === 1 ? sizedBy(root, use.file, use.line, names[0].split('.').at(-1)) : null, one = (sides.lower || sides.upper) && names.length === 1 ? sizedBy(root, use.file, use.line, names[0].split('.').at(-1)) : null) => findings.push(((f) => (why ? byHand(f, why) : keepReason(f, PLAIN[CHECK])))(weigh(r.framework, finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
    message: `${r.method} ${r.path} ${usesNumber(names, use.file, use.line)}, and ${sized ? `${sized.by}(), which the route calls at line ${sized.calledAt}, leads to a refusal where \`${sized.said}\` (${sized.file}:${sized.line}): see that ${names.join(', ')} always goes through it` : turned && !sides.lower && !sides.upper ? `${turned.says}: whether that is for a number that is too low or too high was not judged` : said && !turned && !sides.lower && !sides.upper ? 'whether something on the way holds it between a lowest and a highest value was not judged' : `${one ? `${one.by}(), which the route calls at line ${one.calledAt}, refuses it where \`${one.said}\` (${one.file}:${one.line}), but ` : ''}no check of ${sides.lower ? 'a highest' : sides.upper ? 'a lowest' : 'both a lowest and a highest'} value was found before that`}. ${sides.lower ? 'Where none is made, a huge one such as 1000000 gets through, and can inflate what it goes into.' : sides.upper ? 'Where none is made, a negative one such as -3 gets through, and can lower a total or a balance.' : 'Where it is a number that is counted with, a negative one that gets through can lower a total or a balance, and a huge one can inflate it.'} Check type and range on the server before use (${names.every((n) => MONEY.test(n)) ? `Number.isFinite(${names[0].split('.').at(-1)}), not below zero, and not above the most that one of these can be` : 'Number.isInteger(quantity) && quantity >= 1 && quantity <= 99'}), or parse the body with a schema that bounds ${names.length > 1 ? 'them' : 'it'}.`,
    floor: 'security',
    detection: ['static'],
    rules: ['INP-01'],
    where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
    extension: extension(locations, `${sized ? `Where every way goes through ${sized.by}() first, change nothing. Otherwise: ` : ''}Validate on the server, before any use: an integer for counts, a lower and an upper bound for every quantity and amount, and reject (400) anything outside. A schema (zod, valibot, joi) with .int().min().max() does it in one place; a database check constraint is a second line.`),
  }), why ?? PLAIN[CHECK])));
  const schemas = new Set();
  const texts = new ErrorText(root, jsFiles(root));
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const beside = isAside(file) ? ASIDE : null;
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const whole = new Set(schemaFields(tokens, true).filter((f) => f.lower && f.upper && f.one).map((f) => f.at));
    for (const f of schemaFields(tokens)) {
      if (f.lower && f.upper || apps(root).used.length && whole.has(f.at)) continue;
      if (f.nested && followedWhole(root, file)) continue;
      const use = schemaUse(root, file, tokens[f.at].line, f.name);
      if (['tested', 'unused', 'unread'].includes(use)) continue;
      // Held at both ends where it is used, by the handler or by a test of the
      // whole body.
      if (use === 'read') written ??= survey(root);
      if (use === 'read' && written.seen.has(f.name) && !written.loose.has(f.name) && !written.loose.has(null) && proved({ check: CHECK, file, line: tokens[f.at].line }, `every route that reads ${f.name} holds it at both ends before it is used`, { file, line: tokens[f.at].line })) continue;
      if (apps(root).used.length && onlyDescribes(root, file, tokens, f.at) && proved({ check: CHECK, file, line: tokens[f.at].line }, 'nothing that a caller sends is read with this schema: only its type is taken, or an answer is described with it', { file, line: tokens[f.at].line })) continue;
      const framework = frameworkAt(root, file);
      // Neither brought in nor made here: a piece of code shown as text, which cannot run.
      const lib = tokens.find((q) => isName(q, ['z', 'zod', 'Joi', 'joi', 'yup']))?.value;
      const fragment = !!lib && !tokens.some((q, k) => isName(q, ['import', 'require']) || isName(q, lib) && isName(tokens[k - 1], ['const', 'let', 'var']));
      const read = fragment ? 'fragment' : framework ? 'caller' : usedFor(root, file, tokens, f.at);
      schemas.add(f.name);
      const doubt = framework && !fragment ? null : READ_FOR[read] ?? (f.lower && !GIVES.test(f.name) ? NO_CEILING : null);
      const t = tokens[f.at];
      const missing = !f.lower && !f.upper ? 'no lower or upper bound' : !f.lower ? 'no lower bound' : 'no upper bound';
      const locations = [{ file, line: t.line, column: t.column }];
      const said = weigh(framework, finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, f.schema, f.name),
        message: `${file}:${t.line}: ${/^line /.test(f.schema) ? means('unnamed-schema', `the schema at ${f.schema}`) : `the schema ${f.schema}`} takes ${f.name} as a number with ${missing}. Where a request is read with it and nothing else checks the number, ${!f.lower ? 'a negative value gets through and can lower a total or a balance' : 'a huge value gets through'}. Give quantities and amounts both bounds: .int().min(1).max(99) for a quantity, .min(0) and a ceiling for an amount.`,
        floor: 'security',
        detection: ['static'],
        rules: ['INP-01'],
        where: { locations },
        extension: extension(locations, `Bound ${f.name} on both sides in the schema (.min() and .max(), and .int() for counts), and keep a database check constraint as a second line.`),
      }), PLAIN['input-bounds/schema']);
      const sign = beside ?? (read === 'answer' ? 'by where it stands the schema is for what the app itself answers, and that nothing sent is read with it was not followed' : null);
      findings.push(sign ? aside(said, sign) : doubt ? byHand(said, doubt) : keepReason(said, PLAIN['input-bounds/schema']));
    }
    const { routes } = routesIn(file, text, tokens);
    if (!frameworkAt(root, file) && !isAside(file) && /\bbody\b/.test(text) && !/['"](?:hono|fastify|@hono\/|@fastify\/)/.test(text)) {
      const program = texts.program(file);
      for (const h of program ? handlers(program) : []) {
        if (routes.some((r) => r.handler && tokens[r.handler.from].start <= h.fn.body.end && tokens[r.handler.to].start >= h.fn.body.start)) continue;
        const values = openBelow(h);
        const on = values.length ? onPath(texts, file, h) : null;
        if (!on) continue;
        const { line } = values[0].at.loc.start;
        const kept = values.find((v) => heldBelow(texts, v.field));
        report({ method: on.method, path: on.route ?? `(${file})`, file }, values.map((v) => v.field), { file, line }, [{ file, line }], on.doubt ?? values.find((v) => v.doubt)?.doubt ?? (kept ? `a model of the project gives ${kept.field} a lower bound, and whether this one is held to it was not seen` : null));
      }
    }
    for (const r of routes) {
      if (!r.handler?.req) continue;
      const { from, to, req } = r.handler;
      const body = bodyIn(tokens, from, to, req);
      const values = [
        ...[...body.fields].filter(([, v]) => BOUNDED.test(v.field)).map(([local, v]) => ({ name: local, field: v.field, local: true, line: v.line })),
        ...[...new Set(body.direct.filter((d) => BOUNDED.test(d.field)).map((d) => d.field))].map((field) => ({ name: field, field, local: false })),
      ];
      const loose = [];
      for (const v of values) {
        const occ = occurrences(tokens, from, to, req, v);
        const use = usedIn(tokens, from, to, occ, v);
        if (use < 0) continue;
        const held = heldBetween(tokens, from, use, occ, v, new Set([req, ...body.fields.keys(), ...body.wholes?.keys() ?? []]));
        loose.push({ ...v, use, seems: !!held || boundedIn(tokens, from, to, occ, v) });
      }
      if (!loose.length) continue;
      loose.sort((x, y) => x.seems - y.seems);
      if (!loose[0].seems) loose.splice(0, loose.length, ...loose.filter((v) => !v.seems));
      const u = tokens[loose[0].use];
      const locations = [{ file, line: u.line }];
      if (loose[0].line && loose[0].line !== u.line) locations.push({ file, line: loose[0].line });
      // A check that tests the value but not its range (isNaN, isInteger,
      // a single comparison): where the bounds belong.
      const partial = partialCheck(tokens, from, loose[0].use, loose[0], req);
      if (partial && !locations.some((l) => l.line === partial.line)) locations.push({ file, line: partial.line });
      const names = [...new Set(loose.map((v) => v.field))];
      const guard = tokens.slice(r.call, from).find((t) => t.type === 'name' && STAFF.test(t.value));
      report({ method: r.method, path: r.path, file }, names, { file, line: u.line }, locations, guard ? `${guard.value} stands in front, so only staff send this value` : loose[0].seems ? 'it is compared with something twice, or passed to Math.min and Math.max, and that a value outside is refused was not followed' : null, {}, refusedIn(follow, follow.own(file, text, tokens), [from, loose[0].use], [400, 422]));
    }
  });
  const meta = { rule: 'INP-01', strength: 'MUST', cwe: ['CWE-20', 'CWE-1284'], asvs: ['v5.0.0-2.2.1', 'v5.0.0-2.2.2'], top10: ['A05:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether the numbers read from the request are bounded', (r, unknown, on) => {
    const hit = judge(r, unknown, schemas, on);
    if (hit) report(r, [...new Set(hit.loose.map((l) => l.field))], place(hit.e), [place(hit.e)], null, { lower: hit.loose.every((l) => l.lower), upper: hit.loose.every((l) => l.upper) }, refusedBefore(r.trace, r.trace.events.indexOf(hit.e), [400, 422]));
    return !!hit;
  }, null, REASONS));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes bound the numbers and sizes they read'));
  return { findings, run: { notes, quiet: kept(apps(root), CHECK) }, incomplete: gaps };
}
