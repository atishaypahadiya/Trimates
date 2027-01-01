// What stands before a write, a sign-in or a costly call on a route that is
// not Hono or Fastify, read by following the code (lib/follow.js): who the
// caller is asked to be, what counts their tries, and what a browser on
// another site could send. Every answer is taken from what the code does; a
// name is believed only where the code behind it is not in the repository.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closing, flat, isName, isPunct, parts } from './js.js';
import { callsIn, expressionEnd } from './follow.js';
import { REFUSING, authMiddleware, jsFiles } from './routes.js';
import { projectOf } from './refs.js';
import { decode } from './isolate.js';
import { TEST as TESTS } from './app/index.js';
import { outsideRoutes } from './aside.js';
import { decides, keptAs, withoutLogs } from './decides.js';

const TEST = outsideRoutes(TESTS);

const opens = (t) => t?.type === 'punct' && ['(', '[', '{'].includes(t.value);
const closes = (t) => t?.type === 'punct' && [')', ']', '}'].includes(t.value);
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const tokensOf = ({ ctx, range: [a, b] }) => (ctx.flats ??= new Map()).get(`${a}:${b}`) ?? (() => { const all = flat(ctx.tokens, a, b); ctx.flats.set(`${a}:${b}`, all); return all; })();
const somewhere = (reach, test) => reach.bodies.some((body) => { const all = tokensOf(body); return all.some((t, k) => test(t, k, all)); });
const EQUALS = ['===', '==', '!==', '!='];
const compared = (all, k) => EQUALS.some((p) => isPunct(all[k - 1], p) || isPunct(all[k + 1], p)) || isName(all[k - 1], 'case');

// ---- Limits ----

const COUNTS = /rate_?limit|limit_?(?:rate|exceeded|reached)|throttl|slow_?down|too_?many|(?:login|sign_?in|sign_?up|auth|password|otp|attempts?|failures?|requests?)_?(?:limit|attempts?_?exceeded)/i;
const LIMITERS = /rate-?limit|express-slow-down|express-brute|bottleneck|@arcjet\//i;
const SPENDS = /^(?:consume|limit|take|hit|check|allow|allowed|isAllowed|attempt|acquire|tryAcquire|increment|use)$/;
// status === 429 looks at somebody else's answer, and turns nobody away.
const answers429 = (t, k, all) => t.type === 'num' && t.value === '429' && !compared(all, k) && !all.slice(Math.max(0, k - 25), k).some((q, n, some) => q.type === 'num' && q.value === '429' && compared(some, n));

const TALLY = /limit|count|attempt|tries|exceed|throttl|quota|hits|bucket|remaining|allowed|blocked|locked|too_?many|recent/i;
// The number alone counts nothing: it has to be answered, and not only for what the request itself says.
function turnsAway(t, k, all) {
  if (!answers429(t, k, all)) return false;
  if (isPunct(all[k - 1], '=') && all[k - 2]?.type === 'name' && isName(all[k - 3], ['const', 'let', 'var'])) { const name = all[k - 2].value; return all.some((x, j) => j > k && isName(x, name) && !dot(all[j - 1])); }
  let depth = 0;
  for (let i = k - 1; i > 0; i--) {
    if (closes(all[i])) {
      // if (...) return res.status(429), with no block.
      if (!depth && isPunct(all[i], ')')) { let o = i; let d = 0; for (; o >= 0; o--) { if (closes(all[o])) d++; else if (opens(all[o]) && --d === 0) break; } if (isName(all[o - 1], 'if') && !all.slice(i, k).some((x) => isPunct(x, ';'))) return countsIn(all.slice(o + 1, i)); }
      depth++;
    } else if (opens(all[i])) {
      if (depth) { depth--; continue; }
      if (!isPunct(all[i], '{') || !isPunct(all[i - 1], ')')) continue;
      let o = i - 1; let d = 0;
      for (; o >= 0; o--) { if (closes(all[o])) d++; else if (opens(all[o]) && --d === 0) break; }
      if (isName(all[o - 1], 'if')) return countsIn(all.slice(o + 1, i - 1));
    }
  }
  return true;
}
// Whether a condition may be about a count: not where all it names is what was sent.
const countsIn = (cond) => cond.some((t) => ['<', '>', '<=', '>='].some((p) => isPunct(t, p)) || t.type === 'name' && TALLY.test(t.value)) || cond.some((t, k) => isPunct(t, '(') && cond[k - 1]?.type === 'name') || !cond.some((t, k) => isName(t, ['query', 'body', 'params']) && dot(cond[k - 1]));

// Whether code that a route runs counts requests and turns some away.
export const limits = (reach) => somewhere(reach, turnsAway)
  || reach.packages.some((c) => LIMITERS.test(c.spec))
  || reach.bodies.some(({ ctx, range }) => callsIn(ctx.tokens, ...range).some((c) => COUNTS.test(c.name) && !/^(?:is|has)\w*Error$|Error$/.test(c.name) || c.chain.length > 1 && SPENDS.test(c.name) && c.chain.slice(0, -1).some((n) => /limit|throttle/i.test(n ?? ''))));

// Where a piece of code counts and turns away: the 429 it answers, or the call that asks a limiter.
function countsAt(reach) {
  for (const body of reach.bodies) { const all = tokensOf(body); const k = all.findIndex((t, i) => turnsAway(t, i, all)); if (k >= 0) return { at: { file: body.ctx.file, line: all[k].line }, answers: true }; }
  const p = reach.packages.find((c) => LIMITERS.test(c.spec));
  if (p) return { at: { file: p.ctx.file, line: p.ctx.tokens[p.at]?.line }, name: p.name };
  for (const { ctx, range } of reach.bodies) { const c = callsIn(ctx.tokens, ...range).find((q) => limits({ bodies: [], packages: [{ spec: '', ...q }] }) || COUNTS.test(q.name) && !/Error$/.test(q.name) || q.chain.length > 1 && SPENDS.test(q.name) && q.chain.slice(0, -1).some((n) => /limit|throttle/i.test(n ?? ''))); if (c) return { at: { file: ctx.file, line: ctx.tokens[c.at].line }, name: c.chain.filter(Boolean).join('.') }; }
  return null;
}
// What counts tries on the way to a route, by the name and the line it is put
// there with, and where it answers 429: { name, at, answers }, or null.
export function limitSeen(follow, { r, ctx, home, uses }) {
  let got = null;
  const look = (on, range) => {
    if (got) return;
    const layer = follow.layer(on, range);
    if (!limits(layer)) return;
    const found = countsAt(layer);
    const [a, b] = range;
    const names = [];
    for (let k = a; k <= b && on.tokens[k].type === 'name'; k += 2) { names.push(on.tokens[k].value); if (!dot(on.tokens[k + 1])) break; }
    got = { name: names.join('.') || found?.name || 'a limiter', at: { file: on.file, line: on.tokens[a].line }, answers: found?.answers ? found.at : null };
  };
  if (!r.kind) {
    for (const range of layerRangesOn(home, r)) look(home, range);
    for (const range of layerRangesBefore(home, r, uses)) look(home, range);
    follow.outside(home.file, (layer, on, range) => { look(on, range); return false; });
  }
  if (got) return got;
  const own = follow.reach(ctx, [r.handler.from, r.handler.to]);
  const found = limits(own) ? countsAt(own) : null;
  return found && { name: found.name ?? 'a count', at: found.at, answers: null, inside: true };
}

const TRIES = /^(?:compare(?:Sync)?|sign_?in\w*|sign_?up\w*|log_?in\w*|authenticate\w*|register\w*|create\w*(?:User|Account)\w*|verify(?:\w*(?:Password|Otp|Totp|Code|Token|Credentials?|Hash))?|(?:check|validate)\w*(?:Password|Credentials?|Otp|Code)|send\w*|hash(?:Sync)?)$/i;
// Whether what a route counts comes before what a script would repeat, up to
// token at or up to the first try of a password or a code: true, false where
// it comes after, or null where neither was found.
export function limitedFirst(follow, ctx, [a, b], at = null, depth = 0) {
  const { tokens } = ctx;
  const calls = new Map(callsIn(tokens, a, at ?? b).map((c) => [c.at, c]));
  const inside = tokens.slice(a, b + 1);
  for (let i = a; i <= (at === null ? b : at - 1); i++) {
    if (turnsAway(tokens[i], i - a, inside)) return true;
    const c = calls.get(i);
    if (!c) continue;
    const def = follow.target(ctx, c);
    const tries = at === null && TRIES.test(c.name);
    if (!def || def.ext) {
      if (limits({ bodies: [], packages: def?.ext ? [{ ...c, spec: def.ext }] : [] }) || COUNTS.test(c.name) && !/Error$/.test(c.name) || c.chain.length > 1 && SPENDS.test(c.name) && c.chain.slice(0, -1).some((n) => /limit|throttle/i.test(n ?? ''))) return true;
      if (tries) return false;
      continue;
    }
    if (!def.range) continue;
    const counts = limits(follow.reach(def.ctx, def.range, def.within ?? null));
    if (counts && tries && depth < 4) return limitedFirst(follow, def.ctx, def.range, null, depth + 1) ?? true;
    if (counts) return true;
    if (tries) return false;
  }
  return null;
}

// ---- Who is asking ----

const SESSION_PACKAGE = /^(?:next-auth|@auth\/|@clerk\/|@supabase\/(?:ssr|auth-helpers)|better-auth|iron-session|lucia|express-session|cookie-session|@workos-inc\/authkit|@kinde-oss\/|@auth0\/nextjs|@stackframe\/|cookies-next|supertokens)/;
const ASKS_SESSION = /^(?:auth|(?:get|read|fetch|load|require|current|validate|verify|resolve|ensure|assert|check)_?(?:current|server|request|optional)?_?(?:session|user|auth|caller|viewer)\w*|sessionOf|currentUser|authenticate\w*|isAuthenticated)$/i;
const JAR = /^cookies$/;
const PREFERENCE = /^(?:[\w-]+[-_.])?(?:locale|lang|language|i18n(?:ext)?|theme|colou?r[-_]?(?:mode|scheme)|dark[-_]?mode|currency|country|region|time[-_]?zone|tz|consent|sidebar(?:[-_:]\w+)*|layout|banner|csrf(?:[-_]?token)?|xsrf(?:[-_]?token)?)(?:[-_]?cookie(?:[-_]?name)?)?$/i;

// Whether tokens a..b take a cookie that the browser sent. Writing one, as a
// sign-in does, reads nothing.
function takesCookie(all) {
  const jars = new Set();
  for (let k = 0; k < all.length; k++) if (isName(all[k], 'cookies') && isPunct(all[k + 1], '(')) {
    let q = k - 1;
    while (isName(all[q], 'await') || isPunct(all[q], '(')) q--;
    if (isPunct(all[q], '=') && all[q - 1]?.type === 'name') jars.add(all[q - 1].value);
  }
  // req.cookies.locale, cookies().get('theme'): kept for a visitor nobody knows.
  const preference = (k) => { const n = isPunct(all[k + 1], '[') ? all[k + 2] : !dot(all[k + 1]) ? null : isName(all[k + 2], ['get', 'getAll', 'has']) ? all[k + 4] : all[k + 2]; return !!n && (n.type === 'str' || n.type === 'name') && PREFERENCE.test(n.value); };
  return all.some((t, k) => {
    if (t.type === 'str') return /^cookie$/i.test(t.value) && (isPunct(all[k - 1], '(') || isPunct(all[k - 1], '['));
    if (t.type !== 'name') return false;
    if (dot(all[k - 1]) && /^(?:cookies|signedCookies)$/.test(t.value)) return !(dot(all[k + 1]) && isName(all[k + 2], ['set', 'delete'])) && !preference(k);
    if (dot(all[k - 1]) && t.value === 'session' && isName(all[k - 2], ['req', 'request'])) return !isPunct(all[k + 1], '=') && !isPunct(all[k + 3], '=');
    if (dot(all[k - 1]) && t.value === 'cookie' && isName(all[k - 2], 'headers')) return true;
    if (JAR.test(t.value) && isPunct(all[k + 1], '(')) { let q = k + 3; while (isPunct(all[q], ')')) q++; return dot(all[q]) && isName(all[q + 1], ['get', 'getAll', 'has']) && !preference(q - 1); }
    if (jars.has(t.value) && !isPunct(all[k + 1], '=')) return dot(all[k + 1]) ? isName(all[k + 2], ['get', 'getAll', 'has']) && !preference(k) : isPunct(all[k + 1], ',') || isPunct(all[k + 1], ')') || isPunct(all[k + 1], '}');
    return false;
  });
}

// Whether code hands the browser a cookie that is more than a preference, as a sign-in does.
export function opensSession(reach) {
  if (reach.packages.some((c) => SESSION_PACKAGE.test(c.spec) && /^sign_?in/i.test(c.name))) return true;
  return reach.bodies.some((b) => {
    const all = tokensOf(b);
    const jars = new Set(['cookies', 'cookieStore']);
    all.forEach((t, k) => { if (isName(t, 'cookies') && isPunct(all[k + 1], '(')) { let q = k - 1; while (isName(all[q], 'await') || isPunct(all[q], '(')) q--; if (isPunct(all[q], '=') && all[q - 1]?.type === 'name') jars.add(all[q - 1].value); } });
    const kept = (open) => { const n = all.slice(open + 1, open + 4).find((t) => t.type === 'str'); return !n || !PREFERENCE.test(n.value); };
    return all.some((t, k) => {
      if (t.type === 'str') return /^set-cookie$/i.test(t.value);
      if (t.type !== 'name') return false;
      if (/^set_?(?:signed_?)?cookie$/i.test(t.value) && isPunct(all[k + 1], '(')) return !all.slice(k + 2, k + 9).some((x) => x.type === 'str' && PREFERENCE.test(x.value));
      if (t.value === 'cookie' && dot(all[k - 1]) && isPunct(all[k + 1], '(')) return kept(k + 1);
      if (t.value === 'session' && dot(all[k - 1]) && isName(all[k - 2], ['req', 'request'])) return isPunct(all[k + 1], '=') || dot(all[k + 1]) && isPunct(all[k + 3], '=');
      if (t.value !== 'set' || !dot(all[k - 1]) || !isPunct(all[k + 1], '(')) return false;
      let q = k - 2; while (isPunct(all[q], ')') || isPunct(all[q], '(')) q--;
      return all[q]?.type === 'name' && jars.has(all[q].value) && kept(k + 1);
    });
  });
}

// Whether code that a route runs knows its caller by what a browser sends by
// itself: 'yes', 'no', or 'maybe' where a call that could not be followed may.
export function byCookie(reach) {
  if (reach.bodies.some((b) => takesCookie(tokensOf(b))) || reach.packages.some((c) => SESSION_PACKAGE.test(c.spec) && !/^(?:signIn|signOut|createServerClient)$/.test(c.name))) return 'yes';
  const asks = (c) => ASKS_SESSION.test(c.name);
  const unread = reach.bodies.some(({ ctx, range }) => callsIn(ctx.tokens, ...range).some((c) => asks(c) && c.chain.length > 1 && c.chain.slice(0, -1).some((n) => n === null || /auth|session|clerk|supabase|payload|passport/i.test(n))));
  // A call that is handed the whole request may read its cookie: its code has to be here to say that it does not.
  const handed = [...reach.lost, ...reach.packages, ...reach.bodies.flatMap(({ ctx, range }) => callsIn(ctx.tokens, ...range).filter((c) => c.chain.length > 1 && !(c.chain[0] === 'console')).map((c) => ({ ...c, ctx })))].some((c) => c.args && c.name !== 'next' && parts(c.ctx.tokens, ...c.args).some(([x, y]) => x === y && isName(c.ctx.tokens[x], ['req', 'request'])));
  return reach.cut || unread || handed || reach.lost.some(asks) || reach.packages.some(asks) ? 'maybe' : 'no';
}

// Whether code asks who is calling at all, whatever it does with the answer:
// true, false, or null where some of it was not read.
export function asksAnyone(reach) {
  if (byCookie(reach) === 'yes') return true;
  const names = reach.bodies.flatMap(({ ctx, range }) => callsIn(ctx.tokens, ...range).map((c) => c.name));
  if ([...names, ...reach.packages.map((c) => c.name)].some((n) => ASKS_SESSION.test(n) || REFUSING.test(n)) || somewhere(reach, (t) => isName(t, 'authorization') || t.type === 'str' && /^(?:authorization|x-[\w-]*(?:key|token|secret|auth)[\w-]*)$/i.test(t.value))) return true;
  return reach.cut ? null : false;
}

// ---- What comes before a place in a handler ----

const LEAVES = ['return', 'throw'];
const LEAVING = ['redirect', 'notFound', 'unauthorized', 'forbidden', 'permanentRedirect'];
// Where the statement or block a..b leaves whatever happens in it, or -1.
function leaving(tokens, a, b) {
  const block = isPunct(tokens[a], '{');
  let depth = 0;
  for (let i = block ? a + 1 : a; i <= (block ? b - 1 : b); i++) {
    if (opens(tokens[i])) depth++; else if (closes(tokens[i])) depth--;
    else if (depth === 0 && isName(tokens[i], 'if') && isPunct(tokens[i + 1], '(')) { const c = closing(tokens, i + 1); if (c < 0) return -1; i = isPunct(tokens[c + 1], '{') ? closing(tokens, c + 1) : bodyEnd(tokens, c + 1); } else if (depth === 0 && (isName(tokens[i], LEAVES) || isName(tokens[i], LEAVING) && isPunct(tokens[i + 1], '('))) return i;
  }
  return -1;
}

export function bodyEnd(tokens, i) {
  if (isPunct(tokens[i], '{')) return closing(tokens, i);
  if (isName(tokens[i], 'return') && (isPunct(tokens[i + 1], ';') || isPunct(tokens[i + 1], '}') || tokens[i + 1]?.line > tokens[i].line)) return i;
  return expressionEnd(tokens, isName(tokens[i], LEAVES) ? i + 1 : i);
}

// The catch of the try block that closes at c lets nothing go on.
function catchStops(tokens, c) {
  let j = c + 1;
  if (!isName(tokens[j], 'catch')) return isName(tokens[j], 'finally');
  j++;
  if (isPunct(tokens[j], '(')) j = closing(tokens, j) + 1;
  const end = closing(tokens, j);
  let depth = 0;
  for (let k = j + 1; k < end; k++) {
    if (opens(tokens[k])) depth++; else if (closes(tokens[k])) depth--;
    else if (depth === 0 && (isName(tokens[k], LEAVES) || isName(tokens[k], LEAVING)) && (k === j + 1 || isPunct(tokens[k - 1], ';') || isPunct(tokens[k - 1], '}') || tokens[k].line > tokens[k - 1].line)) return true;
  }
  return false;
}

// What every way to token w goes through: the ifs that may leave, and the
// calls. A statement in a block that w is not in counts only where the block
// is a try that ends the route when it fails.
// The conditions that have to hold for the code to come to token w: the ifs
// whose own body it stands in, and the a ? w : b it is the first answer of.
export function holding(ctx, from, w) {
  const { tokens } = ctx;
  const out = [];
  for (let i = from; i < w; i++) {
    if (isName(tokens[i], 'if') && isPunct(tokens[i + 1], '(')) {
      const ce = closing(tokens, i + 1);
      if (ce > 0 && ce < w && bodyEnd(tokens, ce + 1) >= w) out.push({ at: i, cond: [i + 2, ce - 1] });
    } else if (isPunct(tokens[i], '?')) {
      let e = i + 1;
      while (e > 0 && e < tokens.length && !isPunct(tokens[e], ':')) {
        if (closes(tokens[e]) || isPunct(tokens[e], '?') || isPunct(tokens[e], ';')) { e = -1; break; }
        e = (opens(tokens[e]) ? closing(tokens, e) : e) + 1;
      }
      if (e < w) continue;
      let a = i - 1;
      for (let depth = 0; a >= from; a--) {
        if (closes(tokens[a])) depth++;
        else if (opens(tokens[a]) && --depth < 0) break;
        else if (!depth && (['=', ',', ';', '=>', ':', '}'].some((p) => isPunct(tokens[a], p)) || isName(tokens[a], 'return'))) break;
      }
      out.push({ at: i, cond: [a + 1, i - 1] });
    }
  }
  return out;
}

// The last token of a whole statement, with the else that belongs to it.
function statementEnd(tokens, i) {
  let e = bodyEnd(tokens, i);
  if (isName(tokens[i], ['if', 'for', 'while']) && isPunct(tokens[i + 1], '(')) { const c = closing(tokens, i + 1); if (c > 0) e = statementEnd(tokens, c + 1); }
  const n = isPunct(tokens[e + 1], ';') ? e + 2 : e + 1;
  return isName(tokens[i], 'if') && isName(tokens[n], 'else') ? statementEnd(tokens, n + 1) : e;
}

// a && check(), x ? check() : null, run(() => check()): it may never be asked.
function mayNotRun(tokens, from, i) {
  for (let k = i - 1; k >= from; k--) {
    const t = tokens[k];
    if (closes(t)) { let d = 0; for (; k >= from; k--) { if (closes(tokens[k])) d++; else if (opens(tokens[k]) && !--d) break; } if (tokens[k - 1]?.type === 'name' && isPunct(tokens[k], '{')) return false; continue; }
    if (isPunct(t, ';') || isName(t, ['const', 'let', 'var', 'return', 'throw', 'if', 'else', 'while', 'for'])) return false;
    if (isPunct(t, '{') && !['(', ',', ':', '=', '['].some((p) => isPunct(tokens[k - 1], p))) return false;
    if (['&&', '||', '??', '?', '=>'].some((p) => isPunct(t, p))) return true;
    if (tokens[k + 1].line > t.line && t.type !== 'punct' && tokens[k + 1].type !== 'punct') return false;
  }
  return false;
}

export function before(ctx, from, w) {
  const { tokens } = ctx;
  const open = [];
  const ifs = [];
  const calls = [];
  const all = new Map(callsIn(tokens, from, w - 1).map((c) => [c.at, c]));
  // What is asked for in a try may throw before the refusal, and a catch that goes on lets it by.
  // if (a) if (!user) return: what stands in a body without brackets runs only at times too.
  const bare = [];
  const loose = (a) => { const e = isPunct(tokens[a], '{') ? -1 : statementEnd(tokens, a); if (e >= a && e < w) bare.push(e); };
  const certain = (i) => open.every((o) => o.close >= w || o.group || o.tried && o.stops) && !bare.some((e) => i <= e);
  for (let i = from; i < w; i++) {
    const t = tokens[i];
    if (opens(t)) { const close = closing(tokens, i); const tried = isPunct(t, '{') && isName(tokens[i - 1], 'try'); open.push({ close, group: !isPunct(t, '{'), tried, stops: tried && catchStops(tokens, close) }); continue; }
    if (closes(t)) { open.pop(); continue; }
    if (isName(t, 'if') && isPunct(tokens[i + 1], '(')) {
      const ce = closing(tokens, i + 1);
      const end = ce > 0 ? bodyEnd(tokens, ce + 1) : -1;
      const out = end > 0 && end < w ? leaving(tokens, ce + 1, end) : -1;
      if (out >= 0 && certain(i)) ifs.push({ at: i, cond: [i + 2, ce - 1], leave: [out, end] });
      if (ce > 0) loose(ce + 1);
    } else if (isName(t, 'else')) loose(i + 1);
    else if (isName(t, ['for', 'while']) && isPunct(tokens[i + 1], '(') && closing(tokens, i + 1) > 0) loose(closing(tokens, i + 1) + 1);
    else if (all.has(i) && certain(i) && !mayNotRun(tokens, from, all.get(i).start)) calls.push(all.get(i));
  }
  return { ifs, calls };
}

// const [kind, outcome] = ...: the last name of a list that is taken apart.
function inList(tokens, from, k) {
  let q = k;
  while (q > from && !isPunct(tokens[q], '[')) { if (opens(tokens[q]) || closes(tokens[q])) return false; q--; }
  return isName(tokens[q - 1], ['const', 'let', 'var']);
}
// The code whose value a name holds at token i: const x = ..., x = ...,
// const { x } = ..., const { user: x } = ....
export function boundTo(ctx, from, i, name) {
  const { tokens } = ctx;
  for (let k = i - 1; k >= from; k--) {
    if (!isName(tokens[k], name) || dot(tokens[k - 1])) continue;
    let eq = -1;
    if (isPunct(tokens[k + 1], '=')) eq = k + 1;
    else if (isPunct(tokens[k + 1], ':') && isName(tokens[k - 1], ['const', 'let', 'var'])) { let q = k + 2; while (q < i && !isPunct(tokens[q], '=') && !isPunct(tokens[q], ';')) q++; if (isPunct(tokens[q], '=')) eq = q; } else if (isPunct(tokens[k + 1], ',') || isPunct(tokens[k + 1], '}') || isPunct(tokens[k + 1], ']') && inList(tokens, from, k)) {
      let d = 0;
      let q = k;
      for (; q < i; q++) { if (opens(tokens[q])) d++; else if (closes(tokens[q]) && --d < 0) break; }
      while (isPunct(tokens[q + 1], '}') || isPunct(tokens[q + 1], ']')) q++;
      if (isPunct(tokens[q + 1], '=')) eq = q + 1;
    }
    if (eq > 0 && eq < i) return [eq + 1, expressionEnd(tokens, eq + 1)];
  }
  return null;
}

const namesIn = (tokens, a, b) => { const out = []; for (let i = a; i <= b; i++) if (tokens[i].type === 'name' && !dot(tokens[i - 1]) && !(isPunct(tokens[i + 1], ':') && !isPunct(tokens[i - 1], '?'))) out.push(tokens[i].value); return out; };

// Whether the code of a..b gives who is calling, and by what it is known.
function givesCaller(follow, ctx, [a, b]) {
  return byCookie(follow.reach(ctx, [a, b])) === 'yes' || callsIn(ctx.tokens, a, b).some((c) => { const def = follow.target(ctx, c); return (!def || def.ext) && ASKS_SESSION.test(c.name); });
}

// Whether nobody gets to token w of a handler without being known.
export function callerKnown(follow, ctx, from, w) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    const refused = tokens.slice(cond[0], cond[1] + 1).some((t) => ['!', '==', '===', '!='].some((p) => isPunct(t, p)) || isName(t, 'instanceof'));
    for (const name of new Set(namesIn(tokens, ...cond))) {
      if (!refused && !namesIn(tokens, ...leave).includes(name)) continue;
      const init = boundTo(ctx, from, at, name);
      if (init && givesCaller(follow, ctx, init)) return true;
    }
  }
  return calls.some((c) => {
    if (REFUSING.test(c.name)) return true;
    const def = follow.target(ctx, c);
    if (!def?.range) return false;
    const reach = follow.reach(def.ctx, def.range, def.within ?? null);
    // One that answers with what is wrong refuses nobody by itself.
    return byCookie(reach) === 'yes' && somewhere(reach, (t, k, all) => isName(t, 'throw') || isName(t, LEAVING) && isPunct(all[k + 1], '('));
  });
}

const RULES = /admin|staff|super_?user|moderator/i;
const ALLOWS = /^(?:can|may|cannot|authorize|(?:has|check|require|assert|ensure|verify|guard|is)_?\w*(?:Permission|Access|Role|Admin|Owner|Manager|Allowed|Staff|Rbac|Scope)\w*|canCan\w*)$/i;
// Who gets to token w: 'admin', 'some' where a permission is asked for whose
// holders the code does not say, or null.
export function restrictedTo(follow, ctx, from, w) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  let some = null;
  const rank = (a, b) => {
    const all = flat(tokens, a, b);
    if (all.some((t, k) => (t.type === 'name' || t.type === 'str') && RULES.test(t.value) && !(t.type === 'str' && t.value.length > 30) && !dot(all[k + 1]))) return 'admin';
    return callsIn(tokens, a, b).some((c) => ALLOWS.test(c.name)) ? 'some' : null;
  };
  for (const { at, cond, leave } of ifs) {
    let got = rank(...cond);
    if (!got) for (const name of new Set(namesIn(tokens, ...cond))) { const init = namesIn(tokens, ...leave).includes(name) || tokens.slice(cond[0], cond[1]).some((t) => isPunct(t, '!')) ? boundTo(ctx, from, at, name) : null; if (init && callsIn(tokens, ...init).some((c) => ALLOWS.test(c.name))) got = rank(...init); if (got) break; }
    if (got === 'admin') return got;
    some ??= got;
  }
  for (const c of calls) {
    if (!/^(?:require|ensure|assert|must|only|check|verify)/i.test(c.name) || !ALLOWS.test(c.name)) continue;
    if (RULES.test(c.name) || c.args && flat(tokens, ...c.args).some((t) => t.type === 'str' && RULES.test(t.value))) return 'admin';
    some ??= 'some';
  }
  return some;
}

const SIGNATURE = /^(?:verify|validate|check|assert|require|ensure)_?\w*(?:Signature|Webhook|Qstash|Hmac|CronSecret|CronAuth|Cron)\w*$|^constructEvent(?:Async)?$|^timingSafeEqual$|^safe_?equal$|^safe_?compare$/i;
// verifySignature(req); on its own, where the code of it is here and neither
// throws nor asks a package that does: its answer is lost.
// So it is where the answer is kept under a name that decides nothing.
const thrownAway = (tokens, c) => {
  let p = c.start - 1;
  while (isName(tokens[p], ['await', 'void'])) p--;
  if (!tokens[p] || [';', '{', '}'].some((q) => isPunct(tokens[p], q))) return true;
  if (!isPunct(tokens[p], '=') || !keptAs(tokens, c.at).length) return false;
  let end = c.at;
  for (let d = 0; end < tokens.length; end++) { if (opens(tokens[end])) d++; else if (closes(tokens[end]) && --d < 0) break; }
  const all = withoutLogs(tokens.slice(p - 1, end));
  const [name] = keptAs(tokens, c.at);
  return !all.some((t, k) => k > 0 && isName(t, name) && !dot(all[k - 1]) && decides(all, k));
};
function onlyTells(follow, ctx, c) {
  const def = follow.target(ctx, c);
  if (!def?.range) return false;
  const reach = follow.reach(def.ctx, def.range, def.within ?? null);
  return !reach.cut && !reach.lost.length && !somewhere(reach, (t) => isName(t, 'throw')) && !reach.packages.some((p) => /verify|constructEvent|unseal|assert/i.test(p.name)) && !reach.bodies.some((b) => callsIn(b.ctx.tokens, ...b.range).some((x) => /^(?:constructEvent(?:Async)?|verify|jwtVerify)$/.test(x.name)));
}
// Whether token w is behind a proof that only a program of the project's own
// or a provider has: a signature, or a header held to a secret kept here.
export function provedByProgram(follow, ctx, from, w, deep = 2) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  if (calls.some((c) => SIGNATURE.test(c.name) && !/^(?:timingSafeEqual|safe)/i.test(c.name) && !(thrownAway(tokens, c) && onlyTells(follow, ctx, c)))) return true;
  if (deep > 0 && calls.some((c) => { const def = follow.target(ctx, c); return !!def?.range && !def.cls && provesOrThrows(follow, def, deep - 1); })) return true;
  return ifs.some(({ at, cond, leave }) => {
    // In a function that is called, a return leaves only that function.
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) return false;
    const all = tokens.slice(cond[0], cond[1] + 1);
    if (callsIn(tokens, ...cond).some((c) => SIGNATURE.test(c.name))) return true;
    const held = (range) => { const said = flat(tokens, ...range); return { secret: said.some((t, k) => t.type === 'name' && /SECRET|TOKEN|KEY/.test(t.value) && (dot(said[k - 1]) || /^[A-Z_]+$/.test(t.value))), header: said.some((t, k) => isName(t, ['headers', 'header', 'authorization']) || isName(t, 'get') && said[k + 2]?.type === 'str' && /authorization|secret|token|key|signature/i.test(said[k + 2].value)) }; };
    if (!all.some((t) => EQUALS.some((p) => isPunct(t, p)))) return false;
    const got = [held(cond), ...namesIn(tokens, ...cond).map((n) => boundTo(ctx, from, at, n)).filter(Boolean).map(held)];
    return got.some((g) => g.secret) && got.some((g) => g.header);
  });
}

// A function that throws unless a secret or a signature it is handed is right.
function provesOrThrows(follow, def, deep) {
  const { ctx, range: [a, b] } = def;
  const { tokens } = ctx;
  if (!tokens.slice(a, b + 1).some((t) => isName(t, 'throw'))) return false;
  const reach = follow.reach(ctx, [a, b], def.within ?? null);
  if (byCookie(reach) === 'yes') return false;
  // Signed with the app's own key and compared, as the link in a mail is.
  if (reach.packages.some((c) => c.name === 'createHmac') && reach.packages.some((c) => c.name === 'timingSafeEqual')) return true;
  const start = isPunct(tokens[a], '{') ? a + 1 : tokens.findIndex((t, k) => k > a && k < b && isPunct(t, '{') && (isPunct(tokens[k - 1], ')') || isPunct(tokens[k - 1], '=>'))) + 1;
  return start > 0 && provedByProgram(follow, { ...ctx, tokens, throwing: true }, start, b, deep);
}

const ASKS_OF = /^(?:assert|require|ensure|check|verify|authorize|validate|can|may|has|is|guard|enforce|load|get|find|resolve|auth)/i;
// Whether something asked before token w, or in the same handler, settles that
// the caller may have the record an id names: 'yes' where the code that
// answers was read, 'maybe' where it was not, or null.
export function settledFor(follow, ctx, from, w, isId) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  let maybe = null;
  const about = (c) => {
    if (!c.args || !ASKS_OF.test(c.name)) return null;
    const given = parts(tokens, ...c.args);
    const holds = ([a, b], test) => flat(tokens, a, b).some((t, k, all) => test(t, k, all));
    const direct = (range) => holds(range, isId);
    const fetched = ([a, b]) => namesIn(tokens, a, b).some((n) => { const init = boundTo(ctx, from, c.at, n); return !!init && holds(init, isId); });
    const id = given.find((g) => direct(g) || fetched(g));
    if (!id) return null;
    // Who is asked for: the caller, or a secret sent with the id.
    const who = given.some((g) => g !== id && namesIn(tokens, ...g).some((n) => /^(?:user|session|caller|viewer|me|account|actor|auth\w*|ctx|context|currentUser)$/i.test(n)) || g !== id && holds(g, (t) => (t.type === 'name' || t.type === 'str') && /token|secret|key/i.test(t.value)));
    const def = follow.target(ctx, c);
    if (!def?.range) return who && !/^(?:get|find|load)/i.test(c.name) ? 'maybe' : null;
    const reach = follow.reach(def.ctx, def.range, def.within ?? null);
    const knows = who || byCookie(reach) === 'yes';
    return knows && somewhere(reach, (t, k, all) => EQUALS.some((p) => isPunct(t, p)) || isName(t, 'throw') || t.type === 'name' && ALLOWS.test(t.value) && isPunct(all[k + 1], '(')) ? 'yes' : null;
  };
  const note = (got) => { if (got === 'maybe') maybe = got; return got === 'yes'; };
  for (const c of calls) if (/^(?:assert|require|ensure|enforce|authorize|guard|must)/i.test(c.name) && note(about(c))) return 'yes';
  for (const { at, cond } of ifs) {
    if (callsIn(tokens, ...cond).some((c) => note(about(c)))) return 'yes';
    for (const n of new Set(namesIn(tokens, ...cond))) { const init = boundTo(ctx, from, at, n); if (init && callsIn(tokens, ...init).some((c) => note(about(c)))) return 'yes'; }
  }
  return maybe;
}

// ---- What another site can send ----

const REFUSES = (t, k, all) => t.type === 'num' && /^40[013]$/.test(t.value) || isName(t, 'throw') || isName(t, 'false') || isName(t, 'next') && isPunct(all[k + 1], '(') && all[k + 2] && !isPunct(all[k + 2], ')');
const FORGERY = /csrf|xsrf|csurf|lusca|same_?origin|check_?origin|verify_?origin|assert_?origin|origin_?check|fetch_?site|sec_?fetch/i;
// Whether code that a route runs refuses what another site sent.
export function turnsOthersAway(reach) {
  if ([...reach.packages, ...reach.lost].some((c) => FORGERY.test(c.name) || FORGERY.test(c.spec ?? ''))) return true;
  return reach.bodies.some((body) => {
    const all = withoutLogs(tokensOf(body));
    const asks = all.some((t, k) => (t.type === 'str' && /^(?:origin|sec-fetch-site|x-csrf-token|x-xsrf-token)$/i.test(t.value) || isName(t, 'origin') && isName(all[k - 2], 'headers') && dot(all[k - 1])) && decides(all, k) || t.type === 'name' && FORGERY.test(t.value) && isPunct(all[k + 1], '('));
    return asks && all.some(REFUSES);
  });
}

const LAX_PACKAGE = /['"](?:next-auth(?:\/[\w/-]+)?|@auth\/[\w-]+|@clerk\/nextjs(?:\/[\w/-]+)?|@supabase\/ssr|better-auth(?:\/[\w/-]+)?|iron-session|lucia|@workos-inc\/authkit-nextjs)['"]/;
const OTHER_COOKIE = /theme|locale|lang(?:uage)?$|consent|sidebar|state|csrf|xsrf|nonce|verifier|pkce|redirect|return|flash|pref|currency|cart|seen|banner|anon|visitor|device|utm|refer/i;
const NAMED_SESSION = /sess|token|auth|jwt|sid$|user|login/i;
const filesOf = (follow, project) => (follow.byProject ??= Map.groupBy(jsFiles(follow.root), (f) => projectOf(follow.root, f) ?? '.')).get(project) ?? [];
export const textsOf = (follow, project) => { follow.texts ??= new Map(); if (!follow.texts.has(project)) follow.texts.set(project, filesOf(follow, project).flatMap((file) => { try { return [{ file, text: decode(readFileSync(join(follow.root, file))) }]; } catch { return []; } })); return follow.texts.get(project); };

// The SameSite a project's session cookie is set with, as far as its code
// says: 'none' (or left out, which some browsers take as none), 'lax',
// 'strict', 'library' where a library that sets it Lax does so, 'unclear'
// where cookies are set and which is the session's could not be told, or null.
export function sameSiteOf(follow, project) {
  follow.sites ??= new Map();
  if (follow.sites.has(project)) return follow.sites.get(project);
  const sure = new Set();
  let unsure = false;
  let library = false;
  // What an options object at tokens a..b says, or null where it was not read.
  const said = (ctx, a, b, depth = 0) => {
    const { tokens } = ctx;
    if (a === b && tokens[a].type === 'name' && depth < 3) { const def = follow.define(ctx, tokens[a].value); return def?.range ? said(def.ctx, ...def.range, depth + 1) : null; }
    if (callsIn(tokens, a, b).some((c) => c.start === a) && depth < 3) { const def = follow.target(ctx, callsIn(tokens, a, b).find((c) => c.start === a)); return def?.range ? said(def.ctx, ...def.range, depth + 1) : null; }
    for (let i = a; i <= b; i++) if ((isName(tokens[i], 'sameSite') || tokens[i].type === 'str' && tokens[i].value === 'sameSite') && isPunct(tokens[i + 1], ':')) {
      const value = tokens.slice(i + 2, expressionEnd(tokens, i + 2) + 1);
      const words = value.filter((q) => q.type === 'str' && /^(?:none|lax|strict)$/i.test(q.value)).map((q) => q.value.toLowerCase());
      return words.includes('none') ? 'none' : words.includes('lax') ? 'lax' : words.length || isName(value[0], 'true') ? 'strict' : isName(value[0], 'false') ? 'none' : null;
    }
    const spread = [];
    for (let i = a; i <= b; i++) if (isPunct(tokens[i], '...') && tokens[i + 1]?.type === 'name') spread.push(said(ctx, i + 1, isPunct(tokens[i + 2], '(') ? closing(tokens, i + 2) : i + 1, depth + 1));
    return spread.length ? spread.find(Boolean) ?? null : 'none';
  };
  const heard = (whose, site) => { if (whose === 'other') return; if (whose === 'session' && site) sure.add(site); else unsure = true; };
  for (const { file, text } of textsOf(follow, project)) {
    if (TEST.test(file)) continue;
    if (LAX_PACKAGE.test(text)) library = true;
    if (!/same_?site|cookie/i.test(text)) continue;
    const ctx = follow.at(file);
    if (!ctx) continue;
    const { tokens } = ctx;
    const whoseName = (a, b) => {
      const words = tokens.slice(a, b + 1).flatMap((q) => { if (!['name', 'str', 'tpl'].includes(q.type)) return []; const def = q.type === 'name' && a === b ? follow.define(ctx, q.value) : null; return [q.value, ...(def?.range && def.range[0] === def.range[1] ? [def.ctx.tokens[def.range[0]].value] : [])]; });
      return words.some((q) => OTHER_COOKIE.test(q)) ? 'other' : words.some((q) => NAMED_SESSION.test(q)) ? 'session' : 'unclear';
    };
    for (const c of callsIn(tokens, 0, tokens.length - 1)) {
      const args = parts(tokens, ...c.args);
      // session({ cookie: { sameSite } }): the session's own.
      if (/^(?:session|cookieSession|expressSession)$/.test(c.name) && /['"](?:express-session|cookie-session)['"]/.test(text) && args[0]) { heard('session', said(ctx, ...args[0])); continue; }
      if (!(c.name === 'cookie' && c.chain.length > 1 || c.name === 'set' && (tokens.slice(Math.max(0, c.at - 8), c.at).some((q) => q.type === 'name' && /cookie|^jar$/i.test(q.value)) || args.length === 3 && args[2] && isPunct(tokens[args[2][0]], '{')) || c.name === 'setCookie' && args.length > 2)) continue;
      const list = c.name === 'setCookie' && args.length > 3 ? args.slice(1) : args;
      // cookies().set({ name, value, sameSite })
      if (list.length === 1 && isPunct(tokens[list[0][0]], '{')) { const [a, b] = list[0]; const at = tokens.findIndex((q, k) => k > a && k < b && isName(q, 'name') && isPunct(tokens[k + 1], ':')); heard(at < 0 ? 'unclear' : whoseName(at + 2, expressionEnd(tokens, at + 2)), said(ctx, a, b)); continue; }
      // cookies().set(sessionCookie(token)), which gives the whole of it back.
      const made = list.length === 1 && c.name === 'set' && callsIn(tokens, ...list[0]).find((q) => q.start === list[0][0]);
      if (made) { heard(whoseName(made.start, made.at), said(ctx, ...list[0])); continue; }
      // An empty value takes the cookie away.
      if (list[1] && list[1][0] === list[1][1] && tokens[list[1][0]].type === 'str' && !tokens[list[1][0]].value) continue;
      if (list.length < 2 || !/cookie|jar/i.test(c.chain.join('.')) && c.name !== 'setCookie' && !tokens.slice(Math.max(0, c.at - 8), c.at).some((q) => q.type === 'name' && /cookie|jar|store/i.test(q.value))) continue;
      heard(whoseName(...list[0]), list[2] ? said(ctx, ...list[2]) : 'none');
    }
    // A library's own setting: { cookieName, cookieOptions: { sameSite } },
    // cookies: { sessionToken: { options: { sameSite } } }.
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'str' || tokens[i].type === 'tpl') { const m = tokens[i].value.match(/^\s*([\w-]+)=.*;\s*samesite\s*=\s*(none|lax|strict)/is); if (m) heard(OTHER_COOKIE.test(m[1]) ? 'other' : NAMED_SESSION.test(m[1]) ? 'session' : 'unclear', m[2].toLowerCase()); }
      if (isName(tokens[i], ['cookieOptions', 'sessionToken', 'sessionCookie', 'defaultCookieAttributes', 'session_token']) && isPunct(tokens[i + 1], ':') && isPunct(tokens[i + 2], '{')) { const site = said(ctx, i + 2, closing(tokens, i + 2)); if (site && site !== 'none') heard('session', site); else if (tokens.slice(i + 2, closing(tokens, i + 2)).some((q) => isName(q, 'sameSite'))) heard('session', site); }
    }
  }
  const site = sure.has('none') ? 'none' : sure.has('lax') ? 'lax' : sure.has('strict') ? 'strict' : library ? 'library' : unsure ? 'unclear' : null;
  follow.sites.set(project, site);
  return site;
}

// Whether a project lets every site read its answers with the cookie sent
// along, which also answers yes to what a browser asks before a PUT.
export function letsEverySite(follow, project) {
  return textsOf(follow, project).some(({ text }) => /credentials\s*:\s*true|allow-credentials/i.test(text) && (/\borigin\s*:\s*(?:true\b|\(\s*\w+\s*,\s*(\w+)\s*\)\s*=>\s*\1\s*\(\s*null\s*,\s*true\s*\))/.test(text) || /allow-origin['"]\s*,\s*(?:req|request)\.(?:headers\.origin|get\(\s*['"]origin['"]\s*\)|header\(\s*['"]origin['"]\s*\)|headers\.get\(\s*['"]origin['"]\s*\))/i.test(text)));
}
export const overridesMethod = (follow, project) => textsOf(follow, project).some(({ text }) => /['"]method-override['"]/.test(text));

// Whether every body an Express project reads is one sent as JSON, which a
// form cannot send and a script on another site must ask for first.
export function readsOnlyJson(follow, project) {
  const all = textsOf(follow, project);
  const json = all.filter(({ text }) => /\b(?:express|bodyParser)\.json\s*\(/.test(text));
  return json.length > 0 && !all.some(({ text }) => /\burlencoded\s*\(|['"](?:multer|formidable|busboy|express-fileupload|connect-busboy|body-parser-xml)['"]|\b(?:express|bodyParser)\.(?:text|raw)\s*\(|\bbodyParser\s*\(/.test(text)) && !json.some(({ text }) => /\.json\s*\(\s*\{[^}]*\btype\s*:/.test(text));
}

// if (req.headers.get('content-type') !== 'application/json') return
// The whole of it, or how it starts: text/plain; application/json needs no asking, and holds the word.
export const wantsJson = (ctx, from, to) => before(ctx, from, to).ifs.some(({ cond }) => { const all = flat(ctx.tokens, ...cond); return isName(all.find((t) => t.type === 'name'), ['req', 'request']) && (all.some((t) => ['!==', '!='].some((p) => isPunct(t, p))) || isPunct(all[0], '!') && all.some((t) => isName(t, 'startsWith'))) && !all.some((t) => isPunct(t, '&&')) && all.some((t) => t.type === 'str' && /^content-type$/i.test(t.value)) && all.some((t) => t.type === 'str' && /^application\/json/i.test(t.value)); });

// ---- What is written, and where ----

const SIGNS_IN = /['"](?:@nestjs\/(?:jwt|passport)|next-auth(?:\/[^'"]*)?|@clerk\/[^'"]+|@auth\/[^'"]+|better-auth(?:\/[^'"]*)?|passport|express-session|cookie-session|iron-session|lucia|express-jwt|jsonwebtoken|@supabase\/(?:ssr|auth-helpers[^'"]*)|@workos-inc\/[^'"]+|@kinde-oss\/[^'"]+|@auth0\/[^'"]+|supertokens[^'"]*)['"]|\bjwtVerify\s*\(|\bSignJWT\b|\b(?:req|request)\.session!?\.\w*user\w*\s*=(?!=)/i;
// Whether anything in a project signs people in, from the code and not from
// package.json: one with no accounts at all may be open on purpose.
export const signsPeopleIn = (follow, project) => textsOf(follow, project).some(({ file, text }) => SIGNS_IN.test(text) && !TEST.test(file));

const PAID_PACKAGE = /['"](?:stripe|@stripe\/[\w-]+|@paypal\/[\w-]+|braintree|razorpay|@adyen\/[\w-]+|@mollie\/[\w-]+|square|@paddle\/[\w-]+|@lemonsqueezy\/[\w.-]+|@polar-sh\/[\w-]+|mercadopago|flutterwave-node-v3|@paystack\/[\w-]+|xendit-node|midtrans-client|iyzipay)['"]|\bstripe\b/i;
export const takesMoney = (follow, project) => textsOf(follow, project).some(({ text }) => PAID_PACKAGE.test(text));

// What a write names beside its values: the client's chain it is called on,
// back to the start of the statement, and the start of its SQL.
export function aboutWrite(ctx, from, at) {
  const { tokens } = ctx;
  let a = at;
  while (a > from && !isPunct(tokens[a - 1], ';') && !isPunct(tokens[a - 1], '{') && !isPunct(tokens[a - 1], '}') && !isPunct(tokens[a - 1], '=>') && at - a < 40) a--;
  const sql = ['str', 'tpl'].includes(tokens[at + 2]?.type) ? tokens[at + 2].value.slice(0, 200) : '';
  return `${tokens.slice(a, at).filter((t) => t.type === 'name' || t.type === 'str').map((t) => t.value).join(' ')} ${sql}`;
}

const STORE = /^(?:db|dbOf|database|prisma\w*|\w+Prisma|knex|supabase\w*|tx|trx|transaction|drizzle|sequelize|mongoose|conn|connection|pool|sql|collection|firestore|repo|\w+Repo(?:sitory)?|\w*[cC]lient)$/;
// A client of an API, which asks who is calling itself.
const ELSEWHERE = /^(?:api|http|rest|query|fetch|trpc|rpc)Client$/;
// Whether the write at token w is made on a database: a stream, a hash and an
// archive have an update() and a destroy() too.
export function onStore(ctx, from, w) {
  const { tokens } = ctx;
  if (dot(tokens[w - 1]) && ELSEWHERE.test(tokens[w - 2]?.value ?? '')) return false;
  if (!dot(tokens[w - 1]) || ['str', 'tpl'].includes(tokens[w + 2]?.type)) return true;
  const names = [];
  for (let k = w - 2; k >= from; k -= 2) { if (isPunct(tokens[k], ')')) { let d = 0; for (; k >= from; k--) { if (isPunct(tokens[k], ')')) d++; else if (isPunct(tokens[k], '(') && --d === 0) break; } k--; } if (tokens[k]?.type !== 'name') break; names.push(tokens[k].value); if (!dot(tokens[k - 1])) break; }
  return names.some((n) => STORE.test(n)) || names.length === 1 && /^[A-Z][a-z]/.test(names[0]);
}

// Whether an object's key at token i picks rows and sets nothing: it is under
// where, or in what a read is given.
export function onlyPicks(ctx, from, i) {
  const { tokens } = ctx;
  let depth = 0;
  for (let k = i - 1; k >= from; k--) {
    if (closes(tokens[k])) { depth++; continue; }
    if (!opens(tokens[k])) continue;
    if (depth) { depth--; continue; }
    if (isPunct(tokens[k], '{') && isPunct(tokens[k - 1], ':') && /^(?:where|filter|select|orderBy|include|having|query|match|\$match)$/.test(tokens[k - 2]?.value ?? '')) return true;
    if (isPunct(tokens[k], '(') && tokens[k - 1]?.type === 'name') {
      if (/^(?:find(?!\w*(?:Update|Replace|Modify|Create|Upsert))|get|count|list|aggregate|groupBy|search|select|where|filter|exists)/.test(tokens[k - 1].value)) return true;
    }
    if (isPunct(tokens[k], '{') && (isPunct(tokens[k - 1], '=>') || isPunct(tokens[k - 1], ')'))) return false;
  }
  return false;
}

// Whether an owner the request names is held to who is calling before token w:
// if (session.user.id !== userId) return.
export function heldToCaller(ctx, from, w, local) {
  const { tokens } = ctx;
  return before(ctx, from, w).ifs.some(({ cond }) => {
    const all = flat(tokens, ...cond);
    return all.some((t, k) => isName(t, local) && !dot(all[k - 1]) && (() => {
      const at = EQUALS.some((p) => isPunct(all[k - 1], p)) ? k - 2 : EQUALS.some((p) => isPunct(all[k + 1], p)) ? k + 2 : -1;
      if (at < 0) return false;
      // Turned away where they are the same: whoever is left names somebody else.
      const op = all[at < k ? k - 1 : k + 1].value;
      if (op[0] === '=' && !(isPunct(all[0], '!') && isPunct(all[1], '('))) return false;
      const chain = [];
      if (at < k) { for (let q = at; q >= 0 && all[q]?.type === 'name'; q -= 2) { chain.push(all[q].value); if (!dot(all[q - 1])) break; } } else for (let q = at; all[q]?.type === 'name'; q += 2) { chain.push(all[q].value); if (!dot(all[q + 1])) break; }
      return chain.some((n) => /^(?:session|user|currentUser|caller|viewer|me|claims|auth|account|principal|actor)$/i.test(n)) && chain.some((n) => /^(?:id|sub|uid|userId|user_id)$/.test(n));
    })());
  });
}

// The words a field may hold when token w is reached, where a list written in
// the code turns away the rest: if (!['draft', 'live'].includes(status)) return.
export function wordsFor(follow, ctx, from, w, local) {
  const { tokens } = ctx;
  for (const { cond } of before(ctx, from, w).ifs) for (const c of callsIn(tokens, ...cond)) {
    if (!['includes', 'has'].includes(c.name) || !isPunct(tokens[c.start - 1], '!') && !isPunct(tokens[cond[0]], '!') || !flat(tokens, ...c.args).some((t) => isName(t, local))) continue;
    let list = null;
    if (isPunct(tokens[c.at - 2], ']')) { let k = c.at - 2; while (k > cond[0] && !isPunct(tokens[k], '[')) k--; list = tokens.slice(k + 1, c.at - 2); } else if (c.chain.length === 2 && c.chain[0]) { const def = follow.define(ctx, c.chain[0]); if (def?.range) list = flat(def.ctx.tokens, ...def.range); }
    const words = list?.filter((t) => t.type === 'str').map((t) => t.value);
    if (words?.length) return words;
  }
  return null;
}

// ---- Not a route, or one nobody reaches ----

const ASKS_SERVER = /\bfetch\s*\(|\baxios\b|XMLHttpRequest|\bfrom\s+['"]ky['"]/;
// api.post('/login', body, (answer) => ...) of a browser's own request class
// reads like a route: the object it is called on is one that sends requests.
export function sendsRequests(follow, ctx, call) {
  const { tokens } = ctx;
  const name = tokens[call].value;
  if (/^(?:axios|ky|got|superagent|http|https)$/.test(name)) return true;
  for (let i = 0; i + 3 < tokens.length; i++) {
    if (!isName(tokens[i], name) || !isPunct(tokens[i + 1], '=') || !isName(tokens[i + 2], 'new') || tokens[i + 3].type !== 'name') continue;
    const def = follow.define(ctx, tokens[i + 3].value);
    if (def?.range) { const { ctx: at, range } = def; const text = at.text.slice(at.tokens[range[0]].start, at.tokens[range[1]].end); return ASKS_SERVER.test(at.text) && ASKS_SERVER.test(text) && !/\bRouter\s*\(|['"]express['"]/.test(at.text); }
  }
  const def = follow.define(ctx, name);
  return !!def?.range && /\b(?:axios\s*\.\s*create|ky\s*\.\s*(?:create|extend)|got\s*\.\s*extend|ofetch\s*\.\s*create)\s*\(/.test(def.ctx.text.slice(def.ctx.tokens[def.range[0]].start, def.ctx.tokens[def.range[1]].end));
}

export const NOT_BUILT = 'nothing in the project imports the file this server action is in, though other files of actions are imported, so Next.js may build no way to call it';
const ACTIONS = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use server['"]/;
// A whole file of server actions that no other file takes in. Where none is
// taken in, the pages that call them are not here, and that says nothing.
export const notBuilt = (follow, ctx, r) => r.kind === 'action' && ACTIONS.test(ctx.text) && !follow.imported(ctx.file)
  && textsOf(follow, projectOf(follow.root, ctx.file) ?? '.').some(({ file, text }) => ACTIONS.test(text) && follow.imported(file));

// The middleware written on a route, one layer each.
function layerRangesOn({ tokens }, r) {
  if (r.kind || !r.args && !isPunct(tokens[r.call + 3], '(')) return [];
  return (r.args ?? parts(tokens, r.call + 3, closing(tokens, r.call + 3)).slice(1)).slice(0, -1);
}
export const layersOn = (follow, ctx, r) => layerRangesOn(ctx, r).map((range) => follow.layer(ctx, range));
// The layers that app.use put before a route in its own file.
function layerRangesBefore({ tokens }, r, uses) {
  return uses.filter((u) => u.call < r.call && (u.path === null || (r.within ?? r.path) === u.path || (r.within ?? r.path).startsWith(u.path.endsWith('/') ? u.path : `${u.path}/`)) && isName(tokens[r.call], tokens[u.call].value)).flatMap((u) => { const args = parts(tokens, u.call + 3, closing(tokens, u.call + 3)); return u.path === null ? args : args.slice(1); });
}
export const layersBefore = (follow, ctx, r, uses) => layerRangesBefore(ctx, r, uses).map((range) => follow.layer(ctx, range));

// app.use('/api/auth', authRouter): the routes that sign people in, and no
// check of who is signed in.
export function isRouter(follow, ctx, name) {
  const def = follow.define(ctx, name);
  if (def?.range) return callsIn(def.ctx.tokens, ...def.range).some((c) => /^(?:Router|express|createApp|createRouter)$/.test(c.name)) && def.ctx.tokens.slice(def.range[0], def.range[1] + 1).every((t) => !isName(t, 'next'));
  return /rout(?:er|es)$/i.test(name) || /rout(?:er|es)(?:\/|\.|$)/i.test(ctx.links?.imports.get(name)?.spec ?? '');
}

// Whether test holds for a layer that every request to a route goes through:
// one written on it, one app.use puts before it, or one before its router
// where another file mounts that.
export const behind = (follow, ctx, r, uses, test) => !r.kind && ([...layersOn(follow, ctx, r), ...layersBefore(follow, ctx, r, uses)].some(test) || follow.outside(ctx.file, test));

const GUESSED = /pass|pwd|pin$|otp|totp|code|secret|mail|phone|mobile|user_?name|login|credential|identifier|answer|assertion|handle$/i;
const WHERE_TO = /url|uri|redirect|^next|return|callback|provider|locale|lang|^(?:_|prev|previous)?state$|^_|plan|price|remember/i;
const LONG = /(?:^|_)token$|Token$|token_?hash|^refresh/;
const SAYS_NOTHING = /^(?:user-agent|x-forwarded-(?:for|host|proto)|x-real-ip|cf-[\w-]+|content-(?:type|length)|accept(?:-[\w-]+)?|origin|referer|host)$/i;
// The same for what is sent outside the body: a header, a cookie, the address.
function besideBody(all, req) {
  let out = 'nothing';
  all.forEach((t, k) => {
    if (!isName(t, req) || dot(all[k - 1]) || !dot(all[k + 1])) return;
    const part = all[k + 2]?.value;
    if (['cookies', 'url', 'nextUrl'].includes(part) && out === 'nothing') out = 'long';
    if (!['headers', 'get', 'header'].includes(part)) return;
    const named = all.slice(k + 3, k + 7).find((x) => x.type === 'str' || x.type === 'name' && x.value !== 'get')?.value ?? '';
    if (GUESSED.test(named) || /^authorization$/i.test(named)) out = 'something';
    else if (!SAYS_NOTHING.test(named) && out === 'nothing') out = 'long';
  });
  return out;
}
const A_SECRET = /pass|pwd|pin$|otp|code|secret|credential|answer|assertion|token|key|proof|signature/i;
// Whether all that is read of a body was seen, and none of it is a secret.
export const sentNoSecret = (body) => { const all = [...body.fields.values(), ...body.direct].map((f) => f.field); return all.length > 0 && !body.wholes.size && !body.through.size && !all.some((f) => A_SECRET.test(f) || LONG.test(f)); };
// The names of all that a handler reads of a body, also by way of a name that
// holds the whole of it; null beside them where the whole is handed on.
export function namesRead({ tokens }, [from, to], body) {
  const out = [...body.fields.values(), ...body.direct].map((f) => f.field);
  const all = flat(tokens, from, to);
  const whole = new Set([...body.wholes.keys(), ...body.through.keys()]);
  all.forEach((t, k) => {
    if (t.type !== 'name' || !whole.has(t.value) || dot(all[k - 1]) || isPunct(all[k + 1], '=') || isPunct(all[k + 1], ':')) return;
    if (dot(all[k + 1]) && all[k + 2]?.type === 'name') { out.push(all[k + 2].value); return; }
    // const { email, code } = body
    if (isPunct(all[k - 1], '=') && isPunct(all[k - 2], '}')) { for (let q = k - 3; q >= 0 && !isPunct(all[q], '{'); q--) if (all[q].type === 'name' && !isPunct(all[q - 1], ':') && !isPunct(all[q - 1], '=')) out.push(all[q].value); return; }
    out.push(null);
  });
  return out;
}
// Whether the code of a route shows that it signs somebody in: it is sent a
// secret, it checks or makes one, or it hands out a session.
export function signsSomebodyIn(reach, names) {
  if (names.some((n) => n !== null && (A_SECRET.test(n) || LONG.test(n))) || opensSession(reach)) return true;
  if (reach.packages.some((c) => /^(?:bcrypt(?:js)?|@node-rs\/(?:bcrypt|argon2)|argon2|jsonwebtoken|jose|passport|otplib|speakeasy|oslo|@oslojs\/.*|@simplewebauthn\/.*|openid-client)$/.test(c.spec) && !/^decode/.test(c.name))) return true;
  return reach.bodies.some(({ ctx, range }) => callsIn(ctx.tokens, ...range).some((c) => /^(?:sign_?in|log_?in|authenticate|sign_?jwt|signAsync|(?:create|issue|mint|rotate|renew|refresh|revoke)_?(?:access|refresh|auth|user|login|id|bearer|jwt)_?(?:tokens?|sessions?)|(?:verify|check|compare)_?(?:password|credentials?|otp|totp|code|refresh_?token))\w*$/i.test(c.name)));
}
// What a route takes that a script could try over and over: 'nothing',
// 'long' where all it takes is a token that is made and not chosen, or
// 'something'. fields: the names of what it reads, or null where it hands on
// everything it was sent.
export function guessable(ctx, r, body) {
  const { tokens } = ctx;
  const { from, to, req } = r.handler;
  let fields = [...body.fields.values(), ...body.direct].map((f) => f.field);
  if (r.kind === 'action') {
    const open = tokens.findIndex((t, i) => i >= r.call && isPunct(t, '(') && i < from);
    const given = open < 0 ? [] : parts(tokens, open, closing(tokens, open));
    if (!given.length) return 'nothing';
    const plain = given.every(([a, b]) => tokens[a].type === 'name' && (isPunct(tokens[a + 1], ':') || isPunct(tokens[a + 1], '?')) && tokens.slice(a + 2, b + 1).every((t) => t.type === 'str' || isName(t, ['string', 'number', 'boolean', 'null', 'undefined']) || ['|', ':', '='].some((p) => isPunct(t, p))));
    // A form it asks for by name, one field at a time, says as much.
    const all = flat(tokens, from, to);
    // lib/next.js has written the last parameter as req.body.
    if (!plain && all.some((t, k) => isName(t, 'body') && dot(all[k - 1]) && isName(all[k - 2], req ?? 'req') && !dot(all[k + 1]))) return 'something';
    const asked = (name) => all.flatMap((t, k) => (isName(t, name) && !dot(all[k - 1]) ? [isName(all[k + 2], ['get', 'getAll']) && isPunct(all[k + 3], '(') && all[k + 4]?.type === 'str' ? all[k + 4].value : null] : []));
    fields = plain ? given.map(([a]) => tokens[a].value) : [...fields, ...given.flatMap(([a]) => (tokens[a].type === 'name' ? asked(tokens[a].value) : [null]))];
    if (fields.includes(null)) return 'something';
  } else {
    const all = flat(tokens, from, to);
    if (!req) return isPunct(tokens[from - 1], '{') && tokens.slice(Math.max(0, from - 5), from).some((t, k, some) => isPunct(t, '(') && isPunct(some[k + 1], ')')) ? 'nothing' : 'something';
    const uses = all.some((t, k) => req && isName(t, req) && !dot(all[k - 1]) && !(dot(all[k + 1]) && isName(all[k + 2], ['headers', 'cookies', 'ip', 'log', 'socket', 'user', 'method', 'url', 'nextUrl', 'signal', 'get', 'header'])));
    const beside = besideBody(all, req);
    if (!uses) return beside;
    if (beside === 'something') return beside;
    if (body.wholes.size) { const names = new Set(body.wholes.keys()); all.forEach((t, k) => { if (t.type === 'name' && names.has(t.value) && dot(all[k + 1]) && all[k + 2]?.type === 'name' && !dot(all[k - 1])) fields.push(all[k + 2].value); }); if (all.some((t, k) => t.type === 'name' && names.has(t.value) && !dot(all[k - 1]) && !dot(all[k + 1]) && !isPunct(all[k + 1], '='))) return 'something'; }
    if (!fields.length) return 'something';
  }
  const tried = fields.filter((f) => GUESSED.test(f) && !LONG.test(f));
  if (fields.includes('grant_type') || fields.includes('grantType')) {
    // Beside a password, only where the code takes other kinds of grant alone.
    const kinds = flat(tokens, from, to).flatMap((t, k, all) => (t.type === 'str' && compared(all, k) ? [t.value] : []));
    if (!tried.length || kinds.some((v) => /^(?:authorization_code|refresh_token|client_credentials|urn:)/.test(v)) && !kinds.includes('password')) return 'long';
  }
  if (!tried.length) return fields.some((f) => LONG.test(f)) ? 'long' : r.kind === 'action' && fields.every((f) => WHERE_TO.test(f)) ? 'nothing' : 'something';
  // A new password beside a reset token: the token is what would be tried.
  return fields.some((f) => LONG.test(f)) && tried.every((f) => /pass|pwd/i.test(f)) ? 'long' : 'something';
}

// Whether a layer in front of a router turns away whoever it does not know.
const SIGN_IN_LAYER = /^(?:express-jwt|express-oauth2-jwt-bearer|express-openid-connect|express-basic-auth|passport|@clerk\/express|connect-ensure-login)$/;
const lets = (c) => c.args && c.ctx.tokens.slice(...c.args).some((t, k, all) => isName(t, 'credentialsRequired') && isName(all[k + 2], 'false'));
export const asksWho = (layer) => [...layer.packages, ...layer.lost].some((c) => !c.args && authMiddleware(c.name) || SIGN_IN_LAYER.test(c.spec ?? '') && !/^(?:initialize|session|use|serializeUser|deserializeUser|clerkMiddleware)$/.test(c.name) && !lets(c))
  || somewhere(layer, (t, k, all) => REFUSES(t, k, all) || isName(t, LEAVING) && isPunct(all[k + 1], '(')) && (byCookie(layer) === 'yes' || somewhere(layer, (t) => isName(t, 'authorization') || t.type === 'str' && /^authorization$/i.test(t.value)));

// express-jwt reads the Authorization header alone unless it is told where
// else to look, and no other site can add that header.
const headerOnly = (c) => c.spec === 'express-jwt' && !!c.args && !lets(c) && !c.ctx.tokens.slice(...c.args).some((t) => isName(t, 'getToken') || isPunct(t, '...'));

// How the caller of a route is known, over its handler and every layer in
// front of it: 'yes' for a cookie, 'no', or 'maybe' where one was not read.
export function knownByCookie(follow, ctx, r, uses, at = ctx) {
  if (r.kind && r.middleware.some((m) => authMiddleware(m.name))) return 'yes';
  const layers = r.kind ? [] : [...layersOn(follow, ctx, r), ...layersBefore(follow, ctx, r, uses)];
  if (layers.some((l) => l.packages.some(headerOnly))) return 'no';
  let outer = false;
  if (!r.kind) follow.outside(ctx.file, (layer) => { layers.push(layer); outer = true; return false; });
  const all = [follow.reach(at, [r.handler.from, r.handler.to]), ...layers].map(byCookie);
  if (all.includes('yes')) return 'yes';
  return all.includes('maybe') || layers.some((l) => l.lost.some((c) => !c.args)) || !r.kind && !outer && !layers.length ? 'maybe' : 'no';
}

const STORES = /^(?:Map|Set|WeakMap|WeakSet|Headers|URLSearchParams|FormData|URL|AbortController|EventEmitter)$/;
// response.cookies.delete(name), seen.delete(id): a call named like a write
// to a database, on something that keeps nothing past the request.
export function keepsNothing(ctx, from, i) {
  const { tokens } = ctx;
  const own = (a, b) => tokens.slice(a, b + 1).some((t, k, all) => isName(t, 'cookies') && isPunct(all[k + 1], '(') || isName(t, 'new') && STORES.test(all[k + 1]?.value ?? ''));
  let k = i - 2;
  if (isPunct(tokens[k], ')')) { let d = 0; for (; k > from; k--) { if (isPunct(tokens[k], ')')) d++; else if (isPunct(tokens[k], '(') && --d === 0) break; } return own(k > from ? k - 1 : k, i - 2); }
  if (tokens[k]?.type !== 'name') return false;
  if (/^(?:cookies|searchParams|headers|classList|localStorage|sessionStorage)$/.test(tokens[k].value)) return true;
  if (dot(tokens[k - 1])) return false;
  const init = boundTo(ctx, from, i, tokens[k].value);
  if (init) return own(...init);
  const def = ctx.names?.get(tokens[k].value);
  return !!def && !def.cls && isName(tokens[def.range[0]], 'new') && STORES.test(tokens[def.range[0] + 1]?.value ?? '');
}
