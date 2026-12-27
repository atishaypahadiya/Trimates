// What the code in front of a place shows, and how surely: { proof, at, says }.
// proof is true only where every way to the place passes a refusal that hangs
// on the thing itself, and where what it hangs on was read.

import { closing, flat, isName, isPunct, parts } from './js.js';
import { callsIn } from './follow.js';
import { authMiddleware, authenticatedAt, middlewareOf } from './routes.js';
import { asksWho, before, boundTo, callerKnown, holding, layersBefore, layersOn, limits, provedByProgram, turnsOthersAway } from './guards.js';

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
const COMPARE = [...EQUAL, ...UNEQUAL, '<', '>', '<=', '>='];
const isOne = (t, list) => list.some((p) => isPunct(t, p));
const spot = (ctx, k) => ({ file: ctx.file, line: ctx.tokens[k]?.line });
const yes = (ctx, k, says) => ({ proof: true, at: spot(ctx, k), says });
const seems = (at, says) => ({ proof: false, at, says });

const SESSIONS = /^(?:next-auth|@auth\/|@clerk\/|@supabase\/|better-auth|iron-session|lucia|@workos-inc\/authkit|@kinde-oss\/|@auth0\/|@stackframe\/|supertokens)/;
const TOKENS = /^(?:jsonwebtoken|jose|@tsndr\/cloudflare-worker-jwt|firebase-admin|google-auth-library|paseto)/;
const GIVES = /^(?:auth|getToken|getServerSession|getSession|currentUser|getUser|getAuth|validateRequest|validateSession|withAuth|getIronSession|verifySession|unstable_getServerSession|getClaims)$/;
const CHECKS = /^(?:verify|jwtVerify|verifyIdToken|verifySessionCookie|decrypt|jwtDecrypt|unsealData)$/;
const STORES = /^(?:findUnique|findFirst|findOne|findById|findByPk|get|query|execute|first|one|oneOrNone|single|maybeSingle|hget|select|from|getSession|validateSession)$/;

// The parts of a condition that each, by itself, make the refusal happen: null
// where one more thing has to hold as well.
export function eitherOf(tokens, [a, b]) {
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
  // !(user.role === 'admin') asks for that role; !user === false asks for nobody.
  if (no && flat(tokens, a, b).some((t) => isOne(t, COMPARE))) return isPunct(tokens[a + 1], '(') && closing(tokens, a + 1) === b && isOne(tokens[e + 1], EQUAL) && e + 3 === b ? { from: k, to: e, whole: b, but: tokens[e + 2] } : null;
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
// const SESSIONS = { ... }, written at the top of its file and looked up by what was sent.
function isTable(tokens, name) {
  const k = tokens.findIndex((t, i) => isName(t, name) && isName(tokens[i - 1], ['const', 'let', 'var']));
  if (k < 0) return false;
  // An object that a function fills holds what was sent, and nobody's session.
  let depth = 0;
  for (let i = 0; i < k; i++) if (isPunct(tokens[i], '{')) depth++; else if (isPunct(tokens[i], '}')) depth--;
  if (depth) return false;
  let e = k + 1;
  while (e < k + 40 && !isPunct(tokens[e], '=') && !isPunct(tokens[e], ';')) e++;
  return isPunct(tokens[e], '=') && isPunct(tokens[e + 1], '{');
}
function givesOne(follow, def, name) {
  const reach = follow.reach(def.ctx, def.range, def.within ?? null);
  if (reach.packages.some((p) => SESSIONS.test(p.spec) && (GIVES.test(p.name) || GIVES.test(name)) || TOKENS.test(p.spec) && CHECKS.test(p.name))) return true;
  const all = reach.bodies.flatMap((x) => flat(x.ctx.tokens, ...x.range));
  const sent = all.some((t) => isName(t, ['cookies', 'cookie', 'authorization']) || t.type === 'str' && /^(?:cookie|authorization)$/i.test(t.value));
  if (sent && reach.bodies.some((x) => flat(x.ctx.tokens, ...x.range).some((t, k, own) => t.type === 'name' && !dot(own[k - 1]) && isPunct(own[k + 1], '[') && !['str', 'num'].includes(own[k + 2]?.type) && isTable(x.ctx.tokens, t.value)))) return true;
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
      if (!m || m.but) continue;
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
  return within(follow, ctx, from, w) ?? stopsThem(follow, ctx, from, w);
}

// session!.user.id among what the write is given: with no session this throws,
// and the write never runs. session?.user.id does not.
function stopsThem(follow, ctx, from, w) {
  const { tokens } = ctx;
  const end = isPunct(tokens[w + 1], '(') ? closing(tokens, w + 1) : w;
  let start = w;
  while (start > from && !isOne(tokens[start - 1], [';', '{', '}'])) start--;
  for (let k = start; k <= end; k++) {
    if (tokens[k].type !== 'name' || dot(tokens[k - 1])) continue;
    let e = k; let deep = 0;
    for (;;) { const q = isPunct(tokens[e + 1], '!') && isPunct(tokens[e + 2], '.') ? e + 2 : isPunct(tokens[e + 1], '.') ? e + 1 : -1; if (q < 0 || tokens[q + 1]?.type !== 'name') break; e = q + 1; deep++; }
    if (deep < 2 || tokens.slice(start, k).some((t) => isOne(t, ['?', '&&', '||', '??', '=>']))) continue;
    const init = boundTo(ctx, from, start, tokens[k].value);
    if (init && namesCaller(follow, ctx, init)) return yes(ctx, k, 'it throws for a caller nobody knows, before anything is written');
  }
  return null;
}

// if (user) { ... w ... }
function within(follow, ctx, from, w) {
  const { tokens } = ctx;
  for (let k = from; k < w; k++) {
    if (!isName(tokens[k], 'if') || !isPunct(tokens[k + 1], '(')) continue;
    const c = closing(tokens, k + 1);
    let end = c < 0 ? -1 : isPunct(tokens[c + 1], '{') ? closing(tokens, c + 1) : c + 1;
    if (end === c + 1) for (let d = 0; end < tokens.length; end++) { if (isOne(tokens[end], ['(', '[', '{'])) d++; else if (isOne(tokens[end], [')', ']', '}']) && --d < 0) break; else if (!d && isPunct(tokens[end], ';')) break; }
    if (c < 0 || c > w || end < w || tokens.slice(k + 2, c).some((t) => isPunct(t, '||') || isPunct(t, '!') || isPunct(t, '?'))) continue;
    const init = tokens[k + 2]?.type === 'name' ? boundTo(ctx, from, k, tokens[k + 2].value) : null;
    if (tokens[k + 2]?.type === 'name' && !isOne(tokens[k + 3], [...EQUAL, ...UNEQUAL]) && (namesCaller(follow, ctx, [k + 2, c - 1]) || init && namesCaller(follow, ctx, init))) return yes(ctx, k, 'it runs only for a caller who is known');
  }
  return null;
}

const GUARD_PACKAGE = /^(?:express-jwt|express-oauth2-jwt-bearer|express-basic-auth|connect-ensure-login)$/;
const lets = (c) => c.args && c.ctx.tokens.slice(...c.args).some((t, k, all) => isName(t, 'credentialsRequired') && isName(all[k + 2], 'false') || isName(t, 'authRequired') && isName(all[k + 2], 'false'));

// Whether every next() of a layer comes after what test asks for.
function everyNext(follow, kind, layer, test) {
  const [on, made] = layer.bodies;
  // requireRole('staff'): the layer is what the function gives back.
  const { tokens } = on?.ctx ?? {};
  const called = made && tokens[on.range[0]].type === 'name' && isPunct(tokens[on.range[0] + 1], '(') && closing(tokens, on.range[0] + 1) === on.range[1];
  const body = called ? made : on;
  return body ? once(follow, `next:${kind}`, body.ctx, body.range, () => eachNext(body, test)) : null;
}
function eachNext({ ctx, range: [a, b] }, test) {
  let first = null;
  for (let k = a; k <= b; k++) {
    if (!isName(ctx.tokens[k], 'next') || !isPunct(ctx.tokens[k + 1], '(') || dot(ctx.tokens[k - 1]) || !isPunct(ctx.tokens[k + 2], ')')) continue;
    const got = test(ctx, a, k);
    if (!got?.proof) return null;
    if (!got.passes) first ??= got;
  }
  return first;
}
// Whether each next() of a layer has something before it that test finds.
export const nextOnlyAfter = (follow, layer, test) => !!everyNext(follow, 'some', layer, (ctx, a, k) => (test(ctx, a, k) ? { proof: true, at: spot(ctx, k) } : null));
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
// The middleware.ts whose matcher covers a route: each way out of it that lets a request on.
function byNext(follow, r, kind, test) {
  const file = r.kind === 'route' && r.middleware?.find((m) => m.file)?.file;
  const ctx = file ? follow.at(file) : null;
  const def = ctx && (follow.exported(ctx, 'middleware') ?? follow.exported(ctx, 'proxy') ?? follow.exported(ctx, 'default'));
  if (!def?.range) return null;
  return once(follow, `front:${kind}`, def.ctx, def.range, () => {
    const { tokens } = def.ctx;
    const o = bodyOf(def);
    if (o < 0) return null;
    const e = closing(tokens, o);
    let first = null;
    for (let k = o + 1; k <= e; k++) {
      if (k < e && !isName(tokens[k], 'return')) continue;
      let q = k; if (k < e) while (q < e && !isPunct(tokens[q], ';')) q++;
      if (k < e && tokens.slice(k, q).some((t, i, all) => isName(t, 'status') && all[i + 2]?.type === 'num' && Number(all[i + 2].value) >= 400 || isName(t, 'redirect'))) continue;
      const got = k === e && isPunct(tokens[k - 1], ';') && lastReturns(tokens, o, e) ? { proof: true, passes: true } : test(def.ctx, o + 1, k);
      if (!got?.proof) return null;
      if (!got.passes) first ??= got;
    }
    return first;
  });
}
// The last statement of a body is a return, so nothing falls out at its end.
function lastReturns(tokens, o, e) {
  let d = 0; let s = e - 2;
  for (; s > o; s--) { if (isOne(tokens[s], [')', ']', '}'])) d++; else if (isOne(tokens[s], ['(', '[', '{'])) d--; else if (!d && isPunct(tokens[s], ';')) break; if (!d && isPunct(tokens[s - 1], '}') && isName(tokens[s], 'return')) break; }
  return isName(tokens[s], 'return') || isName(tokens[s + 1], 'return');
}
const layersOf = (follow, home, r, uses) => { const all = r.kind ? [] : [...layersOn(follow, home, r), ...layersBefore(follow, home, r, uses)]; if (!r.kind) follow.outside(home.file, (l) => { all.push(l); return false; }); return all.filter(Boolean); };

// The same for the layers in front of a route alone.
export const strangersStopped = (follow, way) => byLayers(follow, way, (l) => layerProves(follow, l)) ?? byNext(follow, way.r, 'strangers', (c, a, k) => refusesStrangers(follow, c, a, k));

// Whether whoever gets to token w of a route is known.
export function callerFor(follow, { r, ctx, home, uses, layer = null }, w) {
  const { from } = r.handler;
  const layers = [...layer ? [layer] : [], ...layersOf(follow, home, r, uses)];
  const front = byLayers(follow, { r, home, uses, layer }, (l) => layerProves(follow, l)) ?? byNext(follow, r, 'strangers', (c, a, k) => refusesStrangers(follow, c, a, k));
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

// The package that made what a method is called on: stripe of new Stripe(key), here or in the file it comes from.
function madeOf(follow, ctx, c) {
  const on = c.chain.length > 1 && c.chain[0] ? follow.define(ctx, c.chain[0]) : null;
  if (on?.ext) return on.ext;
  if (!on?.range) return ctx.links?.imports.get(c.chain[0])?.spec ?? '';
  return callsIn(on.ctx.tokens, ...on.range).map((x) => on.ctx.links?.imports.get(x.chain[0])?.spec).find((x) => x && !x.startsWith('.')) ?? '';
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
  for (const c of calls) { const def = follow.target(ctx, c); const o = def?.range && depth < 2 ? bodyOf(def) : -1; if (o >= 0 && once(follow, 'program', { ...def.ctx, throwing: true }, def.range, () => programFor(follow, { ...def.ctx, throwing: true }, o + 1, closing(def.ctx.tokens, o), depth + 1))?.proof) return yes(ctx, c.at, 'a secret or a signature has to be right first'); const spec = def?.ext ?? (def ? '' : madeOf(follow, ctx, c)); if (SIGNED_BY.test(spec) && /^constructEvent(?:Async)?$|verify|validate/i.test(c.name)) return yes(ctx, c.at, 'the signature of the sender is checked first, and a wrong one stops it'); }
  return !depth && provedByProgram(follow, ctx, from, w) ? seems(spot(ctx, from), 'it seems to ask for a signature or a secret first, and that a wrong one is refused was not followed to the end') : null;
}

const ORIGIN = (t, k, all) => t.type === 'str' && /^(?:origin|sec-fetch-site|x-csrf-token|x-xsrf-token)$/i.test(t.value) || isName(t, 'origin') && dot(all[k - 1]) && isName(all[k - 2], 'headers');
const READS = ['GET', 'HEAD', 'OPTIONS'];
const isStr = (t, list) => t?.type === 'str' && list.includes(t.value);
// What is left of a condition once 'and it is no GET' is taken off.
function forWrites(tokens, [a, b]) {
  const cut = []; let depth = 0;
  for (let k = a; k <= b; k++) if (isOne(tokens[k], ['(', '[', '{'])) depth++; else if (isOne(tokens[k], [')', ']', '}'])) depth--; else if (!depth && isPunct(tokens[k], '||')) return eitherOf(tokens, [a, b]); else if (!depth && isPunct(tokens[k], '&&')) cut.push(k);
  if (!cut.length) return eitherOf(tokens, [a, b]);
  const all = [...cut, b + 1].map((e, i) => [i ? cut[i - 1] + 1 : a, e - 1]);
  const left = all.filter(([x, y]) => !(isName(tokens[y - 2], 'method') && isOne(tokens[y - 1], UNEQUAL) && isStr(tokens[y], READS)) && !(isPunct(tokens[x], '!') && onlyReads(tokens, [x + 1, y])));
  return left.length === 1 ? eitherOf(tokens, left[0]) : [];
}
// ['GET', 'HEAD', 'OPTIONS'].includes(req.method), or a list of them by name.
function onlyReads(tokens, [a, b]) {
  if (!tokens.slice(a, b + 1).some((t, k, all) => isName(t, 'method') && dot(all[k - 1]))) return false;
  const inc = tokens.findIndex((t, k) => k > a && k <= b && isName(t, ['includes', 'has']));
  const own = inc > 0 && tokens[a].type === 'name' && inc === a + 2 ? listAt(tokens, tokens[a].value) : [a, b];
  const words = own ? tokens.slice(own[0], own[1] + 1).filter((t) => t.type === 'str') : [];
  return words.length > 0 && words.every((t) => READS.includes(t.value)) && (inc > 0 || tokens.slice(a, b + 1).some((t) => isOne(t, EQUAL)));
}
function listAt(tokens, name) {
  const k = tokens.findIndex((t, i) => isName(t, name) && isName(tokens[i - 1], 'const') && isPunct(tokens[i + 1], '='));
  if (k < 0) return null;
  let e = k; while (e < tokens.length && !isPunct(tokens[e], ';')) e++;
  return [k + 2, e - 1];
}
// ok = site ? site === 'same-origin' : origin === OURS: every way it can hold is a comparison.
function holdsOnlyIfEqual(tokens, [a, b]) {
  const from = []; let depth = 0; let start = a; let asked = false;
  for (let k = a; k <= b + 1; k++) {
    if (k <= b && isOne(tokens[k], ['(', '[', '{'])) depth++; else if (k <= b && isOne(tokens[k], [')', ']', '}'])) depth--;
    else if (!depth && k <= b && isPunct(tokens[k], '?')) { asked = true; start = k + 1; } else if (!depth && (k > b || isPunct(tokens[k], '||') || asked && isPunct(tokens[k], ':'))) { from.push([start, k - 1]); start = k + 1; }
  }
  return from.length > 0 && from.every(([x, y]) => tokens.slice(x, y + 1).some((t, k, all) => isOne(t, EQUAL) && !NOTHING(all[k + 1]) || isName(t, ['includes', 'has']) && isPunct(all[k + 1], '(')) && !tokens.slice(x, y + 1).some((t) => isPunct(t, '!') || isOne(t, UNEQUAL)));
}
function refusesSites(ctx, from, w) {
  const { tokens } = ctx;
  const bound = (range, at, depth = 0) => [range, ...depth > 1 ? [] : flat(tokens, ...range).filter((t, k, all) => t.type === 'name' && !dot(all[k - 1])).map((t) => boundTo(ctx, from, at, t.value)).filter(Boolean).flatMap((x) => bound(x, at, depth + 1))];
  for (const { at, cond } of before(ctx, from, w).ifs) for (const [a, b] of forWrites(tokens, cond)) {
    const own = flat(tokens, a, b);
    if (!bound([a, b], at).some((x) => flat(tokens, ...x).some(ORIGIN))) continue;
    const held = isPunct(tokens[a], '!') && b === a + 1 ? boundTo(ctx, from, at, tokens[b].value) : null;
    const crossSite = own.some((t, k) => isOne(t, EQUAL) && isStr(own[k + 1], ['cross-site'])) && own.some((t) => t.type === 'str' && /^sec-fetch-site$/i.test(t.value));
    if (crossSite || held && holdsOnlyIfEqual(tokens, held) || own.some((t) => isOne(t, UNEQUAL)) && !own.some((t) => NOTHING(t)) || isPunct(own[0], '!') && own.some((t, k) => isName(t, ['includes', 'has', 'test']) && isPunct(own[k + 1], '('))) return yes(ctx, at, 'what another site sends is refused by its origin or for the want of a token');
  }
  return null;
}
// if (['GET'].includes(req.method)) return next(): it changes nothing.
function letsReadsBy({ tokens }, a, k) {
  let s = k; while (s > a && !isOne(tokens[s - 1], [';', '{', '}', ')'])) s--;
  if (isPunct(tokens[s - 1], '{')) s--;
  if (!isPunct(tokens[s - 1], ')')) return null;
  let o = s - 2; for (let d = 1; o > a; o--) { if (isPunct(tokens[o], ')')) d++; else if (isPunct(tokens[o], '(') && !--d) break; }
  return isName(tokens[o - 1], 'if') && onlyReads(tokens, [o + 1, s - 2]) ? { proof: true, passes: true } : null;
}
// Whether what another site sent is refused before token w.
export function sitesFor(follow, { r, ctx, home, uses }, w) {
  const layers = layersOf(follow, home, r, uses);
  const front = byLayers(follow, { r, home, uses }, (l) => {
    const p = l.packages.find((c) => /^(?:csurf|lusca|csrf-csrf|csrf-sync|tiny-csrf)$/.test(c.spec ?? ''));
    if (p) return { proof: true, at: { file: home.file, line: r.line }, says: `${p.spec} refuses what another site sends` };
    return everyNext(follow, 'sites', l, (c, a, k) => refusesSites(c, a, k) ?? letsReadsBy(c, a, k));
  }) ?? byNext(follow, r, 'sites', (c, a, k) => refusesSites(c, a, k));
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

// Words for whoever runs the place. An owner, a manager or a member can be a customer.
const RUNS_IT = /^(?:(?:super|site|platform|global|system|app)[-_ ]?)?admin(?:istrator)?s?$|^(?:staff|superuser|root|sysadmin)$/i;
const GROUP = /team|org(?:s|ani[sz]ation)?$|member|workspace|tenant|company|household/i;
const words = (tokens, a, b) => tokens.slice(a, b + 1).filter((t) => t.type === 'str').map((t) => t.value);
// Which roles get past, and whether it is a role in a group of customers alone.
function rankAsked(ctx, from, at, m) {
  const { tokens } = ctx;
  let a = m.from;
  let b = m.to;
  const init = a === b ? boundTo(ctx, from, at, tokens[a].value) : null;
  if (init) { [a, b] = init; while (a > from && !isName(tokens[a], ['const', 'let', 'var'])) a--; }
  const group = tokens.slice(a, b + 1).some((t) => t.type === 'name' && GROUP.test(t.value));
  const flag = FLAG.test(tokens[m.to].value);
  return { group, roles: flag ? ['admin'] : m.but?.type === 'str' ? [m.but.value] : isOne(tokens[m.to + 1], UNEQUAL) && tokens[m.to + 2]?.type === 'str' ? [tokens[m.to + 2].value] : null };
}
const FLAG = /admin|staff|superuser/i;
// isAdmin !== 0 lets in whoever is none.
const wantsFlag = (tokens, m) => { const v = m.but ?? (isOne(tokens[m.to + 1], COMPARE) ? tokens[m.to + 2] : null); return !v || (m.but || isOne(tokens[m.to + 1], UNEQUAL) ? /^(?:true|1|yes|y)$/i.test(v.value) : isName(v, 'false')); };
const RANK = /^(?:role|roles|rank|isAdmin|is_admin|admin|isStaff|is_staff|superuser|isSuperAdmin|userType|user_type)$/i;
// if (user.role !== 'admin') return, if (!session.user.isAdmin) throw.
// user.role !== role and !roles.includes(user.role), in what
// requireRole(role) gives back: the role is the function's own parameter.
function otherRank(tokens, [a, b]) {
  const param = (name) => tokens.some((t, k) => k < a && isName(t, name) && (isPunct(tokens[k - 1], '(') || isPunct(tokens[k - 1], '...') && isPunct(tokens[k - 2], '(')) && isPunct(tokens[k + 1], ')') && (isPunct(tokens[k + 2], '=>') || isPunct(tokens[k + 2], '{')));
  let e = a;
  while (dot(tokens[e + 1]) && tokens[e + 2]?.type === 'name') e += 2;
  if (e > a && isOne(tokens[e + 1], UNEQUAL) && e + 2 === b && tokens[b].type === 'name' && param(tokens[b].value)) return { from: a, to: e };
  if (isPunct(tokens[a], '!') && tokens[a + 1]?.type === 'name' && isPunct(tokens[a + 2], '.') && isName(tokens[a + 3], ['includes', 'has']) && isPunct(tokens[a + 4], '(') && isPunct(tokens[b], ')') && param(tokens[a + 1].value)) return { from: a + 5, to: b - 1 };
  return null;
}

function refusesOthersBut(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const part of eitherOf(tokens, cond)) {
      const m = missing(tokens, part) ?? otherRank(tokens, part);
      if (!m || !RANK.test(tokens[m.to].value) || FLAG.test(tokens[m.to].value) && !wantsFlag(tokens, m)) continue;
      const init = boundTo(ctx, from, at, tokens[m.from].value);
      if (namesCaller(follow, ctx, [m.from, m.to]) || init && namesCaller(follow, ctx, init)) return { ...yes(ctx, at, 'whoever is no administrator is refused first'), ...rankAsked(ctx, from, at, m) };
    }
  }
  for (const c of calls) {
    const def = follow.target(ctx, c);
    if (!def?.range || depth > 2) continue;
    const { ctx: at, range: [a, b] } = def;
    const o = isPunct(at.tokens[a], '{') ? a : at.tokens.findIndex((t, k) => k > a && k < b && isPunct(t, '{') && (isPunct(at.tokens[k - 1], ')') || isPunct(at.tokens[k - 1], '=>')));
    const got = o >= 0 && once(follow, 'admin', { ...at, throwing: true }, [a, b], () => refusesOthersBut(follow, { ...at, throwing: true }, o + 1, closing(at.tokens, o), depth + 1));
    const k = tokens.findIndex((t, i) => i >= c.at && isPunct(t, '('));
    if (got) return { ...yes(ctx, c.at, got.says), group: got.group, roles: got.roles ?? (k < 0 ? null : words(tokens, k, closing(tokens, k))) };
  }
  return null;
}
// Whether only the people who run the place get to token w; with anyRole, whether any role is asked for at all.
export function adminFor(follow, { r, ctx, home, uses }, w, named, anyRole = false) {
  const front = byLayers(follow, { r, home, uses }, (l) => {
    const got = everyNext(follow, 'admin', l, (c, a, k) => refusesOthersBut(follow, c, a, k));
    const on = l.bodies[0];
    return got && !got.roles && on ? { ...got, roles: words(on.ctx.tokens, ...on.range) } : got;
  });
  const got = front ?? refusesOthersBut(follow, ctx, r.handler.from, w);
  if (got) return anyRole || !got.group && got.roles?.length && got.roles.every((x) => RUNS_IT.test(x)) ? got
    : seems(got.at, `it asks for a role${got.roles?.length ? ` (${got.roles.slice(0, 3).join(', ')})` : ''}${got.group ? ' in a team or an organisation' : ''}, and whether only those who run the place have it was not seen`);
  return null
    ?? (named ? seems({ file: home.file, line: r.line }, 'something in front of it is named like a check for an administrator, and that it refuses the others was not followed') : null);
}

const WHOSE = /(?:^|_)(?:id|uid|sub|e?mail|username|login|address|wallet)$|(?:Id|ID|Uid|UID|Email|Address|UserName|Username)$|^(?:user|caller|me|viewer|currentUser|account)$/;
const RECORDS = /owner|author|creat|user|account|member|customer|client|seller|buyer|holder|by$/i;
// The last word of tokens a..b that says what the value is: id of String(req.user.id), userId of o.userId.toString().
const lastWord = (tokens, a, b) => { const all = flat(tokens, a, b); const own = all.filter((t, k) => t.type === 'name' && !isPunct(all[k + 1], '(')); return (own.at(-1) ?? all.findLast((t) => t.type === 'name'))?.value ?? ''; };
// Something that tells one person from another, and not their currency or their role.
function tellsWho(ctx, from, at, [a, b], also = null, own = ctx.tokens) {
  const said = (w) => WHOSE.test(w) || !!also?.test(w);
  const word = lastWord(own, a, b);
  if (said(word)) return true;
  const init = own[a]?.type === 'name' && !dot(own[a + 1]) ? boundTo(ctx, from, at, own[a].value) : null;
  return !!init && said(lastWord(ctx.tokens, ...init));
}
const WHO = /^(?:user|session|currentUser|caller|viewer|me|account|auth|claims|principal|actor|userId|user_id|uid|authUserId|currentUserId|sessionUserId)$/i;
// Whether tokens a..b are the caller's own id: req.user.id, session.user.id, userId = auth().
function callersId(follow, ctx, from, at, [a, b], own = ctx.tokens) {
  let k = a;
  while (isPunct(own[k], '(') || isName(own[k], ['String', 'Number', 'await'])) k++;
  if (own[k]?.type !== 'name') return false;
  // user.id ?? req.body.id lets the caller choose where there is no user.
  if (own.slice(k, b + 1).some((t) => isOne(t, ['??', '||', '?']))) return false;
  if (own === ctx.tokens ? namesCaller(follow, ctx, [k, b]) : SET_HERE(own, k)) return true;
  const init = boundTo(ctx, from, at, own[k].value);
  return init ? namesCaller(follow, ctx, init) : own === ctx.tokens && !!ctx.known?.has(own[k].value);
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
      for (const [x, y] of [sides, [...sides].reverse()]) if (test(x, at) && callersId(follow, ctx, from, at, y) && tellsWho(ctx, from, at, y) && tellsWho(ctx, from, at, x, RECORDS)) return yes(ctx, at, 'it is held to whoever is calling first, and any other is refused');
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
    const params = p >= 0 && o > 0 ? parts(own, p, closing(own, p)) : [];
    const param = params[n];
    if (!param || own[param[0]].type !== 'name') continue;
    const name = own[param[0]].value;
    // What the caller's own session is called in there.
    const known = new Set(parts(tokens, ...c.args).flatMap((x, i) => (i !== n && params[i] && own[params[i][0]].type === 'name' && callersId(follow, ctx, from, c.at, x) ? [own[params[i][0]].value] : [])));
    const at = { ...def.ctx, throwing: true, known };
    const says = ([a, b]) => own.slice(a, b + 1).some((t, k, all) => isName(t, name) && !dot(all[k - 1]));
    if (heldToThem(follow, at, o + 1, closing(own, o), (x, i) => { const init = own[x[0]]?.type === 'name' ? boundTo(at, o + 1, i, own[x[0]].value) : null; return says(x) || !!init && says(init); }, depth + 1)) return yes(ctx, c.at, 'it is held to whoever is calling first, and any other is refused');
  }
  return null;
}
// where id = $1 and user_id = $2, with the caller given for $2: each row it
// takes has to be theirs. An or, or a second select, may let others in.
const OWNED_BY = /(?:^|[\s(."])((?:user|owner|author|account|creator|customer|member|seller|buyer)_?(?:id)?|created_by|createdBy)"?\s*=\s*(\$(\d+)|\?|\$\{\})/gi;
function ownedInText(follow, ctx, from, [a, b]) {
  const { tokens } = ctx;
  for (let k = a; k <= b; k++) {
    if (!['str', 'tpl'].includes(tokens[k].type)) continue;
    const text = tokens[k].value;
    const where = text.search(/\bwhere\b/i);
    if (where < 0 || /\bor\b|\bunion\b|\bnot\b/i.test(text.slice(where)) || (text.match(/\bselect\b/gi)?.length ?? 0) > 1) continue;
    for (const m of text.slice(where).matchAll(OWNED_BY)) {
      const i = where + m.index + m[0].length;
      const before = (re) => text.slice(0, i).match(re)?.length ?? 0;
      if (m[2] === '${}') {
        const hole = tokens[k].holes?.[before(/\$\{\}/g) - 1];
        if (hole?.length && callersId(follow, ctx, from, k, [0, hole.length - 1], hole) && tellsWho(ctx, from, k, [0, hole.length - 1], null, hole)) return yes(ctx, k, 'the row is asked for by whoever is calling too');
        continue;
      }
      if (!isPunct(tokens[k + 1], ',') || !isPunct(tokens[k + 2], '[')) continue;
      const given = parts(tokens, k + 2, closing(tokens, k + 2))[m[3] ? Number(m[3]) - 1 : before(/\?/g) - 1];
      if (given && callersId(follow, ctx, from, k, given) && tellsWho(ctx, from, k, given)) return yes(ctx, k, 'the row is asked for by whoever is calling too');
    }
  }
  return null;
}
// where: { id, userId: user.id }: the row is asked for by its owner too.
export function askedByOwner(follow, ctx, from, [a, b]) {
  const { tokens } = ctx;
  const inText = ownedInText(follow, ctx, from, [a, b]);
  if (inText) return inText;
  for (let k = a; k <= b; k++) {
    if (tokens[k].type !== 'name' || dot(tokens[k - 1]) || !isPunct(tokens[k + 1], ':') || !/(?:user|owner|author|account|creator|customer|member|org\w*|team|tenant|workspace)_?(?:id)?$/i.test(tokens[k].value)) continue;
    let d = 0; let e = k + 2;
    for (; e <= b; e++) { if (isOne(tokens[e], ['(', '[', '{'])) d++; else if (isOne(tokens[e], [')', ']', '}']) && --d < 0) break; else if (!d && isPunct(tokens[e], ',')) break; }
    let o = 0; let orIn = false;
    for (let q = k; q >= a; q--) if (isName(tokens[q], ['OR', 'or', '$or', 'NOT', 'data', 'select', 'set'])) { orIn = true; break; } else if (isPunct(tokens[q], '{') && o++ > 1) break;
    if (!orIn && callersId(follow, ctx, from, k, [k + 2, e - 1]) && tellsWho(ctx, from, k, [k + 2, e - 1])) return yes(ctx, k, 'the row is asked for by whoever is calling too');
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

const TALLY = ['get', 'incr', 'increment', 'count', 'hincrby', 'zcard', 'attempts', 'failedAttempts', 'failed_attempts'];
const KEPT = ['get', 'filter', 'findMany', 'query', 'select', 'zrange', 'lrange'];
const ADDS = ['incr', 'increment', 'hincrby', 'zadd', 'set', 'push', 'lpush', 'rpush', 'create', 'insert', 'add'];
const SENT = ['req', 'request', 'body', 'params'];
const adds = (all) => all.some((t, k) => isOne(t, ['++', '+=']) || isName(t, ADDS) && isPunct(all[k + 1], '('));
// count > 5, or 5 < count: a number of tries, above what is allowed.
function tooHigh(ctx, from, at, [a, b], low = false) {
  const { tokens } = ctx;
  if (isPunct(tokens[a], '!')) return false;
  const k = tokens.findIndex((t, i) => i > a && i < b && isOne(t, ['>', '>=', '<', '<=']));
  if (k < 0) return false;
  const [x, y] = isOne(tokens[k], ['>', '>=']) !== low ? [[a, k - 1], [k + 1, b]] : [[k + 1, b], [a, k - 1]];
  while (isPunct(tokens[x[0]], '(')) x[0]++;
  const root = tokens[x[0]];
  if (root?.type !== 'name' || isName(root, SENT)) return false;
  const init = boundTo(ctx, from, at, root.value);
  const all = [...flat(tokens, ...x), ...init ? flat(tokens, ...init) : []];
  if (init && isName(tokens[init[0]], SENT)) return false;
  return (all.some((t) => isName(t, TALLY)) || isName(tokens[x[1]], 'length') && all.some((t) => isName(t, KEPT))) && !flat(tokens, ...y).some((t) => isName(t, [...TALLY, ...SENT]));
}
// Whether tokens a..b hold where there are too many tries: the comparison, or a function here that answers with it.
function manyIf(follow, ctx, from, at, [a, b], depth = 0) {
  const { tokens } = ctx;
  if (tooHigh(ctx, from, at, [a, b])) return true;
  const no = isPunct(tokens[a], '!');
  const k = no ? a + 1 : a;
  const init = tokens[k]?.type === 'name' && b === k ? boundTo(ctx, from, at, tokens[k].value) : null;
  let [x, y] = init ?? [k, b];
  while (isPunct(tokens[x], '(') || isName(tokens[x], 'await')) x++;
  const c = callsIn(tokens, x, y).find((q) => q.start === x);
  const def = c && depth < 3 ? follow.target(ctx, c) : null;
  return !!def?.range && answersLimit(follow, def, no, depth + 1);
}
// tooMany(ip), or allow(ip) where low is set: what it answers with is that comparison, or it says so where that holds.
function answersLimit(follow, def, low, depth) {
  const { ctx, range } = def;
  const { tokens } = ctx;
  if (!adds(follow.reach(ctx, range, def.within ?? null).bodies.flatMap((x) => flat(x.ctx.tokens, ...x.range)))) return false;
  const o = bodyOf(def);
  const holds = (at, g) => (low ? tooHigh(ctx, o + 1, at, g, true) : manyIf(follow, ctx, o + 1, at, g, depth));
  if (o < 0) { const g = tokens.findIndex((t, k) => k >= range[0] && k < range[1] && isPunct(t, '=>')); return g > 0 && holds(g, [g + 1, range[1]]); }
  const end = closing(tokens, o);
  const gives = [];
  for (let k = o; k < end; k++) if (isName(tokens[k], 'return')) { let e = k + 1; for (let d = 0; e < end; e++) { if (isOne(tokens[e], ['(', '[', '{'])) d++; else if (isOne(tokens[e], [')', ']', '}']) && --d < 0 || !d && isPunct(tokens[e], ';')) break; } gives.push([k, k + 1, e - 1]); }
  const is = ([, a, b], word) => b < a || a === b && (word ? isName(tokens[a], 'true') : NOTHING(tokens[a]));
  const rest = (g) => gives.every((x) => x === g || is(x, low) && x[2] >= x[1] || !low && is(x));
  return gives.some((g) => holds(g[0], [g[1], g[2]]) && rest(g))
    || before(ctx, o + 1, end).ifs.some(({ at, cond, leave }) => { const g = gives.find((x) => x[0] === leave[0]); return !!g && is(g) === low && eitherOf(tokens, cond).some((p) => manyIf(follow, ctx, o + 1, at, p, depth)) && rest(g); });
}
// if (team.role !== 'owner') return: whoever has too low a role in the group never comes to token w.
const RANKED = /^(?:roles?|permissions?|is_?owner|is_?admin|owner_?id|owner|created_?by(?:_?id)?|access_?level|scopes?)$/i;
export function rankRefused(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const [a, b] of eitherOf(tokens, cond)) {
      const bare = tokens[a + 1]?.type === 'name' && b === a + 1 ? boundTo(ctx, from, at, tokens[b].value) : null;
      const all = [...flat(tokens, a, b), ...bare ? flat(tokens, ...bare) : []];
      const no = isPunct(tokens[a], '!') && !flat(tokens, a, b).some((t) => isOne(t, UNEQUAL));
      if (all.some((t) => t.type === 'name' && RANKED.test(t.value)) && (no || all.some((t) => isOne(t, UNEQUAL)) && !all.some(NOTHING))) return yes(ctx, at, 'whoever has too low a role in the group is refused first');
    }
  }
  for (const c of calls) {
    const def = depth < 2 ? follow.target(ctx, c) : null;
    const o = def?.range ? bodyOf(def) : -1;
    if (o >= 0 && once(follow, 'rank', { ...def.ctx, throwing: true }, def.range, () => rankRefused(follow, { ...def.ctx, throwing: true }, o + 1, closing(def.ctx.tokens, o), depth + 1))) return yes(ctx, c.at, 'whoever has too low a role in the group is refused first');
  }
  return null;
}
export const rankFor = (follow, way, w) => byLayers(follow, way, (l) => everyNext(follow, 'rank', l, (c, a, k) => rankRefused(follow, c, a, k))) ?? rankRefused(follow, way.ctx, way.r.handler.from, w);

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
  // A limiter answers with { success }, and the answer itself always holds.
  const asksIt = ([a, b], init) => flat(tokens, a, b).some((t) => isName(t, ['success', 'allowed'])) || !!init && isPunct(tokens[init[0] - 1], '=') && isPunct(tokens[init[0] - 2], '}');
  const answers = (part, init, range) => callsIn(tokens, ...range).some((c) => counter(c) && (c.name !== 'limit' || c.chain.length < 2 || asksIt(part, init)));
  for (const { at, cond } of holding(ctx, from, w)) {
    const all = flat(tokens, ...cond);
    if (['!', '||', '??', '?', ...UNEQUAL].some((p) => all.some((t) => isPunct(t, p)))) continue;
    const first = tokens.findIndex((t, k) => k >= cond[0] && k <= cond[1] && t.type === 'name');
    const init = first >= 0 ? boundTo(ctx, from, at, tokens[first].value) : null;
    if (asksIt(cond, init) && callsIn(tokens, ...(init ?? cond)).some(counter)) return yes(ctx, at, 'tries are counted, and it runs only while there are any left');
  }
  for (const { at, cond } of ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const k = isPunct(tokens[a], '!') ? a + 1 : a;
    const init = tokens[k]?.type === 'name' ? boundTo(ctx, from, at, tokens[k].value) : null;
    const range = init ?? [k, b];
    if (isPunct(tokens[a], '!') && answers([a, b], init, range)) return yes(ctx, at, 'tries are counted, and turned away once there are too many');
    if (!tooHigh(ctx, from, at, [a, b]) && manyIf(follow, ctx, from, at, [a, b])) return yes(ctx, at, 'tries are counted, and turned away once there are too many');
    if (tooHigh(ctx, from, at, [a, b]) && (adds(flat(tokens, from, w)) || adds(follow.reach(ctx, [from, w]).bodies.flatMap((x) => flat(x.ctx.tokens, ...x.range))))) return yes(ctx, at, 'tries are counted, and turned away once there are too many');
  }
  for (const c of calls) {
    if (c.name === 'consume' && counter(c)) return yes(ctx, c.at, 'tries are counted, and turned away once there are too many');
    const def = depth < 2 ? follow.target(ctx, c) : null;
    const o = def?.range ? bodyOf(def) : -1;
    if (o >= 0 && def.ctx.tokens.slice(o, closing(def.ctx.tokens, o)).some((t) => isName(t, 'throw')) && once(follow, 'limit', { ...def.ctx, throwing: true }, def.range, () => limitIn(follow, { ...def.ctx, throwing: true }, o + 1, closing(def.ctx.tokens, o), depth + 1))) return yes(ctx, c.at, 'tries are counted, and turned away once there are too many');
  }
  return null;
}

// if (url.hostname !== 'api.example.com') return, if (!HOSTS.has(url.hostname)) throw, of the address in tokens to.
export function hostHeld(ctx, from, w, isHost, to) {
  const { tokens } = ctx;
  const text = (a, b) => tokens.slice(a, b + 1).map((t) => t.value).join(' ');
  const goes = text(...to);
  const root = tokens.slice(to[0], to[1] + 1).find((t) => t.type === 'name' && !isName(t, ['String', 'new', 'URL']))?.value;
  const given = root && boundTo(ctx, from, w, root);
  const same = (name, at) => {
    if (tokens.some((t, k) => k > at && k < w && isName(t, name) && !dot(tokens[k - 1]) && isPunct(tokens[k + 1], '='))) return false;
    if (name === root) return true;
    const init = boundTo(ctx, from, at, name);
    return !!init && (text(...init).includes(`( ${goes} `) || !!given && text(...init) === text(...given));
  };
  for (const { at, cond } of before(ctx, from, w).ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const k = tokens.findIndex((t, i) => i > a && i <= b && t.type === 'name' && isHost.test(t.value) && dot(tokens[i - 1]));
    if (k < 0) continue;
    let s = k;
    while (dot(tokens[s - 1]) && tokens[s - 2]?.type === 'name') s -= 2;
    const made = isPunct(tokens[s - 2], ')') && text(a, k).includes(`URL ( ${goes} )`);
    if (!made && (tokens[s].type !== 'name' || !same(tokens[s].value, at))) continue;
    const u = tokens.findIndex((t, i) => i >= a && i <= b && isOne(t, UNEQUAL));
    const listed = isPunct(tokens[a], '!') && tokens.findIndex((t, i) => i > a && i < k && isName(t, ['includes', 'has']) && isPunct(tokens[i + 1], '('));
    const against = u >= 0 ? (u > k ? [u + 1, b] : [a, u - 1]) : listed > 0 ? [a + 1, listed - 2] : null;
    if (!against) continue;
    const own = flat(tokens, ...against);
    const init = own[0]?.type === 'name' ? boundTo(ctx, from, at, own[0].value) : null;
    if ([...own, ...init ? flat(tokens, ...init) : []].some((t) => NOTHING(t) || isName(t, SENT))) continue;
    return yes(ctx, at, 'any host that is not on the list is refused first');
  }
  return null;
}

// Packages that answer with true or false, and those that throw for a wrong proof.
const ANSWERS = /^(?:bcrypt(?:js)?|bcrypt-ts|@node-rs\/(?:bcrypt|argon2)|argon2|oslo|otplib|speakeasy|@simplewebauthn\/)/;
const THROWS = /^(?:google-auth-library|jose|jsonwebtoken|firebase-admin|openid-client|apple-signin|@oslojs\/)/;
const JUDGES = /^(?:compare(?:Sync)?|verify\w*|check|validate|jwtVerify|callback|grant|authorizationCodeGrant)$/;
const packageOf = (follow, ctx, c) => { const def = follow.target(ctx, c); return def?.range ? '' : def?.ext ?? madeOf(follow, ctx, c); };
// The package whose answer tokens a..b hold: a call, a name bound to one, or a function here that gives back nothing else.
function judgedBy(follow, ctx, from, at, [a, b], depth = 0) {
  const { tokens } = ctx;
  while (isPunct(tokens[a], '(') && closing(tokens, a) === b) { a++; b--; }
  const bare = tokens[a]?.type === 'name' && (a === b || dot(tokens[a + 1]) && b === a + 2) ? boundTo(ctx, from, at, tokens[a].value) : null;
  let [x, y] = bare ?? [a, b];
  if (isName(tokens[x], 'await')) x++;
  const c = callsIn(tokens, x, y).find((q) => q.start === x);
  if (!c?.args || c.args[1] < y - 1) return '';
  const spec = packageOf(follow, ctx, c);
  if (spec) return ANSWERS.test(spec) && JUDGES.test(c.name) && (!/simplewebauthn/.test(spec) || isName(tokens[b], 'verified')) ? spec : '';
  const def = follow.target(ctx, c);
  if (!def?.range || depth > 2) return '';
  const own = def.ctx.tokens;
  const o = bodyOf(def);
  if (o < 0) { const g = own.findIndex((t, k) => k >= def.range[0] && k < def.range[1] && isPunct(t, '=>')); return g < 0 ? '' : judgedBy(follow, def.ctx, g, g + 1, [g + 1, def.range[1]], depth + 1); }
  const all = [];
  for (let k = o; k < closing(own, o); k++) if (isName(own[k], 'return')) { let e = k + 1; while (!isPunct(own[e], ';') && !isPunct(own[e], '}')) e++; if (e > k + 1 && !(e === k + 2 && NOTHING(own[k + 1]))) all.push(judgedBy(follow, def.ctx, o + 1, k, [k + 1, e - 1], depth + 1)); }
  return all.length && all.every(Boolean) ? all[0] : '';
}
// A password, a code or a token that a package judges, where a wrong one never comes to token w.
export function proofAsked(follow, ctx, from, w, issues, depth = 0) {
  const { tokens } = ctx;
  const says = (at, spec) => yes(ctx, at, `${spec} is asked first whether the proof that was sent is right`);
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const [a, b] of eitherOf(tokens, cond)) {
      const spec = isPunct(tokens[a], '!') ? judgedBy(follow, ctx, from, at, [a + 1, b]) : isOne(tokens[b - 1], EQUAL) && isName(tokens[b], 'false') ? judgedBy(follow, ctx, from, at, [a, b - 2]) : '';
      if (spec) return says(at, spec);
    }
  }
  if (!ctx.throwing) for (const { at, cond: [a, b] } of holding(ctx, from, w)) {
    const all = flat(tokens, a, b);
    if (['||', '??', '?'].some((p) => all.some((t) => isPunct(t, p)))) continue;
    const cut = [a - 1, ...tokens.flatMap((t, k) => (k > a && k < b && isPunct(t, '&&') ? [k] : [])), b + 1];
    for (let i = 1; i < cut.length; i++) { const spec = judgedBy(follow, ctx, from, at, [cut[i - 1] + 1, cut[i] - 1]); if (spec) return says(at, spec); }
  }
  for (const c of calls) {
    const spec = packageOf(follow, ctx, c);
    // With a function to call back it hands the error on, and throws nothing.
    if (THROWS.test(spec) && JUDGES.test(c.name) && !flat(tokens, ...c.args).some((t) => isPunct(t, '=>') || isName(t, 'function'))) return says(c.at, spec);
    const def = depth < 2 ? follow.target(ctx, c) : null;
    const o = def?.range ? bodyOf(def) : -1;
    if (o >= 0 && once(follow, 'judged', { ...def.ctx, throwing: true }, def.range, () => proofAsked(follow, { ...def.ctx, throwing: true }, o + 1, closing(def.ctx.tokens, o), null, depth + 1))) return says(c.at, 'a function here');
  }
  // The function that makes the session asks for the proof itself.
  const last = issues && depth < 3 ? callsIn(tokens, w, w + 1).find((c) => c.at === w) : null;
  const def = last && follow.target(ctx, last);
  const o = def?.range ? bodyOf(def) : -1;
  if (o < 0) return null;
  const inner = callsIn(def.ctx.tokens, o + 1, closing(def.ctx.tokens, o)).find((c) => issues(def.ctx, c));
  return inner ? proofAsked(follow, def.ctx, o + 1, inner.at, issues, depth + 1) : null;
}

const PAID = ['paid', 'succeeded', 'complete', 'completed', 'COMPLETED', 'no_payment_required', 'captured'];
const PAYMENTS = /^(?:stripe|@stripe\/|razorpay|@paypal\/|square|@lemonsqueezy\/|@paddle\/|@polar-sh\/|@mollie\/|braintree)/;
// const session = await stripe.checkout.sessions.retrieve(id); if (session.payment_status !== 'paid') return.
export function paidFor(follow, ctx, from, w) {
  const { tokens } = ctx;
  for (const { at, cond } of before(ctx, from, w).ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const u = tokens.findIndex((t, k) => k > a && k < b && isOne(t, UNEQUAL));
    if (u < 0 || !isName(tokens[u - 1], ['status', 'payment_status', 'paymentStatus', 'state']) || !isStr(tokens[u + 1], PAID) || tokens[a].type !== 'name') continue;
    const init = boundTo(ctx, from, at, tokens[a].value);
    if (init && callsIn(tokens, ...init).some((c) => { const def = follow.target(ctx, c); const ext = def?.ext ?? ctx.links?.imports.get(c.chain[0])?.spec ?? ''; return /^(?:retrieve|capture|fetch|get)$/.test(c.name) && c.chain.length > 1 && (PAYMENTS.test(ext) || !!def?.range || madeWith(follow, ctx, c.chain[0])); })) return yes(ctx, at, 'the payment is looked up first, and one that is not paid is refused');
  }
  return null;
}
// const stripe = new Stripe(key), here or in the file it is imported from.
function madeWith(follow, ctx, name) {
  const on = follow.define(ctx, name);
  return !!on?.range && callsIn(on.ctx.tokens, ...on.range).some((x) => PAYMENTS.test(on.ctx.links?.imports.get(x.chain[0])?.spec ?? ''));
}
