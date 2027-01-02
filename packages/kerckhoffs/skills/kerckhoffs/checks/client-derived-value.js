// client-derived-value (INP-03): a value the server must derive (a price,
// a total, a role, an owner, a payment state) taken from the request and
// written or charged. The client sets its own price, role or status.
//
// Read per route handler, with lib/body.js: a body field named for such a
// value (total, amount, price, subtotal, discount, role, isAdmin, ownerId,
// userId, status, paymentStatus, paid, balance, credits, score, plan,
// tier, and their _cents and snake_case forms), read directly
// (req.body.total) or destructured (const { total } = req.body), and used
// in the arguments of a write: an insert, update, upsert, create (a
// payment intent or checkout session too), save, or SQL that inserts or
// updates. A field only compared (if (req.body.total !== total)) is not
// used. An administrator may set what they like, where whoever is none is
// refused; a route that is only named for one is left to a person.
//
// An owner held to the caller first is the client's to send. A state of something
// nobody pays for, and the price of a thing somebody offers, are left to a
// person: the code does not say whose word they are.
//
// Not followed: a value passed through a helper or another variable
// before the write.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf, guardAt } from '../lib/routes.js';
import { closing, isName, isPunct, flat } from '../lib/js.js';
import { bodyIn } from '../lib/body.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { judgeApps, authAt, dataOp, unpushed, signedBy, signedOver, saysSigned, writes as rowsWritten, operations, adminAt, authsIn, callerOf, provedFor, rowOf, readFrom, columnsHeld, heldOn, keepsSecret, credential, filters, leaveAt, barredAt, isCaller, opaque, opens, place, find } from '../lib/app/judge.js';
import { FLOW, powerOf, teamOf } from '../lib/app/authority.js';
import { columnsIn, declared, ofMongoose, plain as bare, randomlyFilled, tableName } from '../lib/app/columns.js';
import { schemaOf } from '../lib/app/schema.js';
import { alts, chain, isStr, keepEither, reaches, settled } from '../lib/app/values.js';
import { KEEPS_NO_ROW, MODELS, PAYMENTS, specOf } from '../lib/app/known.js';
import { isTakenAway, isTally } from '../lib/app/left.js';
import { kept as quietOf, quiet, restsOn } from '../lib/app/quiet.js';
import { PLAIN } from '../lib/plain.js';
import { refusedBefore, refusedIn } from '../lib/refusal.js';
import { keepReason } from '../lib/reasons.js';
import { apps } from '../lib/app/index.js';
import { checked } from '../lib/extension.js';
import { weigh } from '../lib/app/weigh.js';
import { byHand } from '../lib/by-hand.js';
import { follower } from '../lib/follow.js';
import { aboutWrite, heldToCaller, layersBefore, layersOn, restrictedTo, takesMoney, wordsFor } from '../lib/guards.js';
import { projectOf } from '../lib/refs.js';
import { Quiet } from '../lib/quiet.js';
import { adminFor, everyPlace, heldToThem } from '../lib/proofs.js';

export const CHECK = 'client-derived-value';
export const REASONS = quiet(CHECK, {
  'writes-nothing': { says: 'it was followed to its end, and keeps nothing and pays nobody', nothing: true },
  'sends-no-such-field': { says: 'nothing the request sends is kept as a price, a state, a role or an owner', nothing: true, other: 'mass-assignment' },
  'harmless-choices': { says: 'every value the field may hold was read, and none gives anything', breaks: ['worse-choice', 'raw-body', 'not-compared'] },
  'held-to-server-value': { says: 'the field was compared with what the server knows', breaks: ['drop', 'not-compared'] },
  'no-more-than-is-there': { says: 'what is taken is held to what a row says is left', breaks: ['drop', 'left-out', 'not-compared', 'only-a-minimum'] },
  'priced-by-look-up': { says: 'what it costs is looked up by it', breaks: ['sent-price'] },
  'quantity-only': { says: 'it says how many, and not at what price', breaks: ['under-another-name'], other: 'input-bounds' },
  'name-of-a-role': { says: 'it names a row of the table of roles', breaks: ['under-another-name', 'for-a-user'] },
  'caller-written-beside': { says: 'who really wrote it is kept in the same row', breaks: ['sent'] },
  'who-may-say-so': { says: 'only an administrator, or who runs the team that is written to, may send it', breaks: ['drop', 'not-compared', 'of-a-team'] },
  'proved-secret': { says: 'a secret of the user it names was proved first', breaks: ['drop', 'not-compared'] },
  'signed-over': { says: 'who sent it signed it', breaks: ['drop'] },
  'bought-from-provider': { says: 'it is what is asked of the payment provider, and the provider is paid for it', breaks: ['raw-body', 'fixed-price'] },
  // What the provider is sent is looked at below, with what is written.
}, (r, e) => PAYMENTS.test(specOf(e.v) ?? '') || KEEPS_NO_ROW.test(specOf(e.v) ?? '') || MODELS.test(specOf(e.v) ?? '') || isTally(e) || isTakenAway(e));
const DERIVED = /^(?:total|total_?cents|totalCents|amount|amount_?cents|amountCents|price|unit_?price|unitPrice|price_?cents|priceCents|subtotal|cost|discount|role|roles|is_?admin|isAdmin|owner_?id|ownerId|user_?id|userId|status|payment_?status|paymentStatus|paid|is_?paid|isPaid|balance|credits|score|plan|tier)$/i;
const WRITES = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|create|createMany|save|findByIdAndUpdate|findOneAndUpdate|set)$/;
const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\b)?(?:insert|update|upsert|merge)\b/i;
const ADMIN = /admin|staff|role/i;
const KIND = (f) => (/total|amount|price|subtotal|cost|discount|balance|credits/i.test(f) ? 'a price or amount' : /role|admin/i.test(f) ? 'a role' : /owner|user|author|sender|creator/i.test(f) ? 'an owner' : /status|paid/i.test(f) ? 'a payment or workflow state' : 'a score or plan');
// Where each kind is to be taken from instead.
const FROM = {
  'a price or amount': 'Take prices and totals from the product records.',
  'a role': 'Take roles from your own records, and let only an administrator change one.',
  'an owner': 'Take the owner from the session.',
  'a payment or workflow state': 'Take the payment state from the payment provider, and let only those move a state whose step it is.',
  'a score or plan': 'Work it out on the server, from your own records.',
};

const FROM_RECORD = 'Take the owner from the record that was made when this was asked for, by the id that comes back.';
// Write calls in from..to: [{ at, from, to }] with their argument range.
function writes(tokens, from, to) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(') || !isPunct(tokens[i - 1], '.')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    if (WRITES.test(t.value)) out.push({ at: i, from: i + 2, to: close - 1 });
    else if (['query', 'execute', 'exec', 'run', 'none', 'one', 'any'].includes(t.value)) {
      const first = tokens[i + 2];
      if (first && (first.type === 'str' || first.type === 'tpl') && WRITE_SQL.test(first.value)) out.push({ at: i, from: i + 2, to: close - 1 });
    }
  }
  return out;
}

// Whether tokens a..b use a body value: req.body.FIELD, or a local bound
// from the body (not as a property key, not as a member of something else).
function uses(tokens, a, b, req, locals) {
  const all = flat(tokens, a, b);
  const hits = [];
  for (let k = 0; k < all.length; k++) {
    const t = all[k];
    if (t.type !== 'name' || isPunct(all[k - 1], '.') || isPunct(all[k - 1], '?.')) continue;
    if (t.value === req && isPunct(all[k + 1], '.') && isName(all[k + 2], 'body') && isPunct(all[k + 3], '.') && DERIVED.test(all[k + 4]?.value ?? '')) hits.push({ field: all[k + 4].value, t });
    else if (locals.has(t.value) && !isPunct(all[k + 1], ':') && !isPunct(all[k + 1], '.')) hits.push({ field: locals.get(t.value).field, t, local: t.value });
  }
  return hits;
}

const MONEY = /price|amount|total|cost|discount|balance|credits|(?:shipping|delivery|service)_?fee|^tax(?:_?amount)?$|^fare(?:_?cents)?$/i;
// Orders nobody pays for: a work order, a limit order, tasks/reorder.
const UNPAID = /(?<![a-z])(?:work|limit|stop|sort|display|re|b)[-_]?orders?|recorders?|(?:dis|re)?charg(?:ers?|ing)|(?:dis|re)charges?/gi;
const ORDERING = /order|checkout|purchase|cart|booking/i;
const PAYING = /booking|reservation|rental|order|payment|checkout|invoice|purchase|charge|billing|cart|subscription|payout|wallet|credit|stripe|refund|ledger/i;
// Where the amount is the user's to say: what they give, spend or bill.
const THEIRS = /donat|(?:^|[^a-z])tips?(?:$|[^a-z])|pledge|gift|(?:^|[^a-z])bids?(?:$|[^a-z])|offer|expense|budget|estimate|quote|goal|invoice|top-?up|deposit|withdraw/i;
const TO_PAY = /\/(?:pay|checkout|charge|purchase)(?:\/|$)/i;
const PROVIDER = /stripe|paypal|razorpay|paystack|mollie|adyen|square|lemonsqueezy|paddle|mercadopago|coinbase|cashfree|flutterwave|polar|braintree|xendit|midtrans/i;
// isPremium, subscriptionStatus: what an account has paid for, said another way.
const OWNERS = /^(?:owner_?id|user_?id)$/i;
// Whoever wrote it, where it is something a person writes: a book has an
// author too, and it is not the caller.
const WRITERS = /^(?:author|sender|creator)_?id$/i;
const WRITTEN = /post|comment|message|article|thread|repl(?:y|ies)|review|note/i;
const ROLE = /^(?:is_?)?(?:admin|super_?user|super_?admin|staff|moderator)$/i;
// Other names of the same: totalPrice, isStaff. A longer list than the one
// the token reader uses, since here the value is known to reach the write.
const CENTS = /^fare(?:_?cents)?$|^\w*(?:price|total|amount|discount|balance|credits|cost)_?(?:in)?_?(?:cents|paise|pence|kobo|minor)$|^(?:shipping|delivery|service)_?(?:fee|cost|price)$|^tax(?:_?amount)?$|^\w*discount_?(?:percent(?:age)?|pct|rate|amount|value)$/i;
const ROLES = /^(?:(?:user|account|member)_?)?roles?$/i;
const named = (f) => WRITERS.test(f) || CENTS.test(f) || ROLES.test(f) || DERIVED.test(f) || FLOW.test(f) || ROLE.test(f) || /^\w*(?:Price|Total|Amount|Discount|Balance|Credits|Cost)(?:Cents)?$|^\w+_(?:price|total|amount|discount|balance|credits|cost)(?:_cents)?$/.test(f);
const ordinary = (s) => s?.type === 'choice' && !!s.values?.length && s.values.every((v) => isStr(v) && !/admin|owner|staff|moderator|root|super/i.test(v.v));
// Something that is paid for, or that a payment makes so.
const BOUGHT = /^(?:pro|premium|enterprise|business|plus|team|paid|gold|platinum|ultimate|unlimited|completed?|succeeded|fulfilled|refunded)$/i;
// Of the words a field may hold: 'bad' where one gives what only the server may
// give, 'ok' where every one is known to give nothing, and else 'maybe': no list
// of names of plans or roles is ever whole.
const GRAVE = /admin|owner|staff|moderator|root|super/i;
const SETTLES = /^(?:success|successful|captured|settled)$/i;
const FREE = /^(?:free|basic_free|hobby|trial|none|)$/i;
const NO_CLAIM = /^(?:draft|new|open|opened|pending|requested|waiting|unpaid|due|overdue|cancell?ed|void(?:ed)?|closed|archived|inactive|paused|rejected|declined|failed|expired|deleted|hidden|)$/i;
// A number on a list says what may be paid, and not what for: 900 is on it, and
// so is the 9900 somebody else is asked. What is given away may be any of them.
const GIVEN = /donat|(?:^|[^a-z])tips?(?:$|[^a-z])|pledge|gift|top-?up|deposit/i;
const HELD_IN = /balance|credits/i;
function weighWords(field, words, about = '') {
  const paid = MONEY.test(field) && !GIVEN.test(about);
  const rights = ROLES.test(field) || ROLE.test(field);
  // What a 9 stands for is nowhere said.
  const of = (w) => (w === true || typeof w === 'number' && (rights || FLOW.test(field)) ? 'bad' : paid && /^\d+(?:\.\d+)?$/.test(String(w)) ? (HELD_IN.test(field) ? 'maybe' : 'bad') : typeof w !== 'string' ? 'ok'
    : rights ? (GRAVE.test(w) ? 'bad' : powerOf(w) === 'plain' ? 'ok' : 'maybe')
    : !FLOW.test(field) ? 'ok' : BOUGHT.test(w) || SETTLES.test(w) ? 'bad' : (/^(?:plan|tier)$/i.test(field) ? FREE : NO_CLAIM).test(w) ? 'ok' : 'maybe');
  const all = words.map(of);
  return all.includes('bad') ? 'bad' : all.includes('maybe') ? 'maybe' : 'ok';
}
const ofChoice = (field, s) => (s?.type === 'choice' && s.values?.length ? (s.values.every((v) => v?.k === 'c') ? weighWords(field, s.values.map((v) => v.v)) : 'maybe') : null);
// What stands in a list, a Set or an object's keys, or null where that is not
// written in the code.
function membersOf(v) {
  const o = settled(v);
  if (o.k === 'arr') return !o.open && o.items.every((i) => i.k === 'c') ? o.items.map((i) => i.v) : null;
  if (o.k === 'obj') return o.spread.length ? null : [...o.props.keys()];
  const store = o.store;
  if (!store?.map || store.open || store.filled) return null;
  const from = store.of ? membersOf(store.of) : [];
  const own = [...store.map.keys()];
  return from && own.every((k) => typeof k === 'string' || typeof k === 'number') ? [...own, ...from] : null;
}
// The fields named for a value only the server may set, among what a write
// is given: a price where something is paid for, an owner who is not the
// caller, a role. A status or a plan is a payment's only near a payment.
function derivedIn(value, e, paying, about, here, keeps, charged) {
  const out = [];
  // Why a field that is one of them was left out.
  out.safe = [];
  const safe = (key, by) => { out.safe.push([key, by?.asked ?? by]); };
  const near = (q, v) => q === v || !!find(q, (w) => w === v, (w) => opaque(w) || w.k === 'x' && !w.pure && !w.conv && !HANDED.test(w.name ?? ''));
  const plainly = (q, v) => q === v || q.k === 'x' && !q.src && /^(?:String|Number|parseInt|parseFloat|trim|toLowerCase|toUpperCase|toString)$/.test(q.name ?? '') && !q.op && [...q.deps ?? [], ...q.args ?? [], ...(q.recv ? [q.recv] : [])].some((d) => plainly(d, v));
  const allowed = (list, field) => { const all = membersOf(list); const said = all ? weighWords(field, all, about) : 'maybe'; return said === 'bad' && !dataOp(e.v) && FLOW.test(field) ? 'maybe' : said; };
  const kept = (q) => !!find(q, (w) => !!w.call && !!dataOp(w));
  // What is taken out may be no more than what is there; what is paid, no
  // less than what is asked.
  const bounded = (f, v) => {
    const [small, big] = (f.v.op[0] === '<') === f.t ? f.v.deps : [...f.v.deps].reverse();
    if (near(big, v) && !near(small, v) && kept(small)) {
      if (SPENT.test(about) && !GIVEN.test(about)) return 'bad';
      const says = (re) => !!find(small, (w) => w.k === 'x' && !w.call && re.test(w.name ?? ''), (w) => !!w.call && !!dataOp(w));
      // The least that may be ordered is not what the order costs.
      return GIVEN.test(about) || says(ASKED_FOR) && !says(LEAST) ? 'ok' : says(LEAST) && !says(ASKED_FOR) ? 'bad' : 'maybe';
    }
    if (!near(small, v) || near(big, v) || !kept(big)) return 'bad';
    const called = (re) => !!find(big, (w) => re.test(w.name ?? ''));
    return SPENT.test(about) && called(THERE) ? 'ok' : SPENT.test(about) || called(ORDERING.test(about) ? CEILING : ROOM) ? 'maybe' : 'bad';
  };
  // Math.abs(expected - total) > 1: held to within a cent of what was summed.
  const within = (f, v) => { const [a, b] = f.v.deps; const [far, room] = b.k === 'c' ? [a, b] : [b, a]; return typeof room.v === 'number' && room.v <= 1 && (f.v.op[0] === '<') === (f.t === (far === a)) && !!find(far, (w) => w.name === 'abs' && !!find(w, (q) => q.op === '-' && q.deps.some((p) => near(p, v)) && q.deps.some((p) => !near(p, v) && !find(p, (o) => o.src, opaque)))); };
  // 'ok' where the field was held to what the server knows, 'maybe' where that
  // is only likely, 'bad' where nothing asked about it, or let the worst through.
  const asked = (f, v, field) => {
    if (/^[<>]=?$/.test(f.v?.op ?? '') && f.v.deps?.length === 2) return within(f, v) ? 'ok' : MONEY.test(v.src?.path.at(-1) ?? '') ? bounded(f, v) : 'bad';
    if (!f.t) return 'bad';
    if (f.eq) {
      if (!f.eq.some((p) => near(p, v) && !/^(?:typeof|length)$/.test(p.name ?? ''))) return 'bad';
      const held = f.eq.filter((q) => f.eq.some((p) => p !== q && near(p, v) && !(q.k === 'c' && !plainly(p, v))) && (isCaller(q) || !find(q, (w) => w.src, opaque)));
      return !held.length ? 'bad' : held.some((q) => q.k !== 'c') ? 'ok' : weighWords(field, held.map((q) => q.v), about);
    }
    if (f.v?.op === 'in') return settled(f.v.deps[1]).k === 'obj' && !find(f.v.deps[1], (w) => w.src) && near(f.v.deps[0], v) ? allowed(f.v.deps[1], field) : 'bad';
    return f.v?.k === 'x' && ['has', 'includes'].includes(f.v.name) && !!f.v.recv && !find(f.v.recv, (w) => w.src) && (f.v.args ?? []).some((a) => near(a, v)) ? allowed(f.v.recv, field) : 'bad';
  };
  // What the provider is told it costs: { price: PRICES[plan] }.
  const costsIn = (call) => chain(call).flatMap((l) => l.args ?? []).flatMap((a) => told(a)).filter(([k, q]) => COSTS.test(k) && !['obj', 'arr'].includes(settled(q).k)).map(([, q]) => q);
  const follows = (q, v, depth = 0) => !!find(q, (w) => w === v || sameSent(w, v) || depth < 4 && w.k === 'any' && (!!w.picked && follows(w.picked, v, depth + 1) || w.alts.some((a) => a.facts.some((f) => (f.eq ?? [f.v]).some((o) => o && follows(o, v, depth + 1))))));
  const compared = (v, field) => { const all = [...e.facts].map((f) => asked(f, v, field)); return all.includes('ok') ? 'ok' : all.includes('maybe') ? 'maybe' : 'bad'; };
  const counts = new Set();
  find(value, (w) => { if (w.k === 'obj') { const q = w.props.get('quantity'); if (q && !w.props.has('credits')) counts.add(settled(q)); } return false; }, opaque);
  const row = settled(value);
  const has = (k) => row.k === 'obj' && row.props.has(k);
  // What is rented is somebody else's: { bikeId, name, price }.
  const refers = row.k === 'obj' && [...row.props].some(([k, w]) => /\w(?:Id|_id)$/.test(k) && !find(w, isCaller));
  const mine = settled(value).k === 'obj' ? [...settled(value).props].filter(([, w]) => find(w, isCaller)).map(([k]) => k) : [];
  const table = dataOp(e.v)?.table ?? '';
  const take = (v, field, schema) => {
    if (!field) return;
    // Its owner, or an administrator, gets here: of which team was not shown.
    let elsewhere = adminAt(e.facts);
    let doubt = null;
    // What only a word says: the route is named, with what was taken on trust.
    let trust = null;
    const onTrust = (why) => { trust ??= `${why} could not be told`; };
    // { roleTitle: body.role }: what is kept is what somebody calls it.
    // An account's roleName is its role, and a role's own name is a name.
    if (/role/i.test(field) && row.k === 'obj') {
      const under = [...row.props].filter(([, w]) => near(w, v)).map(([k]) => k);
      if (under.length && under.every((k) => /(?:title|label|name|description|text)$/i.test(k))) {
        // user_roles(user_id, role_name): the row gives the role to somebody.
        // role_title beside them is what their post is called, and may be no more.
        if (under.some((k) => /name$/i.test(k)) && [...row.props].some(([k, w]) => HAS_ROLE.test(k) || !!find(w, isCaller))) field = 'role';
        else if (/^(?:\w+_)?roles?$/i.test(table)) return safe('name-of-a-role', e);
        else if (!(under.some((k) => /name$/i.test(k)) && (ACCOUNT.test(table) || /member/i.test(table)))) onTrust(`whether ${under[0]} is only what a role is called`);
      }
    }
    // Whoever asks for leave, or sits an exam, says how it went.
    if (/^(?:score|status)$/i.test(field) && decides(field, e, schema, about, v)) { out.push({ v, field }); return; }
    if (/^permissions$/i.test(field) && /\s\w*(?:user|member|account|profile)s?\b/.test(about) && !ordinary(schemaOf(schema?.of)) && !ownerAt(e.facts, here)) { out.push({ v, field, elsewhere: elsewhere || ownerAt(e.facts) }); return; }
    // { plan, amount: PLANS[plan].price }: what it costs is looked up by it.
    // Nobody pays it for that, unless a provider is asked to take it here, or
    // what is kept is a bill that is still open.
    if (/^(?:plan|tier)$/i.test(field) && row.k === 'obj' && find(row, (o) => o.k === 'obj' && [...o.props].some(([k, w]) => /amount|price|total|cents|cost|fee/i.test(k) && k !== field && !w.src && settled(w).k !== 'obj' && settled(w).k !== 'arr' && !!find(settled(w), (q) => near(q, v))), (w) => w.k === 'x')) {
      if (charged || [...row.props].some(([k, w]) => /status|state/i.test(k) && isStr(settled(w)) && /^(?:draft|new|open|pending|requested|waiting|unpaid|due|incomplete)$/i.test(settled(w).v))) return safe('priced-by-look-up', e);
      onTrust(`whether anybody is charged for the ${field} it writes`);
    }
    if (!named(field)) return;
    const held = compared(v, field);
    if (held === 'ok') { const f = [...e.facts].find((q) => asked(q, v, field) === 'ok'); return safe(/^[<>]=?$/.test(f.v?.op ?? '') && !within(f, v) ? 'no-more-than-is-there' : f.eq && !f.eq.every((q) => q.k === 'c' || near(q, v)) || f.v?.op && f.v.op !== 'in' ? 'held-to-server-value' : 'harmless-choices', f); }
    if (held === 'maybe') onTrust(`whether every ${field} that passes the check before it is anyone's to choose`);
    if (!paying && (MONEY.test(field) || FLOW.test(field))) onTrust(`whether the ${field} of ${table || 'what it writes'} is the caller's to say`);
    if (e.facts.some((f) => f.is === 'left' && onlyTheirs(f, v, here))) { if (!here.guessed) return safe('who-may-say-so', e.facts.find((f) => f.is === 'left' && onlyTheirs(f, v, here))); onTrust(here.guessed); }
    elsewhere ||= e.facts.some((f) => f.is === 'left' && onlyTheirs(f, v));
    if (/^score$/i.test(field) && /review|rating|feedback/i.test(about)) onTrust('whether the score is what the caller thinks of something');
    if (WRITERS.test(field) && mine.some((k) => WRITERS.test(k) || OWNERS.test(k))) return safe('caller-written-beside', e);
    if (WRITERS.test(field) && !WRITTEN.test(about)) onTrust(`whether ${field} names a user, whom the caller is not shown to be,`);
    // What someone asks for a thing of their own, or notes that they pay.
    if (/^(?:price|amount|cost)$/i.test(field) && (has('title') || has('name')) && mine.length && /rental|subscription/i.test(about) && !ORDERING.test(about) && !has('plan') && !has('planId') && !has('status') && !refers) onTrust(`whether the ${field} is what the caller notes down of a thing of their own`);
    // Who says a line of a chat, and what someone does for a living.
    if (/^role$/i.test(field) && (has('content') || has('parts') || has('text')) && /message|chat|conversation/i.test(about) || ROLES.test(field) && /waitlist|lead|contact|application|survey|experience|testimonial/i.test(about) && !/(?:member|user|collaborator)s?$/i.test(about)) onTrust('whether the role is who says a line, or what somebody does, and gives no rights');
    if (ROLES.test(field) || ROLE.test(field) || OWNERS.test(field)) {
      const grants = ROLES.test(field) && mayGrant(e.facts, schema);
      if (runsIt(e.facts, here) || grants && mayGrant(e.facts, schema, here)) { if (!adminAt(e.facts) && ofAccounts(e, here)) onTrust('whether an owner runs the place, or is an ordinary kind of account,'); else if (here.guessed) onTrust(here.guessed); else return safe('who-may-say-so', [...e.facts].find((f) => runsIt([f], here)) ?? [...e.facts].find((f) => f.is === 'grant' && restsOn(f)) ?? [...e.facts].find((f) => runsIt([f])) ?? [...e.facts].find((f) => f.v && find(f.v, isCaller) && restsOn(f))); }
      elsewhere ||= grants || runsIt(e.facts);
    }
    if (MONEY.test(field) && THEIRS.test(about) && !/accept|approve/i.test(about) && !TO_PAY.test(about.split(' ')[0]) && !(e.v.recv && !dataOp(e.v) && !/top-?up|deposit|donat|tip|pledge/i.test(about)) && !/order|cart|purchase/i.test(about) && !/\s\w*(?:booking|reservation|rental)s?$/i.test(about) && (/top-?up|deposit|withdraw/i.test(about) && !dataOp(e.v) || !/checkout|wallet/i.test(about)) && !/redeem|claim/i.test(about)) onTrust(`whether the ${field} is the caller's own to spend, give or bill`);
    // UPDATE ... WHERE balance >= amount: taken only where there is as much.
    const enough = MONEY.test(field) && chain(e.v).flatMap((l) => l.args ?? []).map((a) => find(a, (w) => ['gte', 'gt', 'lte', 'lt'].includes(w.name) && (w.args ?? []).some((q) => near(settled(q), v)))).find(Boolean);
    if (enough) return safe('no-more-than-is-there', enough);
    // { suggestedOwnerId: body.ownerId }: kept under a name that says it is none.
    // One that says neither ({ recipientId: body.userId }) is asked about.
    if (OWNERS.test(field) && row.k === 'obj') {
      const under = [...row.props].filter(([, w]) => near(w, v)).map(([k]) => k);
      if (under.length && under.every((k) => NO_OWNER.test(k))) onTrust(`whether ${under[0]} gives nobody the row`);
      else if (under.length && !under.some((k) => OWNED_BY.test(k))) doubt = `whether ${under[0]} says whose the row is could not be told`;
    }
    // The user whose password or code was just checked.
    const proved = OWNERS.test(field) && [...e.facts].find((f) => provedFor([f], (q) => filters(dataOp(q)).some((w) => find(w, (o) => sameSent(o, v))), keeps));
    if (proved) return safe('proved-secret', proved);
    if (OWNERS.test(field) && provedFor(e.facts, (q) => filters(dataOp(q)).some((w) => find(w, (o) => sameSent(o, v))))) onTrust('whether what was sent for that user is a secret nobody can guess');
    // Another person named beside the caller, who is written too.
    if (OWNERS.test(field) && mine.some((k) => !/org|team|tenant|workspace|company/i.test(k) && (!OWNERS.test(k) || k !== field))) onTrust(`whether the ${field} is somebody else's, named beside the caller,`);
    if (FLOW.test(field) && ordinary(schema) && !dataOp(e.v)) {
      const costs = costsIn(e.v);
      if (costs.some((q) => follows(q, v))) return safe('bought-from-provider', e);
      if (!costs.length) onTrust(`whether what is paid for goes by the ${field}`);
    }
    const may = ROLES.test(field) || FLOW.test(field) ? ofChoice(field, schema) : null;
    if (may === 'ok') return safe('harmless-choices', restsOn(v) ? v : e);
    if (may === 'maybe') onTrust(`whether every ${field} its schema lets by is anyone's to choose`);
    // How many of something whose price the server sets.
    if ([...counts].some((q) => q === v || q.src && q.src.in === v.src?.in && q.src.path.join('.') === v.src.path.join('.'))) return safe('quantity-only', e);
    out.push({ v, field, elsewhere, doubt, trust });
  };
  // role = me.role === 'admin' ? input.role : 'member'
  const mayChoose = (v) => { if (v.k !== 'any') return v; const may = (a) => adminAt([...a.facts]) || ownerAt(a.facts); const by = v.alts.find(may); if (by) safe('who-may-say-so', [...by.facts].find((f) => adminAt([f]) || ownerAt([f]))); return { ...v, id: undefined, alts: v.alts.filter((a) => !may(a)) }; };
  const seen = (v, depth) => find(v, (w) => {
    if (w.k === 'any' && depth < 4) for (const a of w.alts) if (isStr(a.v) && ROLE.test(a.v.v)) for (const f of a.facts) for (const q of f.eq ?? [f.v]) if (q && f.t) find(q, (p) => { if (p.src?.in === 'body') take(p, p.src.path.at(-1), p.schema); return false; }, opaque);
    // The price in a cart kept in a cookie nobody signed.
    if (w.k === 'x' && !w.src && w.recv && MONEY.test(w.name ?? '') && find(w.recv, (q) => q.src?.in === 'cookie' && !q.verified && !q.signed, opaque)) take(w, w.name, null);
    if (w.src?.in === 'cookie' && w.src.path.length > 1 && !w.verified && MONEY.test(w.src.path.at(-1))) take(w, w.src.path.at(-1), null);
    if (!['body', 'query', 'param'].includes(w.src?.in)) return false;
    const field = w.src.path.at(-1);
    if (w.src.in !== 'body' && !(field && (/^roles?$/i.test(field) || ROLE.test(field) || MONEY.test(field) || /^(?:plan|tier)$/i.test(field) || dataOp(e.v) && (OWNERS.test(field) || FLOW.test(field) || WRITERS.test(field))))) return false;
    // { userId, ...body }: whether the body may bring one is its schema's to say.
    const unread = w.src.valid && w.schema && !w.schema.type && settled(value).k === 'obj' && settled(value).spread.some((s) => { const q = settled(s); return q.src?.valid && q.src.in === w.src.in && !q.src.path.length; });
    if (field && unread) { const n = out.length; take(w, field, w.schema); for (const o of out.slice(n)) o.unread = true; return false; }
    if (field) take(w, field, w.schema);
    // A whole body its schema was meant to hold: the fields it lets through.
    if (!field || w.schema?.type === 'object' || w.schema?.type === 'array') for (const [k, q] of fieldsOf(w.schema)) take(w, k, schemaOf(q));
    return false;
  }, (w) => opaque(w) || !!w.src?.path.length);
  const whole = settled(value);
  // { price: overrides[sku] ?? product.price }: whichever of them it is.
  if (whole.k === 'obj') for (const [k, v] of whole.props) if (MONEY.test(k)) for (const { v: w } of alts(settled(v))) if (['body', 'query'].includes(w.src?.in) && /^(?:\[\]|\*)$/.test(w.src.path.at(-1) ?? '')) take(w, k, w.schema);
  // { total: body.sum }, { role: body.accountType }: by the name it is kept under.
  // { amount: body.value }: and what a provider is told to charge, however deep.
  for (const [k, v] of dataOp(e.v) ? whole.props ?? [] : told(whole)) if (CHARGED.test(k)) for (const { v: q } of alts(settled(v))) { const w = sentAlone(q); if (w && !NO_SUM.test(w.src.path.at(-1) ?? '') && !named(w.src.path.at(-1) ?? '')) take(w, k, w.schema); }
  if (whole.k === 'obj') for (const [k, v] of whole.props) if (/^(?:total|sub_?total|grand_?total|role|is_?admin)$/i.test(k)) for (const { v: w } of alts(mayChoose(settled(v)))) if (w.src?.in === 'body' && w.src.path.length && !named(w.src.path.at(-1) ?? '')) take(w, k, w.schema);
  seen(whole.k === 'obj' ? { ...whole, id: undefined, props: new Map([...whole.props].map(([k, v]) => [k, ROLES.test(k) ? mayChoose(settled(v)) : v])) } : whole, 0);
  return out;
}
const CHARGED = /^(?:amount|unit_?amount(?:_decimal)?|price|unit_?price|(?:amount|price)_?(?:in_?)?cents)$/i;
// A price by its id, and how many of something.
const NO_SUM = /(?:id|sku|slug|key|code|quantity|qty|count|number|seats|units|hours|days|nights|points)$/i;
// Each field a provider is given, by its name, less what is only noted beside:
// metadata charges nobody.
const NOTED = /^(?:metadata|custom_?(?:data|fields?)?|notes?|passthrough)$/i;
function told(v, depth = 0) {
  if (depth > 6) return [];
  return alts(settled(v)).flatMap(({ v: o }) => (o.k === 'arr' ? o.items.flatMap((q) => told(q, depth + 1)) : o.k === 'obj' ? [...[...o.props].flatMap(([k, q]) => (NOTED.test(k) ? [] : [[k, q], ...told(q, depth + 1)])), ...o.spread.flatMap((q) => told(q, depth + 1))] : o.json ? told(o.json, depth + 1) : []));
}
// Math.round(body.value * 100): the request's own number, in cents, and nothing
// of the server's beside it.
function sentAlone(v, depth = 0) {
  const o = settled(v);
  if (o.src) return ['body', 'query'].includes(o.src.in) && o.src.path.length && !o.verified ? o : null;
  if (depth > 6 || o.k !== 'x' || !o.op && !HANDED.test(o.name ?? '')) return null;
  const parts = [...o.deps ?? [], ...o.args ?? [], ...(o.recv && !o.op ? [o.recv] : [])].map(settled);
  const rest = parts.filter((q) => q.k === 'c');
  const own = [...new Set(parts.filter((q) => q.k !== 'c' && !(q.k === 'x' && q.name === 'Math')))];
  return own.length === 1 && (!o.op || /^[*/]$/.test(o.op) && rest.every((q) => [1, 10, 100, 1000].includes(q.v))) ? sentAlone(own[0], depth + 1) : null;
}
const JUDGED = /quiz|exam|attempt|leaderboard|high_?score|assessment/i;
const COSTS = /^(?:price|price_?id|unit_?amount(?:_decimal)?|amount|plan|plan_?id|product|product_?id|variant_?id|lookup_?keys?|total|value|subscription_?plan_?id)$/i;
const GRANTED = /^(?:approved|accepted|verified|granted)$/i;
function decides(field, e, schema, about, v) {
  if (/review|rating|feedback/i.test(about)) return false;
  if (/^score$/i.test(field)) return JUDGED.test(about) && v.src.in === 'body';
  return dataOp(e.v)?.verb?.match(/^(?:insert|create|add)/i) && schema?.type === 'choice' && (schema.values ?? []).some((q) => isStr(q) && GRANTED.test(q.v)) && /leave|request|claim|application|approval|verification|kyc/i.test(about);
}
const SPENT = /withdraw|refund|transfer|payout|redeem|debit|spend|cash_?out|send|donat|tip/i;
// There is enough to pay it, which says nothing of what it should cost.
// A credit limit least of all: a total of 1 is well under it.
const ASKED_FOR = /price|amount|total|due|cost|(?:^|_)fee|fare|bid|sum/i;
const LEAST = /min(?:imum)?(?![a-z])|minimum|least|floor|threshold/i;
const CEILING = /refundable|captured|paid|due/i;
const HAS_ROLE = /^(?:user|account|member|person|people|employee|customer|profile|assignee|staff|principal)(?:_?(?:id|uuid|email))?$/i;
const THERE = /balance|available|remaining|refundable|captured|funds/i;
const ROOM = /balance|credit|available|remaining|limit|max|refundable|captured|paid|budget|funds|allowance/i;
const HANDED = /^(?:String|Number|parseInt|parseFloat|round|floor|trunc|toFixed)$/;
const fieldsOf = (s, depth = 0) => (!s || depth > 4 ? [] : s.type === 'object' ? [...s.fields] : s.type === 'array' ? fieldsOf(schemaOf(s.of), depth + 1) : s.type === 'union' ? (s.read ?? s.of.map((v) => schemaOf(v))).flatMap((q) => fieldsOf(q, depth + 1)) : []);

// if (me.role !== 'owner') return 403: the owner of a team says who is in it.
// if (role === 'admin' && me.role !== 'admin') return 403
const plainRole = (f) => !!f.eq && !f.t && f.eq.some((q) => isStr(q) && /admin|owner/i.test(q.v)) && f.eq.some((q) => q.src?.in === 'body' && ROLES.test(q.src.path.at(-1) ?? ''));
keepEither('grant', (f) => (f.is === 'grant' || plainRole(f) || adminAt([f]) || ownerAt([f]) ? { key: f.key, fact: f } : null));
// Every role above the ordinary that the field may hold was asked about: with
// only 'admin' refused, a free text may still say 'owner'.
function mayGrant(facts, schema, here = anywhere) {
  if (schema?.type !== 'choice' || !schema.values?.length || !schema.values.every(isStr)) return false;
  const refused = new Set();
  let theirs = true;
  const add = (f) => { if (f.ways) f.ways.forEach((w) => add(w.fact)); else if (!plainRole(f)) theirs &&= adminAt([f]) ? adminOf(f, here) : ownerAt([f], here); else if (plainRole(f)) for (const q of f.eq) if (isStr(q)) refused.add(q.v); };
  for (const f of facts) if (f.is === 'grant') add(f);
  return theirs && refused.size > 0 && schema.values.every((q) => refused.has(q.v) || !/admin|owner|staff|moderator|root|super/i.test(q.v));
}
// if (body.role && me.role !== 'admin') return 403: past it the field was not
// sent, or an administrator sent it.
const leftOut = (f) => { const v = f.eq ? f.t && f.eq.some((q) => q.k === 'c' && (q.v === undefined || q.v === null)) && f.eq.find((q) => q.src) : !f.t && f.v; return v && ['body', 'query'].includes(v.src?.in) && v.src.path.length && named(v.src.path.at(-1)) ? v : null; };
keepEither('left', (f) => (f.is === 'left' ? { key: f.key, fact: f } : leftOut(f) ? { key: f.key, fact: f, field: leftOut(f) } : adminAt([f]) || runsIt([f]) ? { key: f.key, fact: f } : null));
const onlyTheirs = (f, v, here = anywhere) => f.is === 'left' ? f.ways.every((w) => (w.field ? sameSent(w.field, v) : onlyTheirs(w.fact, v, here))) : adminAt([f]) ? adminOf(f, here) : runsIt([f], here);
// A program with a key of its own, on one way in, and an administrator on the
// other; or a program alone, that writes what is its project's.
const sentAsKey = reaches((w) => w.src?.in === 'header' && /key/i.test(w.src.path[0] ?? ''), opens);
const keyed = (f) => !f.is && authsIn([f]).some((a) => !!a.by && sentAsKey(a.by));
keepEither('staff', (f) => (f.is === 'staff' || adminAt([f]) || runsIt([f]) ? { key: f.key, fact: f } : keyed(f) ? { key: f.key, fact: f, machine: true } : null));
const isStaff = (f) => f.is === 'staff' && f.ways.some((w) => !w.machine) && f.ways.every((w) => w.machine || w.fact.is !== 'staff' || isStaff(w.fact));
function byKey(facts, sent, op) {
  if (!sent.every(({ field }) => OWNERS.test(field) || ROLES.test(field))) return null;
  if ([...facts].some(isStaff)) return 'a caller with a key gets here beside the administrators, and what such a key may do could not be told';
  const by = authsIn(facts);
  const own = op?.rows.some((v) => { const o = settled(v); return o.k === 'obj' && [...o.props].some(([k, w]) => /\w(?:_id|Id)$/.test(k) && !OWNERS.test(k) && !!find(w, isCaller)); });
  return own && by.length && facts.some(keyed) && sent.every(({ field }) => OWNERS.test(field)) && by.every((a) => !!a.by && !!find(a.by, (w) => w.src?.in === 'header' && /key/i.test(w.src.path[0] ?? ''))) ? 'the caller is a program known by its key, and whose users it may name could not be told' : null;
}
const sameSent = (a, b) => a === b || !!a.src && a.src.in === b.src?.in && a.src.path.join('.') === b.src.path.join('.');
const OWNED_BY = /^(?:(?:\w+_)?(?:owner|user|account|author|member|customer|created_?by|assignee|seller|vendor|merchant|host|organi[sz]er|instructor|publisher|poster|uploader|sender|buyer|patient|student|client|creator|holder)(?:_?(?:user_?)?id)?|\w+(?:Owner|User)(?:Id)?|uid)$/i;
const SAYS_NONE = /^(?:suggested|proposed|requested|preferred|desired|intended|nominated|previous|prior|former|original|old|referred|referring|invited|reported|blocked|followed|muted|mentioned|tagged)$/;
// invitedBy says who did it, and that is whose it is.
const NO_OWNER = { test: (k) => { const w = k.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().split('_').filter(Boolean); return w.length > 1 && SAYS_NONE.test(w[0]) && !w.includes('by'); } };
// The role of the caller, or of their place in a team, held to be one that
// says who else is what: OrgRole.OWNER, ['owner', 'admin'].includes(role).
const RUNS = /^(?:(?:super|org|team|workspace)?_?(?:admin(?:istrator)?|owner))$/i;
const runs = (q) => RUNS.test(isStr(q) ? q.v : q.k === 'c' ? q.member ?? '' : q.k === 'x' && !q.call && !q.src && q.recv ? q.name ?? '' : '');
function runsIt(facts, here = anywhere) {
  let me = null;
  const role = (q) => alts(settled(q)).filter((a) => a.v.k !== 'c').every(({ v }) => v.k === 'x' && !v.src && /role/i.test(v.name ?? '') && !!find(v, me ??= callerOf(facts))) && settled(q).k !== 'c' && here(q);
  const one = (f) => (f.is === 'left' ? f.ways.every((w) => !w.field && one(w.fact)) : !!f.t && !f.is && (f.eq ? f.eq.some(runs) && f.eq.some((q) => !runs(q) && role(q)) : ['includes', 'has'].includes(f.v?.name) && f.v.recv?.k === 'arr' && f.v.recv.items.length > 0 && f.v.recv.items.every(runs) && (f.v.args ?? []).some(role)));
  return ownerAt(facts, here) || [...facts].some(one);
}
// role === 'owner' of the account itself, and of no team: a pet's owner is one
// too, as is a landlord.
function ofAccounts(e, here) {
  return [...e.facts].some((f) => f.t && !f.is && (f.eq ?? [f.v, ...(f.v?.args ?? [])]).some((q) => {
    const role = q && find(q, ROLE_IN);
    const row = role && rowOf(role);
    const said = f.eq ? f.eq.some((w) => isStr(w) && /^owner$/i.test(w.v)) : f.v?.recv?.k === 'arr' && f.v.recv.items.some((w) => isStr(w) && /^owner$/i.test(w.v));
    return said && !!row && ACCOUNT.test(dataOp(row).table ?? '') && !here.columns(dataOp(row))?.some((c) => teamOf(c) || /\w(?:_id|Id)$/.test(c) && !OWN_ID.test(c));
  }));
}
const anywhere = () => true;
const ownerAt = (facts, here = anywhere) => [...facts].some((f) => f.eq && f.t && f.eq.some((q) => isStr(q) && /^owner$/i.test(q.v)) && f.eq.some((q) => /role/i.test(q.name ?? '') && !!find(q, isCaller) && here(q)));
// An administrator by a role kept in a row: of that row's team, and no other's.
const ROLE_IN = (w) => w.k === 'x' && !w.call && !w.src && /role|admin/i.test(w.name ?? '') && !!rowOf(w);
const adminOf = (f, here) => (f.ways ? f.ways.every((w) => !w.fact || !adminAt([w.fact]) || adminOf(w.fact, here)) : (f.eq ?? [f.v]).every((v) => { const role = v && find(v, ROLE_IN); return !role || here(role); }));
const adminHere = (facts, here) => [...facts].some((f) => adminAt([f]) && adminOf(f, here));
// Which team a role was looked up in, and whether that is the one written to:
// the owner of one crew has no say in another. A role of the account itself, or
// of a token, is of everything, or of the team that stands beside it.
const ACCOUNT = /^(?:(?:app|auth|tbl)_?)?(?:users?|accounts?|profiles?|customers?|admins?|employees?|staff|(?:user_?)?roles?)(?:_?(?:table|tbl|model))?$/i;
// What another service calls the account, or a picture it has.
const ELSEWHERES = /^(?:google|git_?hub|gitlab|apple|facebook|microsoft|azure|discord|slack|telegram|twitter|linked_?in|clerk|auth0|firebase|cognito|supabase|stripe|paddle|polar|external|avatar|image|photo|device|session)/i;
const OWN_ID = /^(?:_?id|uid|sub|e?mail|(?:user|account|member|profile|customer|role)_?id)$/i;
const sentIn = (v, out = new Set()) => { find(v, (w) => { if (['body', 'query', 'param', 'header'].includes(w.src?.in) && !w.verified && !credential(w)) out.add(`${w.src.in}:${w.src.path.join('.')}`); return false; }); return out; };
const fieldSent = (names) => (w) => names.has(`${w.src?.in}:${w.src?.path.join('.')}`);
// { fleetId, userId, role }: whatever else a role is given in is a team as well;
// and WHERE org_id = ? picks the rows of a team.
const pairsIn = (op) => [...op.rows.map(settled).filter((o) => o.k === 'obj').flatMap((o) => [...o.props]), ...columnsHeld(op)];
const teamsIn = (op, columns) => { const all = pairsIn(op); const member = all.some(([k]) => ROLES.test(k)) && all.some(([k]) => COLLEAGUE.test(k)); return all.filter(([k]) => teamOf(k) || /\w(?:_id|Id)$/.test(k) && !OWN_ID.test(k) && (member || columns?.includes(k))); };
// { orgId: body.orgId ?? me.orgId }: the caller's own only where nothing was sent.
const whichever = (w, is) => alts(settled(w)).filter((a) => a.v.k !== 'c').every((a) => adminAt([...a.facts]) || is(a.v));
function inPlace(e, columnsOf) {
  const known = new Map();
  const op = dataOp(e.v);
  const cols = (read) => read && (columnsOf.of(read) ?? columnsOf.named(read.table) ?? ofMongoose(read));
  const tied = (row, holder) => {
    if (!op) return true;
    const same = [...e.facts].filter((f) => f.t && f.eq);
    const read = row && dataOp(row);
    const its = cols(read);
    const alone = its && !its.some((c) => teamOf(c) || /\w(?:_id|Id)$/.test(c) && !OWN_ID.test(c) && !ELSEWHERES.test(c));
    // A user or a session may be in one team at a time, and the role is then of
    // that team. What user.membership holds is not the user's own.
    const account = !read || (holder ? ACCOUNT.test(holder) : alone || !its && ACCOUNT.test(read.table ?? ''));
    if (account && read && !holder && !its) here.guessed ??= `whether the role kept in ${read.table} is of everything or of one team`;
    if (account) return teamsIn(op, its).every(([, all]) => whichever(all, (w) => { const sent = sentIn(w); return !sent.size || !!find(w, isCaller) || same.some((f) => f.eq.some((q) => isCaller(q)) && f.eq.some((q) => find(q, fieldSent(sent)))); }));
    const theirs = (v) => !!find(v, (w) => w.k === 'x' && !w.call && readFrom(w, row) && w !== row && /id$/i.test(w.name ?? '') && !OWN_ID.test(w.name));
    const by = filters(read).flatMap((v) => (settled(v).k === 'arr' ? settled(v).items : [v]));
    const asked = new Set();
    for (const v of by) sentIn(v, asked);
    for (const f of same) if (f.eq.some(theirs)) for (const q of f.eq) if (!theirs(q)) sentIn(q, asked);
    // Of the one team there is, where the look-up names it and nobody sends it.
    if (!asked.size && columnsHeld(read).some(([c, w]) => !OWN_ID.test(c) && /\w(?:_id|Id)$/.test(c) && (w.k === 'c' && !!w.v || !!w.env || !!w.recv?.env || w.recv?.name === 'process.env'))) return true;
    const uses = [...op.rows, ...filters(op)];
    // { crewId: body.crewId } beside a crew that was looked up by the path.
    const columns = new Set(heldOn(read, fieldSent(asked)).map((c) => c.replace(/_/g, '').toLowerCase()));
    const plain = (k) => k.replace(/_/g, '').toLowerCase();
    const named = pairsIn(op).filter(([k]) => /\w(?:_id|Id)$/.test(k) && !OWN_ID.test(k) && (columns.has(plain(k)) || teamOf(k) || !!its?.some((c) => plain(c) === plain(k))));
    const ofIt = (v) => theirs(v) || asked.size > 0 && !!find(v, fieldSent(asked));
    return named.every(([, w]) => whichever(w, ofIt)) && uses.some(ofIt);
  };
  const here = (role) => alts(settled(role)).filter((a) => a.v.k !== 'c').every(({ v }) => {
    const from = rowOf(v) ? v : find(v, ROLE_IN);
    const row = from && rowOf(from);
    const by = from?.recv;
    const holder = row && by !== row && !by.call && !/^(?:\d+|data|rows?|results?)$/i.test(by.name ?? '') ? by.name ?? '' : '';
    if (!known.has(row)) known.set(row, new Map());
    const kept = known.get(row);
    if (!kept.has(holder)) kept.set(holder, tied(row, holder));
    return kept.get(holder);
  });
  here.guessed = null;
  here.columns = cols;
  return here;
}
// { orgId: me.orgId, userId: body.userId }: a colleague put on a rota. An
// ownerId or authorId says that they did it.
const COLLEAGUE = /^(?:user|member|account|customer)_?id$/i;
const inTheirOrg = (row) => { const o = settled(row); return o.k === 'obj' && [...o.props].some(([k, w]) => /(?:org|organi[sz]ation|team|tenant|workspace|company)_?id$/i.test(k) && !!find(w, isCaller) && !find(w, (q) => ['body', 'query', 'param'].includes(q.src?.in) && !q.verified)); };
const WITHIN = 'the row stays in an organization of the caller\'s, and whether its members may name one another could not be told';
const ELSEWHERE = 'only an owner or an administrator gets here, and whether that is of the team that is written to could not be told';
function judge(r, report, on, columnsOf, random) {
  let unsure = null;
  const keeps = (q, path) => { const column = path.at(-1) ?? ''; return (declared(q, columnsOf.of(q), column).random || !!random.get(tableName(q?.table))?.has(bare(column))) && keepsSecret(q?.table, column); };
  const paid = ({ e, op }) => {
    const pays = !op && (/^(?:create|update|confirm|capture)$/.test(e.v.name ?? '') && (PAYING.test(chain(e.v).map((l) => l.name).join('.')) || PROVIDER.test(specOf(e.v) ?? ''))
      || /^create(?:Checkout|Payment|Order|Charge|Session)\w*$/.test(e.v.name ?? '') && PROVIDER.test(specOf(e.v) ?? '')
      || (e.v.name === 'fetch' ? [e.v] : chain(e.v).filter((l) => l.name === 'fetch' && l.args).map((l) => l.v ?? l)).flatMap((w) => w.args ?? []).slice(0, 1).some((a) => !!find(a, (w) => PROVIDER.test(isStr(w) ? w.v : w.k === 'tpl' ? w.parts.filter((p) => typeof p === 'string').join(' ') : w.name ?? ''))));
    return pays;
  };
  const kept = operations(r.trace).map((o) => ({ ...o, pays: paid(o) })).filter((o) => o.op?.write || o.pays).map((o) => ({ ...o, e: atWrite(r.trace, o.e) }));
  if (!kept.length) { if (r.trace.opaque) on.unsure(r.trace.opaque); else on.safe('writes-nothing', r); }
  for (const { e, op, pays } of on.each(kept)) {
    // Every field of a body its sender signed is the sender's word.
    const signed = [...e.facts].filter(signedBy).map(signedOver);
    const here = inPlace(e, columnsOf);
    const runs = adminAt(e.facts) && (!op || adminHere(e.facts, here));
    const theirs = signed.some((over) => !over) ? ['signed-over', [...e.facts].find((f) => signedBy(f) && !signedOver(f))] : runs && !here.guessed ? ['who-may-say-so', [...e.facts].find((f) => adminAt([f]))] : null;
    const about = unpushed(`${r.path} ${op?.table ?? ''} ${pays ? words(e.v.args ?? []) : ''}`, op).replace(UNPAID, '').trim();
    const paying = pays || PAYING.test(unpushed(`${r.path} ${op.table ?? ''} ${op.call === 'rpc' ? words(op.given) : ''}`, op).replace(UNPAID, ''));
    const each = (pays ? chain(e.v).flatMap((l) => l.args ?? []) : op.rows).map((v) => derivedIn(v, e, paying, about, here, keeps, kept.some((o) => o.pays)));
    if (theirs && each.some((q) => q.length)) { on.safe(...theirs); continue; }
    const all = each.flat().filter((q) => !theirs && !signed.some((over) => over?.has(`${q.v.src?.in}:${[...q.v.src?.path ?? []].join('.')}`)));
    const found = all.filter((q) => !q.trust);
    if (!all.length) {
      const why = each.flatMap((q) => q.safe);
      if (each.some((q) => q.length)) why.push(['signed-over', [...e.facts].find(signedBy)]);
      if (!why.length) why.push(['sends-no-such-field', r]);
      for (const [key, by] of why) on.safe(key, by);
      continue;
    }
    if (runs) { on.unsure(`${here.guessed} could not be told`); continue; }
    // A price list is the seller's to write, where it is one.
    if (pays && /^(?:prices|products|plans)$/.test(chain(e.v).at(-2)?.name ?? '')) { on.unsure('whether only a seller writes that price list could not be told'); continue; }
    if (!found.length) { on.unsure(all[0].trust); continue; }
    if (found.every((q) => q.unread)) { on.unsure('the schema that checks its body could not be read'); continue; }
    if (found.every((q) => q.elsewhere)) { on.unsure(ELSEWHERE); continue; }
    const says = [...e.facts].find(saysSigned);
    if (says) { on.unsure(`whether ${says.v.name}() checks a signature over the body could not be told`); continue; }
    const asks = leaveAt(e.facts) ?? barredAt(r.trace, e.facts, r.trace.events.indexOf(e));
    if (asks) { on.unsure(asks); continue; }
    const machine = byKey(e.facts, found, op);
    if (machine) { on.unsure(machine); continue; }
    const fields = [...new Set(found.map((v) => v.field))];
    const [{ v }] = found;
    const locations = [place(e), ...(v.file && (v.line !== e.line || v.file !== e.file) ? [place(v)] : [])];
    // A certain one further on goes before it.
    if (op && fields.every((q) => COLLEAGUE.test(q)) && ((rows) => rows.length > 0 && rows.every(inTheirOrg))(op.rows.filter((q) => settled(q).k === 'obj'))) { unsure ??= [fields, locations, WITHIN]; on.settle(); continue; }
    if (found.every((q) => q.doubt)) { unsure ??= [fields, locations, found[0].doubt]; on.settle(); continue; }
    const who = authAt(r.trace, e.facts);
    report(r, fields, locations, null, { turned: refusedBefore(r.trace, r.trace.events.findIndex((q) => q === e || q.v === e.v), who.ok ? [403, 400] : [403, 400, 401]), asked: who.ok ? restsOn(who.from ?? who.by) ?? {} : null, picks: !!op?.sql && OWNERS.test(fields[0]) && fields.length === 1 && onlyPicks(op, v) });
    on.hit(e);
    return { found: true, judged: true };
  }
  if (unsure) { report(r, ...unsure); return { found: true, judged: true }; }
  return { found: false, judged: rowsWritten(r.trace).length > 0 };
}
// DELETE ... WHERE user_id = $2: the owner sent is not written, and says whose rows are meant.
const onlyPicks = (op, v) => { const is = (w) => w === v || sameSent(w, v); return filters(op).some((w) => !!find(w, is)) && (/^delete$/i.test(op.verb ?? '') || !/\bset\b[^]*\b(?:owner|user|author|sender|creator)\w*["`\]]?\s*=[^]*\bwhere\b/i.test(op.sql) && /^update$/i.test(op.verb ?? '')); };
const ASKS = /^(?:require|ensure|assert|authori[sz]e)[A-Z]\w*$/;
// saved.email.subarray(0, 9): a call on what the write gave back, and the line
// to name is the write's.
const ON_ANSWER = /^(?:subarray|slice|substring|toString|trim|split|map|filter|find|forEach|join|replace|toLowerCase|toUpperCase|toISOString|getTime|includes|startsWith|endsWith)$/;
const atWrite = (trace, e) => {
  const links = chain(e.v);
  const cut = links.findIndex((l) => l.args && ON_ANSWER.test(l.name ?? ''));
  const own = cut > 0 && links.slice(0, cut).reverse().map((l) => dataOp(l.v)?.write && trace.events.find((q) => q.type === 'call' && q.v === l.v)).find(Boolean);
  return own ? { ...e, file: own.file, line: own.line, column: own.column } : e;
};
const GUARD = /^(?:require|ensure|check|verify|assert|only|is|allow|authori[sz]e|guard)\w*(?:Admin|Owner|Staff|Manager|Role|Permission)|^(?:admin|owner|staff)(?:Only|Guard|Required)$/i;
const words = (list) => { const out = []; for (const v of list) find(v, (w) => { if (isStr(w)) out.push(w.v); return false; }); return out.join(' '); };

const RUNS_IT = /owner|manager|seller|vendor|merchant/i;
const OFFERED = /product|listing|catalog|menu|dish|service|variant|course|room|property|vehicle|inventory/i;
const SOLD = /order(?!_?by)|payment|checkout|purchase|charge|subscription|transaction|payout|refund|wallet|booking|reservation|rental/i;
// Whose word a field is, for one write of it: null for the server's, 'theirs'
// where the code shows that the caller may say it, or why it cannot be told.
function whoseWord(follow, ctx, r, hit, near) {
  const { from } = r.handler;
  const { field, local, w } = hit;
  const about = `${r.kind === 'action' ? r.handler.name : r.path} ${aboutWrite(ctx, from, w.at)}`;
  if (OWNERS.test(field)) return local && heldToThem(follow, ctx, from, w.at, ([a, b]) => a === b && isName(ctx.tokens[a], local)) ? { is: 'theirs', by: heldToThem(follow, ctx, from, w.at, ([a, b]) => a === b && isName(ctx.tokens[a], local)) } : local && heldToCaller(ctx, from, w.at, local) ? 'it seems to be compared with whoever is calling first, and that any other is refused was not followed' : null;
  if (/^status$/i.test(field)) {
    const words = local ? wordsFor(follow, ctx, from, w.at, local) : null;
    if (words && (weighWords(field, words) === 'ok' || !words.some((q) => BOUGHT.test(q) || SETTLES.test(q) || /approv|accept|verif/i.test(q)))) return 'it is held to a list whose words do not say that anything is paid or approved, and what each of them does was not followed';
    if (SOLD.test(about)) return null;
    if (/invoice|bill/i.test(about) && near.money) return null;
    return 'it is a state of something the code does not show anyone pays for, and whether it is the caller\'s to choose could not be told';
  }
  if (/^(?:unit_?)?price(?:_?cents)?$/i.test(field) && OFFERED.test(about) && !SOLD.test(about)) return near.runs ? 'only somebody whose title says that they sell gets here, and whether the price is theirs to set was not followed' : 'it is the price of something that is offered, and whether the caller is the one who offers it could not be told';
  return null;
}

export function run(root) {
  const findings = [];
  const follow = follower(root);
  const notes = [];
  const gaps = [];
  let judged = 0;
  // requireAdmin, between the path and the handler: a name proves nothing, and a
  // reader who sees it there should not be told that nothing was found.
  const guardBy = (r, write) => {
    const tokens = readJs(root, r.file, notes)?.tokens ?? [];
    const at = tokens.findIndex((t) => t.line >= r.line);
    const end = tokens.findIndex((t, k) => k > at && (isPunct(t, '=>') || isName(t, 'function')));
    if (at < 0 || end < 0) return null;
    const found = (from, to, is) => tokens.slice(from, to).filter((t, k) => t.type === 'name' && is(t, k + from)).sort((a, b) => GUARD.test(b.value) - GUARD.test(a.value)).find((t) => GUARD.test(t.value) || ASKS.test(t.value));
    const layer = found(at, Math.min(end, at + 80), () => true);
    if (layer) return layer;
    // const denied = await requireAdmin(c), at the top of the handler itself.
    const open = tokens.findIndex((t, k) => k > end && isPunct(t, '{') && (isPunct(tokens[k - 1], '=>') || isPunct(tokens[k - 1], ')')));
    const close = open < 0 || open > end + 40 ? -1 : closing(tokens, open);
    const last = write?.file === r.file ? tokens.findIndex((t) => t.line >= write.line) : close;
    return close < 0 ? null : found(open, Math.min(close, last < open ? close : last), (t, k) => isPunct(tokens[k + 1], '('));
  };
  // A server that calls back has no session to take anything from.
  const calledBack = (r) => /web-?hook|call-?back|\/hooks?(?:\/|$)/i.test(r.path);
  const report = (r, fields, locations, doubt = null, { asked = null, picks = false, turned = null } = {}) => {
    const kinds = [...new Set(fields.map(KIND))];
    const guard = guardBy(r, locations[0]);
    const them = fields.length > 1 ? 'them' : 'it';
    const at = `${locations[0].file}:${locations[0].line}`;
    const whom = turned && `${turned.says}, and whether that is for a value the sender may not choose was not judged`;
    const before = guard ? `${guard.value} stands in front (${r.file}:${guard.line}), and whether it lets by only those who may choose ${them} was not settled`
      : asked ? `Who is calling is asked first${asked.line ? ` (${asked.file}:${asked.line})` : ''}, and ${whom ?? `no check that this caller may choose ${them} was found before that`}`
        : whom ?? `No check that the sender may choose ${them} was found before that`;
    const open = doubt ?? (guard && GUARD.test(guard.value) ? `${guard.value} looks like the check that is asked for here, and whether it refuses everybody else was not followed` : PLAIN[CHECK]);
    findings.push(keepReason(weigh(r.framework, finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
      message: picks ? `${r.method} ${r.path} picks the rows it changes by ${fields[0]} as the request gives it (${at}): an owner. ${before}. Where nothing makes sure of that, any sender reaches the rows of whoever they name. ${calledBack(r) ? FROM_RECORD : FROM['an owner']}`
        : `${r.method} ${r.path} writes ${fields.join(', ')} as the request gives ${them} (${at}): ${kinds.join(' and ')}. ${before}. Where nothing makes sure of that, any sender sets ${them} at will. ${kinds.map((k) => (k === 'an owner' && calledBack(r) ? FROM_RECORD : FROM[k])).join(' ')}`,
      floor: 'security',
      detection: ['static'],
      rules: ['INP-03'],
      where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-602', 'CWE-639'],
        asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'],
        top10: ['A06:2025', 'A01:2025'],
        fix: { kind: 'guided', locations, note: calledBack(r) && kinds.every((k) => k === 'an owner') ? 'Keep who it is for with the record that is made when the work is handed out, and read it from there by the id that comes back. Until then, let nobody call this who cannot show the secret or the signature of the service that calls it, also where that secret is not set.' : 'Stop reading the value from the request. Compute it on the server: look prices up by product id and add them up, take the owner from the session, keep roles in your own table, and mark orders paid only from the payment provider\'s verified webhook. A value the client sends for these may be compared and rejected, never used.' },
      }, r.file),
    }), open), open));
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses: appUses } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler?.req) continue;
      const { from, to, req } = r.handler;
      const g = guardAt(tokens, from, to);
      const named = middlewareOf(r, appUses).some((m) => m.name && ADMIN.test(m.name)) || g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value));
      const body = bodyIn(tokens, from, to, req);
      const locals = new Map([...body.fields].filter(([, v]) => DERIVED.test(v.field)));
      if (!locals.size && !body.direct.some((d) => DERIVED.test(d.field))) continue;
      judged++;
      const found = [];
      for (const w of writes(tokens, from, to)) for (const h of uses(tokens, w.from, w.to, req, locals)) found.push({ ...h, w });
      if (!found.length) continue;
      const ctx = follow.own(file, text, tokens);
      const who = restrictedTo(follow, ctx, from, found[0].w.at);
      const quiet = new Quiet({ check: 'client-derived-value', file, line: r.line, route: `${r.method} ${r.path}` });
      if (quiet.weigh(everyPlace(ctx, found.map((h) => h.w.at), (k) => adminFor(follow, { r, ctx, home: ctx, uses: appUses }, k, named || who === 'admin')))) continue;
      const near = { money: takesMoney(follow, projectOf(root, file) ?? '.'), runs: middlewareOf(r, appUses).some((m) => m.name && RUNS_IT.test(m.name)) };
      const words = new Map(found.map((h) => [h, whoseWord(follow, ctx, r, h, near)]));
      const wrong = found.filter((h) => words.get(h) === null);
      const left = found.filter((h) => typeof words.get(h) === 'string');
      for (const h of found) if (words.get(h)?.is) quiet.weigh(words.get(h).by);
      if (!wrong.length && !left.length) continue;
      const why = wrong.length ? (who ? 'it asks for a permission first, and whether those who are given it may set this could not be told' : null) : words.get(left[0]);
      found.splice(0, found.length, ...(wrong.length ? wrong : left));
      const fields = [...new Set(found.map((h) => h.field))];
      const first = found[0];
      const locations = [{ file, line: tokens[first.w.at].line, column: tokens[first.w.at].column }];
      if (first.local) {
        const b = locals.get(first.local);
        if (b.line !== locations[0].line) locations.push({ file, line: b.line, ...(b.column ? { column: b.column } : {}) });
      }
      report({ ...r, file }, fields, locations, null, { turned: refusedIn(follow, ctx, [from, first.w.at], [403, 400, 401], [...layersOn(follow, ctx, r), ...layersBefore(follow, ctx, r, appUses)]) });
      if (why) byHand(findings.at(-1), why);
      quiet.tell(findings.at(-1));
    }
  });
  const columns = columnsIn(root, []);
  const meta = { rule: 'INP-03', strength: 'MUST', cwe: ['CWE-602', 'CWE-639'], asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'], top10: ['A06:2025', 'A01:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether a price, total or owner the client sends is trusted', (r, unknown, on) => { const { found, judged: any } = judge(r, report, on, columns(r.file), randomlyFilled(root)); if (any) judged++; return found; }, null, REASONS));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes trust a price, total or owner the client sends'));
  return { findings, run: { judged, notes, quiet: quietOf(apps(root), CHECK) }, incomplete: gaps };
}
