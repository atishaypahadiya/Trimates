// What the code in front of a place shows, and how surely: { proof, at, says }.
// proof is true only where every way to the place passes a refusal that hangs
// on the thing itself, and where what it hangs on was read.

import { closing, flat, isName, isPunct, parts } from './js.js';
import { callsIn, expressionEnd } from './follow.js';
import { projectOf } from './refs.js';
import { authMiddleware, authenticatedAt, middlewareOf } from './routes.js';
import { asksWho, before, bodyEnd, boundTo, callerKnown, holding, layersBefore, layersOn, limits, provedByProgram, textsOf, turnsOthersAway } from './guards.js';
import { likeALimit } from './sentences.js';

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

// The first of several answers that is a proof, or else the first sign.
export const bestOf = (...answers) => answers.find((a) => a?.proof) ?? answers.find(Boolean) ?? null;

// A proof for one place in a route says nothing of the next: a refusal that stands in a branch keeps nobody
// from what comes after the branch. Proved only where it is proved for every place.
export function everyPlace(ctx, places, prove) {
  const all = [...new Set(places)].sort((a, b) => a - b).map((k) => [k, prove(k)]);
  const open = all.find(([, got]) => !got?.proof);
  if (!open) return all[0]?.[1] ?? null;
  return all.some(([, got]) => got?.proof) ? seems(spot(ctx, open[0]), 'one place in it is held to this, and that the next is too was not seen') : open[1];
}

// Where a handler does something for whoever calls: it writes, runs a function of the database, or answers with
// anything but a refusal. A check at the end of a handler says nothing of what was done before it.
export function acts(ctx, from, to) {
  const { tokens } = ctx;
  const refusal = (a, b) => tokens.slice(a, b + 1).some((t) => t.type === 'num' && /^[45]\d\d$/.test(t.value));
  const got = callsIn(tokens, from, to).filter((c) => {
    if (!dot(tokens[c.at - 1])) return false;
    if (/^(?:insert|update|upsert|delete|remove|destroy|create)(?:One|Many)?$|^(?:rpc|save)$/.test(c.name) || /^(?:query|execute|exec|run|raw)$/.test(c.name) && /^\s*(?:with|insert|update|delete|merge|truncate)\b/i.test(tokens[c.args[0]]?.value ?? '')) return true;
    return /^(?:json|send|sendFile|render|download)$/.test(c.name) && !refusal(c.start, c.args[1]);
  }).map((c) => c.at);
  return got.length ? got : [to];
}

// Every index that find gives from a on, up to b; b itself, which stands for the end, only where there is no other.
export function eachFrom(a, b, find) {
  const got = [];
  for (let next = a, k = find(next); k !== null && k >= next && k <= b; k = find(next)) { got.push(k); next = k + 1; }
  return got.length > 1 ? got.filter((k) => k < b) : got;
}

const SESSIONS = /^(?:next-auth|@auth\/|@clerk\/|@supabase\/|better-auth|iron-session|lucia|@workos-inc\/authkit|@kinde-oss\/|@auth0\/|@stackframe\/|supertokens)/;
const TOKENS = /^(?:@nestjs\/jwt|jsonwebtoken|jose|@tsndr\/cloudflare-worker-jwt|firebase-admin|google-auth-library|paseto)/;
const GIVES = /^(?:auth|getToken|getServerSession|getSession|currentUser|getUser|getAuth|validateRequest|validateSession|withAuth|getIronSession|verifySession|unstable_getServerSession|getClaims)$/;
const CHECKS = /^(?:verify|verifyAsync|jwtVerify|verifyIdToken|verifySessionCookie|decrypt|jwtDecrypt|unsealData)$/;
const STORES = /^(?:findUnique|findFirst|findOne|findById|findByPk|get|query|execute|first|one|oneOrNone|single|maybeSingle|hget|select|from|getSession|validateSession)$/;

// The parts of a condition that all have to hold: a && b. None where one of several is enough.
function allOf(tokens, [a, b]) {
  const out = [];
  let start = a;
  for (let k = a; k <= b; k++) {
    if (isOne(tokens[k], ['||', '??', '?', ','])) return [];
    if (isPunct(tokens[k], '&&')) { out.push([start, k - 1]); start = k + 1; } else if (['(', '[', '{'].some((p) => isPunct(tokens[k], p))) { k = closing(tokens, k); if (k < 0) return []; }
  }
  return [...out, [start, b]];
}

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
  for (let k = a; k <= b; k++) if (SET_HERE(tokens, k) && !dot(tokens[k - 1]) && !pickedByCaller(follow, ctx)) return true;
  return callsIn(tokens, a, b).some((c) => {
    const def = follow.target(ctx, c, follow.classAround(ctx, a));
    if (!settles(follow, ctx, c, def)) return false;
    if (def?.ext) return givesSession(def.ext, c.name) || TOKENS.test(def.ext) && CHECKS.test(c.name);
    if (!def && madeByLibrary(follow, ctx, c)) return true;
    if (!def) return knowsCallers(follow, ctx) && (c.name === 'getUser' && c.chain.at(-2) === 'auth' || CHECKS.test(c.name) && c.chain.length > 1 && /auth|jwt/i.test(c.chain.slice(0, -1).join('.')));
    if (!def.range || depth > 3) return false;
    return once(follow, 'names', def.ctx, def.range, () => givesOne(follow, def));
  });
}
export const asksForCaller = (follow, ctx, c) => namesCaller(follow, ctx, [c.start, c.args ? c.args[1] + 1 : c.at]);
// supabase.auth.getSession() on a server hands back what the cookie claims, unverified.
const givesSession = (spec, name) => SESSIONS.test(spec) && GIVES.test(name) && !(/supabase/.test(spec) && name === 'getSession');
const CALLER_LIB = /['"](?:next-auth|@auth\/|@clerk\/|@supabase\/|better-auth|jsonwebtoken|jose|firebase-admin|google-auth-library|paseto|@fastify\/jwt|hono\/jwt)/;
function knowsCallers(follow, ctx) {
  const project = projectOf(follow.root, ctx.file) ?? '.';
  const kept = (follow.callerLibs ??= new Map());
  if (!kept.has(project)) kept.set(project, textsOf(follow, project).some(({ text }) => CALLER_LIB.test(text)));
  return kept.get(project);
}

// An unawaited promise always holds: if (!checkUser(req)) refuses nobody, and one that would throw stops nothing.
const AT_ONCE = /^(?:jsonwebtoken|stripe|svix|standardwebhooks|twilio|otplib|speakeasy)$/;
function settles(follow, ctx, c, def) {
  const { tokens } = ctx;
  let k = c.start - 1;
  while (isPunct(tokens[k], '(')) k--;
  if (isName(tokens[k], 'await')) return true;
  // await Promise.all([auth(), load()])
  for (let q = k, d = 0; q > k - 200 && q > 0; q--) { if (isOne(tokens[q], [')', ']', '}'])) d++; else if (isOne(tokens[q], ['(', '[', '{']) && --d < 0) { if (isPunct(tokens[q], '[') && isPunct(tokens[q - 1], '(') && isName(tokens[q - 2], 'all') && isName(tokens[q - 5], 'await')) return true; break; } }
  if (def?.range) return !later(follow, def);
  if (/Sync$/.test(c.name)) return true;
  if (def?.ext) return AT_ONCE.test(def.ext) && !/Async$/.test(c.name);
  return c.chain[0] === 'jwt';
}
// Whether a function here answers with a promise.
function later(follow, { ctx, range: [a, b] }, depth = 0) {
  const { tokens } = ctx;
  for (let k = a, n = 0; k >= 0 && n < 5; k--, n++) { if (isName(tokens[k], 'async')) return true; if (k < a && isOne(tokens[k], [';', '}', '{', '=', ','])) break; }
  return depth < 3 && callsIn(tokens, a, b).some((c) => {
    if (!isName(tokens[c.start - 1], 'return') && !isPunct(tokens[c.start - 1], '=>')) return false;
    const def = follow.target(ctx, c);
    return def?.range ? later(follow, def, depth + 1) : !!def?.ext && !settles(follow, ctx, c, def);
  });
}

// req.user = req.headers['x-user'], or of a token that was only decoded: whoever sends it picks who they are.
const SETS_CALLER = /\b(?:req|request|ctx|context|res|c)\.(?:user|auth|currentUser|userId|account|session\.\w+|locals\.\w+|state\.\w+)\s*=(?!=)/;
const AS_SENT = ['headers', 'header', 'body', 'query', 'params', 'cookies', 'decode', 'decodeJwt', 'jwtDecode'];
function pickedByCaller(follow, ctx) {
  const project = projectOf(follow.root, ctx.file) ?? '.';
  const kept = (follow.picked ??= new Map());
  if (kept.has(project)) return kept.get(project);
  kept.set(project, false);
  const got = textsOf(follow, project).some(({ file, text }) => {
    const at = SETS_CALLER.test(text) ? follow.at(file) : null;
    if (!at) return false;
    return at.tokens.some((t, k) => {
      if (!SET_HERE(at.tokens, k) || dot(at.tokens[k - 1])) return false;
      let e = k; while (dot(at.tokens[e + 1])) e += 2;
      if (!isPunct(at.tokens[e + 1], '=')) return false;
      const seen = [[e + 2, expressionEnd(at.tokens, e + 2)]];
      for (let i = 0; i < seen.length && i < 12; i++) for (let q = seen[i][0]; q <= seen[i][1]; q++) if (at.tokens[q].type === 'name' && !dot(at.tokens[q - 1])) { const init = boundTo(at, Math.max(0, k - 600), seen[i][0], at.tokens[q].value); if (init && !seen.some((x) => x[0] === init[0])) seen.push(init); }
      return seen.some(([x, y]) => flat(at.tokens, x, y).some((q) => isName(q, AS_SENT))) && !seen.some((x) => verifies(follow, at, x));
    });
  });
  kept.set(project, got);
  return got;
}
const verifies = (follow, ctx, [a, b]) => callsIn(ctx.tokens, a, b).some((c) => { const def = follow.target(ctx, c, follow.classAround(ctx, a)); return def?.ext ? givesSession(def.ext, c.name) || TOKENS.test(def.ext) && CHECKS.test(c.name) : def?.range ? once(follow, 'names', def.ctx, def.range, () => givesOne(follow, def)) : CHECKS.test(c.name) && c.chain.length > 1 || c.name === 'getUser' && c.chain.at(-2) === 'auth'; });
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
const SESSIONLIKE = /session|token|api_?key|\bsid\b/i;
function givesOne(follow, def) {
  const reach = follow.reach(def.ctx, def.range, def.within ?? null);
  if (reach.packages.some((p) => givesSession(p.spec, p.name) || TOKENS.test(p.spec) && CHECKS.test(p.name))) return true;
  // supabase.auth.getUser(), auth.api.getSession(...), of a library that this code uses.
  const libs = reach.packages.map((p) => p.spec).filter((s) => SESSIONS.test(s));
  if (reach.bodies.some(({ ctx, range }) => { const of = [...libs, ...[...ctx.links?.imports.values() ?? []].map((i) => i.spec).filter((s) => SESSIONS.test(s ?? ''))]; return callsIn(ctx.tokens, ...range).some((c) => c.chain.length > 1 && of.some((s) => givesSession(s, c.name)) && (!/^get/.test(c.name) || c.chain.slice(0, -1).some((n) => /auth|session|lucia/i.test(n ?? '')))); })) return true;
  return looksUp(follow, reach);
}
// A session or a key that is looked up by the cookie or the header itself. A theme by a cookie is nobody.
function looksUp(follow, reach) {
  const sent = (t) => isName(t, ['cookies', 'cookie', 'authorization']) || t.type === 'str' && /^(?:cookie|authorization)$/i.test(t.value);
  const tied = reach.bodies.map(() => new Set());
  const holds = (i, [a, b], deep = 0) => { const { ctx, range } = reach.bodies[i]; return flat(ctx.tokens, a, b).some((t, k, all) => sent(t) || t.type === 'name' && !dot(all[k - 1]) && (tied[i].has(t.value) || deep < 4 && (() => { const init = boundTo(ctx, range[0], a, t.value); return !!init && holds(i, init, deep + 1); })())); };
  for (let round = 0; round < 3; round++) reach.bodies.forEach(({ ctx, range }, i) => {
    for (const c of callsIn(ctx.tokens, ...range)) {
      const def = c.args && follow.target(ctx, c);
      const j = def?.range ? reach.bodies.findIndex((x) => x.ctx.file === def.ctx.file && x.range[0] === def.range[0]) : -1;
      if (j < 0) continue;
      const own = def.ctx.tokens;
      const p = own.findIndex((t, k) => k >= def.range[0] && k <= def.range[1] && isPunct(t, '('));
      const takes = p < 0 ? [] : parts(own, p, closing(own, p));
      parts(ctx.tokens, ...c.args).forEach((x, n) => { if (takes[n] && own[takes[n][0]].type === 'name' && holds(i, x)) tied[j].add(own[takes[n][0]].value); });
    }
  });
  return reach.bodies.some(({ ctx, range }, i) => {
    const { tokens } = ctx;
    for (let k = range[0]; k <= range[1]; k++) if (tokens[k].type === 'name' && !dot(tokens[k - 1]) && isPunct(tokens[k + 1], '[') && isTable(tokens, tokens[k].value) && holds(i, [k + 2, closing(tokens, k + 1) - 1])) return true;
    return callsIn(tokens, ...range).some((c) => c.args && c.chain.length > 1 && STORES.test(c.name) && !c.chain.some((n) => /^(?:cookies|headers|cookieStore|searchParams)$/.test(n ?? '')) && holds(i, [c.args[0], c.args[1]])
      && (c.chain.slice(0, -1).some((n) => SESSIONLIKE.test(n ?? '')) || flat(tokens, ...c.args).some((t, k, all) => ['str', 'tpl'].includes(t.type) && SESSIONLIKE.test(t.value) || t.type === 'name' && isPunct(all[k + 1], ':') && SESSIONLIKE.test(t.value))));
  });
}

// jwt.verify(token, key, (err, user) => ...) throws nothing: the function that
// it calls back is told of a wrong token, and has to refuse it before token w.
// null where no function is called back.
function toldOfError({ tokens }, c, w, ifs) {
  const args = c.args ? parts(tokens, ...c.args) : [];
  const last = args.at(-1);
  if (args.length < 3 || isPunct(tokens[last[0]], '{')) return null;
  const [a, b] = last;
  const o = tokens.findIndex((t, k) => k >= a && k <= b && isPunct(t, '('));
  const err = o >= 0 && tokens[o + 1]?.type === 'name' ? tokens[o + 1].value : null;
  if (!err || !(w > a && w <= b) || !flat(tokens, a, b).some((t) => isPunct(t, '=>') || isName(t, 'function'))) return false;
  if (ifs.some(({ at, cond }) => at > a && cond[0] === cond[1] && isName(tokens[cond[0]], err))) return true;
  for (let k = o; k < w; k++) if (isName(tokens[k], 'if') && isPunct(tokens[k + 2], '!') && isName(tokens[k + 3], err) && isPunct(tokens[k + 4], ')') && isPunct(tokens[k + 5], '{') && closing(tokens, k + 5) >= w) return true;
  return false;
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
    if (!settles(follow, ctx, c, def)) continue;
    if (def?.ext && /^jsonwebtoken/.test(def.ext) && c.name === 'verify') { const told = toldOfError(ctx, c, w, ifs); if (told && !ctx.throwing) return yes(ctx, c.at, 'a caller nobody knows is refused first'); if (told !== null) continue; }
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
    const end = c < 0 ? -1 : bodyEnd(tokens, c + 1);
    if (c < 0 || c > w || end < w || tokens.slice(k + 2, c).some((t) => isOne(t, ['||', '!', '?', ...COMPARE]))) continue;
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
// The layer is what the package made, and not a function that may hand on without it.
const alone = (layer) => !layer.bodies.some(({ ctx, range: [a, b] }) => ctx.tokens.slice(a, b + 1).some((t, k, all) => isName(t, 'next') && isPunct(all[k + 1], '(') && !dot(all[k - 1])));
// expressjwt(...).unless({ path }), passport.authenticate('jwt', (err, user) => ...): some come by without a token.
const excepts = (c) => !!c.args && (isPunct(c.ctx.tokens[c.args[1] + 1], '.') && isName(c.ctx.tokens[c.args[1] + 2], 'unless') || c.spec === 'passport' && flat(c.ctx.tokens, ...c.args).some((t) => isPunct(t, '=>') || isName(t, 'function') || t.type === 'str' && t.value === 'anonymous'));
export function layerProves(follow, layer) {
  const p = alone(layer) && layer.packages.find((c) => !lets(c) && !excepts(c) && (GUARD_PACKAGE.test(c.spec ?? '') || c.spec === 'passport' && c.name === 'authenticate' || c.spec === '@clerk/express' && c.name === 'requireAuth' || c.spec === 'express-openid-connect' && c.name === 'requiresAuth'));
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
  if (r.guard?.signedIn && kind === 'strangers') return { proof: true, at: { file: r.file, line: r.line }, says: 'a guard in front of it refuses a caller nobody knows' };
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
  if (r.guard?.behind) return seems(here, r.guard.behind === 'key' ? 'a guard in front of it asks for a key, and who has that key could not be told' : `${r.guard.names[0] ?? 'a guard'} stands in front of it, and whom it turns away was not read`);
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
  const [a] = on.range;
  const made = isName(on.ctx.tokens[a], 'new') ? on.ctx.tokens[a + 1] : on.ctx.tokens[a];
  const spec = on.ctx.links?.imports.get(made?.value)?.spec ?? '';
  return spec.startsWith('.') ? '' : spec;
}

// A secret comes from the machine's own settings: one written in the code, or sent to every browser, is none.
const PUBLIC = /PUBLIC|^VITE_|^REACT_APP_/;
const secretIn = (follow, ctx) => (t, k, all) => t.type === 'name' && /SECRET|TOKEN|KEY|PASSWORD|SIG|HMAC/i.test(t.value) && !PUBLIC.test(t.value) && (dot(all[k - 1]) && isName(all[k - 2], 'env') || !dot(all[k - 1]) && ownSetting(follow, ctx, t.value));
function ownSetting(follow, ctx, name) {
  const def = follow.define(ctx, name);
  if (!def?.range) return false;
  const all = flat(def.ctx.tokens, ...def.range);
  return all.some((t) => isName(t, 'env')) && !all.some((t) => t.type === 'name' && PUBLIC.test(t.value));
}
const HEADER = (t, k, all) => isName(t, ['headers', 'authorization']) || isName(t, ['get', 'header']) && isPunct(all[k + 1], '(') && all[k + 2]?.type === 'str' && dot(all[k - 1]) && isName(all[k - 2], ['req', 'request', 'c', 'ctx', 'headers']);
const SIGNED_BY = /^(?:stripe|svix|standardwebhooks|@octokit\/webhooks|twilio|@upstash\/qstash|@slack\/)/;
// These throw for a wrong signature. The others answer with false, which has to be read.
const THROWS_UNSIGNED = /^(?:stripe|svix|standardwebhooks|@upstash\/qstash)/;
const bodyOf = ({ ctx: { tokens }, range: [a, b] }) => (isPunct(tokens[a], '{') ? a : tokens.findIndex((t, k) => k > a && k < b && isPunct(t, '{') && (isPunct(tokens[k - 1], ')') || isPunct(tokens[k - 1], '=>'))));
// !verifySignature(req), or !valid that holds its answer: a function here
// whose only answer is whether what was sent equals a secret.
function answersRight(follow, ctx, from, at, [a, b]) {
  const { tokens } = ctx;
  const init = a === b && tokens[a].type === 'name' ? boundTo(ctx, from, at, tokens[a].value) : null;
  const [x, y] = init ?? [a, b];
  const c = callsIn(tokens, x, y).find((q) => q.start === (isName(tokens[x], 'await') ? x + 1 : x));
  const def = c && follow.target(ctx, c);
  if (!def || !settles(follow, ctx, c, def)) return false;
  const SECRET = secretIn(follow, def.ctx);
  if (def.ext) return SIGNED_BY.test(def.ext) && /verify|validate/i.test(c.name);
  const own = def.ctx.tokens;
  const gives = [];
  for (let k = def.range[0]; k <= def.range[1]; k++) if (isName(own[k], 'return')) { let e = k + 1; while (e <= def.range[1] && !isPunct(own[e], ';') && !isPunct(own[e], '}')) e++; gives.push(flat(own, k + 1, e - 1)); }
  return gives.length > 0 && gives.every((all) => all.length === 1 && isName(all[0], 'false') || !all.some((t) => isPunct(t, '||') || isPunct(t, '?')) && (all.some((t) => isOne(t, EQUAL)) || all.some((t) => isName(t, 'timingSafeEqual'))) && all.some(SECRET) && all.some(HEADER)) && gives.some((all) => all.length > 1);
}
// Whether only a program that holds a secret gets to token w.
export function programFor(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const SECRET = secretIn(follow, ctx);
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
  for (const c of calls) { const def = follow.target(ctx, c); const o = def?.range && depth < 2 ? bodyOf(def) : -1; if (o >= 0 && once(follow, 'program', { ...def.ctx, throwing: true }, def.range, () => programFor(follow, { ...def.ctx, throwing: true }, o + 1, closing(def.ctx.tokens, o), depth + 1))?.proof && settles(follow, ctx, c, def)) return yes(ctx, c.at, 'a secret or a signature has to be right first'); const spec = def?.ext ?? (def ? '' : madeOf(follow, ctx, c)); if (THROWS_UNSIGNED.test(spec) && /^(?:constructEvent(?:Async)?|verify)$/.test(c.name) && settles(follow, ctx, c, { ext: spec })) return yes(ctx, c.at, 'the signature of the sender is checked first, and a wrong one stops it'); }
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
  return from.length > 0 && from.every(([x, y]) => tokens.slice(x, y + 1).some((t, k, all) => isOne(t, EQUAL) && !NOTHING(all[k + 1]) || onList(all, k)) && !tokens.slice(x, y + 1).some((t) => isPunct(t, '!') || isOne(t, UNEQUAL)));
}
// OURS.includes(origin). origin.includes('shop.example') lets shop.example.evil.com by, and a pattern may.
const onList = (all, k) => isName(all[k], ['includes', 'has']) && isPunct(all[k + 1], '(') && all[k + 2]?.type === 'name' && !all.slice(0, k).some((t, i) => ORIGIN(t, i, all) || isName(t, ['origin', 'Origin']));
function refusesSites(ctx, from, w) {
  const { tokens } = ctx;
  const bound = (range, at, depth = 0) => [range, ...depth > 1 ? [] : flat(tokens, ...range).filter((t, k, all) => t.type === 'name' && !dot(all[k - 1])).map((t) => boundTo(ctx, from, at, t.value)).filter(Boolean).flatMap((x) => bound(x, at, depth + 1))];
  for (const { at, cond } of before(ctx, from, w).ifs) for (const [a, b] of forWrites(tokens, cond)) {
    const own = flat(tokens, a, b);
    if (!bound([a, b], at).some((x) => flat(tokens, ...x).some(ORIGIN))) continue;
    const held = isPunct(tokens[a], '!') && b === a + 1 ? boundTo(ctx, from, at, tokens[b].value) : null;
    const crossSite = own.some((t, k) => isOne(t, EQUAL) && isStr(own[k + 1], ['cross-site'])) && own.some((t) => t.type === 'str' && /^sec-fetch-site$/i.test(t.value));
    if (crossSite || held && holdsOnlyIfEqual(tokens, held) || own.some((t) => isOne(t, UNEQUAL)) && !own.some((t) => NOTHING(t) || isName(t, 'typeof') || t.type === 'str' && !t.value) || isPunct(own[0], '!') && own.some((t, k) => onList(own, k))) return yes(ctx, at, 'what another site sends is refused by its origin or for the want of a token');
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
    const p = alone(l) && l.packages.find((c) => /^(?:csurf|csrf-csrf|csrf-sync|tiny-csrf)$/.test(c.spec ?? '') && !/generate/i.test(c.name) || c.spec === 'lusca' && c.name === 'csrf');
    if (p) return { proof: true, at: { file: home.file, line: r.line }, says: `${p.spec} refuses what another site sends` };
    return everyNext(follow, 'sites', l, (c, a, k) => refusesSites(c, a, k) ?? letsReadsBy(c, a, k));
  }) ?? byNext(follow, r, 'sites', (c, a, k) => refusesSites(c, a, k));
  if (front) return front;
  const own = refusesSites(ctx, r.handler.from, w);
  if (own) return own;
  return [follow.reach(ctx, [r.handler.from, r.handler.to]), ...layers].some(turnsOthersAway) ? seems({ file: home.file, line: r.line }, 'something in front of it looks at where a request comes from, and that another site is refused was not followed') : null;
}

const COUNTER = /^(?:express-rate-limit|express-slow-down|express-brute|rate-limiter-flexible|@upstash\/ratelimit|@arcjet\/|limiter)/;
// More tries a minute than this hold nobody up who guesses.
const MANY = 300;
function numberIn(ctx, a, b, left = 3) {
  const { tokens } = ctx;
  if (a === b && tokens[a].type === 'name') { const init = left && boundTo(ctx, 0, a, tokens[a].value); return init ? numberIn(ctx, ...init, left - 1) : NaN; }
  let n = 1;
  for (let k = a; k <= b; k++) if ((k - a) % 2 ? !isPunct(tokens[k], '*') : tokens[k].type !== 'num') return NaN; else if (!((k - a) % 2)) n *= Number(tokens[k].value.replace(/_/g, ''));
  return n;
}
// Whether the settings of a limiter hold anybody to it: a limit that is low
// enough, counted by where a request comes from or by whose account it is. Its own defaults do.
function holdsBack(c) {
  if (!c.args) return true;
  const { tokens } = c.ctx;
  const [given] = parts(tokens, ...c.args);
  if (!given) return true;
  if (!isPunct(tokens[given[0]], '{')) return false;
  const own = parts(tokens, given[0], closing(tokens, given[0]));
  const at = (names) => own.find(([a]) => isName(tokens[a], names));
  const value = (names, other) => { const p = at(names); return p ? isPunct(tokens[p[0] + 1], ':') ? numberIn(c.ctx, p[0] + 2, p[1]) : NaN : other; };
  if (at('skip') || own.some(([a]) => isPunct(tokens[a], '...'))) return false;
  const most = value(['limit', 'max'], 5);
  const key = at('keyGenerator');
  const by = key ? flat(tokens, ...key).filter((t) => t.type === 'name').map((t) => t.value) : ['ip'];
  return most > 0 && most / (value('windowMs', 60_000) / 60_000) <= MANY && by.some((x) => /^(?:ip|ipKeyGenerator|remoteAddress|user|userId|session|auth|jwtPayload|account|email|username|phone)$/.test(x)) && !by.some((x) => /random|uuid|nanoid|^(?:Date|performance|now|hrtime)$/i.test(x));
}
// ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }]), and @Throttle() on a
// route in its place. A ttl below a second was meant in seconds, as before v5,
// or holds nobody back: which of the two is not told from here.
const UNIT = { seconds: 1000, minutes: 60_000, hours: 3_600_000 };
function heldTo(ctx, [open, close]) {
  const { tokens } = ctx;
  // Each may let some by, or count what a caller chooses.
  if (tokens.slice(open, close + 1).some((t) => isName(t, ['skipIf', 'ignoreUserAgents', 'generateKey', 'getTracker']) || isPunct(t, '...'))) return false;
  const ms = (a, b) => (UNIT[tokens[a].value] && isPunct(tokens[a + 1], '(') ? UNIT[tokens[a].value] * numberIn(ctx, a + 2, b - 1) : numberIn(ctx, a, b));
  for (let i = open; i <= close; i++) {
    if (!isPunct(tokens[i], '{')) continue;
    const own = parts(tokens, i, closing(tokens, i));
    const value = (name, read) => { const p = own.find(([a]) => isName(tokens[a], name) && isPunct(tokens[a + 1], ':')); return p ? read(p[0] + 2, p[1]) : NaN; };
    const ttl = value('ttl', ms);
    const most = value('limit', (a, b) => numberIn(ctx, a, b));
    if (ttl >= 1000 && most > 0 && most / (ttl / 60_000) <= MANY) return true;
  }
  return false;
}
// The names a module's throttlers have, default where one has none.
const named = (ctx, [open, close]) => {
  const { tokens } = ctx;
  const out = new Set();
  for (let i = open; i <= close; i++) if (isName(tokens[i], 'ttl') && isPunct(tokens[i + 1], ':')) {
    let a = i;
    for (let d = 0; a > open; a--) { if (isPunct(tokens[a], '}')) d++; else if (isPunct(tokens[a], '{') && d-- === 0) break; }
    const at = parts(tokens, a, closing(tokens, a)).find(([x]) => isName(tokens[x], 'name'));
    out.add(at ? tokens[at[1]].value : 'default');
  }
  return out;
};
function throttles(follow, home, marks) {
  const calls = textsOf(follow, projectOf(follow.root, home.file) ?? '.').filter(({ text }) => /ThrottlerModule/.test(text)).map(({ file }) => follow.at(file)).filter(Boolean)
    .flatMap((ctx) => callsIn(ctx.tokens, 0, ctx.tokens.length - 1).filter((c) => c.chain[0] === 'ThrottlerModule' && c.args).map((c) => ({ ctx, args: c.args })));
  const known = new Set(calls.flatMap((c) => [...named(c.ctx, c.args)]));
  // @Throttle({ default: ... }) changes the throttler of that name, and none
  // where the module has only one that is called something else.
  const mine = marks?.filter((d) => !known.size || !d.args[0] || !isPunct(d.ctx.tokens[d.args[0][0]], '{') || parts(d.ctx.tokens, d.args[0][0], closing(d.ctx.tokens, d.args[0][0])).some(([a]) => known.has(d.ctx.tokens[a].value)));
  if (mine?.length || marks && !marks.length) marks = mine; else marks = null;
  if (marks) return marks.some((d) => d.args.some(([a, b]) => heldTo(d.ctx, [a, b])));
  const made = calls.map((c) => heldTo(c.ctx, c.args));
  return made.length > 0 && made.every(Boolean);
}
// Whether tries are counted and turned away in front of a route.
export function limitFor(follow, { r, home, uses }) {
  if (r.guard?.limit) { const at = { file: home.file, line: r.line }; return r.guard.limit === 'sure' && r.guard.throttle.every((marks) => throttles(follow, home, marks)) ? { proof: true, at, says: '@nestjs/throttler counts the requests in front of it and refuses more' } : seems(at, likeALimit('a guard in front of it looks like a limit, and that it counts and refuses was not followed')); }
  const layers = layersOf(follow, home, r, uses);
  const front = byLayers(follow, { r, home, uses }, (l) => { const p = alone(l) && l.packages.find((c) => COUNTER.test(c.spec ?? '') && holdsBack(c)); return p ? { proof: true, at: { file: home.file, line: r.line }, says: `${p.spec} counts the requests in front of it` } : null; });
  if (front) return front;
  return layers.some(limits) ? seems({ file: home.file, line: r.line }, likeALimit('a layer in front of it looks like a limit, and that it counts and refuses was not followed')) : null;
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

// Supabase and Clerk let each user write these about themselves.
const WRITES_IT = (t) => isName(t, ['user_metadata', 'unsafeMetadata']);
function refusesOthersBut(follow, ctx, from, w, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    if (ctx.throwing && !isName(tokens[leave[0]], 'throw')) continue;
    for (const part of eitherOf(tokens, cond)) {
      const m = missing(tokens, part) ?? otherRank(tokens, part);
      if (!m || flat(tokens, m.from, m.to).some(WRITES_IT) || !RANK.test(tokens[m.to].value) || FLAG.test(tokens[m.to].value) && !wantsFlag(tokens, m)) continue;
      const init = boundTo(ctx, from, at, tokens[m.from].value);
      if (namesCaller(follow, ctx, [m.from, m.to]) || init && namesCaller(follow, ctx, init)) return { ...yes(ctx, at, 'whoever is no administrator is refused first'), ...rankAsked(ctx, from, at, m) };
    }
  }
  for (const c of calls) {
    const def = follow.target(ctx, c);
    if (!def?.range || depth > 2 || !settles(follow, ctx, c, def)) continue;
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
  if (!got && r.guard?.admin) return seems({ file: home.file, line: r.line }, 'a mark on it asks for an administrator, and that its guard refuses the others was not followed');
  if (got) return anyRole || !got.group && got.roles?.length && got.roles.every((x) => RUNS_IT.test(x)) ? got
    : seems(got.at, `it asks for a role${got.roles?.length ? ` (${got.roles.slice(0, 3).join(', ')})` : ''}${got.group ? ' in a team or an organisation' : ''}, and whether only those who run the place have it was not seen`);
  return null
    ?? (named ? seems({ file: home.file, line: r.line }, 'something in front of it is named like a check for an administrator, and that it refuses the others was not followed') : null);
}

// An id of one person, on the row and of the caller. countryId and teamId are shared.
const PERSON = /^(?:user|owner|author|creator|customer|seller|buyer)(?:_?(?:id|uid))?$|^created_?by(?:_?id)?$|^(?:id|_id|uid|sub)$/i;
const CALLER_ID = /^(?:id|_id|uid|sub|user_?id|auth_?user_?id|current_?user_?id|session_?user_?id)$/i;
// The last word of tokens a..b that says what the value is: id of String(req.user.id), userId of o.userId.toString().
const lastWord = (tokens, a, b) => { const all = flat(tokens, a, b); const own = all.filter((t, k) => t.type === 'name' && !isPunct(all[k + 1], '(')); return (own.at(-1) ?? all.findLast((t) => t.type === 'name'))?.value ?? ''; };
// Something that tells one person from another, and not their currency or their role.
function tellsWho(ctx, from, at, [a, b], word = CALLER_ID, own = ctx.tokens) {
  const said = (w) => word.test(w);
  if (said(lastWord(own, a, b))) return true;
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
  return init ? namesCaller(follow, ctx, init) : false;
}
// if (post.userId !== user.id) return: what test finds is held to the caller before token w.
export function heldToThem(follow, ctx, from, w, test) {
  const { tokens } = ctx;
  for (const { at, cond } of before(ctx, from, w).ifs) {
    for (const [a, b] of eitherOf(tokens, cond)) {
      const k = tokens.findIndex((t, i) => i >= a && i <= b && isOne(t, UNEQUAL));
      if (k < 0 || isPunct(tokens[a], '!')) continue;
      const sides = [[a, k - 1], [k + 1, b]];
      for (const [x, y] of [sides, [...sides].reverse()]) if (test(x, at) && callersId(follow, ctx, from, at, y) && tellsWho(ctx, from, at, y) && tellsWho(ctx, from, at, x, PERSON)) return yes(ctx, at, 'it is held to whoever is calling first, and any other is refused');
    }
  }
  return null;
}
// An if that may leave before token w and sets an owner beside whoever is calling, however many things it asks: told,
// and no proof, since which record that owner is of was not followed.
export function comparedWithCaller(follow, ctx, from, w) {
  const { tokens } = ctx;
  for (const { at, cond: [a, b] } of before(ctx, from, w).ifs) for (let k = a + 1; k < b; k++) {
    if (!isOne(tokens[k], UNEQUAL)) continue;
    const ends = (t) => isOne(t, ['&&', '||', '?', ':', ',', '!']);
    let x = k - 1; for (let d = 0; x > a; x--) { if (isOne(tokens[x], [')', ']'])) d++; else if (isOne(tokens[x], ['(', '[']) && --d < 0) { x++; break; } if (!d && ends(tokens[x])) { x++; break; } }
    let y = k + 1; for (let d = 0; y < b; y++) { if (isOne(tokens[y], ['(', '['])) d++; else if (isOne(tokens[y], [')', ']']) && --d < 0) { y--; break; } if (!d && ends(tokens[y])) { y--; break; } }
    const sides = [[x, k - 1], [k + 1, y]];
    // req.user as it is written: who sets it is another question, and both sides are quoted.
    const theirs = ([p, q]) => SET_HERE(tokens, p) || callersId(follow, ctx, from, at, [p, q]);
    for (const [p, q] of [sides, [...sides].reverse()]) if (theirs(q) && tellsWho(ctx, from, at, q) && PERSON.test(lastWord(tokens, ...p)) && !theirs(p)) return { owner: p, caller: q, cond: [a, b], at, line: tokens[k].line };
  }
  return null;
}
// where id = $1 and user_id = $2, with the caller given for $2: each row it
// takes has to be theirs. An or, or a second select, may let others in.
const OWNED_BY = /(?:^|[\s(."])((?:user|owner|author|creator|customer|seller|buyer)_?(?:id)?|created_by|createdBy)"?\s*=\s*(\$(\d+)|\?|\$\{\})/gi;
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
        if (hole?.length && callersId(follow, ctx, from, k, [0, hole.length - 1], hole) && tellsWho(ctx, from, k, [0, hole.length - 1], CALLER_ID, hole)) return yes(ctx, k, 'the row is asked for by whoever is calling too');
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
    if (tokens[k].type !== 'name' || dot(tokens[k - 1]) || !isPunct(tokens[k + 1], ':') || !PERSON.test(tokens[k].value) || /^(?:id|_id|uid|sub)$/i.test(tokens[k].value)) continue;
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

const SENT = ['req', 'request', 'body', 'params'];
// Whether tries are counted and turned away in the handler itself, before token w.
export function limitIn(follow, ctx, from, w) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  const counter = (c) => {
    const def = follow.target(ctx, c);
    if (def?.ext && COUNTER.test(def.ext)) return true;
    const on = c.chain.length > 1 && c.chain[0] ? follow.define(ctx, c.chain[0]) : null;
    if (on?.range && callsIn(on.ctx.tokens, ...on.range).some((x) => COUNTER.test(on.ctx.links?.imports.get(x.chain[0])?.spec ?? ''))) return true;
    return false;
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
  }
  for (const c of calls) {
    if (c.name === 'consume' && counter(c) && settles(follow, ctx, c, null)) return yes(ctx, c.at, 'tries are counted, and turned away once there are too many');
  }
  return null;
}

// Packages that answer with true or false, and those that throw for a wrong proof.
const ANSWERS = /^(?:bcrypt(?:js)?|bcrypt-ts|@node-rs\/(?:bcrypt|argon2)|argon2|oslo|otplib|speakeasy|@simplewebauthn\/)/;
const THROWS = /^(?:google-auth-library|jose|jsonwebtoken|firebase-admin|openid-client|apple-signin|@oslojs\/)/;
const JUDGES = /^(?:compare(?:Sync)?|verify\w*|check|validate|jwtVerify|callback|grant|authorizationCodeGrant)$/;
function allSent(ctx, from, at, [a, b], left = 3) {
  const { tokens } = ctx;
  if (isName(tokens[a], 'await')) a++;
  if (tokens[a]?.type !== 'name' || !left) return false;
  let e = a;
  while (e < b && (tokens[e].type === 'name' || dot(tokens[e]))) e++;
  const chain = tokens.slice(a, e + 1).filter((t) => t.type === 'name').map((t) => t.value);
  if (/^(?:req|request|c|ctx|context)$/.test(chain[0]) && chain.slice(1).some((n) => ['body', 'query', 'params', 'json', 'parseBody'].includes(n)) || chain[0] === 'body' && chain.length > 1) return true;
  const init = boundTo(ctx, from, at, tokens[a].value);
  return !!init && allSent(ctx, from, at, init, left - 1);
}
// The package whose answer tokens a..b hold: a call of it, or a name bound to one.
function judgedBy(follow, ctx, from, at, [a, b]) {
  const { tokens } = ctx;
  while (isPunct(tokens[a], '(') && closing(tokens, a) === b) { a++; b--; }
  const bare = tokens[a]?.type === 'name' && (a === b || dot(tokens[a + 1]) && b === a + 2) ? boundTo(ctx, from, at, tokens[a].value) : null;
  let [x, y] = bare ?? [a, b];
  if (isName(tokens[x], 'await')) x++;
  const c = callsIn(tokens, x, y).find((q) => q.start === x);
  if (!c?.args || c.args[1] < y - 1) return '';
  const def = follow.target(ctx, c);
  if (def?.range || !settles(follow, ctx, c, def)) return '';
  const spec = def?.ext ?? madeOf(follow, ctx, c);
  // compare(body.password, body.hash): whoever sends both always sends two that fit.
  if (parts(tokens, ...c.args).every((p) => allSent(ctx, from, at, p))) return '';
  return ANSWERS.test(spec) && JUDGES.test(c.name) && (!/simplewebauthn/.test(spec) || isName(tokens[b], 'verified')) ? spec : '';
}
// A password, a code or a token that a package judges in the handler, where a wrong one never comes to token w.
export function proofAsked(follow, ctx, from, w) {
  const { tokens } = ctx;
  const says = (at, spec) => yes(ctx, at, `${spec} is asked first whether the proof that was sent is right`);
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond } of ifs) for (const [a, b] of eitherOf(tokens, cond)) {
    const spec = isPunct(tokens[a], '!') ? judgedBy(follow, ctx, from, at, [a + 1, b]) : isOne(tokens[b - 1], EQUAL) && isName(tokens[b], 'false') ? judgedBy(follow, ctx, from, at, [a, b - 2]) : '';
    if (spec) return says(at, spec);
  }
  for (const c of calls) {
    const def = follow.target(ctx, c);
    const spec = def?.range ? '' : def?.ext ?? madeOf(follow, ctx, c);
    // With a function to call back it hands the error on, and throws nothing.
    if (THROWS.test(spec) && JUDGES.test(c.name) && settles(follow, ctx, c, { ext: spec }) && !flat(tokens, ...c.args).some((t) => isPunct(t, '=>') || isName(t, 'function'))) return says(c.at, spec);
  }
  return null;
}

// if (user && compareSync(sent, user.hash)) { ...a session }: the comparison that has to hold for the code to come to token w.
export function comparedAround(follow, ctx, from, w) {
  for (const { at, cond } of holding(ctx, from, w)) for (const [a, b] of allOf(ctx.tokens, cond)) if (judgedBy(follow, ctx, from, at, [a, b])) return { a, b, line: ctx.tokens[a].line };
  return null;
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
    if (init && callsIn(tokens, ...init).some((c) => { const def = follow.target(ctx, c); const ext = def?.ext ?? ctx.links?.imports.get(c.chain[0])?.spec ?? ''; return /^(?:retrieve|capture|fetch|get)$/.test(c.name) && c.chain.length > 1 && (PAYMENTS.test(ext) || madeWith(follow, ctx, c.chain[0])); })) return seems(spot(ctx, at), 'the payment is looked up first and has to be paid, and that it is the one for this order was not followed');
  }
  return null;
}
// const stripe = new Stripe(key), here or in the file it is imported from.
function madeWith(follow, ctx, name) {
  const on = follow.define(ctx, name);
  return !!on?.range && callsIn(on.ctx.tokens, ...on.range).some((x) => PAYMENTS.test(on.ctx.links?.imports.get(x.chain[0])?.spec ?? ''));
}
