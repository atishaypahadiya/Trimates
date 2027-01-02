// flow-order (INP-04): a step that depends on an earlier one, done without
// checking the earlier one happened. The commonest shape: an order marked
// paid by a request to the success page or a confirm endpoint, which
// anyone can send without paying.
//
// Read per route handler: a write that sets a payment's done state (SQL
// setting status to paid, succeeded, complete, completed, fulfilled or
// active, or paid / is_paid to true; an object with status: 'paid',
// paymentStatus: 'paid', paid: true, isPaid: true) with no confirmation
// from the payment provider in the handler: a verified webhook event
// (constructEvent, or a signature or a secret that has to be right first). A
// lookup of the payment itself (sessions.retrieve, paymentIntents.retrieve, a
// capture) is left to a person: whether it is the one for this order was not
// followed. Admin routes, which mark payments
// by hand (a bank transfer), are not judged. A row that is
// paid only where an amount is 0 is left to a person. A state that is taken from the body of a provider's
// event, with no check of its signature, is reported as well.
//
// On Hono and Fastify a project that names no payment provider, in a route
// that names no sale, is left as not judged: "completed" may be a delivery.
//
// Not read: a confirmation in a helper the handler calls, and flows other
// than payment (sign-up and approval steps).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf, guardAt } from '../lib/routes.js';
import { closing, isName, isPunct } from '../lib/js.js';
import { walk } from '../lib/env.js';
import { projectOf } from '../lib/refs.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { judgeApps, unpushed, signedBy, signedOver, saysSigned, isCaller, rowOf, writes as rowsWritten, authAt, adminAt, leaveAt, filters, place, find, dataOp, shownBy } from '../lib/app/judge.js';
import { alts, chain, settled, isStr } from '../lib/app/values.js';
import { BOUGHT_FOR } from '../lib/app/authority.js';
import { overOther, placeOf } from '../lib/app/place.js';
import { KEEPS_NO_ROW, MODELS, PAYMENTS, specOf } from '../lib/app/known.js';
import { isTakenAway, isTally } from '../lib/app/left.js';
import { columnsIn } from '../lib/app/columns.js';
import { kept as quietOf, quiet, restsOn } from '../lib/app/quiet.js';
import { apps } from '../lib/app/index.js';
import { checked } from '../lib/extension.js';
import { weigh } from '../lib/app/weigh.js';
import { byHand } from '../lib/by-hand.js';
import { callsIn, follower } from '../lib/follow.js';
import { behind, boundTo, holding, onlyPicks, restrictedTo } from '../lib/guards.js';
import { bodyIn } from '../lib/body.js';
import { PLAIN } from '../lib/plain.js';
import { Quiet } from '../lib/quiet.js';
import { adminFor, everyPlace, bestOf, programFor, paidFor } from '../lib/proofs.js';
import { swap } from '../lib/said.js';

export const CHECK = 'flow-order';
export const REASONS = quiet(CHECK, {
  'writes-nothing': { says: 'it was followed to its end, and changes no kept row', nothing: true },
  'marks-nothing-paid': { says: 'no row it writes is marked as paid for or done', nothing: true },
  'provider-said-so': { says: 'the payment provider signed it, or was asked, and said that this one is paid', breaks: ['drop', 'answer-unasked', 'any-order'] },
  'already-paid': { says: 'the row was found to be paid before', breaks: ['not-compared'] },
  'put-back': { says: 'it puts back the state that it took the row out of itself', breaks: ['not-paid-before'] },
  'nothing-due': { says: 'the server\'s own total is nothing', breaks: ['answer-unasked'] },
  administrator: { says: 'only an administrator of everything gets here', breaks: ['drop', 'not-compared', 'of-a-team'] },
  'app-key': { says: 'only a program with the app\'s own key gets here', breaks: ['drop'] },
}, (r, e) => PAYMENTS.test(specOf(e.v) ?? '') || KEEPS_NO_ROW.test(specOf(e.v) ?? '') || MODELS.test(specOf(e.v) ?? '') || isTally(e) || isTakenAway(e));
const DONE = /^(?:paid|succeeded|complete|completed|fulfilled|active)$/i;
const DONE_SQL = /\b(?:status|payment_status|state)\s*=\s*'(?:paid|succeeded|complete|completed|fulfilled|active)'|\b(?:is_)?paid\s*=\s*true\b/i;
const STATE_KEY = /^(?:status|paymentStatus|payment_status|state)$/;
const FLAG_KEY = /^(?:paid|isPaid|is_paid)$/;
const CONFIRM = /^(?:constructEvent|constructEventAsync|verifyWebhook|verifySignature|verifyWebhookSignature)$/;
// Generic method names count only on a payment receiver: a jwt.verify or
// a cache.retrieve confirms no payment.
const LOOKUP = /^(?:retrieve|capture|get)$/;
const PAYMENT_RECEIVER = /^(?:sessions|paymentIntents|charges|payments|orders|invoices|subscriptions|checkout)$/;
const VERIFY_RECEIVER = /^(?:webhooks?|signature|svix|wh)$/i;
const SIGNED = /signature|webhook|verify/i;
const ADMIN = /admin|staff|role/i;
const ASKS_SIGNED = /signature|constructEvent|verify\w*(?:webhook|event)|validateEvent|createHmac|timingSafeEqual/i;

// status: 'ACTIVE' is a payment's only of what is paid for by the month.
const LASTING = /subscri|member(?:ship)?|plan|licen[cs]e|billing|premium/i;
// The writes of a done state in from..to, as token indexes.
function doneWrites(ctx, from, to) {
  const { tokens } = ctx;
  const out = [];
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if ((t.type === 'str' || t.type === 'tpl') && /^\s*(?:update|insert)\b/i.test(t.value) && DONE_SQL.test(t.value)) { out.push(i); continue; }
    if (t.type === 'name' || t.type === 'str') {
      if (!isPunct(tokens[i + 1], ':') || isPunct(tokens[i - 1], '?')) continue;
      const v = tokens[i + 2];
      if (STATE_KEY.test(t.value) && v?.type === 'str' && DONE.test(v.value) && !onlyPicks(ctx, from, i)) out.push(i);
      if (FLAG_KEY.test(t.value) && isName(v, 'true') && !onlyPicks(ctx, from, i)) out.push(i);
    }
  }
  return out;
}

const opens = (t) => ['(', '[', '{'].some((p) => isPunct(t, p));
const closes = (t) => [')', ']', '}'].some((p) => isPunct(t, p));
// The call whose argument token i stands in, as the index of its name, or -1.
function callAround(tokens, from, i) {
  for (let k = i - 1, depth = 0; k > from; k--) {
    if (closes(tokens[k])) depth++;
    else if (opens(tokens[k]) && depth-- === 0) { if (isPunct(tokens[k], '(')) return tokens[k - 1]?.type === 'name' ? k - 1 : -1; depth = 0; }
  }
  return -1;
}
// if (donation === 0) { insert({ amount: donation, status: 'paid' }) }: a new
// row that itself says nothing is owed, or an amount of 0 that is not the
// request's. A sign and no proof: a cart that the sender calls free is not.
function nothingDue(ctx, r, from, w) {
  const { tokens } = ctx;
  for (const { at, cond: [a, b] } of holding(ctx, from, w)) {
    if (tokens.slice(a, b + 1).some((t) => isPunct(t, '||') || isPunct(t, '?') || isPunct(t, '!'))) continue;
    for (let k = a + 1; k < b; k++) {
      if (!isPunct(tokens[k], '===') || tokens[k + 1]?.value !== '0' || tokens[k + 1].type !== 'num' || tokens[k - 1]?.type !== 'name') continue;
      const name = tokens[k - 1].value;
      const own = !isPunct(tokens[k - 2], '.') && !isPunct(tokens[k - 2], '?.');
      const place = { file: ctx.file, line: tokens[at].line };
      const call = callAround(tokens, from, w);
      const end = call < 0 ? -1 : closing(tokens, call + 1);
      const given = own && end > 0 && /^(?:insert|create|add)(?:One|AndFetch|Graph)?$/.test(tokens[call].value) && !tokens.slice(call, end).some((t) => isPunct(t, '...'))
        && tokens.slice(call, end).some((t, i, all) => t.type === 'name' && AMOUNT.test(t.value) && isPunct(all[i + 1], ':') && isName(all[i + 2], name) && (isPunct(all[i + 3], ',') || isPunct(all[i + 3], '}')));
      if (given && !tokens.slice(b, w).some((t, i, all) => isName(t, name) && isPunct(all[i + 1], '='))) return { proof: false, at: place, says: `it puts in a new row whose amount is 0 (${name}), and whether anything else is owed for what comes with it was not followed` };
      if (AMOUNT.test(name) && !fromRequest(ctx, r, from, at, k - 1)) return { proof: false, at: place, says: `it runs only where ${name} is 0, and that this is all that is owed for it was not followed` };
    }
  }
  return null;
}
const AMOUNT = /^(?:\w*_)?(?:amount|total|price|due|cost|sum|balance|subtotal)(?:_?(?:due|cents|in_?cents|total))?$|(?:Amount|Total|Price|Due|Cost)(?:Cents|InCents)?$/;
// Whether the value at token k is what the request says: req.body.x, or a name
// bound to it. A row looked up by what it says is not.
function fromRequest(ctx, r, from, at, k) {
  const { tokens } = ctx;
  const body = bodyIn(tokens, from, r.handler.to, r.handler.req);
  const held = new Set([...body.fields.keys(), ...body.wholes.keys(), ...body.through.keys()]);
  let a = k;
  while (isPunct(tokens[a - 1], '.') || isPunct(tokens[a - 1], '?.')) a -= 2;
  // let event; event = req.body: bound further up, and by more than one step.
  const starts = (x, before, depth) => {
    while (isName(tokens[x], ['await', 'String', 'Number', 'parseInt', 'parseFloat']) || isPunct(tokens[x], '(')) x++;
    if (tokens[x]?.type !== 'name' || depth > 4) return false;
    if (held.has(tokens[x].value) || isName(tokens[x], r.handler.req ?? 'req') && isName(tokens[x + 2], 'body')) return true;
    const init = boundTo(ctx, from, before, tokens[x].value);
    return !!init && init[0] < before && starts(init[0], init[0], depth + 1);
  };
  return starts(a, at, 0);
}
// What a payment provider calls its events and its records.
const EVENT = /^(?:payment_intent|checkout\.session|charge|invoice|PAYMENT)(?:[._][\w.]+)?$/;
const WRITES = /^(?:update\w*|patch\w*|set|insert\w*|create\w*|save|upsert\w*|findOneAndUpdate|findByIdAndUpdate)$/;
// The writes of a state that the body itself names, in a route that takes the
// events of a payment provider: patch({ status: outcome }).
function sentStates(ctx, r, from, to) {
  const { tokens } = ctx;
  if (!tokens.slice(from, to + 1).some((t) => t.type === 'str' && EVENT.test(t.value))) return [];
  const out = [];
  for (let i = from; i <= to; i++) {
    if (!STATE_KEY.test(tokens[i].value ?? '') || !['name', 'str'].includes(tokens[i].type) || !isPunct(tokens[i + 1], ':') || isPunct(tokens[i - 1], '?') || tokens[i + 2]?.type !== 'name') continue;
    let k = i + 2;
    while (isPunct(tokens[k + 1], '.') && tokens[k + 2]?.type === 'name') k += 2;
    if (!isPunct(tokens[k + 1], ',') && !isPunct(tokens[k + 1], '}') || onlyPicks(ctx, from, i)) continue;
    const call = callAround(tokens, from, i);
    if (call > 0 && WRITES.test(tokens[call].value) && isPunct(tokens[call - 1], '.') && fromRequest(ctx, r, from, i, k)) out.push(i);
  }
  return out;
}

const confirmed = (tokens, from, to) => tokens.slice(from, to + 1).some((t, k, all) => {
  if (t.type !== 'name' || !isPunct(all[k + 1], '(') || !isPunct(all[k - 1], '.')) return false;
  const receiver = all[k - 2]?.type === 'name' ? all[k - 2].value : '';
  return CONFIRM.test(t.value) || (LOOKUP.test(t.value) && PAYMENT_RECEIVER.test(receiver)) || (t.value === 'verify' && VERIFY_RECEIVER.test(receiver));
});

const KEEPS = /cart|basket|session|product|listing|alert|newsletter|push|webhook|notification|feed/i;
// Orders nobody pays for.
const UNPAID = /bookings?[-_]?(?:pages?|links?|types?)|purchase[-_]?(?:requests?|requisitions?)|(?<![a-z])(?:work|limit|stop|sort|display|re|b)[-_]?orders?|recorders?|(?:dis|re)?charg(?:ers?|ing)|(?:dis|re)charges?/gi;
const SAID = /^(?:success|successful|captured|settled)$/i;
const ACCESS = /^(?:has_?paid|has_?access|lifetime_?access|is_?(?:pro|premium)|has_?(?:pro|premium))$/i;
const ADDS = /balance|credits?|coins|tokens/i;
// Whoever is owed the money may say that it came.
// Asked of every row: or(eq(issuerId, me), ...) lets others by.
const owed = (v) => { const w = settled(v); return w.k === 'x' && (w.name === 'and' ? (w.args ?? []).some(owed) : w.name === 'eq' && PAYEE.test(settled(w.args?.[0] ?? { k: 'c' }).name ?? '') && !!find(w.args?.[1], isCaller)); };
const PAYEE = /^(?:issuer|seller|merchant|vendor|payee|freelancer|creditor)_?id$/i;
const PLAN_KEY = /^(?:plan|tier|subscription_?(?:status|plan|tier)|is_?(?:pro|premium))$/i;
// 'paid', or OrderStatus.PAID of a generated enum.
// An order out of a queue that is worked off after every answer: whoever asks
// for the route chooses neither the order nor what is written of it.
const ASKED = (w) => !!w.src || isCaller(w);
const ofNobodyAsking = (op) => !!op.table && !op.sql && op.rows.length > 0 && ![...filters(op), ...op.rows].some((v) => find(v, ASKED));
const word = (q) => (isStr(q) ? q.v.toLowerCase() : q.k === 'c' && q.member && DONE.test(q.member) ? q.member.toLowerCase() : q.k === 'x' && !q.call && q.recv && DONE.test(q.name ?? '') ? q.name.toLowerCase() : null);
// NOT: { status: 'PAID' } picks the ones that are not.
const turned = (v) => { const out = new Set(); find(v, (w) => { if (w.k === 'obj') for (const [k, q] of w.props) if (/^(?:NOT|not|\$not|\$nor|\$ne)$/.test(k)) out.add(settled(q)).add(q); return false; }); return (w) => out.has(w) || w.k === 'x' && /^(?:not|ne|neq)$/.test(w.name ?? ''); };
const PAID_FOR = /(?:payment|checkout)s?[-_/]?(?:success|complete|return|callback|confirm)/i;
const isPaid = (v) => v.name === 'eq' && !!v.args?.some((a) => word(settled(a)) === 'paid') && /payment/i.test(v.args?.[0]?.name ?? '');
const KEY = /^(?:\w+_)?status$|^\w*Status$|^state$|^(?:payment|order|invoice)_?state$/i;
const LASTS = /until|ends?_?at|expires?_?at|since$/i;
const laterOn = (q) => q.k === 'x' && !(q.name === 'Date' && ![...q.args ?? [], ...q.deps ?? []].length) && !/^now$/.test(q.name ?? '') || q.k === 'tpl';
const PAID_AT = /^(?:paid_?at|purchased_?at)$/i;
const STAYS = /(?:booking|reservation|appointment|rental|trip|ride)s?$/i;
const HOLDS_MONEY = /price|amount|total|paid|payment|invoice|cost|(?:^|_)fee|charge|stripe|paypal|checkout|order|subscri|plan/i;
const COMES_BACK = /success|return|thank|callback/i;
const RETURNS = /success|return|complete|confirm|upgrade|thank|callback/i;
const RUNS = /(?:workflow|execution|job|task|queue|log|run|sync|import|export|notification|message)s?$/i;
const PAYING = /order|payment|checkout|invoice|purchase|charge|billing|cart|subscription|stripe|paid|donation|booking/i;
// Whether a write sets a payment done, by itself: a state the request or a
// lookup chose is not known to be one.
// Whether a row that was read is the one a write goes to: found by the same
// thing the request sent, or by the row's own id.
function sameRow(w, op) {
  const read = !!w.call && dataOp(w);
  if (!read || read.table !== op.table) return false;
  const sent = (o) => { const out = new Set(); for (const v of filters(o)) find(v, (q) => { if (['param', 'body', 'query'].includes(q.src?.in)) out.add(`${q.src.in}:${q.src.path.join('.')}`); return false; }); return out; };
  if (filters(op).some((v) => !!find(v, (q) => q === w))) return true;
  const mine = sent(op);
  return mine.size > 0 && [...sent(read)].some((k) => mine.has(k));
}
// Taken as a paid one a step before, and put back when the refund failed.
// Only what it was is put back: one that was delivered was not paid.
const putBack = (op, was, path) => {
  const rest = op.rows.map((row) => { const o = settled(row); return o.k === 'obj' ? { ...o, id: undefined, props: new Map([...o.props].filter(([k, s]) => !(KEY.test(k) && was.has(k) && was.get(k) === word(settled(s))))) } : o; });
  return rest.some((o, n) => o.k === 'obj' && o.props.size < settled(op.rows[n]).props.size) && !marksPaid({ ...op, rows: rest }, path);
};
const wasPaid = (e, i, op, trace, path) => rowsWritten(trace).find((q) => q.i < i && q.op.table && q.op.table === op.table && filters(q.op).some((v) => { const not = turned(v); return !!find(v, (w) => !not(w) && w.k === 'obj' && putBack(op, new Map([...w.props].map(([k, s]) => [k, word(settled(s))]).filter(([k, s]) => KEY.test(k) && DONE.test(s ?? ''))), path), not); })
  && filters(op).some((v) => { const id = settled(v); return id.k === 'obj' && id.props.has('id') && filters(q.op).some((w) => settled(w).k === 'obj' && settled(w).props.has('id') && settled(settled(w).props.get('id')) === settled(id.props.get('id'))); })
  && [...e.facts].some((f) => (f.eq ? !f.t && f.eq.some((w) => w.k === 'c' && w.v === 0) : f.t) && (f.eq ?? [f.v]).some((w) => w && !!find(w, (o) => o === q.e.v))));
// With no payment provider named anywhere in a project, there is none that
// could have said so: a delivery done or a debt between friends settled by
// hand is what somebody writes down. A sale is still asked about.
const ANY_PROVIDER = /stripe|paypal|braintree|razorpay|adyen|mollie|squareup|paddle|lemon-?squeezy|polar|creem|dodo-?payments|paystack|flutterwave|midtrans|xendit|mercado-?pago|coinbase|nowpayments|btcpay|payu|cashfree|phonepe|payos|vnpay|momo|zarinpal|iyzi|klarna|checkout\.com|wompi|chargebee|recurly|revenuecat|x402|portone|iamport|alipay|wechat-?pay|afdian|payment_?(?:intent|gateway|provider|url|link)/i;
const SALE = /order(?!_?items?)|checkout|payment|purchase|invoice|cart|basket|ticket|booking|wallet|credit/i;
const providers = new Map();
function hasProvider(root, file) {
  const dir = projectOf(root, file) ?? '.';
  const key = `${root}\0${dir}`;
  if (!providers.has(key)) {
    const at = dir === '.' ? root : join(root, dir);
    providers.set(key, [...walk(at, (n) => /^(?:package\.json|deno\.jsonc?|\.env.*|.*\.[cm]?[jt]sx?)$/.test(n))].some((f) => { try { return ANY_PROVIDER.test(readFileSync(join(at, f), 'utf8')); } catch { return false; } }));
  }
  return providers.get(key);
}
// SET total = (SELECT ... WHERE ...), status = 'paid': the where of a query
// inside is not where the write ends.
// ON CONFLICT ... DO UPDATE SET stands after the WHERE of what is selected.
const beforeWhere = (sql) => { const at = sql.search(/\bdo\s+update\s+set\b|\bon\s+duplicate\s+key\s+update\b/i); return at < 0 ? beforeItsWhere(sql) : `${beforeItsWhere(sql.slice(0, at))} ${beforeItsWhere(sql.slice(at))}`; };
function beforeItsWhere(sql) {
  let depth = 0;
  for (const m of sql.matchAll(/'(?:[^']|'')*'|[()]|\bwhere\b/gi)) {
    if (m[0] === '(') depth++; else if (m[0] === ')') depth--;
    else if (depth === 0 && m[0][0] !== "'") return sql.slice(0, m.index);
  }
  return sql;
}
// back: the page a provider sends people back to, in a project that names one.
// wide: with what only a word says left out: that a booking which is completed
// is a stay that is over, that a job or a cart is nothing paid for. loose: and
// where nothing near it speaks of money.
function marksPaid(op, path, { back = false, loose = false, wide = loose } = {}) {
  // A workflow's run, or a job, that is done under /orders/:id/refresh.
  const near = loose || (wide || !RUNS.test(op.table ?? '') || RETURNS.test(path)) && PAYING.test(unpushed(`${path} ${op.table ?? ''}`, op).replace(UNPAID, ''));
  // The page a checkout returns to adds what was bought.
  if (/(?:payment|checkout|credit|purchase|billing|top-?up|order)s?\b.*(?:success|return|complete|thank)/i.test(path) && op.rows.some((row) => row.k === 'obj' && [...row.props].some(([k, v]) => ADDS.test(k) && !!find(v, (w) => w.op === '+' || w.name === 'increment' || w.k === 'obj' && w.props.has('increment') || w.k === 'tpl' && w.parts.some((p) => typeof p === 'string' && p.includes('+')))))) return true;
  // rpc('mark_order_paid')
  if (op.call === 'rpc') { const n = op.given.find(isStr)?.v ?? ''; if (/paid|(?:complete|fulfil|confirm)\w*_(?:order|payment|purchase|checkout)|(?:order|payment|purchase|checkout)_(?:complete|fulfil|confirm)/i.test(n)) return true; }
  const stay = !wide && !back && STAYS.test(op.table ?? '') && !PAID_FOR.test(path) && !/pay|checkout(?!s?[-_]?ed)/i.test(path);
  if (op.sql) op = { ...op, sql: op.sql.replace(/["`]/g, '') };
  // Fulfilled only where it is paid already.
  if (op.sql ? /\bwhere\b[\s\S]*(?:payment_?status|paid)\w*\s*=\s*'?(?:paid|true)/i.test(op.sql) : filters(op).some((v) => { const not = turned(v); return !v.json && find(v, (w) => !not(w) && w.k === 'obj' && [...w.props].some(([k, q]) => /payment_?status|^status$/i.test(k) && word(settled(q)) === 'paid'), not) || find(v, (w) => w.k === 'x' && isPaid(w), not); })) return false;
  if (op.sql) {
    if (near && /\b(?:is_)?paid\s*=\s*1\b|\bpaid_?at\s*=\s*(?!null)/i.test(beforeWhere(op.sql))) return true;
    if (near && (loose || RETURNS.test(path)) && [...beforeWhere(op.sql).matchAll(/(\w+)\s*=\s*(?!null\b|false\b|0\b|now\(\)\s*(?:,|$)|'(?:free|none)?')/gi)].some((m) => BOUGHT_FOR.test(m[1]) && LASTS.test(m[1]))) return true;
    if (PAID_FOR.test(path) && /\bset\b[^;]*?\bstatus\s*=\s*'(?:confirmed|approved)'/i.test(beforeWhere(op.sql))) return true;
    // WHERE status = 'active' picks the ones that are, and makes none so.
    const done = [...beforeWhere(op.sql).matchAll(new RegExp(DONE_SQL.source, 'gi'))].map((m) => m[0]);
    if (done.some((m) => !(stay && /'completed?'/i.test(m)) && (near || /paid/i.test(m)))) return true;
    return /\b(?:status|payment_status|state|paid|is_paid)\b/i.test(op.sql) && op.rows.some((v) => isStr(v) && DONE.test(v.v) && (near || v.v.toLowerCase() === 'paid'));
  }
  // A stay that is over, and a plan that costs nothing: no payment is said to be done.
  const over = (row, q) => /^completed?$/.test(word(q)) && stay || row.props.size > 0 && [...row.props].some(([k, v]) => PLAN_KEY.test(k) && isStr(settled(v)) && /^(?:free|basic_free|hobby|none|trial)$/i.test(settled(v).v));
  const state = (row, depth) => row.k === 'obj' && [...row.props].some(([k, v]) => alts(settled(v)).some(({ v: q }) => (KEY.test(k) && !!word(q) && DONE.test(word(q)) && (near && !over(row, q) && !(word(q) === 'active' && !wide && KEEPS.test(op.table ?? '')) || word(q) === 'paid'))
    // { payment: { update: { status: 'PAID' } } }
    || (depth < 4 && q.k === 'obj' && (PAYING.test(k) || /^(?:update|create|upsert|data)$/.test(k)) && state(q, depth + 1))
    || near && KEY.test(k) && isStr(q) && (SAID.test(q.v) || /^(?:approved|confirmed)$/i.test(q.v) && (/payment/i.test(k) || PAID_FOR.test(path))) || near && ACCESS.test(k) && (/paid/i.test(k) || RETURNS.test(path)) && q.k === 'c' && q.v === true
    // premiumUntil: new Date(Date.now() + month), and not the hour it is given up.
    || near && BOUGHT_FOR.test(k) && (loose || RETURNS.test(path)) && LASTS.test(k) && laterOn(q)
    || (PAID_AT.test(k) && near && !(q.k === 'c' && !q.v)) || ((PLAN_KEY.test(k) || BOUGHT_FOR.test(k)) && near && (loose || RETURNS.test(path)) && (isStr(q) && !/free|none|basic|trial|cancel|inactive/i.test(q.v) || q.k === 'c' && q.v === true)) || (FLAG_KEY.test(k) && q.k === 'c' && (q.v === true || q.v === 1))));
  return op.rows.some((row) => state(row, 0));
}

const PROVIDER = /stripe|paypal|razorpay|paystack|mollie|adyen|square|lemonsqueezy|paddle|mercadopago|coinbase|flutterwave|polar|cashfree|braintree|xendit|midtrans|androidpublisher|storekit|app-store-server/i;
const names = (v) => chain(v).map((l) => l.name ?? '');
// A question to the payment provider about a payment.
const asks = (w) => {
  if (w.k !== 'x' || !w.call) return false;
  const n = names(w);
  if (/^(?:retrieve|capture|get|fetch|confirm)$/.test(n.at(-1)) && n.slice(0, -1).some((q) => PAYMENT_RECEIVER.test(q) || q === 'events')) return true;
  if (/^(?:get|retrieve|find)$/.test(n.at(-1)) && (/^(?:transactions?|checkouts?)$/.test(n.at(-2) ?? '') && PROVIDER.test(specOf(w) ?? '') || n.includes('purchases') && /googleapis|androidpublisher/.test(specOf(w) ?? ''))) return true;
  if (n.at(-1) === 'create' && n.at(-2) === 'charges' || n.at(-1) === 'pay' && n.at(-2) === 'invoices' || n.at(-1) === 'sale' || /^(?:search|list)$/.test(n.at(-1)) && PAYMENT_RECEIVER.test(n.at(-2) ?? '')) return true;
  if (/^(?:getOrder|captureOrder|getCheckout|getPayment|ordersCapture|ordersGet)$/.test(n.at(-1)) && (!w.recv?.src)) return PROVIDER.test(specOf(w) ?? '');
  if (n.at(-1) === 'create' && n.slice(0, -1).some((q) => PAYMENT_RECEIVER.test(q)) && settled(w.args?.[0])?.props?.get('confirm')?.v === true) return true;
  return w.name === 'fetch' && !!find(w.args?.[0], (q) => PROVIDER.test(q.k === 'c' ? String(q.v) : q.k === 'tpl' ? q.parts.filter((s) => typeof s === 'string').join(' ') : q.env || q.recv?.env ? q.name ?? '' : ''));
};
const asked = (v) => find(v, asks);
const STATED = /^(?:is_?paid|isPaid|verification_status|success|status|payment_?status|paymentStatus|paid|captured|state|type|eventType|event_type|event|amount_received|amountReceived)$/;
// Words of a provider's that say the money is there.
const GOOD = /^(?:paid|succeeded|complete[ds]?|captured|approved|success|successful|active|settled|authorized|processed|no_payment_required|requires_capture|fulfilled|settling|submitted_for_settlement)$|paid|succeeded|completed|captured|approved/i;
const HELD = /^(?:amount_received|amountReceived|amount_captured|amount_paid)$/;
// Whether a fact about the provider's answer says it was paid, rather than
// only naming its status.
function saysPaid(f, sides) {
  const about = (q) => !!find(q, (w) => STATED.test(w.name ?? ''));
  if (f.eq) {
    const said = f.eq.find(isStr);
    if (said) return f.t ? sides.some(about) && GOOD.test(said.v) && !/^un/i.test(said.v) : /^unpaid$/i.test(said.v);
    // Google Play: 0 is purchased.
    if (sides.some((q) => q.name === 'purchaseState')) return f.t && sides.some((q) => q.k === 'c' && q.v === 0);
    if (sides.some((q) => q.k === 'c' && !q.v)) return !f.t && sides.some((q) => HELD.test(q.name ?? ''));
    return f.t && sides.some(about);
  }
  if (/^[<>]=?$/.test(f.v?.op ?? '')) return !!find(f.v.deps[(f.v.op[0] === '>') === f.t ? 0 : 1], (w) => HELD.test(w.name ?? ''));
  if (!f.t || !about(f.v)) return false;
  if (['includes', 'has'].includes(f.v.name)) { const list = settled(f.v.recv ?? f.v); return !(list.k === 'arr' && list.items.some((i) => isStr(i) && !GOOD.test(i.v))); }
  return !/status|^state$|type$/i.test(f.v.name ?? '');
}
// Asked of the event itself: event.type === '...', payment.status.
const asksOfIt = (f) => (f.eq ?? [f.v]).some((q) => q && !!find(q, (w) => STATED.test(w.name ?? '') || STATED.test(w.src?.path?.at(-1) ?? '')));
const saysOtherwise = (f) => f.t && !!f.eq?.some((q) => isStr(q) && /expired|fail|cancel|refund|dispute|unpaid|declin|void/i.test(q.v));
// The call whose answer a value is, where that is neither a row nor what was sent.
function answerOf(q) {
  if (q.k !== 'x' || q.src || rowOf(q)) return null;
  const links = chain(q);
  if (links.some((l) => dataOp(l.v) || l.v.src)) return null;
  return links.findLast((l) => l.v.call && !l.v.pure && l.args?.length)?.v ?? null;
}
// What the provider was asked, or what it signed, on the way to the write:
// { ok }, { maybe }, or { lacks }.
function confirmation(trace, facts, before, op) {
  let lacks = null;
  let unsure = null;
  for (const f of facts) {
    if (signedBy(f)) {
      if (elsewhere(f, op, facts)) { lacks = 'what the provider signed does not name the order that is marked'; continue; }
      // A signature over one payment is made for it. One over a whole event says
      // who sent it, and an expired checkout is signed as well.
      const all = signedOver(f) ? [] : [...facts].filter((g) => g !== f && asksOfIt(g));
      if (signedOver(f) || all.some((g) => saysPaid(g, g.eq ?? [g.v]))) return { ok: true, by: f };
      if (all.some(saysOtherwise)) { lacks = 'the event the provider signed says something else than that it is paid'; continue; }
      unsure ??= all.length ? 'whether the event the provider signed says that it is paid could not be told' : 'the provider signed the event, and whether that says it is paid is not looked at';
      continue;
    }
    const sides = f.eq ?? (f.v ? [f.v] : []);
    // Nothing was due: if (order.total === 0).
    if (f.eq && f.t && f.eq.some((q) => q.k === 'c' && q.v === 0) && f.eq.some((q) => /total|amount|price|due|cost/i.test(q.name ?? '') && !/paid|received|captured|refund/i.test(q.name) && !find(q, (w) => ['body', 'query', 'param', 'header'].includes(w.src?.in), (w) => w.call && !w.pure))) return { ok: true, by: f, key: 'nothing-due' };
    const told = sides.map(asked).find(Boolean);
    if (told) {
      // Only the paid ones were asked for, and there was one.
      const some = told.name === 'search' && !!find({ k: 'arr', items: told.args ?? [] }, (w) => /(?:succeeded|paid)/.test(isStr(w) ? w.v : w.k === 'tpl' ? w.parts.filter((p) => typeof p === 'string').join(' ') : ''))
        && (f.eq ? !f.t && f.eq.some((q) => q.k === 'c' && q.v === 0) : f.t && !/^[<>!]/.test(f.v?.op ?? ''));
      if (!some && !saysPaid(f, sides) && !(f.t && /^(?:capture|captureOrder)$/.test(names(told).at(-1)))) { lacks ??= 'the payment is looked up, and whether it was paid is not'; continue; }
      const same = ofThis(told, op, facts);
      if (same) return { ok: true, by: { ...f, eq: undefined, v: told } };
      if (same === null) { unsure ??= 'whether the payment it looks up is the one for the row it marks paid could not be told'; continue; }
      lacks = 'the payment looked up is not tied to the order that is marked';
      continue;
    }
    if (saysSigned(f) || f.t && f.v?.missing && SIGNED.test(f.v.name ?? '')) return { maybe: `what ${f.v.name}() checks could not be followed` };
  }
  if (unsure) return { maybe: unsure };
  const auth = authAt(trace, facts, before);
  return auth.maybe ? { maybe: auth.maybe } : auth.ok && auth.kind === 'secret' ? { ok: true, by: shownBy(trace, auth), key: 'app-key' } : { lacks: lacks ?? undefined };
}
const sent = (v) => { const out = new Set(); find(v, (w) => { if (['body', 'query', 'param', 'cookie'].includes(w.src?.in) && !w.verified) out.add(`${w.src.in}:${w.src.path.join('.')}`); return false; }); return out; };
// Whether the row that is marked is one the request names outside of what was
// signed: razorpay_order_id is signed, and the orderId beside it is not.
function elsewhere(f, op, facts) {
  const over = signedOver(f);
  if (!over) return false;
  const row = sent({ k: 'arr', items: filters(op) });
  if (!row.size || [...row].some((q) => over.has(q))) return false;
  // order.razorpayOrderId === razorpay_order_id
  return ![...facts].some((g) => g !== f && g.eq && g.t && !g.typeOf && !g.eq.some((q) => q.name === 'typeof') && g.eq.some((q) => [...sent(q)].some((k) => over.has(k))) && g.eq.some((q) => q.k === 'x' && !q.src && !find(q, (w) => !!w.env)));
}
// Whether the payment asked about is the one of the row that is marked: the
// row is found by what the provider said, or the provider was asked by what
// the row, or the caller's own request for that row, holds. Null when the
// code does not say which row it is.
function ofThis(told, op, facts) {
  const by = filters(op);
  if (!by.length) return null;
  if (by.some((v) => find(v, (w) => w === told))) return true;
  const about = sent({ k: 'arr', items: told.args ?? [] });
  const row = sent({ k: 'arr', items: by });
  // Held to the order: the id that picks it, or what is kept in it. That it was
  // the caller who paid says so only where the row is picked by nothing else.
  const tie = (q) => {
    if (q.k === 'c' || find(q, (w) => w === told)) return false;
    if ([...sent(q)].some((k) => row.has(k)) || by.some((v) => find(v, (w) => w === q)) && !(row.size && isCaller(q))) return true;
    const from = find(q, (w) => !!rowOf(w));
    if (!from) return isCaller(q) && !row.size;
    const read = rowOf(from);
    return sameRow(read, op) || !row.size || [...sent({ k: 'arr', items: filters(dataOp(read)) })].some((k) => row.has(k)) || by.some((v) => find(v, (w) => rowOf(w) === read));
  };
  if ([...facts].some((f) => f.eq && f.t && f.eq.some((q) => find(q, (w) => w === told) && !/amount|total|currency|price/i.test(q.name ?? '')) && f.eq.some(tie))) return true;
  return !about.size || [...about].some((q) => row.has(q)) || (row.size ? false : null);
}

// paypal.orders.capture(id), fetch(`${PAYPAL}/v2/checkout/orders/${id}/capture`)
const TAKES = /\/capture\b|\/checkout\/orders\b|\/payment_intents\b/;
const takes = (e) => e.type === 'call' && !dataOp(e.v) && (/^capture(?:[A-Z_]|$)/.test(e.v.name ?? '') || (e.v.args ?? []).slice(0, 1).some((a) => !!find(a, (w) => TAKES.test(isStr(w) ? w.v : w.k === 'tpl' ? w.parts.filter((p) => typeof p === 'string').join('') : ''))));

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const follow = follower(root);
  const report = (r, write, locations, lacks = 'no verified webhook event, no lookup of the payment', message = null) => {
    findings.push(weigh(r.framework, finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
      message: message ?? `${r.method} ${r.path} marks something as paid or done (${write.file}:${write.line}), and no confirmation of a payment by the payment provider was found on the way there: ${lacks}. Where it is something paid for and nothing else confirms that, whoever may send this request has an order marked paid without paying. Mark orders paid only from the provider's verified webhook, or after retrieving the payment (stripe.checkout.sessions.retrieve) and checking its status is paid, for this order.`,
      floor: 'security',
      detection: ['static'],
      rules: ['INP-04'],
      where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-841'],
        asvs: ['v5.0.0-2.3.1'],
        top10: ['A06:2025'],
        fix: { kind: 'guided', locations, note: 'Move the state change to the payment provider\'s webhook, verified with its signing secret (stripe.webhooks.constructEvent), and have the success page only show the order\'s state. If the page must update it, retrieve the payment by the id the provider gave, check it is paid and belongs to this order, and only then write.' },
      }, r.file),
    }), PLAIN[CHECK]));
    // Left to a person, who may mark it is the question, and a name that is not known may be the lookup.
    const f = findings.at(-1);
    if (f.kerckhoffs.byHand && !message) swap(f, /, and no confirmation of a payment by the payment provider was found on the way there: (.*?)\. Where it is something paid for .*? and checking its status is paid, for this order\./, (_, lacks) => `, and no confirmation by a payment provider was recognised on the way there: ${lacks}. If a customer owes money for it, see who can send this request: it should be the provider's verified webhook, code that looks the payment up and goes on only when it is paid, or somebody who is owed the money.`);
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler) continue;
      const mw = middlewareOf(r, uses);
      const { from, to } = r.handler;
      const g = guardAt(tokens, from, to);
      const named = mw.some((m) => m.name && ADMIN.test(m.name)) || g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value));
      const ctx = follow.own(file, text, tokens);
      const around = (i) => `${r.path} ${r.handler.name ?? ''} ${text.slice(tokens[Math.max(from, i - 60)].start, tokens[i].start)}`;
      const word = (i) => (tokens[i].type === 'name' || tokens[i].type === 'str' && isPunct(tokens[i + 1], ':') ? tokens[i + 2].value : tokens[i].value.match(DONE_SQL)?.[0].match(/'(\w+)'/)?.[1] ?? 'paid').toLowerCase();
      const all = doneWrites(ctx, from, to).filter((i) => word(i) !== 'active' || LASTING.test(around(i)) || SALE.test(around(i)));
      const sold = all.find((i) => ['paid', 'true'].includes(word(i)) || SALE.test(around(i)) || LASTING.test(around(i)));
      const told = sentStates(ctx, r, from, to);
      const w = sold ?? all[0] ?? told[0] ?? -1;
      if (w < 0) continue;
      const who = restrictedTo(follow, ctx, from, w);
      judged++;
      const quiet = new Quiet({ check: 'flow-order', file, line: r.line, route: `${r.method} ${r.path}` });
      if (quiet.weigh(everyPlace(ctx, all.length ? all : told, (k) => bestOf(nothingDue(ctx, r, from, k), adminFor(follow, { r, ctx, home: ctx, uses }, k, named || who === 'admin'), programFor(follow, ctx, from, k), paidFor(follow, ctx, from, k))))) continue;
      quiet.sign(mw.some((m) => m.name && SIGNED.test(m.name)), 'a layer in front of it is named like a check of the sender\'s signature, and that it refuses a wrong one was not followed');
      quiet.sign(confirmed(tokens, from, to), 'the payment provider seems to be asked first, and that an unpaid order is refused was not followed');
      const route = { file, line: r.line };
      const write = { file, line: tokens[w].line };
      const locations = write.line === route.line ? [route] : [route, write];
      const state = !all.length;
      if (state) quiet.sign(behind(follow, ctx, r, uses, (l) => [...l.packages, ...l.lost].some((c) => ASKS_SIGNED.test(c.name)) || l.bodies.some((b) => callsIn(b.ctx.tokens, ...b.range).some((c) => ASKS_SIGNED.test(c.name)))), 'a layer in front of it is named like a check of the sender\'s signature, and that it refuses a wrong one was not followed');
      report({ method: r.method, path: r.path, file }, write, locations, undefined, state ? `${r.method} ${r.path} sets the state of a payment to what the body of the request says (${write.file}:${write.line}), and no check of the payment provider's signature was found before that. The event in that body can then be written by anyone: whoever sends one that says a payment succeeded has it marked so without paying. Check the provider's signature over the raw body first, and take the state from the event that the check gives back.` : null);
      if (sold === undefined && !state) byHand(findings.at(-1), 'what it marks as done is not named like something that is paid for, and whether it is could not be told');
      else if (who) byHand(findings.at(-1), 'it asks for a permission first, and whether those who are given it may mark a payment by hand could not be told');
      quiet.tell(findings.at(-1));
    }
  });
  const columns = columnsIn(root, []);
  const meta = { rule: 'INP-04', strength: 'MUST', cwe: ['CWE-841'], asvs: ['v5.0.0-2.3.1'], top10: ['A06:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether they mark an order paid without the payment provider saying so', (r, unknown, on) => {
    const written = rowsWritten(r.trace);
    for (const { e, i, op } of on.each(written)) {
      // Their own order, and paid already when it was read.
      const paid = [...e.facts].find((f) => f.t && f.eq?.some((q) => isStr(q) && /^paid$/i.test(q.v)) && f.eq.some((q) => /payment_?status|^status$/i.test(q.name ?? '') && !q.src && !!op.table && !!find(q, (w) => sameRow(w, op))));
      if (paid) { on.safe('already-paid', paid); continue; }
      const back = COMES_BACK.test(r.path) && hasProvider(root, r.file);
      const marks = marksPaid(op, r.path, { back });
      // Where the project names nobody who takes money, nothing is paid for.
      // Nor is a row whose table was read and holds no money, under no word of any.
      const cols = !marks && op.write ? columns(r.file).of(op) : null;
      const may = !marks && marksPaid(op, r.path, { loose: true }) && !(cols && !cols.some((q) => HOLDS_MONEY.test(q) || BOUGHT_FOR.test(q)) && !marksPaid(op, r.path, { wide: true })) && hasProvider(root, r.file);
      if (!marks && !may) { on.safe('marks-nothing-paid', r); continue; }
      // An administrator of the team that owes the money is who should pay it.
      const team = adminAt(e.facts) && (placeOf(e.facts, columns(r.file).of, op) ?? (overOther(e.facts, []) ? { why: 'whether the administrator who gets here is of everything or of the team that pays could not be told' } : null));
      if (adminAt(e.facts) && !team) { on.safe('administrator', [...e.facts].find((f) => adminAt([f]))); continue; }
      const taken = wasPaid(e, i, op, r.trace, r.path);
      if (taken) { on.safe('put-back', taken.e); continue; }
      judged++;
      const c = confirmation(r.trace, e.facts, i, op);
      if (c.maybe) { on.unsure(c.maybe); continue; }
      if (c.ok) { on.safe(c.key ?? 'provider-said-so', c.by); continue; }
      if (team) { on.unsure(team.why); continue; }
      if (may) { on.unsure(`whether ${op.table ? `a row of ${op.table}` : 'what it marks'} is done only once it is paid for could not be told`); continue; }
      if (filters(op).some(owed)) { on.unsure('whether the caller, whose row it is, is the one the money is owed to could not be told'); continue; }
      if (!SALE.test(`${r.path} ${op.table ?? ''} ${op.call === 'rpc' ? op.given.find(isStr)?.v ?? '' : ''}`) && !hasProvider(root, r.file)) { on.unsure(`no payment provider is named in the project, and whether ${op.table ? `a row of ${op.table}` : 'what it marks'} is something paid for could not be told`); continue; }
      if (ofNobodyAsking(op)) { on.unsure(`it marks a row of ${op.table} that nothing in the request names, and whether that one is paid for could not be told`); continue; }
      const asks = leaveAt(e.facts);
      if (asks) { on.unsure(asks); continue; }
      const route = { file: r.file, line: r.line };
      // ctx.gateway.checkPix(id), a call of the project's own, whose answer says that it is paid.
      const own = c.lacks ? null : [...e.facts].filter((f) => f.eq && f.t && f.eq.some((q) => isStr(q) && /^(?:paid|succeeded|approved|captured|confirmed|completed?)$/i.test(q.v))).map((f) => f.eq.map((q) => answerOf(q)).find(Boolean)).find(Boolean);
      const at = restsOn(own);
      const told = own && `what ${own.name || 'a call'}() answers${at?.line ? ` (${at.file}:${at.line})` : ''} says that it is paid, and whether that is the word of the payment provider was not followed`;
      const took = c.lacks ? null : r.trace.events.slice(0, i).find(takes);
      report(r, e, e.file === r.file && e.line === r.line ? [route] : [route, place(e)], c.lacks ?? told ?? (took ? `${took.v.name}() at ${took.file}:${took.line} looks like a call to take the payment, and no test of what it answers was seen` : undefined));
      on.hit(e);
      return true;
    }
    if (r.trace.opaque) on.unsure(r.trace.opaque); else if (!written.length) on.safe('writes-nothing', r);
    return false;
  }, null, REASONS));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes mark an order paid without the payment provider saying so'));
  return { findings, run: { judged, notes, quiet: quietOf(apps(root), CHECK) }, incomplete: gaps };
}
