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
// used, and admin routes may set what they like.
//
// Not followed: a value passed through a helper or another variable
// before the write.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf, guardAt } from '../lib/routes.js';
import { closing, isName, isPunct, flat } from '../lib/js.js';
import { bodyIn } from '../lib/body.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { judgeApps, dataOp, unpushed, signedBy, signedOver, saysSigned, writes as rowsWritten, operations, adminAt, authsIn, callerOf, provedFor, rowOf, readFrom, columnsHeld, heldOn, credential, filters, leaveAt, barredAt, isCaller, opaque, place, find } from '../lib/app/judge.js';
import { teamOf } from '../lib/app/authority.js';
import { schemaOf } from '../lib/app/schema.js';
import { alts, chain, isStr, keepEither, settled } from '../lib/app/values.js';
import { specOf } from '../lib/app/known.js';
import { checked } from '../lib/extension.js';
import { weigh } from '../lib/app/weigh.js';

export const CHECK = 'client-derived-value';
const DERIVED = /^(?:total|total_?cents|totalCents|amount|amount_?cents|amountCents|price|unit_?price|unitPrice|price_?cents|priceCents|subtotal|cost|discount|role|roles|is_?admin|isAdmin|owner_?id|ownerId|user_?id|userId|status|payment_?status|paymentStatus|paid|is_?paid|isPaid|balance|credits|score|plan|tier)$/i;
const WRITES = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|create|createMany|save|findByIdAndUpdate|findOneAndUpdate|set)$/;
const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\b)?(?:insert|update|upsert|merge)\b/i;
const ADMIN = /admin|staff|role/i;
const KIND = (f) => (/total|amount|price|subtotal|cost|discount|balance|credits/i.test(f) ? 'a price or amount' : /role|admin/i.test(f) ? 'a role' : /owner|user|author|sender|creator/i.test(f) ? 'an owner' : /status|paid/i.test(f) ? 'a payment or workflow state' : 'a score or plan');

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
const FLOW = /^(?:status|payment_?status|score|plan|tier|paid|is_?paid)$/i;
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
const named = (f) => WRITERS.test(f) || CENTS.test(f) || ROLES.test(f) || DERIVED.test(f) || ROLE.test(f) || /^\w*(?:Price|Total|Amount|Discount|Balance|Credits|Cost)(?:Cents)?$|^\w+_(?:price|total|amount|discount|balance|credits|cost)(?:_cents)?$/.test(f);
const ordinary = (s) => s?.type === 'choice' && !!s.values?.length && s.values.every((v) => isStr(v) && !/admin|owner|staff|moderator|root|super/i.test(v.v));
// Something that is paid for, or that a payment makes so.
const BOUGHT = /^(?:pro|premium|enterprise|business|plus|team|paid|gold|platinum|ultimate|unlimited|completed?|succeeded|fulfilled|refunded)$/i;
const free = (s) => ordinary(s) && !s.values.some((v) => BOUGHT.test(v.v));
// The fields named for a value only the server may set, among what a write
// is given: a price where something is paid for, an owner who is not the
// caller, a role. A status or a plan is a payment's only near a payment.
function derivedIn(value, e, paying, about) {
  const out = [];
  const near = (q, v) => q === v || !!find(q, (w) => w === v, (w) => opaque(w) || w.k === 'x' && !w.pure && !w.conv && !HANDED.test(w.name ?? ''));
  const plainly = (q, v) => q === v || q.k === 'x' && !q.src && /^(?:String|Number|parseInt|parseFloat|trim|toLowerCase|toUpperCase|toString)$/.test(q.name ?? '') && !q.op && [...q.deps ?? [], ...q.args ?? [], ...(q.recv ? [q.recv] : [])].some((d) => plainly(d, v));
  const allowed = (list) => !(list?.k === 'arr' && list.items.every(isStr)) || !list.items.some((i) => /admin|owner|staff|moderator|root|super/i.test(i.v) || BOUGHT.test(i.v));
  const kept = (q) => !!find(q, (w) => !!w.call && !!dataOp(w), () => false);
  // What is taken out may be no more than what is there; what is paid, no
  // less than what is asked.
  const bounded = (f, v) => {
    const [small, big] = (f.v.op[0] === '<') === f.t ? f.v.deps : [...f.v.deps].reverse();
    if (near(big, v) && !near(small, v) && kept(small)) return !SPENT.test(about);
    return near(small, v) && !near(big, v) && kept(big) && (SPENT.test(about) || !!find(big, (w) => (ORDERING.test(about) ? CEILING : ROOM).test(w.name ?? ''), () => false));
  };
  // Math.abs(expected - total) > 1: held to within a cent of what was summed.
  const within = (f, v) => { const [a, b] = f.v.deps; const [far, room] = b.k === 'c' ? [a, b] : [b, a]; return typeof room.v === 'number' && room.v <= 1 && (f.v.op[0] === '<') === (f.t === (far === a)) && !!find(far, (w) => w.name === 'abs' && !!find(w, (q) => q.op === '-' && q.deps.some((p) => near(p, v)) && q.deps.some((p) => !near(p, v) && !find(p, (o) => o.src, opaque))), () => false); };
  const compared = (v) => [...e.facts].some((f) => /^[<>]=?$/.test(f.v?.op ?? '') && f.v.deps?.length === 2 && within(f, v)) || [...e.facts].some((f) => /^[<>]=?$/.test(f.v?.op ?? '') && f.v.deps?.length === 2 && MONEY.test(v.src?.path.at(-1) ?? '') && bounded(f, v)) || [...e.facts].some((f) => (f.eq ? f.t && f.eq.some((p) => near(p, v) && !/^(?:typeof|length)$/.test(p.name ?? '') && f.eq.some((q) => q !== p && !(q.k === 'c' && !plainly(p, v)) && (isCaller(q) || !find(q, (w) => w.src, opaque))))
    : f.t && f.v?.op === 'in' ? settled(f.v.deps[1]).k === 'obj' && !find(f.v.deps[1], (w) => w.src) && near(f.v.deps[0], v)
    : f.t && f.v?.k === 'x' && ['has', 'includes'].includes(f.v.name) && !!f.v.recv && allowed(settled(f.v.recv)) && !find(f.v.recv, (w) => w.src) && (f.v.args ?? []).some((a) => near(a, v))));
  const counts = new Set();
  find(value, (w) => { if (w.k === 'obj') { const q = w.props.get('quantity'); if (q && !w.props.has('credits')) counts.add(settled(q)); } return false; }, opaque);
  const row = settled(value);
  const has = (k) => row.k === 'obj' && row.props.has(k);
  // What is rented is somebody else's: { bikeId, name, price }.
  const refers = row.k === 'obj' && [...row.props].some(([k, w]) => /\w(?:Id|_id)$/.test(k) && !find(w, isCaller));
  const mine = settled(value).k === 'obj' ? [...settled(value).props].filter(([, w]) => find(w, isCaller)).map(([k]) => k) : [];
  const here = inPlace(e);
  const take = (v, field, schema) => {
    if (!field) return;
    // Its owner, or an administrator, gets here: of which team was not shown.
    let elsewhere = adminAt(e.facts);
    let doubt = null;
    // { roleTitle: body.role }: what is kept is what somebody calls it.
    if (/role/i.test(field) && row.k === 'obj' && ((ks) => ks.length > 0 && ks.every((k) => /(?:title|label|name|description|text)$/i.test(k)))([...row.props].filter(([, w]) => near(w, v)).map(([k]) => k))) return;
    // Whoever asks for leave, or sits an exam, says how it went.
    if (/^(?:score|status)$/i.test(field) && decides(field, e, schema, about, v)) { out.push({ v, field }); return; }
    if (/^permissions$/i.test(field) && /\s\w*(?:user|member|account|profile)s?\b/.test(about) && !ordinary(schemaOf(schema?.of)) && !ownerAt(e.facts, here)) { out.push({ v, field, elsewhere: elsewhere || ownerAt(e.facts) }); return; }
    // { plan, amount: PLANS[plan].price }: what it costs is looked up by it.
    if (/^(?:plan|tier)$/i.test(field) && row.k === 'obj' && [...row.props].some(([k, w]) => /amount|price|total|cents|cost|fee/i.test(k) && k !== field && !w.src && !!find(settled(w), (q) => near(q, v), () => false))) return;
    if (!named(field) || !paying && (MONEY.test(field) || FLOW.test(field)) || compared(v)) return;
    if (e.facts.some((f) => f.is === 'left' && onlyTheirs(f, v, here))) return;
    elsewhere ||= e.facts.some((f) => f.is === 'left' && onlyTheirs(f, v));
    if (/^score$/i.test(field) && /review|rating|feedback/i.test(about)) return;
    if (WRITERS.test(field) && (!WRITTEN.test(about) || mine.some((k) => WRITERS.test(k) || OWNERS.test(k)))) return;
    // What someone asks for a thing of their own, or notes that they pay.
    if (/^(?:price|amount|cost)$/i.test(field) && (has('title') || has('name')) && mine.length && /rental|subscription/i.test(about) && !ORDERING.test(about) && !has('plan') && !has('planId') && !has('status') && !refers) return;
    // Who says a line of a chat, and what someone does for a living.
    if (/^role$/i.test(field) && (has('content') || has('parts') || has('text')) && /message|chat|conversation/i.test(about) || ROLES.test(field) && /waitlist|lead|contact|application|survey|experience|testimonial/i.test(about) && !/(?:member|user|collaborator)s?$/i.test(about)) return;
    if (ROLES.test(field) || ROLE.test(field) || OWNERS.test(field)) {
      const grants = ROLES.test(field) && mayGrant(e.facts, schema);
      if (runsIt(e.facts, here) || grants && mayGrant(e.facts, schema, here)) return;
      elsewhere ||= grants || runsIt(e.facts);
    }
    if (MONEY.test(field) && THEIRS.test(about) && !/accept|approve/i.test(about) && !TO_PAY.test(about.split(' ')[0]) && !(e.v.recv && !dataOp(e.v) && !/top-?up|deposit|donat|tip|pledge/i.test(about)) && !/order|cart|purchase/i.test(about) && !/\s\w*(?:booking|reservation|rental)s?$/i.test(about) && (/top-?up|deposit|withdraw/i.test(about) && !dataOp(e.v) || !/checkout|wallet/i.test(about))) return;
    // UPDATE ... WHERE balance >= amount: taken only where there is as much.
    if (MONEY.test(field) && chain(e.v).some((l) => l.args?.some((a) => !!find(a, (w) => ['gte', 'gt', 'lte', 'lt'].includes(w.name) && (w.args ?? []).some((q) => near(settled(q), v)), () => false)))) return;
    // { suggestedOwnerId: body.ownerId }: kept under a name that says it is none.
    // One that says neither ({ recipientId: body.userId }) is asked about.
    if (OWNERS.test(field) && row.k === 'obj') {
      const under = [...row.props].filter(([, w]) => near(w, v)).map(([k]) => k);
      if (under.length && under.every((k) => NO_OWNER.test(k))) return;
      if (under.length && !under.some((k) => OWNED_BY.test(k))) doubt = `whether ${under[0]} says whose the row is could not be told`;
    }
    // The user whose password or code was just checked.
    if (OWNERS.test(field) && provedFor(e.facts, (q) => filters(dataOp(q)).some((w) => find(w, (o) => sameSent(o, v))))) return;
    // Another person named beside the caller, who is written too.
    if (OWNERS.test(field) && mine.some((k) => !/org|team|tenant|workspace|company/i.test(k) && (!OWNERS.test(k) || k !== field))) return;
    if (ROLES.test(field) && ordinary(schema) || FLOW.test(field) && (free(schema) || ordinary(schema) && !dataOp(e.v))) return;
    // How many of something whose price the server sets.
    if ([...counts].some((q) => q === v || q.src && q.src.in === v.src?.in && q.src.path.join('.') === v.src.path.join('.'))) return;
    out.push({ v, field, elsewhere, doubt });
  };
  // role = me.role === 'admin' ? input.role : 'member'
  const mayChoose = (v) => (v.k === 'any' ? { ...v, id: undefined, alts: v.alts.filter((a) => !adminAt([...a.facts]) && !ownerAt(a.facts)) } : v);
  const seen = (v, depth) => find(v, (w) => {
    if (w.k === 'any' && depth < 4) for (const a of w.alts) if (isStr(a.v) && ROLE.test(a.v.v)) for (const f of a.facts) for (const q of f.eq ?? [f.v]) if (q && f.t) find(q, (p) => { if (p.src?.in === 'body') take(p, p.src.path.at(-1), p.schema); return false; }, opaque);
    // The price in a cart kept in a cookie nobody signed.
    if (w.k === 'x' && !w.src && w.recv && MONEY.test(w.name ?? '') && find(w.recv, (q) => q.src?.in === 'cookie' && !q.verified && !q.signed, opaque)) take(w, w.name, null);
    if (w.src?.in === 'cookie' && w.src.path.length > 1 && !w.verified && MONEY.test(w.src.path.at(-1))) take(w, w.src.path.at(-1), null);
    if (!['body', 'query', 'param'].includes(w.src?.in)) return false;
    const field = w.src.path.at(-1);
    if (w.src.in !== 'body' && !(field && (/^roles?$/i.test(field) || ROLE.test(field) || MONEY.test(field) || /^(?:plan|tier)$/i.test(field)))) return false;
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
  if (whole.k === 'obj') for (const [k, v] of whole.props) if (/^(?:total|sub_?total|grand_?total|role|is_?admin)$/i.test(k)) for (const { v: w } of alts(mayChoose(settled(v)))) if (w.src?.in === 'body' && w.src.path.length && !named(w.src.path.at(-1) ?? '')) take(w, k, w.schema);
  seen(whole.k === 'obj' ? { ...whole, id: undefined, props: new Map([...whole.props].map(([k, v]) => [k, ROLES.test(k) ? mayChoose(settled(v)) : v])) } : whole, 0);
  return out;
}
const JUDGED = /quiz|exam|attempt|leaderboard|high_?score|assessment/i;
const GRANTED = /^(?:approved|accepted|verified|granted)$/i;
function decides(field, e, schema, about, v) {
  if (/review|rating|feedback/i.test(about)) return false;
  if (/^score$/i.test(field)) return JUDGED.test(about) && v.src.in === 'body';
  return dataOp(e.v)?.verb?.match(/^(?:insert|create|add)/i) && schema?.type === 'choice' && (schema.values ?? []).some((q) => isStr(q) && GRANTED.test(q.v)) && /leave|request|claim|application|approval|verification|kyc/i.test(about);
}
const SPENT = /withdraw|refund|transfer|payout|redeem|debit|spend|cash_?out|send|donat|tip/i;
// There is enough to pay it, which says nothing of what it should cost.
const CEILING = /limit|max|refundable|captured|paid|due/i;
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
const keyed = (f) => !f.is && authsIn([f]).some((a) => !!a.by && !!find(a.by, (w) => w.src?.in === 'header' && /key/i.test(w.src.path[0] ?? ''), () => false));
keepEither('staff', (f) => (f.is === 'staff' || adminAt([f]) || runsIt([f]) ? { key: f.key, fact: f } : keyed(f) ? { key: f.key, fact: f, machine: true } : null));
const isStaff = (f) => f.is === 'staff' && f.ways.some((w) => !w.machine) && f.ways.every((w) => w.machine || w.fact.is !== 'staff' || isStaff(w.fact));
function byKey(facts, sent, op) {
  if (!sent.every(({ field }) => OWNERS.test(field) || ROLES.test(field))) return null;
  if ([...facts].some(isStaff)) return 'a caller with a key gets here beside the administrators, and what such a key may do could not be told';
  const by = authsIn(facts);
  const own = op?.rows.some((v) => { const o = settled(v); return o.k === 'obj' && [...o.props].some(([k, w]) => /\w(?:_id|Id)$/.test(k) && !OWNERS.test(k) && !!find(w, isCaller)); });
  return own && by.length && facts.some(keyed) && sent.every(({ field }) => OWNERS.test(field)) && by.every((a) => !!a.by && !!find(a.by, (w) => w.src?.in === 'header' && /key/i.test(w.src.path[0] ?? ''), () => false)) ? 'the caller is a program known by its key, and whose users it may name could not be told' : null;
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
  const role = (q) => alts(settled(q)).filter((a) => a.v.k !== 'c').every(({ v }) => v.k === 'x' && !v.src && /role/i.test(v.name ?? '') && !!find(v, me ??= callerOf(facts), () => false)) && settled(q).k !== 'c' && here(q);
  const one = (f) => (f.is === 'left' ? f.ways.every((w) => !w.field && one(w.fact)) : !!f.t && !f.is && (f.eq ? f.eq.some(runs) && f.eq.some((q) => !runs(q) && role(q)) : ['includes', 'has'].includes(f.v?.name) && f.v.recv?.k === 'arr' && f.v.recv.items.length > 0 && f.v.recv.items.every(runs) && (f.v.args ?? []).some(role)));
  return ownerAt(facts, here) || [...facts].some(one);
}
const anywhere = () => true;
const ownerAt = (facts, here = anywhere) => [...facts].some((f) => f.eq && f.t && f.eq.some((q) => isStr(q) && /^owner$/i.test(q.v)) && f.eq.some((q) => /role/i.test(q.name ?? '') && !!find(q, isCaller, () => false) && here(q)));
// An administrator by a role kept in a row: of that row's team, and no other's.
const ROLE_IN = (w) => w.k === 'x' && !w.call && !w.src && /role|admin/i.test(w.name ?? '') && !!rowOf(w);
const adminOf = (f, here) => (f.ways ? f.ways.every((w) => !w.fact || !adminAt([w.fact]) || adminOf(w.fact, here)) : (f.eq ?? [f.v]).every((v) => { const role = v && find(v, ROLE_IN, () => false); return !role || here(role); }));
const adminHere = (facts, here) => [...facts].some((f) => adminAt([f]) && adminOf(f, here));
// Which team a role was looked up in, and whether that is the one written to:
// the owner of one crew has no say in another. A role of the account itself, or
// of a token, is of everything, or of the team that stands beside it.
const ACCOUNT = /^(?:(?:app|auth|tbl)_?)?(?:users?|accounts?|profiles?|customers?|admins?|employees?|staff|(?:user_?)?roles?)(?:_?(?:table|tbl|model))?$/i;
const OWN_ID = /^(?:_?id|uid|sub|e?mail|(?:user|account|member|profile|customer|role)_?id)$/i;
const sentIn = (v, out = new Set()) => { find(v, (w) => { if (['body', 'query', 'param', 'header'].includes(w.src?.in) && !w.verified && !credential(w)) out.add(`${w.src.in}:${w.src.path.join('.')}`); return false; }, () => false); return out; };
const fieldSent = (names) => (w) => names.has(`${w.src?.in}:${w.src?.path.join('.')}`);
// { fleetId, userId, role }: whatever else a role is given in is a team as well;
// and WHERE org_id = ? picks the rows of a team.
const columnsIn = (op) => [...op.rows.map(settled).filter((o) => o.k === 'obj').flatMap((o) => [...o.props]), ...columnsHeld(op)];
const teamsIn = (op, columns) => { const all = columnsIn(op); const member = all.some(([k]) => ROLES.test(k)) && all.some(([k]) => COLLEAGUE.test(k)); return all.filter(([k]) => teamOf(k) || /\w(?:_id|Id)$/.test(k) && !OWN_ID.test(k) && (member || columns?.includes(k))); };
function inPlace(e) {
  const known = new Map();
  const op = dataOp(e.v);
  const tied = (row, holder) => {
    if (!op) return true;
    const same = [...e.facts].filter((f) => f.t && f.eq);
    const read = row && dataOp(row);
    const alone = read?.columns && !read.columns.some((c) => teamOf(c) || /\w(?:_id|Id)$/.test(c) && !OWN_ID.test(c));
    // A user or a session may be in one team at a time, and the role is then of
    // that team. What user.membership holds is not the user's own.
    const account = !read || (holder ? ACCOUNT.test(holder) : alone || !read.columns && ACCOUNT.test(read.table ?? ''));
    if (account) return teamsIn(op, read?.columns).every(([, w]) => { const sent = sentIn(w); return !sent.size || !!find(w, isCaller) || same.some((f) => f.eq.some((q) => isCaller(q)) && f.eq.some((q) => find(q, fieldSent(sent)))); });
    const theirs = (v) => !!find(v, (w) => w.k === 'x' && !w.call && readFrom(w, row) && w !== row && /id$/i.test(w.name ?? '') && !OWN_ID.test(w.name), () => false);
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
    const named = columnsIn(op).filter(([k]) => /\w(?:_id|Id)$/.test(k) && !OWN_ID.test(k) && (columns.has(plain(k)) || teamOf(k) || !!read.columns?.some((c) => plain(c) === plain(k))));
    const ofIt = (v) => theirs(v) || asked.size > 0 && !!find(v, fieldSent(asked), () => false);
    return named.every(([, w]) => ofIt(w)) && uses.some(ofIt);
  };
  return (role) => alts(settled(role)).filter((a) => a.v.k !== 'c').every(({ v }) => {
    const from = rowOf(v) ? v : find(v, ROLE_IN);
    const row = from && rowOf(from);
    const by = from?.recv;
    const holder = row && by !== row && !by.call && !/^(?:\d+|data|rows?|results?)$/i.test(by.name ?? '') ? by.name ?? '' : '';
    if (!known.has(row)) known.set(row, new Map());
    const kept = known.get(row);
    if (!kept.has(holder)) kept.set(holder, tied(row, holder));
    return kept.get(holder);
  });
}
// { orgId: me.orgId, userId: body.userId }: a colleague put on a rota. An
// ownerId or authorId says that they did it.
const COLLEAGUE = /^(?:user|member|account|customer)_?id$/i;
const inTheirOrg = (row) => { const o = settled(row); return o.k === 'obj' && [...o.props].some(([k, w]) => /(?:org|organi[sz]ation|team|tenant|workspace|company)_?id$/i.test(k) && !!find(w, isCaller) && !find(w, (q) => ['body', 'query', 'param'].includes(q.src?.in) && !q.verified)); };
const WITHIN = 'the row stays in an organization of the caller\'s, and whether its members may name one another could not be told';
const ELSEWHERE = 'only an owner or an administrator gets here, and whether that is of the team that is written to could not be told';
function judge(r, report, unknown) {
  let unsure = null;
  for (const { e, op } of operations(r.trace)) {
    const pays = !op && (/^(?:create|update|confirm|capture)$/.test(e.v.name ?? '') && (PAYING.test(chain(e.v).map((l) => l.name).join('.')) || PROVIDER.test(specOf(e.v) ?? ''))
      || /^create(?:Checkout|Payment|Order|Charge|Session)\w*$/.test(e.v.name ?? '') && PROVIDER.test(specOf(e.v) ?? '')
      || (e.v.name === 'fetch' ? [e.v] : chain(e.v).filter((l) => l.name === 'fetch' && l.args).map((l) => l.v ?? l)).flatMap((w) => w.args ?? []).slice(0, 1).some((a) => !!find(a, (w) => PROVIDER.test(isStr(w) ? w.v : w.k === 'tpl' ? w.parts.filter((p) => typeof p === 'string').join(' ') : w.name ?? ''))));
    // Every field of a body its sender signed is the sender's word.
    const signed = [...e.facts].filter(signedBy).map(signedOver);
    if (signed.some((over) => !over)) continue;
    if (!(op?.write || pays) || adminAt(e.facts) && (!op || adminHere(e.facts, inPlace(e)))) continue;
    // A price list is the seller's to write.
    if (pays && /^(?:prices|products|plans)$/.test(chain(e.v).at(-2)?.name ?? '')) continue;
    const about = unpushed(`${r.path} ${op?.table ?? ''} ${pays ? words(e.v.args ?? []) : ''}`, op).replace(UNPAID, '').trim();
    const paying = pays || PAYING.test(unpushed(`${r.path} ${op.table ?? ''} ${op.call === 'rpc' ? words(op.given) : ''}`, op).replace(UNPAID, ''));
    const found = (pays ? chain(e.v).flatMap((l) => l.args ?? []) : op.rows).flatMap((v) => derivedIn(v, e, paying, about)).filter((q) => !signed.some((over) => over.has(`${q.v.src?.in}:${[...q.v.src?.path ?? []].join('.')}`)));
    if (!found.length) continue;
    if (found.every((q) => q.unread)) { unknown('the schema that checks its body could not be read'); continue; }
    if (found.every((q) => q.elsewhere)) { unknown(ELSEWHERE); continue; }
    const says = [...e.facts].find(saysSigned);
    if (says) { unknown(`whether ${says.v.name}() checks a signature over the body could not be told`); continue; }
    const asks = leaveAt(e.facts) ?? barredAt(r.trace, e.facts, r.trace.events.indexOf(e));
    if (asks) { unknown(asks); continue; }
    const machine = byKey(e.facts, found, op);
    if (machine) { unknown(machine); continue; }
    const fields = [...new Set(found.map((v) => v.field))];
    const [{ v }] = found;
    const locations = [place(e), ...(v.file && (v.line !== e.line || v.file !== e.file) ? [place(v)] : [])];
    // A certain one further on goes before it.
    if (op && fields.every((q) => COLLEAGUE.test(q)) && ((rows) => rows.length > 0 && rows.every(inTheirOrg))(op.rows.filter((q) => settled(q).k === 'obj'))) { unsure ??= [fields, locations, WITHIN]; continue; }
    if (found.every((q) => q.doubt)) { unsure ??= [fields, locations, found[0].doubt]; continue; }
    report(r, fields, locations);
    return { found: true, judged: true };
  }
  if (unsure) { report(r, ...unsure); return { found: true, judged: true }; }
  return { found: false, judged: rowsWritten(r.trace).length > 0 };
}
const words = (list) => { const out = []; for (const v of list) find(v, (w) => { if (isStr(w)) out.push(w.v); return false; }); return out.join(' '); };

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const report = (r, fields, locations, doubt = null) => {
    const kinds = [...new Set(fields.map(KIND))];
    findings.push(weigh(r.framework, finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
      message: `${r.method} ${r.path} takes ${fields.join(', ')} from the request and writes ${fields.length > 1 ? 'them' : 'it'} (${locations[0].file}:${locations[0].line}): ${kinds.join(' and ')} the client chooses. A request can set its own ${fields.join(' or ')}. Derive ${fields.length > 1 ? 'these' : 'it'} on the server: prices and totals from the product records, the owner from the session, roles from your own records, payment state from the payment provider.`,
      floor: 'security',
      detection: ['static'],
      rules: ['INP-03'],
      where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-602', 'CWE-639'],
        asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'],
        top10: ['A06:2025', 'A01:2025'],
        fix: { kind: 'guided', locations, note: 'Stop reading the value from the request. Compute it on the server: look prices up by product id and add them up, take the owner from the session, keep roles in your own table, and mark orders paid only from the payment provider\'s verified webhook. A value the client sends for these may be compared and rejected, never used.' },
      }, r.file),
    }), doubt));
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses: appUses } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler?.req) continue;
      if (middlewareOf(r, appUses).some((m) => m.name && ADMIN.test(m.name))) continue;
      const { from, to, req } = r.handler;
      const g = guardAt(tokens, from, to);
      if (g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value))) continue;
      const body = bodyIn(tokens, from, to, req);
      const locals = new Map([...body.fields].filter(([, v]) => DERIVED.test(v.field)));
      if (!locals.size && !body.direct.some((d) => DERIVED.test(d.field))) continue;
      judged++;
      const found = [];
      for (const w of writes(tokens, from, to)) for (const h of uses(tokens, w.from, w.to, req, locals)) found.push({ ...h, w });
      if (!found.length) continue;
      const fields = [...new Set(found.map((h) => h.field))];
      const first = found[0];
      const locations = [{ file, line: tokens[first.w.at].line, column: tokens[first.w.at].column }];
      if (first.local) {
        const b = locals.get(first.local);
        if (b.line !== locations[0].line) locations.push({ file, line: b.line, ...(b.column ? { column: b.column } : {}) });
      }
      report({ ...r, file }, fields, locations);
    }
  });
  const meta = { rule: 'INP-03', strength: 'MUST', cwe: ['CWE-602', 'CWE-639'], asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'], top10: ['A06:2025', 'A01:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether a price, total or owner the client sends is trusted', (r, unknown) => { const { found, judged: any } = judge(r, report, unknown); if (any) judged++; return found; }));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes trust a price, total or owner the client sends'));
  return { findings, run: { judged, notes }, incomplete: gaps };
}
