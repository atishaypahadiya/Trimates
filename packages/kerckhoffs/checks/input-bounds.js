// input-bounds (INP-01): a quantity or amount from the request used with
// no lower and upper bound. -3 items lower the total; 10^9 credits
// overflow it.
//
// Two shapes, in JavaScript and TypeScript route handlers and schemas:
//   - a body field named like a quantity or amount (quantity, qty, count,
//     amount, price, tip, discount, seats, units, credits, points, days,
//     nights, guests, percent, and _cents or Cents forms; lib/body.js),
//     used in a write, a payment create or arithmetic, in a handler that
//     does not bound it: two comparisons on it (quantity < 1 ||
//     quantity > 99), or a clamp (Math.min and Math.max around it);
//   - a schema (z.object({ ... })) giving such a field a number type
//     without both a lower bound (min, gte, gt, positive, nonnegative)
//     and an upper one (max, lte, lt).
// A single comparison is reported too: which side it checks is not read,
// and the rule asks for both. A database check constraint is a second
// line, not the server-side check the rule asks for.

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
import { schemaOf } from '../lib/app/schema.js';
import { alts, settled, unfold } from '../lib/app/values.js';
import { checked } from '../lib/extension.js';
import { frameworkAt, servesOtherwise, weigh } from '../lib/app/weigh.js';

export const CHECK = 'input-bounds';
const BOUNDED = /^(?:quantity|qty|count|amount|price|tip|discount|seats|units|credits|points|days|nights|guests|percent|percentage)(?:_?cents|Cents)?$|^(?:amount|price|tip|total)_?cents$|Cents$/i;
// What a followed route's fields may be named besides: seatCount.
const COUNTED = /^[a-z]\w*(?:Count|Qty|Quantity|_count|_qty|_quantity)$/;
const counted = (k) => BOUNDED.test(k) || COUNTED.test(k);
const WRITES = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|create|createMany|save|findByIdAndUpdate|findOneAndUpdate|set|query|execute|exec|run|none|one|any)$/;
const COMPARE = new Set(['<', '>', '<=', '>=']);
const ARITH = new Set(['*', '+', '-', '/', '|', '*=', '+=', '-=']);
const LOWER = /^(?:min|gte|gt|positive|nonnegative|nonpositive)$/;
const UPPER = /^(?:max|lte|lt|finite|safe)$/;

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

// Schema fields: z.object({ name: z.number()... }) -> [{ name, at, lower, upper, schema }].
function schemaFields(tokens) {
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
      const chain = flat(tokens, a + 2, b).filter((t) => t.type === 'name');
      if (!chain.some((t) => t.value === 'number' || t.value === 'bigint')) continue;
      // points: z.array(z.object({ x: z.number() })): the number is of x.
      let deep = 0;
      const nested = !tokens.slice(a + 2, b + 1).some((t) => { if (isPunct(t, '{')) deep++; else if (isPunct(t, '}')) deep--; return !deep && t.type === 'name' && ['number', 'bigint'].includes(t.value); });
      out.push({ name: key.value, at: a, nested, schema, lower: chain.some((t) => LOWER.test(t.value)), upper: chain.some((t) => UPPER.test(t.value)) });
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
    if (t && ['includes', 'has'].includes(f?.name) && f.args?.some(same)) got.lower = got.upper = true;
    // A few digits and nothing else: no sign, and no more than they hold.
    if (t && f?.name === 'test' && f.re && DIGITS.test(f.re.v) && f.args?.some((a) => same(a) || [...a.deps ?? []].some((d) => same(d)))) got.lower = got.upper = true;
  };
  for (const f of facts) {
    if (f.is === 'fits' && v.src && v.src.in === f.of.src.in) {
      const own = f.of.src.path;
      let s = own.every((k, i) => k === v.src.path[i]) ? f.schema : null;
      for (const k of s ? v.src.path.slice(own.length) : []) s = s?.type === 'array' && /^(?:\[\]|\*|\d+)$/.test(k) ? schemaOf(s.of) : s?.type === 'object' && s.fields.has(k) ? schemaOf(s.fields.get(k)) : null;
      if (s?.type === 'choice') got.lower = got.upper = true;
      if (s?.type === 'number') { got.lower ||= typeof s.min === 'number'; got.upper ||= typeof s.max === 'number' || !!s.max?.v; }
    }
    if (f.eq && f.t && f.eq.some(same) && f.eq.some((q) => q.k === 'c' && typeof q.v !== 'boolean')) got.lower = got.upper = true;
    // count !== saved.items.length, refused: it is what the server counted itself.
    if (f.eq && f.t && f.eq.some(same) && f.eq.some((q) => q.k === 'x' && !same(q) && (q.name === 'length' || !!find(q, (w) => !!dataOp(w), () => false)) && !find(q, (w) => ['body', 'query', 'param', 'header'].includes(w.src?.in) && !w.verified, opaque))) got.lower = got.upper = true;
    if (f.v) read(f.v, f.t);
  }
  return got;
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
// The fields met on the way, while the followed routes are gone through.
let looked = null;
const one = (k) => (typeof k === 'string' ? k.replace(/ies$/, 'y').replace(/(?<!s)s$/, '') : k);
const DIGIT = '(?:\\[(?:\\d(?:-\\d)?|\\\\d)+\\]|\\\\d)';
// A dozen digits at the most: with more, or with no end, it bounds nothing.
const DIGITS = new RegExp(`^\\^${DIGIT}(?:${DIGIT}\\??){0,2}(?:${DIGIT}?\\{(?:\\d,)?\\d\\})?\\$$`);
const counting = (v, w) => !DIGITS.test(w.schema.pattern ?? '') && !!find(v, (q) => q.k === 'x' && /^(?:Number|parseInt|parseFloat)$/.test(q.name ?? '') && !!find(q, (p) => p === w), () => false);
// Values of the request named for a quantity or an amount, in what a write
// or a payment is given or a sum is made of, with the ends left open.
function looseIn(value, given, unknown) {
  const facts = unfold(given);
  const out = [];
  const test = (w, field, s) => {
    if (s?.type === 'choice' || s?.type === 'boolean' || s?.type === 'string' || s?.changed && clamped(s.changed)) return;
    if (w.src.valid && s && !s.type) { unknown(`the schema that checks ${field} could not be read`); return; }
    const ends = endsOf(w, facts);
    if (!(ends.lower || typeof s?.min === 'number') || !(ends.upper || typeof s?.max === 'number' || !!s?.max?.v)) out.push({ field, v: w });
  };
  // A whole body its schema was meant to hold, and { quantity: body.tickets }.
  const fields = (w, s, depth) => {
    if (depth > 4 || !s) return;
    if (s.type === 'array') fields(w, schemaOf(s.of), depth + 1);
    if (s.type === 'object') for (const [k, q] of s.fields) { const inner = schemaOf(q); if (counted(k) && inner.type === 'number') test({ ...w, src: { ...w.src, path: [...w.src.path, k] } }, k, inner); else if (counted(k) && !inner.type) unknown(`the schema that checks ${k} could not be read`); else fields({ ...w, src: { ...w.src, path: [...w.src.path, k] } }, inner, depth + 1); }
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
  const walk = (v, clamps) => find(v, (w) => {
    if (w.k === 'any') for (const a of w.alts) if (a.facts.length) each.push(a);
    if (w.clamp && clamps.length < 4) { for (const a of w.args) walk(a, [...clamps, w.clamp]); return false; }
    const last = w.src?.path.at(-1);
    // Object.entries(body.quantities): each of them is a quantity.
    const field = ['body', 'query', 'param'].includes(w.src?.in) && !w.src.dropped && (['[]', '*'].includes(last) ? one(w.src.path.at(-2) ?? '') : last);
    if (w.src && !w.src.dropped && w.src.in === 'body' && w.src.valid) fields(w, w.schema, 0);
    if (!field || !counted(field) || cleared.has(w)) return false;
    const s = w.schema;
    if (w.src.valid && s?.type) for (const d of w.deps ?? []) cleared.add(d);
    if (s?.changed && clamped(s.changed)) return false;
    looked?.add(field);
    if (s?.type === 'choice' || s?.type === 'boolean' || s?.type === 'string' && DIGITS.test(s.pattern ?? '')) return false;
    if (w.src.valid && s && !s.type) { unknown(`the schema that checks ${field} could not be read`); return false; }
    const ends = endsOf(w, [...facts, ...each.filter((a) => find(a.v, (q) => q === w)).flatMap((a) => [...a.facts])], !!find(value, (q) => q.op === '*' && (q.deps ?? []).some((d) => settled(d) === w), opaque));
    // Of a text, min and max are how long it is.
    const long = s?.type === 'string' && counting(value, w);
    const lower = ends.lower || clamps.includes('max') || !long && typeof s?.min === 'number';
    const upper = ends.upper || clamps.includes('min') || !long && (typeof s?.max === 'number' || !!s?.max?.v);
    if (!lower || !upper) out.push({ field, v: w });
    return false;
  }, (w) => !!w.clamp || opaque(w));
  walk(value, []);
  return out;
}

// As many rows as the request asks for.
function madeOften(trace, e) {
  return (trace.counts ?? []).filter((q) => q.index <= e.index).flatMap(({ v, facts }) => {
    const w = find(v, (q) => ['body', 'query'].includes(q.src?.in) && counted(q.src.path.at(-1)), opaque);
    if (!w || find(v, (q) => q.clamp === 'min', () => false) || typeof w.schema?.max === 'number' || w.schema?.max?.v || w.schema?.type === 'choice' || w.src.valid && w.schema && !w.schema.type) return [];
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

function judge(r, unknown, schemas) {
  for (const { e, op } of operations(r.trace)) {
    const pays = !op && /^(?:create|update|charge|capture)$/.test(e.v.name ?? '');
    if (!op?.write && !pays) continue;
    const loose = [...(op ? op.rows : asksModel(e.v) ? e.v.args.map(askedOf) : e.v.args ?? []).flatMap((v) => looseIn(v, r.trace.pushed?.has(v) ? [...e.facts, ...r.trace.pushed.get(v)] : e.facts, unknown)), ...madeOften(r.trace, e)].filter((l) => !(l.v.src.valid && l.v.schema && schemas.has(l.field)));
    if (loose.length) return { e, loose };
  }
  return null;
}

// What the followed routes write of the request's numbers, and which of them
// no check on the way holds at both ends.
function survey(root) {
  const loose = new Set();
  const seen = looked = new Set();
  // What a request to another service is given counts as used too.
  const sends = (e) => e.v.name === 'fetch' || /^(?:post|put|patch)$/.test(e.v.name ?? '');
  for (const r of apps(root).routes) for (const { e, op } of operations(r.trace)) if (op?.write || !op && (/^(?:create|update|charge|capture)$/.test(e.v.name ?? '') || sends(e))) for (const v of op ? op.rows : e.v.args ?? []) for (const l of looseIn(v, e.facts, () => loose.add(null))) loose.add(l.field);
  looked = null;
  return { loose, seen };
}

export function run(root) {
  let written = null;
  const findings = [];
  const notes = [];
  const gaps = [];
  const report = (r, names, use, locations) => findings.push(weigh(r.framework, finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
    message: `${r.method} ${r.path} uses ${names.join(', ')} from the request (${use.file}:${use.line}) without checking ${names.length > 1 ? 'their' : 'its'} range on both sides, so -3 or 1000000 is accepted: a negative quantity or amount lowers a total, a huge one inflates it. Check type and range on the server before use (Number.isInteger(quantity) && quantity >= 1 && quantity <= 99), or parse the body with a schema that bounds ${names.length > 1 ? 'them' : 'it'}.`,
    floor: 'security',
    detection: ['static'],
    rules: ['INP-01'],
    where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
    extension: extension(locations, 'Validate on the server, before any use: an integer for counts, a lower and an upper bound for every quantity and amount, and reject (400) anything outside. A schema (zod, valibot, joi) with .int().min().max() does it in one place; a database check constraint is a second line.'),
  })));
  const schemas = new Set();
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    for (const f of schemaFields(tokens)) {
      if (f.lower && f.upper) continue;
      if (f.nested && followedWhole(root, file)) continue;
      const use = schemaUse(root, file, tokens[f.at].line, f.name);
      if (['tested', 'unused', 'unread'].includes(use)) continue;
      // Held at both ends where it is used, by the handler or by a test of the
      // whole body.
      if (use === 'read') { written ??= survey(root); if (written.seen.has(f.name) && !written.loose.has(f.name) && !written.loose.has(null)) continue; }
      if (apps(root).used.length && onlyDescribes(root, file, tokens, f.at)) continue;
      schemas.add(f.name);
      const t = tokens[f.at];
      const missing = !f.lower && !f.upper ? 'no lower or upper bound' : !f.lower ? 'no lower bound' : 'no upper bound';
      const locations = [{ file, line: t.line, column: t.column }];
      findings.push(weigh(frameworkAt(root, file), finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, f.schema, f.name),
        message: `${file}:${t.line}: the schema ${f.schema} accepts ${f.name} as a number with ${missing}, so ${!f.lower ? 'a negative value lowers a total or a balance' : 'a huge value passes'}. Quantities and amounts need both bounds: .int().min(1).max(99) for a quantity, .min(0) and a ceiling for an amount.`,
        floor: 'security',
        detection: ['static'],
        rules: ['INP-01'],
        where: { locations },
        extension: extension(locations, `Bound ${f.name} on both sides in the schema (.min() and .max(), and .int() for counts), and keep a database check constraint as a second line.`),
      })));
    }
    const { routes } = routesIn(file, text, tokens);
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
        if (use < 0 || boundedIn(tokens, from, to, occ, v)) continue;
        loose.push({ ...v, use });
      }
      if (!loose.length) continue;
      const u = tokens[loose[0].use];
      const locations = [{ file, line: u.line }];
      if (loose[0].line && loose[0].line !== u.line) locations.push({ file, line: loose[0].line });
      // A check that tests the value but not its range (isNaN, isInteger,
      // a single comparison): where the bounds belong.
      const partial = partialCheck(tokens, from, loose[0].use, loose[0], req);
      if (partial && !locations.some((l) => l.line === partial.line)) locations.push({ file, line: partial.line });
      const names = [...new Set(loose.map((v) => v.field))];
      report({ method: r.method, path: r.path, file }, names, { file, line: u.line }, locations);
    }
  });
  const meta = { rule: 'INP-01', strength: 'MUST', cwe: ['CWE-20', 'CWE-1284'], asvs: ['v5.0.0-2.2.1', 'v5.0.0-2.2.2'], top10: ['A05:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether the numbers read from the request are bounded', (r, unknown) => {
    const hit = judge(r, unknown, schemas);
    if (hit) report(r, [...new Set(hit.loose.map((l) => l.field))], place(hit.e), [place(hit.e)]);
    return !!hit;
  }));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes bound the numbers and sizes they read'));
  return { findings, run: { notes }, incomplete: gaps };
}
