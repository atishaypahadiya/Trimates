// Packages a web app is guarded and served by, and what each one's exports
// do. An export that is not here is not known, and a route behind it is not
// judged on what it might do.
//
// A fact { is } says what holds for a request that got past:
//   auth   who the caller is was proved
//   limit  requests are counted per key, and refused over a limit
//   csrf   a request from another site is refused
//   maybe  something not known ran, and may have been any of these

import { any, con, NONE, UNDEF, x, nat, obj, promise, settled, fact, union, isStr } from './values.js';
import { Thrown } from './evaluate.js';

export const authFact = (how, more) => fact({ is: 'auth', how, ...more });
export const maybeFact = (why, more) => fact({ is: 'maybe', how: why, why, ...more });
export const hold = (ev, ...facts) => { ev.facts = union(ev.facts, facts); };
export const httpError = (status, message, more) => obj([['name', con('HTTPException')], ['status', con(status)], ['message', con(message)]], { error: 'HTTPException', status, ...more });

// Calls that throw unless the credential they are given is good: coming back
// from one is the proof. spec: which packages; path: the last names.
const VERIFY = [
  { spec: /^jose(?:\/.*)?$/, name: /^(?:jwtVerify|compactVerify|flattenedVerify|generalVerify|jwtDecrypt|compactDecrypt)$/ },
  { spec: /^(?:hono|@hono\/hono)\/(?:utils\/)?jwt(?:\/.*)?$/, name: /^(?:verify|verifyWithJwks)$/ },
  { spec: /^jsonwebtoken$/, name: /^verify$/ },
  { spec: /^@clerk\/(?:backend|clerk-sdk-node|nextjs|fastify|express|hono)(?:\/.*)?$/, name: /^(?:verifyToken|verifyWebhook)$/ },
  { spec: /^firebase-admin(?:\/.*)?$/, name: /^(?:verifyIdToken|verifySessionCookie)$/ },
  { spec: /^google-auth-library$/, name: /^verifyIdToken$/ },
  { spec: /^aws-jwt-verify(?:\/.*)?$/, name: /^verify(?:Sync)?$/ },
  { spec: /^paseto(?:-ts)?(?:\/.*)?$/, name: /^(?:verify|decrypt)$/ },
  { spec: /^svix$/, name: /^verify$/ },
  { spec: /^standardwebhooks$/, name: /^verify$/ },
  { spec: /^@octokit\/webhooks(?:\/.*)?$/, name: /^verifyAndReceive$/ },
  { spec: /^stripe$/, name: /^constructEvent(?:Async)?$/ },
  { spec: /^@polar-sh\/.*$/, name: /^validateEvent$/ },
  { spec: /^@paddle\/.*$/, name: /^unmarshal$/ },
  { spec: /^@whop\/.*$/, name: /^(?:verifyUserToken|unwrap)$/ },
  { spec: /^@tsndr\/cloudflare-worker-jwt$/, name: /^$/ },
];
export function verifies(v) {
  const spec = specOf(v);
  return !!spec && VERIFY.some((r) => r.spec.test(spec) && r.name.test(v.name ?? ''));
}
// The package a value comes from, through its calls and members.
export function specOf(v) {
  for (let at = v; at; at = at.recv ?? (at.made ? null : at.of)) { if (at.k !== 'x') return null; if (at.ext) return at.ext.spec; }
  return null;
}

// Packages that reach nothing a rule here asks about.
export const HARMLESS = /^(?:pino(?:-.*)?|winston|consola|debug|chalk|dayjs|date-fns(?:\/.*)?|luxon|moment|lodash(?:[-./].*)?|es-toolkit(?:\/.*)?|radash|remeda|ramda|nanoid(?:\/.*)?|uuid|ulid(?:x)?|@paralleldrive\/cuid2|ms|qs|mime(?:-types)?|escape-html|he|validator(?:\/.*)?|is-[\w-]+|zod(?:\/.*)?|valibot|superjson|clsx|@opentelemetry\/.*|@sentry\/.*|posthog-node|node:(?:path|util|url|os|perf_hooks|async_hooks|events|process|module|timers(?:\/promises)?)|path|util|url|os|events)$/;

const pass = (name) => nat(name, (ev, [, next], node) => (next ? ev.call(next, [], node) : UNDEF), { mw: name });
const passes = (...names) => Object.fromEntries(names.map((n) => [n, () => pass(n)]));
const httpAnswer = (ev, node) => ev.fw.response('text', con('Too many requests'), { status: con(429), node, ev });
const guard = (name, facts, before = null) => nat(name, (ev, [c, next], node) => {
  before?.(ev, c, node);
  const was = ev.facts;
  hold(ev, ...facts(ev, c, node));
  const r = next ? ev.call(next, [], node) : UNDEF;
  // Given a next of the caller's own that goes nowhere, a limiter answers and
  // the request goes on all the same, unless that answer is looked at.
  if (next?.k !== 'fn' || !/[lL]imiter/.test(name)) return r;
  const held = ev.facts;
  ev.facts = was;
  return any([{ v: httpAnswer(ev, node), facts: NONE }, { v: r, facts: held }]);
}, { mw: name });
const opt = (ev, o, k) => (o ? ev.member(o, k, null, true) : UNDEF);
const isConst = (v, t) => v?.k === 'c' && v.v === t;
const conUndefined = (v) => isConst(v, undefined);
const refuse = (ev, node, status, message, ways) => ev.ways([{ run: () => { throw new Thrown(httpError(status, message)); } }, ...ways]);

// A credential handed to the project's own function to decide on.
function decided(ev, f, args, node, how, next) {
  const r = ev.awaited(ev.call(f, args, node));
  const t = ev.holds(r);
  if (!t.T) throw new Thrown(httpError(401, 'Unauthorized'));
  // true, whatever was sent: it checks nothing.
  if (!t.F) { ev.emit('hollow', node, { how }); return ev.call(next, [], node); }
  // What it asks is judged as if the app had asked it itself.
  let out = UNDEF;
  refuse(ev, node, 401, 'Unauthorized', [{ facts: t.T, run: () => { out = ev.call(next, [], node); return null; } }]);
  return out;
}

export const combine = {
  every: (ev, mws) => nat('every', (e, [c, next], node) => {
    const run = (i) => (i === mws.length ? e.call(next, [], node) : e.awaited(boolean(e, e.call(mws[i], [c, nat('next', () => promise(run(i + 1)))], node), () => run(i + 1), node)));
    return run(0);
  }, { mw: 'every' }),
  // The first that does not refuse: only what each of them establishes holds.
  some: (ev, mws) => nat('some', (e, [c, next], node) => {
    let out = UNDEF;
    const ways = mws.map((m) => ({ run: () => { out = e.awaited(boolean(e, e.call(m, [c, next], node), () => e.call(next, [], node), node)); return null; } }));
    if (ways.length) e.ways(ways, `some() at line ${node?.loc?.start.line}`);
    return out;
  }, { mw: 'some' }),
  except: (ev, [cond, ...mws], fw) => nat('except', (e, [c, next], node) => {
    const all = combine.every(ev, mws);
    const conds = cond?.k === 'arr' ? cond.items : [cond];
    const paths = conds.filter(isStr).map((p) => p.v);
    const cover = paths.map((p) => fw.coversRoute(p));
    if (cover.includes('yes')) return e.call(next, [], node);
    let out = UNDEF;
    const fns = conds.filter((q) => !isStr(q));
    const ways = [];
    let open = cover.some((q) => q !== 'no');
    for (const f of fns) { const t = e.holds(e.awaited(e.call(f, [c], node))); if (t.T) { if (!t.F) return e.call(next, [], node); ways.push({ facts: t.T, run: () => { out = e.call(next, [], node); return null; } }); } }
    if (open) ways.push({ run: () => { out = e.call(next, [], node); return null; } });
    ways.push({ run: () => { out = e.call(all, [c, next], node); return null; } });
    e.ways(ways, ways.length > 1 ? `except() at line ${node?.loc?.start.line}` : null);
    return out;
  }, { mw: 'except' }),
};
// combine lets a middleware answer with true (go on) or false (refuse).
function boolean(ev, r, on, node) {
  const v = settled(r);
  if (isConst(v, true)) return on();
  if (isConst(v, false)) throw new Thrown(httpError(401, 'Unauthorized'));
  if (v.k === 'x' && v.when) { const t = ev.holds(v); let out = UNDEF; refuse(ev, node, 401, 'Unauthorized', [{ facts: t.T, run: () => { out = on(); return null; } }]); return out; }
  return r;
}

const userOf = (how, more) => x({ name: how, verified: true, ...more });
// One made while a request is followed is made for that request.
function made(ev, fw, node, name, options) { if (!ev.trace && node) fw.limiters.push({ name, options, ...ev.at(node) }); return null; }
// A limiter's store is its memory: one made for each request remembers none,
// unless what counts is kept elsewhere.
const limiter = (name, options, keyOf, fresh = false) => guard(name, (ev, c, node) => {
  const o = options ?? UNDEF;
  ev.fw.limited.add(o);
  const key = keyOf(ev, o, c, node);
  const max = ['limit', 'max', 'points'].map((k) => opt(ev, o, k)).find((v) => !isConst(v, undefined));
  const skip = opt(ev, o, 'skip');
  if (skip.k === 'fn') { const t = ev.holds(ev.awaited(ev.call(skip, [c], node))); if (!t.F) return []; if (t.T) return [maybeFact('its rate limiter is skipped for some requests', { node }), fact({ is: 'limit', how: `${name}:${node?.start}`, key, max, node, by: key, some: true })]; }
  if (isConst(max, 0)) return [];
  return [fact({ is: 'limit', how: `${name}:${node?.start}`, name, by: key, max, windowMs: opt(ev, o, 'windowMs'), node, ...(fresh ? { fresh } : {}) })];
});

// Coming back from one is what it was given holding.
const assertion = ([v], ev, fw, node) => { const t = v ? ev.holds(settled(v)) : { T: NONE }; if (!t.T) throw new Thrown(x({ name: 'AssertionError', err: true, ...ev.at(node) })); if (t.F) ev.emit('throw', node, { v: x({ name: 'AssertionError', err: true, ...ev.at(node) }) }); hold(ev, ...t.T); return UNDEF; };
const assertEqual = ([a, b], ev, fw, node) => assertion([ev.asValue(ev.equal(a ?? UNDEF, b ?? UNDEF))], ev, fw, node);
const ASSERT = { default: assertion, ok: assertion, assert: assertion, equal: assertEqual, strictEqual: assertEqual };

// spec -> { export: (args, ev, fw) => value }. '*' is every other export.
export const PACKAGES = {
  'hono/bearer-auth': { bearerAuth: ([o]) => nat('bearerAuth', (ev, [c, next], node) => {
    const name = opt(ev, o, 'headerName');
    const token = ev.fw.input(ev.fw.reqOf(c), 'header', [isStr(name) ? name.v.toLowerCase() : 'authorization']);
    const verify = opt(ev, o, 'verifyToken');
    if (!isConst(verify, undefined)) return decided(ev, verify, [x({ name: 'token', conv: true, deps: [token], src: token.src }), c], node, 'bearerAuth', next);
    const want = opt(ev, o, 'token');
    hold(ev, authFact('bearerAuth', { against: want, node }));
    return ev.call(next, [], node);
  }, { mw: 'bearerAuth' }) },
  'hono/basic-auth': { basicAuth: ([o, ...more]) => nat('basicAuth', (ev, [c, next], node) => {
    const token = ev.fw.input(ev.fw.reqOf(c), 'header', ['authorization']);
    const verify = opt(ev, o, 'verifyUser');
    if (!isConst(verify, undefined)) return decided(ev, verify, [x({ name: 'username', conv: true, deps: [token], src: token.src }), x({ name: 'password', conv: true, deps: [token], src: token.src }), c], node, 'basicAuth', next);
    hold(ev, authFact('basicAuth', { against: opt(ev, o, 'password'), node }));
    return ev.call(next, [], node);
  }, { mw: 'basicAuth', more }) },
  'hono/jwt': {
    jwt: ([o]) => guard('jwt', (ev, c, node) => { ev.fw.setVar(ev, c, 'jwtPayload', userOf('jwtPayload')); return [authFact('jwt', { cookie: !isConst(opt(ev, o, 'cookie'), undefined), node })]; }),
    '*': null,
  },
  'hono/jwk': { jwk: ([o]) => nat('jwk', (ev, [c, next], node) => {
    const anon = opt(ev, o, 'allow_anon');
    let out = UNDEF;
    const good = { run: () => { ev.fw.setVar(ev, c, 'jwtPayload', userOf('jwtPayload')); hold(ev, authFact('jwk', { cookie: !isConst(opt(ev, o, 'cookie'), undefined), node })); out = ev.call(next, [], node); return null; } };
    if (isConst(anon, undefined) || isConst(anon, false)) { good.run(); return out; }
    ev.ways([good, { run: () => { ev.call(next, [], node); return null; } }], `jwk() with allow_anon`);
    return out;
  }, { mw: 'jwk' }) },
  'hono/csrf': { csrf: ([o]) => guard('csrf', (ev, c, node) => {
    const origin = opt(ev, o, 'origin');
    const site = opt(ev, o, 'secFetchSite');
    // A function of the app's own is worth what it asks.
    const asked = (v, args) => (v.k === 'fn' ? ev.holds(ev.awaited(ev.call(v, args, node))) : null);
    const req = ev.fw.reqOf(c);
    const own = [asked(origin, [ev.fw.input(req, 'header', ['origin']), c]), asked(site, [ev.fw.input(req, 'header', ['sec-fetch-site']), c])].filter(Boolean);
    if (own.some((t) => !t.F)) return [];
    const list = site.k === 'arr' ? site.items : [site];
    if (list.some((v) => isConst(v, 'cross-site'))) return [];
    return [fact({ is: 'csrf', how: 'csrf()', only: 'forms', node, ...(own.length ? { tests: own.map((t) => [...t.T ?? []]) } : {}) })];
  }) },
  'hono/cors': { cors: ([o]) => guard('cors', (ev, c, node) => {
    const origin = opt(ev, o, 'origin');
    const sent = ev.fw.input(ev.fw.reqOf(c), 'header', ['origin']);
    // The origin that asks is given back to it, whichever it is.
    const back = origin.k === 'fn' && !isConst(opt(ev, o, 'credentials'), undefined) ? settled(ev.awaited(ev.call(origin, [sent, c], node))) : null;
    return [fact({ is: 'cors', how: `cors:${node?.start}`, options: o ?? UNDEF, node, ...(back === sent ? { reflects: true } : {}) })];
  }) },
  'hono/secure-headers': { secureHeaders: ([o]) => guard('secureHeaders', (ev, c, node) => [fact({ is: 'headers', how: 'secureHeaders', options: o ?? UNDEF, node })]), '*': null },
  'hono/body-limit': { bodyLimit: ([o]) => guard('bodyLimit', (ev, c, node) => [fact({ is: 'bodylimit', how: 'bodyLimit', max: opt(ev, o, 'maxSize'), node })]) },
  'hono/ip-restriction': { ipRestriction: ([getIP, rules]) => guard('ipRestriction', (ev, c, node) => {
    const allow = opt(ev, rules, 'allowList');
    if (allow.k !== 'arr' ? isConst(allow, undefined) : !allow.items.length || allow.items.some((i) => isConst(i, '*'))) return [];
    const from = getIP ? settled(ev.call(getIP, [c], node)) : UNDEF;
    return [fact({ is: 'ip', how: 'ipRestriction', from, node })];
  }) },
  'hono/combine': { every: (a, ev) => combine.every(ev, a), some: (a, ev) => combine.some(ev, a), except: (a, ev, fw) => combine.except(ev, a, fw) },
  ...Object.fromEntries(Object.entries({
    'hono/logger': 'logger', 'hono/compress': 'compress', 'hono/etag': 'etag', 'hono/cache': 'cache', 'hono/pretty-json': 'prettyJSON', 'hono/powered-by': 'poweredBy', 'hono/request-id': 'requestId',
    'hono/timing': 'timing', 'hono/timeout': 'timeout', 'hono/context-storage': 'contextStorage', 'hono/jsx-renderer': 'jsxRenderer', 'hono/language': 'languageDetector', 'hono/method-not-allowed': 'methodNotAllowed', 'hono/method-override': 'methodOverride',
  }).map(([k, v]) => [k, { ...passes(v), '*': null }])),
  'hono/trailing-slash': passes('trimTrailingSlash', 'appendTrailingSlash'),
  'hono-pino': { ...passes('pinoLogger', 'logger'), '*': null },
  '@hono/sentry': { ...passes('sentry'), '*': null },
  '@hono/otel': passes('otel', 'httpInstrumentationMiddleware'),
  '@hono/structured-logger': passes('structuredLogger'),
  '@hono/session': { session: () => guard('session', (ev, c) => { ev.fw.setVar(ev, c, 'session', x({ name: 'session', session: true, always: true })); return []; }), '*': null },
  '@hono/event-emitter': { ...passes('emitter'), '*': null },
  '@sentry/hono': { '*': null }, '@sentry/cloudflare': { '*': null },
  'hono-openapi': { ...passes('describeRoute'), '*': null },
  'hono-openapi/zod': { ...passes('describeRoute'), '*': null },
  'hono-rate-limiter': {
    rateLimiter: ([o], ev, fw, node) => made(ev, fw, node, 'rateLimiter', o) ?? limiter('rateLimiter', o, (ev, opts, c, node) => { const k = opt(ev, opts, 'keyGenerator'); return k.k === 'fn' ? settled(ev.awaited(ev.call(k, [c], node))) : null; }, !!ev.trace && conUndefined(opt(ev, o, 'store')) && conUndefined(opt(ev, o, 'binding'))),
    cloudflareRateLimiter: ([o], ev, fw, node) => made(ev, fw, node, 'cloudflareRateLimiter', o) ?? limiter('cloudflareRateLimiter', o, (ev, opts, c, node) => { const k = opt(ev, opts, 'keyGenerator'); return k.k === 'fn' ? settled(ev.awaited(ev.call(k, [c], node))) : null; }),
    honoRateLimiter: ([o], ev, fw, node) => made(ev, fw, node, 'honoRateLimiter', o) ?? limiter('rateLimiter', o, () => null),
    '*': null,
  },
  '@hono/clerk-auth': { ...passes('clerkMiddleware'), getAuth: 'getAuth', '*': null },
  '@clerk/hono': { ...passes('clerkMiddleware'), getAuth: 'getAuth', '*': null },
  '@hono/auth-js': { ...passes('initAuthConfig'), verifyAuth: () => guard('verifyAuth', (ev, c, node) => { ev.fw.setVar(ev, c, 'authUser', userOf('authUser')); return [authFact('verifyAuth', { cookie: true, node })]; }), getAuthUser: 'getAuth', authHandler: () => nat('authHandler', () => promise(x({ name: 'response', from: '@hono/auth-js' })), { mw: 'authHandler' }), '*': null },
  '@hono/oidc-auth': { oidcAuthMiddleware: () => guard('oidcAuthMiddleware', (ev, c, node) => [authFact('oidcAuthMiddleware', { cookie: true, node })]), ...passes('initOidcAuthMiddleware'), getAuth: 'getAuth', '*': null },
  '@hono/firebase-auth': { verifyFirebaseAuth: () => guard('verifyFirebaseAuth', (ev, c, node) => [authFact('verifyFirebaseAuth', { node })]), verifySessionCookieFirebaseAuth: () => guard('verifySessionCookieFirebaseAuth', (ev, c, node) => [authFact('verifySessionCookieFirebaseAuth', { cookie: true, node })]), getFirebaseToken: 'getAuth', '*': null },
  '@hono/cloudflare-access': { cloudflareAccess: () => guard('cloudflareAccess', (ev, c, node) => { ev.fw.setVar(ev, c, 'accessPayload', userOf('accessPayload')); return [authFact('cloudflareAccess', { cookie: true, node })]; }), '*': null },
  '@hono/casbin': { casbin: () => guard('casbin', (ev, c, node) => [maybeFact('what @hono/casbin asks of the caller is in its policy', { node })]), '*': null },
  '@hono/bun-compress': passes('compress'),
  neverthrow: Object.fromEntries([['ok', true], ['okAsync', true], ['err', false], ['errAsync', false]].map(([k, good]) => [k, ([v = UNDEF]) => {
    const r = obj([['value', good ? v : UNDEF], ['error', good ? UNDEF : v], ['isOk', nat('isOk', () => con(good))], ['isErr', nat('isErr', () => con(!good))]]);
    return k.endsWith('Async') ? promise(r) : r;
  }])),
  ...Object.fromEntries(['node:assert', 'assert', 'node:assert/strict', 'assert/strict', 'tiny-invariant', 'invariant'].map((k) => [k, ASSERT])),
};

