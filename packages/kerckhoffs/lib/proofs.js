// What the code in front of a place shows, and how surely: { proof, at, says }.
// proof is true only where every way to the place passes a refusal that hangs
// on the thing itself, and where what it hangs on was read.

import { closing, flat, isName, isPunct, parts } from './js.js';
import { decides } from './decides.js';
import { callsIn } from './follow.js';
import { authMiddleware, authenticatedAt, middlewareOf } from './routes.js';
import { asksWho, before, boundTo, callerKnown, layersBefore, layersOn, limits, provedByProgram, turnsOthersAway } from './guards.js';

const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
// What a function shows is asked by every route that calls it, and is one answer.
function once(follow, kind, ctx, [a, b], work) {
  const kept = (follow.proofs ??= new Map());
  const key = `${kind}|${ctx.file}|${a}:${b}|${!!ctx.throwing}`;
  // One that leads back to itself shows nothing on its own.
  if (!kept.has(key)) { kept.set(key, null); kept.set(key, work()); }
  return kept.get(key);
}
const EQUAL = ['===', '=='];
const UNEQUAL = ['!==', '!='];
const isOne = (t, list) => list.some((p) => isPunct(t, p));
const spot = (ctx, k) => ({ file: ctx.file, line: ctx.tokens[k]?.line });
const yes = (ctx, k, says) => ({ proof: true, at: spot(ctx, k), says });
const seems = (at, says) => ({ proof: false, at, says });

const SESSIONS = /^(?:next-auth|@auth\/|@clerk\/|@supabase\/|better-auth|iron-session|lucia|@workos-inc\/authkit|@kinde-oss\/|@auth0\/|@stackframe\/|supertokens)/;
const TOKENS = /^(?:jsonwebtoken|jose|@tsndr\/cloudflare-worker-jwt|firebase-admin|google-auth-library|paseto)/;
const GIVES = /^(?:auth|getServerSession|getSession|currentUser|getUser|getAuth|validateRequest|validateSession|withAuth|getIronSession|verifySession|unstable_getServerSession|getClaims)$/;
const CHECKS = /^(?:verify|jwtVerify|verifyIdToken|verifySessionCookie|decrypt|jwtDecrypt|unsealData)$/;
const STORES = /^(?:findUnique|findFirst|findOne|findById|findByPk|get|query|execute|first|one|oneOrNone|single|maybeSingle|hget|select|from|getSession|validateSession)$/;

// The parts of a condition that each, by itself, make the refusal happen: null
// where one more thing has to hold as well.
function eitherOf(tokens, [a, b]) {
  while (isPunct(tokens[a], '(') && closing(tokens, a) === b) { a++; b--; }
  const cut = [];
  let depth = 0;
  for (let k = a; k <= b; k++) {
    if (isOne(tokens[k], ['(', '[', '{'])) depth++; else if (isOne(tokens[k], [')', ']', '}'])) depth--;
    else if (!depth && (isPunct(tokens[k], '&&') || isPunct(tokens[k], '?'))) return [];
    else if (!depth && isPunct(tokens[k], '||')) cut.push(k);
  }
  const ends = [...cut, b + 1];
  return ends.map((e, i) => [i ? ends[i - 1] + 1 : a, e - 1]);
}

const NOTHING = (t) => isName(t, ['null', 'undefined', 'false']);
// The chain a part refuses for the want of: !user, user == null, !session?.user.id, user.role !== 'admin'.
function missing(tokens, [a, b]) {
  const no = isPunct(tokens[a], '!');
  let k = no ? a + 1 : a;
  while (isPunct(tokens[k], '(')) k++;
  if (isName(tokens[k], 'await')) k++;
  if (tokens[k]?.type !== 'name') return null;
  let e = k;
  while (dot(tokens[e + 1]) && tokens[e + 2]?.type === 'name') e += 2;
  if (no) return { from: k, to: e, whole: b };
  if (isOne(tokens[e + 1], EQUAL) && NOTHING(tokens[e + 2])) return { from: k, to: e, whole: b };
  if (isOne(tokens[e + 1], UNEQUAL) && ['str', 'num'].includes(tokens[e + 2]?.type)) return { from: k, to: e, whole: b };
  return null;
}

const SET_HERE = (tokens, k) => isName(tokens[k], ['req', 'request', 'ctx', 'context', 'res', 'c']) && dot(tokens[k + 1]) && (isName(tokens[k + 2], ['user', 'auth', 'currentUser', 'userId', 'account']) || isName(tokens[k + 2], ['session', 'locals', 'state']) && dot(tokens[k + 3]) && tokens[k + 4]?.type === 'name' || isName(tokens[k + 2], 'isAuthenticated'));

// import { auth } from '../auth', where that file has const { auth } = NextAuth(...).
function madeByLibrary(follow, ctx, c) {
  const from = c.chain.length === 1 && GIVES.test(c.name) ? ctx.links?.imports.get(c.name)?.spec : null;
  const to = from && follow.modules.resolve(ctx.file, from).file;
  const at = to && follow.at(to);
  return !!at && at.tokens.some((t, k) => isName(t, c.name) && !dot(at.tokens[k - 1]) && (() => {
    let e = k + 1;
    while (e < k + 30 && !isPunct(at.tokens[e], '}')) e++;
    const maker = at.tokens[e + 2];
    return isPunct(at.tokens[e + 1], '=') && maker?.type === 'name' && SESSIONS.test(at.links?.imports.get(maker.value)?.spec ?? '');
  })());
}

// Whether tokens a..b give who is calling from something that a caller cannot
// make up: a session library, a token that was verified, a row looked up.
function namesCaller(follow, ctx, [a, b], depth = 0) {
  const { tokens } = ctx;
  for (let k = a; k <= b; k++) if (SET_HERE(tokens, k) && !dot(tokens[k - 1])) return true;
  return callsIn(tokens, a, b).some((c) => {
    const def = follow.target(ctx, c);
    if (def?.ext) return SESSIONS.test(def.ext) && GIVES.test(c.name) || TOKENS.test(def.ext) && CHECKS.test(c.name);
    if (!def && madeByLibrary(follow, ctx, c)) return true;
    if (!def) return c.name === 'getUser' && c.chain.at(-2) === 'auth' || c.chain[0] === 'jwt' && c.name === 'verify' || CHECKS.test(c.name) && c.chain.length > 1 && /auth|jwt/i.test(c.chain.slice(0, -1).join('.'));
    if (!def.range || depth > 3) return false;
    return once(follow, `names:${GIVES.test(c.name)}`, def.ctx, def.range, () => givesOne(follow, def, c.name));
  });
}
function givesOne(follow, def, name) {
  const reach = follow.reach(def.ctx, def.range, def.within ?? null);
  if (reach.packages.some((p) => SESSIONS.test(p.spec) && (GIVES.test(p.name) || GIVES.test(name)) || TOKENS.test(p.spec) && CHECKS.test(p.name))) return true;
  const all = reach.bodies.flatMap((x) => flat(x.ctx.tokens, ...x.range));
  const sent = all.some((t) => isName(t, ['cookies', 'cookie', 'authorization']) || t.type === 'str' && /^(?:cookie|authorization)$/i.test(t.value));
  return sent && all.some((t, k) => t.type === 'name' && STORES.test(t.value) && isPunct(all[k + 1], '(') && !isName(all[k - 2], ['cookies', 'headers', 'cookieStore']) && !isPunct(all[k - 2], ')'));
}

// A refusal for the want of a caller, on every way to token w.
export function refusesStrangers(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const part of eitherOf(tokens, cond)) {
      const m = missing(tokens, part);
      if (!m) continue;
      const init = boundTo(ctx, from, at, tokens[m.from].value);
      if (namesCaller(follow, ctx, [m.from, m.whole]) || init && namesCaller(follow, ctx, init)) return yes(ctx, at, 'a caller nobody knows is refused first');
    }
  }
  for (const c of calls) {
    const def = follow.target(ctx, c);
    if (def?.ext && (SESSIONS.test(def.ext) && c.name === 'protect' || TOKENS.test(def.ext) && CHECKS.test(c.name) && c.name !== 'decrypt')) return yes(ctx, c.at, 'a caller nobody knows is refused first');
    if (!def?.range || depth > 2) continue;
    const { ctx: at, range: [a, b] } = def;
    const o = isPunct(at.tokens[a], '{') ? a : at.tokens.findIndex((t, k) => k > a && k < b && isPunct(t, '{') && (isPunct(at.tokens[k - 1], ')') || isPunct(at.tokens[k - 1], '=>')));
    if (o >= 0 && once(follow, 'strangers', { ...at, throwing: true }, [a, b], () => refusesStrangers(follow, { ...at, throwing: true }, o + 1, closing(at.tokens, o), depth + 1))) return yes(ctx, c.at, 'a caller nobody knows is refused first');
  }
  return within(follow, ctx, from, w);
}

// if (user) { ... w ... }
function within(follow, ctx, from, w) {
  const { tokens } = ctx;
  for (let k = from; k < w; k++) {
    if (!isName(tokens[k], 'if') || !isPunct(tokens[k + 1], '(')) continue;
    const c = closing(tokens, k + 1);
    if (!isPunct(tokens[c + 1], '{') || c > w || closing(tokens, c + 1) < w || tokens.slice(k + 2, c).some((t) => isPunct(t, '||') || isPunct(t, '!') || isPunct(t, '?'))) continue;
    const init = tokens[k + 2]?.type === 'name' ? boundTo(ctx, from, k, tokens[k + 2].value) : null;
    if (tokens[k + 2]?.type === 'name' && !isOne(tokens[k + 3], [...EQUAL, ...UNEQUAL]) && (namesCaller(follow, ctx, [k + 2, c - 1]) || init && namesCaller(follow, ctx, init))) return yes(ctx, k, 'it runs only for a caller who is known');
  }
  return null;
}

const GUARD_PACKAGE = /^(?:express-jwt|express-oauth2-jwt-bearer|express-basic-auth|connect-ensure-login)$/;
const lets = (c) => c.args && c.ctx.tokens.slice(...c.args).some((t, k, all) => isName(t, 'credentialsRequired') && isName(all[k + 2], 'false') || isName(t, 'authRequired') && isName(all[k + 2], 'false'));

// Whether every next() of a layer comes after what test asks for.
function everyNext(follow, kind, layer, test) {
  const body = layer.bodies[0];
  return body ? once(follow, `next:${kind}`, body.ctx, body.range, () => eachNext(body, test)) : null;
}
function eachNext({ ctx, range: [a, b] }, test) {
  let first = null;
  for (let k = a; k <= b; k++) {
    if (!isName(ctx.tokens[k], 'next') || !isPunct(ctx.tokens[k + 1], '(') || dot(ctx.tokens[k - 1]) || !isPunct(ctx.tokens[k + 2], ')')) continue;
    const got = test(ctx, a, k);
    if (!got?.proof) return null;
    first ??= got;
  }
  return first;
}
export function layerProves(follow, layer) {
  const p = layer.packages.find((c) => !lets(c) && (GUARD_PACKAGE.test(c.spec ?? '') || c.spec === 'passport' && c.name === 'authenticate' || c.spec === '@clerk/express' && c.name === 'requireAuth' || c.spec === 'express-openid-connect' && c.name === 'requiresAuth'));
  if (p) return { proof: true, at: p.ctx ? spot(p.ctx, p.at ?? 0) : null, says: `${p.spec} refuses a caller nobody knows` };
  return everyNext(follow, 'strangers', layer, (ctx, a, k) => refusesStrangers(follow, ctx, a, k));
}

// A layer that proves it, on the route, before it in its file, or before its
// router at every place that mounts it.
function byLayers(follow, { r, home, uses, layer = null }, prove) {
  if (r.kind) return layer ? prove(layer) : null;
  for (const l of [...layer ? [layer] : [], ...layersOn(follow, home, r), ...layersBefore(follow, home, r, uses)]) { const got = l && prove(l); if (got?.proof) return got; }
  let last = null;
  return follow.outside(home.file, (l) => { const got = prove(l); if (got?.proof) last = got; return !!got?.proof; }) ? last : null;
}
const layersOf = (follow, home, r, uses) => { const all = r.kind ? [] : [...layersOn(follow, home, r), ...layersBefore(follow, home, r, uses)]; if (!r.kind) follow.outside(home.file, (l) => { all.push(l); return false; }); return all.filter(Boolean); };

// Whether whoever gets to token w of a route is known.
export function callerFor(follow, { r, ctx, home, uses, layer = null }, w) {
  const { from } = r.handler;
  const layers = [...layer ? [layer] : [], ...layersOf(follow, home, r, uses)];
  const front = byLayers(follow, { r, home, uses, layer }, (l) => layerProves(follow, l));
  if (front) return front;
  const own = refusesStrangers(follow, ctx, from, w);
  if (own) return own;
  const here = { file: home.file, line: r.line };
  if (layers.some(asksWho)) return seems(here, 'a layer in front of it looks like a check of who is calling, and that it refuses a stranger was not followed');
  const named = middlewareOf(r, uses).find((m) => authMiddleware(m.name));
  if (named) return seems({ file: home.file, line: named.line ?? r.line }, `${named.name} runs before it and sounds like a check of who is calling, and what it does was not followed`);
  if (authenticatedAt(r, uses, ctx.tokens, w) || callerKnown(follow, ctx, from, w)) return seems(here, 'it looks as if it asks who is calling first, and that a stranger is refused was not followed to the end');
  return null;
}

const SECRET = (t, k, all) => t.type === 'name' && /SECRET|TOKEN|KEY|PASSWORD|SIG|HMAC/i.test(t.value) && (/^[A-Z][A-Z0-9_]*$/.test(t.value) || dot(all[k - 1]) && isName(all[k - 2], 'env'));
const HEADER = (t, k, all) => isName(t, ['headers', 'authorization']) || isName(t, ['get', 'header']) && isPunct(all[k + 1], '(') && all[k + 2]?.type === 'str';
const SIGNED_BY = /^(?:stripe|svix|standardwebhooks|@octokit\/webhooks|twilio|@upstash\/qstash|@slack\/)/;
const bodyOf = ({ ctx: { tokens }, range: [a, b] }) => (isPunct(tokens[a], '{') ? a : tokens.findIndex((t, k) => k > a && k < b && isPunct(t, '{') && (isPunct(tokens[k - 1], ')') || isPunct(tokens[k - 1], '=>'))));
// !verifySignature(req), or !valid that holds its answer: a function here
// whose only answer is whether what was sent equals a secret.
function answersRight(follow, ctx, from, at, [a, b]) {
  const { tokens } = ctx;
  const init = a === b && tokens[a].type === 'name' ? boundTo(ctx, from, at, tokens[a].value) : null;
  const [x, y] = init ?? [a, b];
  const c = callsIn(tokens, x, y).find((q) => q.start === (isName(tokens[x], 'await') ? x + 1 : x));
  const def = c && follow.target(ctx, c);
  if (!def) return false;
  if (def.ext) return SIGNED_BY.test(def.ext) && /verify|validate/i.test(c.name);
  const own = def.ctx.tokens;
  const gives = [];
  for (let k = def.range[0]; k <= def.range[1]; k++) if (isName(own[k], 'return')) { let e = k + 1; while (e <= def.range[1] && !isPunct(own[e], ';') && !isPunct(own[e], '}')) e++; gives.push(flat(own, k + 1, e - 1)); }
  return gives.length > 0 && gives.every((all) => all.length === 1 && isName(all[0], 'false') || !all.some((t) => isPunct(t, '||') || isPunct(t, '?')) && (all.some((t) => isOne(t, EQUAL)) || all.some((t) => isName(t, 'timingSafeEqual'))) && all.some(SECRET) && all.some(HEADER)) && gives.some((all) => all.length > 1);
}
// Whether only a program that holds a secret gets to token w.
export function programFor(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const [a, b] of eitherOf(tokens, cond)) {
      const k = tokens.findIndex((t, i) => i >= a && i <= b && isOne(t, UNEQUAL));
      if (isPunct(tokens[a], '!') && answersRight(follow, ctx, from, at, [a + 1, b])) return yes(ctx, at, 'a secret or a signature has to be right first');
      if (k < 0 || isPunct(tokens[a], '!')) continue;
      const side = (x, y) => { const own = flat(tokens, x, y); const init = tokens[x]?.type === 'name' ? boundTo(ctx, from, at, tokens[x].value) : null; return [...own, ...init ? flat(tokens, ...init) : []]; };
      const [l, m] = [side(a, k - 1), side(k + 1, b)];
      // An unset secret equals a header that was not sent only where neither is wrapped in more text.
      if (l.some(HEADER) && m.some(SECRET) || m.some(HEADER) && l.some(SECRET)) return yes(ctx, at, 'a secret has to be sent first');
    }
  }
  for (const c of calls) { const def = follow.target(ctx, c); const o = def?.range && depth < 2 ? bodyOf(def) : -1; if (o >= 0 && once(follow, 'program', { ...def.ctx, throwing: true }, def.range, () => programFor(follow, { ...def.ctx, throwing: true }, o + 1, closing(def.ctx.tokens, o), depth + 1))?.proof) return yes(ctx, c.at, 'a secret or a signature has to be right first'); if (c.name === 'constructEvent' || c.name === 'constructEventAsync' || def?.ext && SIGNED_BY.test(def.ext) && /verify|validate/i.test(c.name)) return yes(ctx, c.at, 'the signature of the sender is checked first, and a wrong one stops it'); }
  return !depth && provedByProgram(follow, ctx, from, w) ? seems(spot(ctx, from), 'it seems to ask for a signature or a secret first, and that a wrong one is refused was not followed to the end') : null;
}

const ORIGIN = (t, k, all) => t.type === 'str' && /^(?:origin|sec-fetch-site|x-csrf-token|x-xsrf-token)$/i.test(t.value) || isName(t, 'origin') && dot(all[k - 1]) && isName(all[k - 2], 'headers');
function refusesSites(ctx, from, w) {
  const { tokens } = ctx;
  for (const { at, cond } of before(ctx, from, w).ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const own = flat(tokens, a, b);
    const names = own.filter((t, k) => t.type === 'name' && !dot(own[k - 1])).map((t) => boundTo(ctx, from, at, t.value)).filter(Boolean);
    if (![own, ...names.map((n) => flat(tokens, ...n))].some((all) => all.some(ORIGIN))) continue;
    if (own.some((t) => isOne(t, UNEQUAL)) && !own.some((t) => NOTHING(t)) || isPunct(own[0], '!') && own.some((t, k) => isName(t, ['includes', 'has', 'test']) && isPunct(own[k + 1], '('))) return yes(ctx, at, 'what another site sends is refused by its origin or for the want of a token');
  }
  return null;
}
// Whether what another site sent is refused before token w.
export function sitesFor(follow, { r, ctx, home, uses }, w) {
  const layers = layersOf(follow, home, r, uses);
  const front = byLayers(follow, { r, home, uses }, (l) => {
    const p = l.packages.find((c) => /^(?:csurf|lusca|csrf-csrf|csrf-sync|tiny-csrf)$/.test(c.spec ?? ''));
    if (p) return { proof: true, at: { file: home.file, line: r.line }, says: `${p.spec} refuses what another site sends` };
    return everyNext(follow, 'sites', l, (c, a, k) => refusesSites(c, a, k));
  });
  if (front) return front;
  const own = refusesSites(ctx, r.handler.from, w);
  if (own) return own;
  return [follow.reach(ctx, [r.handler.from, r.handler.to]), ...layers].some(turnsOthersAway) ? seems({ file: home.file, line: r.line }, 'something in front of it looks at where a request comes from, and that another site is refused was not followed') : null;
}

const COUNTER = /^(?:express-rate-limit|express-slow-down|express-brute|rate-limiter-flexible|@upstash\/ratelimit|@arcjet\/|limiter)/;
// Whether tries are counted and turned away in front of a route.
export function limitFor(follow, { r, home, uses }) {
  const layers = layersOf(follow, home, r, uses);
  const front = byLayers(follow, { r, home, uses }, (l) => { const p = l.packages.find((c) => COUNTER.test(c.spec ?? '')); return p ? { proof: true, at: { file: home.file, line: r.line }, says: `${p.spec} counts the requests in front of it` } : null; });
  if (front) return front;
  return layers.some(limits) ? seems({ file: home.file, line: r.line }, 'a layer in front of it looks like a limit, and that it counts and refuses was not followed') : null;
}

const RANK = /^(?:role|roles|rank|isAdmin|is_admin|admin|isStaff|is_staff|superuser|isSuperAdmin|userType|user_type)$/i;
// if (user.role !== 'admin') return, if (!session.user.isAdmin) throw.
function refusesOthersBut(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const part of eitherOf(tokens, cond)) {
      const m = missing(tokens, part);
      if (!m || !RANK.test(tokens[m.to].value)) continue;
      const init = boundTo(ctx, from, at, tokens[m.from].value);
      if (namesCaller(follow, ctx, [m.from, m.to]) || init && namesCaller(follow, ctx, init)) return yes(ctx, at, 'whoever is no administrator is refused first');
    }
  }
  for (const c of calls) {
    const def = follow.target(ctx, c);
    if (!def?.range || depth > 2) continue;
    const { ctx: at, range: [a, b] } = def;
    const o = isPunct(at.tokens[a], '{') ? a : at.tokens.findIndex((t, k) => k > a && k < b && isPunct(t, '{') && (isPunct(at.tokens[k - 1], ')') || isPunct(at.tokens[k - 1], '=>')));
    if (o >= 0 && once(follow, 'admin', { ...at, throwing: true }, [a, b], () => refusesOthersBut(follow, { ...at, throwing: true }, o + 1, closing(at.tokens, o), depth + 1))) return yes(ctx, c.at, 'whoever is no administrator is refused first');
  }
  return null;
}
// Whether only the people who run the place get to token w.
export function adminFor(follow, { r, ctx, home, uses }, w, named) {
  const front = byLayers(follow, { r, home, uses }, (l) => everyNext(follow, 'admin', l, (c, a, k) => refusesOthersBut(follow, c, a, k)));
  if (front) return front;
  return refusesOthersBut(follow, ctx, r.handler.from, w)
    ?? (named ? seems({ file: home.file, line: r.line }, 'something in front of it is named like a check for an administrator, and that it refuses the others was not followed') : null);
}

const WHO = /^(?:user|session|currentUser|caller|viewer|me|account|auth|claims|principal|actor|userId|user_id|uid|authUserId|currentUserId|sessionUserId)$/i;
// Whether tokens a..b are the caller's own id: req.user.id, session.user.id, userId = auth().
function callersId(follow, ctx, from, at, [a, b]) {
  const { tokens } = ctx;
  let k = a;
  while (isPunct(tokens[k], '(') || isName(tokens[k], ['String', 'Number', 'await'])) k++;
  if (tokens[k]?.type !== 'name') return false;
  if (namesCaller(follow, ctx, [k, b])) return true;
  const init = boundTo(ctx, from, at, tokens[k].value);
  return init ? namesCaller(follow, ctx, init) : WHO.test(tokens[k].value) && dot(tokens[k + 1]);
}
// if (post.userId !== user.id) return: what test finds is held to the caller before token w.
export function heldToThem(follow, ctx, from, w, test, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const [a, b] of eitherOf(tokens, cond)) {
      const k = tokens.findIndex((t, i) => i >= a && i <= b && isOne(t, UNEQUAL));
      // !user.orders.includes(id): a list of the caller's own.
      const o = isPunct(tokens[a], '!') && isPunct(tokens[b], ')') ? tokens.findIndex((t, i) => i > a && i < b && isName(t, ['includes', 'has']) && isPunct(tokens[i + 1], '(')) : -1;
      if (o > 0 && test([o + 2, b - 1], at) && callersId(follow, ctx, from, at, [a + 1, o - 2])) return yes(ctx, at, 'it has to be on a list of the caller\'s own');
      if (k < 0 || isPunct(tokens[a], '!')) continue;
      const sides = [[a, k - 1], [k + 1, b]];
      for (const [x, y] of [sides, [...sides].reverse()]) if (test(x, at) && callersId(follow, ctx, from, at, y)) return yes(ctx, at, 'it is held to whoever is calling first, and any other is refused');
    }
  }
  // assertOwner(session, id), whose code is here and throws for the wrong one.
  for (const c of calls) {
    const def = depth < 2 && c.args ? follow.target(ctx, c) : null;
    const n = def?.range ? parts(tokens, ...c.args).findIndex((p) => test(p, c.at)) : -1;
    if (n < 0) continue;
    const own = def.ctx.tokens;
    const o = bodyOf(def);
    const p = own.findIndex((t, k) => k >= def.range[0] - 40 && k >= 0 && isPunct(t, '(') && closing(own, k) < o && closing(own, k) > o - 12);
    const param = p >= 0 && o > 0 ? parts(own, p, closing(own, p))[n] : null;
    if (!param || own[param[0]].type !== 'name') continue;
    const name = own[param[0]].value;
    const at = { ...def.ctx, throwing: true };
    const says = ([a, b]) => own.slice(a, b + 1).some((t, k, all) => isName(t, name) && !dot(all[k - 1]));
    if (heldToThem(follow, at, o + 1, closing(own, o), (x, i) => { const init = own[x[0]]?.type === 'name' ? boundTo(at, o + 1, i, own[x[0]].value) : null; return says(x) || !!init && says(init); }, depth + 1)) return yes(ctx, c.at, 'it is held to whoever is calling first, and any other is refused');
  }
  return null;
}
// where: { id, userId: user.id }: the row is asked for by its owner too.
export function askedByOwner(follow, ctx, from, [a, b]) {
  const { tokens } = ctx;
  for (let k = a; k <= b; k++) {
    if (tokens[k].type !== 'name' || dot(tokens[k - 1]) || !isPunct(tokens[k + 1], ':') || !/(?:user|owner|author|account|creator|customer|member|org\w*|team|tenant|workspace)_?(?:id)?$/i.test(tokens[k].value)) continue;
    let d = 0; let e = k + 2;
    for (; e <= b; e++) { if (isOne(tokens[e], ['(', '[', '{'])) d++; else if (isOne(tokens[e], [')', ']', '}']) && --d < 0) break; else if (!d && isPunct(tokens[e], ',')) break; }
    let o = 0; let orIn = false;
    for (let q = k; q >= a; q--) if (isName(tokens[q], ['OR', 'or', '$or', 'NOT', 'data', 'select', 'set'])) { orIn = true; break; } else if (isPunct(tokens[q], '{') && o++ > 1) break;
    if (!orIn && callersId(follow, ctx, from, k, [k + 2, e - 1])) return yes(ctx, k, 'the row is asked for by whoever is calling too');
  }
  return null;
}

// The same in a layer in front of the route, of an id by the name it is sent under.
export function heldByLayers(follow, way, field) {
  return byLayers(follow, way, (l) => everyNext(follow, `held:${field}`, l, (ctx, a, w) => {
    const sent = ([x, y]) => ctx.tokens.slice(x, y + 1).some((t, k, all) => isName(t, field) && isName(all[k - 2], ['params', 'body', 'query']));
    return heldToThem(follow, ctx, a, w, (x, at) => { const init = ctx.tokens[x[0]]?.type === 'name' ? boundTo(ctx, a, at, ctx.tokens[x[0]].value) : null; return sent(x) || !!init && sent(init); });
  }));
}

const TALLY = ['get', 'incr', 'increment', 'count', 'hincrby', 'zcard', 'length', 'attempts', 'failedAttempts'];
// Whether tries are counted and turned away in the handler itself, before token w.
export function limitIn(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  const counter = (c) => {
    const def = follow.target(ctx, c);
    if (def?.ext && COUNTER.test(def.ext)) return true;
    const on = c.chain.length > 1 && c.chain[0] ? follow.define(ctx, c.chain[0]) : null;
    if (on?.range && callsIn(on.ctx.tokens, ...on.range).some((x) => COUNTER.test(on.ctx.links?.imports.get(x.chain[0])?.spec ?? ''))) return true;
    if (!def?.range) return false;
    const reach = follow.reach(def.ctx, def.range, def.within ?? null);
    return reach.packages.some((p) => COUNTER.test(p.spec)) || reach.bodies.some((b) => callsIn(b.ctx.tokens, ...b.range).some((x) => { const o = x.chain[0] && follow.define(b.ctx, x.chain[0]); return x.chain.length > 1 && !!o?.range && callsIn(o.ctx.tokens, ...o.range).some((q) => COUNTER.test(o.ctx.links?.imports.get(q.chain[0])?.spec ?? '')); }));
  };
  for (const { at, cond } of ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const k = isPunct(tokens[a], '!') ? a + 1 : a;
    const init = tokens[k]?.type === 'name' ? boundTo(ctx, from, at, tokens[k].value) : null;
    const range = init ?? [k, b];
    if (isPunct(tokens[a], '!') && callsIn(tokens, ...range).some(counter)) return yes(ctx, at, 'tries are counted, and turned away once there are too many');
    // tooMany(ip), or const no = refuse(req) and if (no): the count is in the code of it.
    if (!isPunct(tokens[a], '!') && callsIn(tokens, ...range).some((c) => { const def = follow.target(ctx, c); const all = def?.range ? follow.reach(def.ctx, def.range, def.within ?? null).bodies.flatMap((x) => flat(x.ctx.tokens, ...x.range)) : []; return all.some((t) => isOne(t, ['>', '>=', '<', '<='])) && all.some((t) => isName(t, TALLY)); })) return yes(ctx, at, 'tries are counted, and turned away once there are too many');
    if (tokens.slice(a, b + 1).some((t) => isOne(t, ['>', '>='])) && [...flat(tokens, a, b), ...flat(tokens, ...range)].some((t) => isName(t, TALLY))) return yes(ctx, at, 'tries are counted, and turned away once there are too many');
  }
  for (const c of calls) {
    if (c.name === 'consume' && counter(c)) return yes(ctx, c.at, 'tries are counted, and turned away once there are too many');
    const def = depth < 2 ? follow.target(ctx, c) : null;
    const o = def?.range ? bodyOf(def) : -1;
    if (o >= 0 && def.ctx.tokens.slice(o, closing(def.ctx.tokens, o)).some((t) => isName(t, 'throw')) && once(follow, 'limit', { ...def.ctx, throwing: true }, def.range, () => limitIn(follow, { ...def.ctx, throwing: true }, o + 1, closing(def.ctx.tokens, o), depth + 1))) return yes(ctx, c.at, 'tries are counted, and turned away once there are too many');
  }
  return null;
}

// if (url.hostname !== 'api.example.com') return, if (!HOSTS.has(url.hostname)) throw.
export function hostHeld(ctx, from, w, isHost) {
  const { tokens } = ctx;
  for (const { at, cond } of before(ctx, from, w).ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const all = flat(tokens, a, b);
    if (!all.some((t, k) => t.type === 'name' && isHost.test(t.value) && dot(all[k - 1]))) continue;
    if (all.some((t) => isOne(t, UNEQUAL)) && !all.some(NOTHING) || isPunct(all[0], '!') && all.some((t, k) => isName(t, ['includes', 'has']) && isPunct(all[k + 1], '('))) return yes(ctx, at, 'any host that is not on the list is refused first');
  }
  return null;
}

// Within its own statement and what follows in its block.
const decidesAt = (tokens, at) => { let d = 0; let e = at; for (; e < tokens.length; e++) { if (isOne(tokens[e], ['(', '[', '{'])) d++; else if (isOne(tokens[e], [')', ']', '}']) && --d < -1) break; } let s = at; while (s > 0 && ![';', '{', '}'].some((p) => isPunct(tokens[s - 1], p))) s--; const all = tokens.slice(s, e); return decides(all, at - s, { calls: false }); };
const PROVERS = /^(?:bcrypt(?:js)?|bcrypt-ts|@node-rs\/(?:bcrypt|argon2)|argon2|oslo|@oslojs\/|google-auth-library|jose|jsonwebtoken|firebase-admin|otplib|speakeasy|@simplewebauthn\/|apple-signin|openid-client|passport)/;
// A password, a code or a token that a package judges, whose answer decides or which throws.
export function proofAsked(reach) {
  for (const p of reach.packages) {
    if (!PROVERS.test(p.spec) || !/^(?:compare(?:Sync)?|verify\w*|check|authenticate|jwtVerify|validate|callback|grant|authorizationCodeGrant)$/.test(p.name)) continue;
    const all = p.ctx.tokens;
    if (!/^compare/.test(p.name) && !/argon2|bcrypt/.test(p.spec) || decidesAt(all, p.at)) return yes(p.ctx, p.at, `${p.spec} is asked first whether the proof that was sent is right`);
  }
  return null;
}
