// A new password kept for whichever account the request names, with nothing
// asked that only its owner has: a code or a link that was mailed, the old
// password, a signed-in person. Whoever knows the address takes the account.

import { accesses, authAt, dataOp, filters, find, ownWrites, PEOPLE } from './app/judge.js';
import { callsIn } from './follow.js';
import { callerFor, programFor, proofAsked, bestOf } from './proofs.js';
import { flat, isName, isPunct } from './js.js';

const WHO = /^(?:e_?mail|email_?address|user_?name|login|phone(?:_?number)?|mobile|user_?id|account_?id)$/i;
const PASSWORD = /pass(?:word|phrase|wd)?(?:_?hash)?$|^pwd$|^senha$|^contrasena$/i;
const AGAIN = /confirm|repeat|again|retype|verify_?pass/i;
// What may be the proof, by its name. A name that only looks like one costs a
// finding, and one that is missed costs a false error: so it is wide.
const PROOF = /token|otp|(?:^|_)pin$|secret|signature|signed|credential|assertion|nonce|jwt|challenge|answer|question|recovery_?key|magic|(?:old|current|existing|previous|temp\w*)_?pass|ticket|hash$|^key$|uuid/i;
const CODE = /(?:^|_)code$|[a-z]Code$/;
const NO_CODE = /status|error|err|http|country|zip|postal|area|language|lang|currency/i;
const proves = (name) => PROOF.test(name) || CODE.test(name) && !NO_CODE.test(name);
const CHECKS = /verif|compare|validat(?!ion)|authenticate|introspect|decode|check_?(?:pass|otp|code|token|cred)|isValid|timingSafeEqual|recover(?:Address|PublicKey)/i;

// An account whose address nobody confirmed yet holds nothing of its owner: a sign-up made again renews it.
const FRESH = /^(?:is_?)?(?:un|not_?)?(?:(?:e?_?mail|phone|account)_?)?(?:is_?)?(?:un)?(?:pending|verified|confirmed|activated|invited)(?:_?(?:at|on))?$/i;
const fresh = (name, at) => `whether the account is confirmed yet is asked before that (${name}${at ? `, ${at}` : ''}), and if only one that is not gets the new password, nobody's account is taken`;

const sent = (v, test) => find(v, (w) => ['body', 'query', 'param', 'form'].includes(w.src?.in) && test(w.src.path.at(-1) ?? ''));

// { at, who, doubt } of the write that does it in an app that was followed, or null.
export function takenInApp(r) {
  if (!['POST', 'PUT', 'PATCH', 'ALL'].includes(r.method) || !r.trace) return null;
  for (const { e, i, op } of ownWrites(r.trace)) {
    if (!/^(?:update|set|save|findOneAndUpdate|findByIdAndUpdate|patch)/i.test(op.verb) || !PEOPLE.test(op.table ?? '')) continue;
    const kept = (op.rows.length ? op.rows : op.given ?? []).map((v) => sent(v, (n) => PASSWORD.test(n))).find(Boolean);
    const who = kept && filters(op).map((v) => sent(v, (n) => WHO.test(n))).find(Boolean);
    if (!who) continue;
    const auth = authAt(r.trace, e.facts, i);
    if (auth.ok || auth.maybe) continue;
    const field = kept.src.path.at(-1);
    const other = (v) => v && find(v, (w) => ['header', 'cookie'].includes(w.src?.in) || w.session || !!w.src && ((n) => n !== field && !AGAIN.test(n) && (proves(n) || PASSWORD.test(n)))(w.src.path.at(-1) ?? ''));
    const asked = [...e.facts].some((f) => (f.eq ?? [f.v]).some(other)) || filters(op).some(other)
      || accesses(r.trace).some((a) => a.i < i && filters(a.op).some(other)) || r.trace.events.slice(0, i).some((q) => q.type === 'call' && !dataOp(q.v) && (q.v.args ?? []).some(other));
    if (asked) continue;
    const named = r.trace.events.slice(0, i).find((q) => (q.own || q.mine) && q.type === 'call' && !dataOp(q.v) && CHECKS.test(q.v.name ?? ''));
    const state = [...e.facts].flatMap((f) => f.eq ?? [f.v]).map((v) => v && find(v, (w) => [w.name, w.src?.path?.at(-1), w.k === 'c' ? w.v : null].some((n) => typeof n === 'string' && FRESH.test(n)))).find(Boolean);
    const doubt = state ? fresh([state.name, state.src?.path?.at(-1), state.v].find((n) => typeof n === 'string' && FRESH.test(n))) : r.trace.spent || r.trace.cut ? 'the way to it is too long to follow to its end' : named ? `${named.v.name}() at ${named.file}:${named.line} may be what checks a proof, and that was not followed` : null;
    return { at: { file: e.file, line: e.line }, who: who.src.path.at(-1), doubt };
  }
  return null;
}

const WRITES = /^(?:update|updateOne|updateMany|updateFirst|save|set|findOneAndUpdate|findByIdAndUpdate|patch|merge|query|execute|run)$/;
const PEOPLE_WORD = /user|account|member|customer|profile|admin|employee|staff|people|person/i;

// The write in one body: update({ where: { id: user.id }, data: { password: ... } }).
function keeps({ ctx, range: [a, b] }) {
  const { tokens } = ctx;
  for (const c of callsIn(tokens, a, b)) {
    if (!WRITES.test(c.name)) continue;
    const given = flat(tokens, c.args[0] + 1, c.args[1] - 1);
    const sql = given.find((t) => ['str', 'tpl', 'template'].includes(t.type) && /\bupdate\s+["`]?\w*(?:user|account|member|customer|admin)\w*["`]?\s+set\b[^;]*\bpass\w*\s*=/i.test(String(t.value)));
    const column = !/^(?:query|execute|run)$/.test(c.name) && given.some((t, k) => ['name', 'str'].includes(t.type) && PASSWORD.test(t.value) && (isPunct(given[k + 1], ':') && !isName(given[k + 2], ['true', 'false', 'null', 'undefined']) || isPunct(given[k + 1], ',') || isPunct(given[k + 1], '}')));
    if (sql || column && PEOPLE_WORD.test([...c.chain.filter(Boolean), ...flat(tokens, Math.max(a, c.start - 6), c.start).filter((t) => t.type === 'name').map((t) => t.value)].join(' '))) return { ctx, c };
  }
  return null;
}

// What an if asks before the write, about whether the account is confirmed.
function asksFresh({ ctx, range: [a, b] }, until) {
  const { tokens } = ctx;
  for (let k = a; k < Math.min(b, until); k++) {
    if (!isName(tokens[k], ['if']) || !isPunct(tokens[k + 1], '(')) continue;
    for (let q = k + 2, deep = 1; q < b && deep; q++) {
      if (isPunct(tokens[q], '(')) deep++;
      else if (isPunct(tokens[q], ')')) deep--;
      else if (['name', 'str'].includes(tokens[q].type) && FRESH.test(tokens[q].value)) return fresh(tokens[q].value, `${ctx.file}:${tokens[q].line}`);
    }
  }
  return null;
}

// The same by the code as it is written, for the routes that were not followed:
// silent as soon as any word in it may be a proof.
export function takenIn(follow, { r, ctx, uses }) {
  if (!['POST', 'PUT', 'PATCH'].includes(r.method) && r.kind !== 'action' || !r.handler) return null;
  const { from, to } = r.handler;
  const reach = follow.reach(ctx, [from, to]);
  const kept = reach.bodies.map(keeps).find(Boolean);
  if (!kept) return null;
  const words = reach.bodies.flatMap(({ ctx: c, range }) => flat(c.tokens, ...range).map((t, k, all) => ({ t, called: isPunct(all[k + 1], '('), fixed: isPunct(all[k + 1], ':') && all[k + 2]?.type === 'str', of: isPunct(all[k - 1], '.') ? all[k - 2]?.value ?? '' : '' }))).filter(({ t }) => ['name', 'str'].includes(t.type));
  const who = words.find(({ t }) => t.type === 'name' && WHO.test(t.value))?.t.value;
  if (!who) return null;
  const may = words.some(({ t, called, fixed, of }) => t.type === 'name' && (proves(t.value) && !(t.value === 'code' && (called || fixed || /^(?:e|err|error|ex)$/.test(of))) && !/hash/i.test(t.value)
    || CHECKS.test(t.value) && called || /^(?:session|cookies?|headers?|authorization|currentUser|getUser|auth|caller|principal)$/i.test(t.value) || /^(?:req|request|ctx|context)$/.test(of) && t.value === 'user'));
  if (may) return null;
  const line = kept.ctx === ctx ? kept.c.at : to - 1;
  if (bestOf(callerFor(follow, { r, ctx, home: ctx, uses }, line), proofAsked(follow, ctx, from, line), programFor(follow, ctx, from, line))) return null;
  const lost = reach.lost.find((c) => c.chain.length === 1 && !/^(?:\w*(?:Error|Exception)|String|Number|Boolean|Date|parseInt)$/.test(c.name) || CHECKS.test(c.name));
  return { at: { file: kept.ctx.file, line: kept.ctx.tokens[kept.c.at].line }, who, doubt: reach.bodies.map((body) => asksFresh(body, body.ctx === kept.ctx ? kept.c.at : Infinity)).find(Boolean) ?? (lost ? `${lost.name}() is called on the way, and its code was not found` : null) };
}
