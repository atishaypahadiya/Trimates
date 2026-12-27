// Packages a web app is guarded and served by, and what each one's exports
// do. An export that is not here is not known, and a route behind it is not
// judged on what it might do.
//
// A fact { is } says what holds for a request that got past:
//   auth   who the caller is was proved
//   limit  requests are counted per key, and refused over a limit
//   csrf   a request from another site is refused
//   maybe  something not known ran, and may have been any of these

import { isTrue, alts, truth, any, con, idOf, NONE, UNDEF, x, nat, obj, promise, settled, fact, union, isStr, chain, within } from './values.js';
import { Thrown } from './evaluate.js';
import { saidAdmin } from '../word.js';
import { namesSite } from './origin.js';

// typedi makes one of each and tsyringe only of what is called a singleton. One
// that is shared was there before this request.
const MARKS = /^(?:singleton|Singleton)$/;
const shared = (ev, cls, v) => {
  const marks = (cls.node?.decorators ?? []).map((d) => d.expression?.callee ?? d.expression);
  if (cls.single || marks.some((m) => MARKS.test(m?.name ?? '')) || marks.some((m) => m?.name === 'Service') && !/transient\s*:\s*true/.test(cls.mod?.text?.slice(cls.node.start, cls.node.body.start) ?? '')) ev.builtOnce(v);
  return v;
};
// A container builds a class from what its constructor's parameters are typed
// as, and each of those the same way.
export function injected(ev, cls, node, depth = 0) {
  const params = (cls.ctor?.node.params ?? []).map((p) => p.parameter ?? p);
  const args = params.map((p) => {
    const type = p.typeAnnotation?.typeAnnotation?.typeName;
    const held = type?.type === 'Identifier' ? ev.awaited(cls.ctor.env?.find(type.name)?.v ?? UNDEF) : UNDEF;
    return held.k === 'cls' && depth < 6 ? injected(ev, held, node, depth + 1) : x({ name: type?.name ?? p.name ?? 'given', always: true, injected: true });
  });
  return shared(ev, cls, ev.construct(cls, args, node));
}

export const authFact = (how, more) => fact({ is: 'auth', how, ...more });
export const maybeFact = (why, more) => fact({ is: 'maybe', how: why, why, ...more });
export const hold = (ev, ...facts) => { ev.facts = union(ev.facts, facts); };
// Where a file declares a name at its top level: [from, to], or null.
const declared = (ev) => (file, name) => {
  for (const s of ev.files.get(file)?.program?.body ?? []) {
    const d = s.declaration ?? s;
    if (d.id?.name === name) return [d.start, d.end];
    for (const v of d.declarations ?? []) if (v.id?.name === name) return [v.start, v.end];
  }
  return null;
};
// A middleware has let the request on: if the owner named it as the check for
// an administrator, that is who is here, on the owner's word.
export function heedOwner(ev, fn) {
  const e = saidAdmin(settled(fn ?? UNDEF), declared(ev));
  if (!e) return;
  (ev.trace.admins ??= new Set()).add(e);
  hold(ev, fact({ is: 'admin', how: 'the word of the owner' }), authFact('the word of the owner'));
}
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
  { spec: /^@hapi\/iron$|^iron-webcrypto$/, name: /^unseal$/ },
  { spec: /^@tsndr\/cloudflare-worker-jwt$/, name: /^$/ },
];
export function verifies(v) {
  const spec = specOf(v);
  return !!spec && VERIFY.some((r) => r.spec.test(spec) && r.name.test(v.name ?? ''));
}
const HTTP_THROWS = /^(?:axios|ky|got|ofetch)$/;
const says = (v, re, not) => (v.args ?? []).some((a) => a.k === 'obj' && [...a.props].some(([k, w]) => re.test(k) && not(w)));
// A look-up that throws when it finds nothing, and a request that throws when
// it is refused: coming back from one is the proof, when it is given who asks.
export function throwsEmpty(v) {
  if (!v.call) return false;
  const links = chain(v).filter((l) => l.args);
  if (links.some((l) => /Or(?:Throw|Fail)$|^orFail$|^throwIfNotFound$/.test(l.name ?? ''))) return true;
  if (says(v, /^rejectOnEmpty$/, (w) => !(w.k === 'c' && !w.v))) return true;
  return HTTP_THROWS.test(specOf(v) ?? '') && !links.some((l) => says(l.v, /^(?:validateStatus|throwHttpErrors|ignoreResponseError)$/, (w) => !(w.k === 'c' && w.v === true && false)));
}
const NULLS = /^(?:@prisma\/.*|\.prisma\/.*|mongoose|mongodb|typeorm|sequelize|@supabase\/.*|ioredis|redis|@upstash\/redis|@vercel\/kv)$/;
const UNDEFINEDS = /^(?:kysely(?:-.*)?|drizzle-orm(?:\/.*)?|better-sqlite3|node:sqlite)$/;
// Whether a look-up that finds nothing gives this very nothing: true, false,
// or null when that is not known.
export function finds(v, nothing) {
  if (v.signed) return false;
  // The first of no rows is undefined; a binding of Cloudflare's gives null.
  if (!v.call && /^\d+$/.test(v.name ?? '') && v.recv && !chain(v).some((l) => l.name === 'exec')) return nothing === undefined;
  if (v.call && /^(?:first|get|getWithMetadata)$/.test(v.name ?? '') && chain(v).some((l) => l.v.recv?.env) && !/durable|stub|namespace/i.test(chain(v).map((l) => l.name ?? '').join(' '))) return nothing === null;
  if (!v.call) { let at = v; while (at && !at.call) at = at.recv; return at?.name === 'exec' && /redis/.test(specOf(at) ?? '') ? nothing === null : null; }
  if (/^(?:expire|exists|ttl|pttl|del|sismember|hexists)$/.test(v.name ?? '') && /redis/.test(specOf(v) ?? '')) return false;
  const spec = specOf(v) ?? '';
  return NULLS.test(spec) ? nothing === null : UNDEFINEDS.test(spec) ? nothing === undefined : null;
}
// The package a value comes from, through its calls and members.
export function specOf(v) {
  for (let at = v; at; at = at.recv ?? (at.made ? null : at.of)) { if (at.k !== 'x') return null; if (at.ext) return at.ext.spec; }
  return null;
}

// Who takes the money. What is asked of them changes no row of the app.
export const PAYMENTS = /stripe|paypal|razorpay|paystack|mollie|adyen|square|lemonsqueezy|paddle|mercadopago|coinbase|flutterwave|polar|cashfree|braintree|xendit|midtrans/i;

// A model that is asked: it answers, and holds no record of the app.
export const MODELS = /^(?:openai|@anthropic-ai\/sdk|@google\/(?:genai|generative-ai)|groq-sdk|@mistralai\/mistralai|cohere-ai|replicate|together-ai|@fal-ai\/client|ollama|ai|@ai-sdk\/.*|@openrouter\/.*)$/;
// Who keeps a file or takes a message, and no row of the app.
export const KEEPS_NO_ROW = /^(?:@aws-sdk\/(?:client-s3|client-ses(?:v2)?|client-sns|lib-storage|s3-request-presigner)|@google-cloud\/storage|@vercel\/blob|minio|cloudinary|nodemailer|resend|postmark|@sendgrid\/.*|mailgun(?:[-.].*)?|@getbrevo\/.*|twilio|web-push|expo-server-sdk|@slack\/(?:web-api|webhook)|ssh2)$/;

// Packages that reach nothing a rule here asks about.
export const HARMLESS = /^(?:pino(?:-.*)?|winston|consola|debug|chalk|dayjs|date-fns(?:\/.*)?|luxon|moment|lodash(?:[-./].*)?|es-toolkit(?:\/.*)?|radashi?|remeda|ramda|nanoid(?:\/.*)?|uuid|ulid(?:x)?|@paralleldrive\/cuid2|ms|qs|mime(?:-types)?|escape-html|he|validator(?:\/.*)?|is-[\w-]+|zod(?:\/.*)?|valibot|superjson|clsx|@opentelemetry\/.*|@sentry\/.*|posthog-node|node:(?:path|util|url|os|perf_hooks|async_hooks|events|process|module|timers(?:\/promises)?)|path|util|url|os|events)$/;

// Packages that only work a value out from what they are given.
export const WORKS_OUT = /^(?:decimal\.js(?:-light)?|big\.js|bignumber\.js|currency\.js|dinero\.js|@dinero\.js\/.*|mathjs|lodash(?:[-./].*)?|es-toolkit(?:\/.*)?|remeda|ramda|radashi?|underscore)$/;
const pass = (name) => nat(name, (ev, [, next], node) => (next ? ev.call(next, [], node) : UNDEF), { mw: name });
const passes = (...names) => Object.fromEntries(names.map((n) => [n, () => pass(n)]));
// Middleware that leaves something for the handlers after it.
const leaves = (name, key, make) => ({ [name]: (args) => nat(name, (ev, [c, next], node) => { ev.fw.setVar(ev, c, key, make(ev, c, args, node)); return next ? ev.call(next, [], node) : UNDEF; }, { mw: name }) });
const there = (name) => () => x({ name, ext: { spec: 'pino', path: [name] }, always: true });
const sentId = (ev, c) => x({ name: 'requestId', always: true, conv: true, ...((h) => ({ deps: [h], src: h.src }))(ev.fw.input(ev.fw.reqOf(c), 'header', ['x-request-id'])) });
const emitting = (ev, c, [handlers]) => obj(['emit', 'emitAsync'].map((k) => [k, nat(k, (e, [ctx, name, payload], node) => {
  const all = handlers?.k === 'obj' && isStr(name) ? handlers.props.get(name.v) : null;
  const fns = all?.k === 'arr' ? all.items : all ? [all] : [];
  if (!fns.length) return e.unknownCall(x({ name: k, ext: { spec: '@hono/event-emitter', path: [k] } }), [name ?? UNDEF, payload ?? UNDEF], node);
  for (const f of fns) e.awaited(e.call(f, [ctx, payload ?? UNDEF], node));
  return promise(UNDEF);
})]));
const httpAnswer = (ev, node) => ev.fw.response('text', con('Too many requests'), { status: con(429), node, ev });
const guard = (name, facts, before = null) => nat(name, (ev, [c, next], node) => {
  before?.(ev, c, node);
  const was = ev.facts;
  hold(ev, ...facts(ev, c, node));
  const r = next ? ev.call(next, [], node) : UNDEF;
  // Given a next of the caller's own that goes nowhere, a limiter answers and
  // the request goes on all the same, unless that answer is looked at.
  // The same of any guard: it says what it says once it is waited for.
  const held = ev.facts;
  if (next?.k !== 'fn') return r;
  ev.facts = was;
  if (!/[lL]imiter/.test(name)) return { k: 'p', v: settled(r), facts: held };
  return any([{ v: httpAnswer(ev, node), facts: NONE }, { v: r, facts: held }]);
}, { mw: name });
const opt = (ev, o, k) => (o ? ev.member(o, k, null, true) : UNDEF);
const isConst = (v, t) => v?.k === 'c' && v.v === t;
const conUndefined = (v) => isConst(v, undefined);
const placed = (ev, node) => (node?.loc ? ev.at(node) : {});
const refuse = (ev, node, status, message, ways) => ev.ways([{ run: () => { throw new Thrown(httpError(status, message, placed(ev, node))); } }, ...ways]);

// A credential handed to the project's own function to decide on.
function decided(ev, f, args, node, how, next) {
  // What it set for the caller it turned down is not there past it.
  const vars = args.map((a) => a?.vars).find(Boolean);
  const r = ev.awaited(ev.call(f, args, node));
  const t = ev.holds(r);
  const way = (facts) => [...facts].map((q) => q.key).sort().join('\n');
  const ends = (want) => new Set(alts(settled(r)).filter((a) => truth(a.v) === want).map((a) => way(a.facts)));
  const [refused, passed] = [ends(false), ends(true)];
  if (!t.T) throw new Thrown(httpError(401, 'Unauthorized', placed(ev, node)));
  // true, whatever was sent: it checks nothing.
  if (!t.F) { ev.emit('hollow', node, { how }); return ev.call(next, [], node); }
  // What it asks is judged as if the app had asked it itself.
  let out = UNDEF;
  refuse(ev, node, 401, 'Unauthorized', [{ facts: t.T, run: () => {
    if (vars) for (const [k, v] of [...vars]) if (v?.k === 'any') { const left = v.alts.filter((a) => !refused.has(way(a.facts)) || passed.has(way(a.facts))); if (left.length && left.length < v.alts.length) ev.put(vars, k, any(left)); }
    if (vars) ev.prune(vars); out = ev.call(next, [], node); return null; } }]);
  return out;
}

// Whether a middleware some() asks can end in a throw or in false, which are
// what sends some() on to the next: a comparison handed back is both.
const REFUSING = /^verif|OrThrow$|^assert|^require[A-Z_]/i;
function fails(m, deep, depth = 0) {
  if (m?.k === 'nat') return !m.mw || /auth|jwt|jwk|csrf|ip|limit|every|some|except|valid|clerk|session/i.test(m.mw);
  if (m?.k === 'fn' && depth > 3) deep();
  if (m?.k !== 'fn' || depth > 3) return true;
  const goes = (n) => {
    if (!n) return true;
    if (n.type === 'AwaitExpression' || n.type === 'ParenthesizedExpression' || /^TS/.test(n.type)) return goes(n.argument ?? n.expression);
    if (n.type === 'ConditionalExpression') return goes(n.consequent) && goes(n.alternate);
    if (n.type === 'CallExpression') {
      const f = n.callee.type === 'Identifier' ? m.env.find(n.callee.name)?.v : null;
      return n.callee.name === m.node.params[1]?.name || n.callee.type === 'MemberExpression' && n.callee.object.name === m.node.params[0]?.name || f?.k === 'fn' && !fails(f, deep, depth + 1);
    }
    return ['ObjectExpression', 'NewExpression', 'TemplateLiteral', 'StringLiteral', 'NullLiteral'].includes(n.type) || n.type === 'BooleanLiteral' && n.value || n.type === 'Identifier' && n.name === 'undefined';
  };
  const bad = (n) => {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some(bad);
    if (/Function/.test(n.type ?? '') && n !== m.node) return false;
    if (n.type === 'ThrowStatement' || n.type === 'ReturnStatement' && !goes(n.argument)) return true;
    if (n.type === 'CallExpression') {
      const name = n.callee.name ?? n.callee.property?.name ?? '';
      const f = n.callee.type === 'Identifier' ? m.env.find(name)?.v : null;
      if (f?.k === 'fn' ? f !== m && throws(f, depth + 1) : REFUSING.test(name)) return true;
    }
    return Object.entries(n).some(([k, w]) => k !== 'loc' && w && typeof w === 'object' && bad(w));
  };
  return bad(m.node.body) || m.node.body.type !== 'BlockStatement' && !goes(m.node.body);
}
const throws = (f, depth) => {
  const bad = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(bad) : n.type === 'ThrowStatement' || n.type === 'CallExpression' && (REFUSING.test(n.callee.name ?? n.callee.property?.name ?? '') || depth < 4 && n.callee.type === 'Identifier' && ((g) => g?.k === 'fn' && g !== f && throws(g, depth + 1))(f.env.find(n.callee.name)?.v)) || Object.entries(n).some(([k, w]) => k !== 'loc' && w && typeof w === 'object' && bad(w)));
  return bad(f.node.body);
};
export const combine = {
  every: (ev, mws) => nat('every', (e, [c, next], node) => {
    const run = (i) => (i === mws.length ? e.call(next, [], node) : e.awaited(boolean(e, e.call(mws[i], [c, nat('next', () => promise(run(i + 1)))], node), () => run(i + 1), node)));
    return run(0);
  }, { mw: 'every' }),
  // The first that does not refuse: only what each of them establishes holds.
  some: (ev, mws) => nat('some', (e, [c, next], node) => {
    let out = UNDEF;
    // The next is asked only where the one before it threw, or said false:
    // one that answers 401 has answered.
    const last = mws.findIndex((m) => !fails(m, () => ev.cutAt(m.node, 'whether a middleware can refuse was not followed to its end, so what some() lets by may not be known')));
    const ways = (last < 0 ? mws : mws.slice(0, last + 1)).map((m) => ({ run: () => { out = e.awaited(boolean(e, e.call(m, [c, next], node), () => e.call(next, [], node), node)); return null; } }));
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
    for (const f of fns) {
      const said = e.call(f, [c], node);
      // It is not waited for: a promise is always true.
      if (said.k === 'p') return e.call(next, [], node);
      const t = e.holds(said); if (t.T) { if (!t.F) return e.call(next, [], node); ways.push({ facts: t.T, run: () => { out = e.call(next, [], node); return null; } }); } }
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
  if (isConst(v, false)) throw new Thrown(httpError(401, 'Unauthorized', placed(ev, node)));
  if (v.k === 'x' && v.when) { const t = ev.holds(v); let out = UNDEF; refuse(ev, node, 401, 'Unauthorized', [{ facts: t.T, run: () => { out = on(); return null; } }]); return out; }
  return r;
}

const userOf = (how, more) => x({ name: how, verified: true, ...more });
// One made while a request is followed is made for that request.
function made(ev, fw, node, name, options) { if (!ev.trace && node) fw.limiters.push({ name, options, ran: madeAt(ev, node), ...ev.at(node) }); return null; }
// Two limiters may be made of one options object.
const madeAt = (ev, node) => { const at = ev.at(node); return `${at.file}:${at.line}:${at.column}`; };
const RANDOM = /^(?:randomUUID|random|nanoid|uuid|uuidv?[147]|v4|v7|ulid|createId|cuid)$/;
const random = (v) => !!v && v.k === 'any' ? v.alts.every((a) => random(a.v)) : v?.k === 'tpl' ? v.parts.some((p) => typeof p !== 'string' && random(settled(p))) : !!v && within(v).some((w) => w.k === 'x' && RANDOM.test(w.name ?? ''));
// Whether a function calls the i-th thing it is given: a limiter's handler
// that calls next() lets the request go on.
function callsParam(node, i) {
  const name = node.params?.[i]?.name;
  const seen = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(seen) : n.type === 'CallExpression' && n.callee.name === name || Object.entries(n).some(([k, w]) => k !== 'loc' && k !== 'params' && w && typeof w === 'object' && seen(w)));
  return !!name && seen(node.body);
}
// A limiter's store is its memory: one made for each request remembers none,
// unless what counts is kept elsewhere.
const limiter = (name, options, keyOf, fresh = false, ran = null) => guard(name, (ev, c, node) => {
  const o = options ?? UNDEF;
  if (!ev.fw.dead) { ev.fw.limited.add(o); ev.fw.limited.add(ran); }
  const key = keyOf(ev, o, c, node);
  const most = ['limit', 'max', 'points'].map((k) => opt(ev, o, k)).find((v) => !isConst(v, undefined));
  const max = most?.k === 'fn' ? ev.awaited(ev.call(most, [c], node)) : most;
  const skip = opt(ev, o, 'skip');
  if (skip.k === 'fn') { const t = ev.holds(ev.awaited(ev.call(skip, [c], node))); if (!t.F) return []; if (t.T) return [maybeFact('its rate limiter is skipped for some requests', { node }), fact({ is: 'limit', how: `${name}:${node?.start}:${idOf(o)}`, name, max, node, by: key, some: true })]; }
  // windowMs: 60 is less than a tenth of a second, not a minute.
  const span = opt(ev, o, 'windowMs');
  if (isConst(max, 0) || random(key) || within(key).some((w) => w.anew) || span.k === 'c' && typeof span.v === 'number' && span.v < 1000) return [];
  const handler = opt(ev, o, 'handler');
  if (handler.k === 'fn' && callsParam(handler.node, 1)) return [];
  const skips = [['skipSuccessfulRequests', 'good'], ['skipFailedRequests', 'bad']].filter(([k]) => { const v = opt(ev, o, k); return v.k === 'c' && !!v.v; }).map(([, w]) => w);
  return [fact({ is: 'limit', how: `${name}:${node?.start}:${idOf(o)}`, name, by: key, max, windowMs: span, node, ...(skips.length ? { skips } : {}), ...(fresh ? { fresh } : {}) })];
});

const PARSERS = /^(?:yaml|js-yaml|qs|(?:node:)?querystring|query-string|superjson|devalue|json5|destr|secure-json-parse|fast-xml-parser|xml2js|papaparse|csv-parse(?:\/.*)?|smol-toml|toml|@iarna\/toml|ini|jsonc-parser|msgpackr|cbor-x|@msgpack\/msgpack|@std\/(?:yaml|csv|toml))$/;
// What a package reads out of the body's text is still the body.
export function readOut(v) {
  const given = settled(v.args?.[0] ?? UNDEF);
  const from = !given.src && given.call && /^(?:text|arrayBuffer|bytes)$/.test(given.name ?? '') && given.recv?.src ? given.recv : given;
  if (!from.src || !/^(?:parse|load|safeLoad|decode|unpack|parseStringPromise|deserialize|destr|default)$/.test(v.name ?? '') || !PARSERS.test(specOf(v) ?? '')) return null;
  const got = x({ name: v.name, src: { ...from.src, parsed: true }, deps: [] });
  return specOf(v) === 'papaparse' ? obj([['data', got], ['errors', x({ name: 'errors', deps: [v] })], ['meta', x({ name: 'meta', deps: [v] })]]) : got;
}
// Coming back from one is what it was given holding.
const assertion = ([v], ev, fw, node) => { const t = v ? ev.holds(settled(v)) : { T: NONE }; if (!t.T) throw new Thrown(x({ name: 'AssertionError', err: true, ...ev.at(node) })); if (t.F) ev.emit('throw', node, { v: x({ name: 'AssertionError', err: true, ...ev.at(node) }) }); hold(ev, ...t.T); return UNDEF; };
const assertEqual = ([a, b], ev, fw, node) => assertion([ev.asValue(ev.equal(a ?? UNDEF, b ?? UNDEF))], ev, fw, node);
const ASSERT = { default: assertion, ok: assertion, assert: assertion, equal: assertEqual, strictEqual: assertEqual };

// spec -> { export: (args, ev, fw) => value }. '*' is every other export.
// promisify(jwt.verify): the call without its callback, or a function of the
// project's own with one that settles the promise.
const promisify = ([f]) => (!f ? UNDEF : nat('promisified', (ev, args, node) => {
  if (f.k !== 'fn') return ev.call(f, args, node);
  return ev.globals.get('Promise').make(ev, [nat('run', (e, [ok, no]) => e.call(f, [...args, nat('done', (e2, [err, v], at) => {
    const t = err ? e2.holds(settled(err)) : { T: null, F: NONE };
    e2.ways([...(t.T ? [{ facts: t.T, run: () => { e2.call(no, [err], at); return null; } }] : []), ...(t.F ? [{ facts: t.F, run: () => { e2.call(ok, v ? [v] : [], at); return null; } }] : [])]);
    return UNDEF;
  })], node))], node);
}));
export const PACKAGES = {
  util: { promisify }, 'node:util': { promisify },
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
    jwt: ([o]) => guard('jwt', (ev, c, node) => { ev.signedWith(opt(ev, o, 'secret'), node); ev.fw.setVar(ev, c, 'jwtPayload', userOf('jwtPayload')); return [authFact('jwt', { cookie: !isConst(opt(ev, o, 'cookie'), undefined), node })]; }),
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
    // A sandboxed frame, on whatever page, has the origin null.
    const nobody = isTrue(opt(ev, o, 'credentials')) && (origin.k === 'arr' ? origin.items : [origin]).some((v) => isConst(settled(v), 'null'));
    return [fact({ is: 'cors', how: `cors:${node?.start}`, options: o ?? UNDEF, node, ...(nobody || back === sent || back?.k === 'any' && back.alts.some((a) => a.v === sent && ![...a.facts].some(namesSite)) ? { reflects: true } : {}) })];
  }) },
  'hono/secure-headers': { secureHeaders: ([o]) => guard('secureHeaders', (ev, c, node) => [fact({ is: 'headers', how: 'secureHeaders', options: o ?? UNDEF, node })]), '*': null },
  'hono/body-limit': { bodyLimit: ([o]) => guard('bodyLimit', (ev, c, node) => [fact({ is: 'bodylimit', how: 'bodyLimit', max: opt(ev, o, 'maxSize'), node })]) },
  'hono/ip-restriction': { ipRestriction: ([getIP, rules]) => guard('ipRestriction', (ev, c, node) => {
    const allow = opt(ev, rules, 'allowList');
    if (allow.k !== 'arr' ? isConst(allow, undefined) : !allow.items.length || allow.items.some((i) => isConst(i, '*'))) return [];
    const from = getIP ? settled(ev.call(getIP, [c], node)) : UNDEF;
    return [fact({ is: 'ip', how: 'ipRestriction', from, node, edge: !!ev.edge?.(ev.at(node).file ?? '.') })];
  }) },
  'hono/combine': { every: (a, ev) => combine.every(ev, a), some: (a, ev) => combine.some(ev, a), except: (a, ev, fw) => combine.except(ev, a, fw) },
  ...Object.fromEntries(Object.entries({
    'hono/logger': 'logger', 'hono/compress': 'compress', 'hono/etag': 'etag', 'hono/cache': 'cache', 'hono/pretty-json': 'prettyJSON', 'hono/powered-by': 'poweredBy', 'hono/request-id': 'requestId',
    'hono/timing': 'timing', 'hono/timeout': 'timeout', 'hono/context-storage': 'contextStorage', 'hono/jsx-renderer': 'jsxRenderer', 'hono/language': 'languageDetector', 'hono/method-not-allowed': 'methodNotAllowed',
  }).map(([k, v]) => [k, { ...passes(v), '*': null }])),
  // A form may name the method in a field, or in the address it is sent to: a POST from any page becomes a DELETE.
  'hono/method-override': { methodOverride: ([o]) => guard('methodOverride', (ev, c, node) => (isConst(opt(ev, o, 'header'), undefined) ? [fact({ is: 'override', how: 'methodOverride()', node })] : [])), '*': null },
  'hono/request-id': { ...leaves('requestId', 'requestId', sentId), '*': null },
  'hono/language': { ...leaves('languageDetector', 'language', () => x({ name: 'language', always: true })), '*': null },
  'hono/trailing-slash': passes('trimTrailingSlash', 'appendTrailingSlash'),
  'hono-pino': { ...leaves('pinoLogger', 'logger', there('logger')), ...leaves('logger', 'logger', there('logger')), '*': null },
  '@hono/sentry': { ...leaves('sentry', 'sentry', there('sentry')), '*': null },
  '@hono/otel': passes('otel', 'httpInstrumentationMiddleware'),
  '@hono/structured-logger': leaves('structuredLogger', 'logger', there('logger')),
  '@hono/session': { session: () => guard('session', (ev, c) => { ev.fw.setVar(ev, c, 'session', x({ name: 'session', session: true, always: true })); return []; }), '*': null },
  'hono-sessions': { sessionMiddleware: () => guard('session', (ev, c) => { ev.fw.setVar(ev, c, 'session', x({ name: 'session', session: true, always: true })); return []; }), '*': null },
  '@hono/event-emitter': { ...leaves('emitter', 'emitter', emitting), '*': null },
  '@sentry/hono': { '*': null }, '@sentry/cloudflare': { '*': null },
  'hono-openapi': { ...passes('describeRoute'), '*': null },
  'hono-openapi/zod': { ...passes('describeRoute'), '*': null },
  'hono-rate-limiter': {
    rateLimiter: ([o], ev, fw, node) => made(ev, fw, node, 'rateLimiter', o) ?? limiter('rateLimiter', o, (ev, opts, c, node) => { const k = opt(ev, opts, 'keyGenerator'); return k.k === 'fn' ? settled(ev.awaited(ev.call(k, [c], node))) : null; }, !!ev.trace && conUndefined(opt(ev, o, 'store')) && conUndefined(opt(ev, o, 'binding')), madeAt(ev, node)),
    cloudflareRateLimiter: ([o], ev, fw, node) => made(ev, fw, node, 'cloudflareRateLimiter', o) ?? limiter('cloudflareRateLimiter', o, (ev, opts, c, node) => { const k = opt(ev, opts, 'keyGenerator'); return k.k === 'fn' ? settled(ev.awaited(ev.call(k, [c], node))) : null; }, false, madeAt(ev, node)),
    honoRateLimiter: ([o], ev, fw, node) => made(ev, fw, node, 'honoRateLimiter', o) ?? limiter('rateLimiter', o, () => null, false, madeAt(ev, node)),
    '*': null,
  },
  '@hono-rate-limiter/cloudflare': { cloudflareRateLimiter: ([o], ev, fw, node) => PACKAGES['hono-rate-limiter'].cloudflareRateLimiter([o], ev, fw, node), '*': null },
  '@hono-rate-limiter/redis': { '*': null },
  '@elithrar/workers-hono-rate-limit': { rateLimit: ([binding, key]) => limiter('rateLimit', binding, (ev, _, c, node) => (key?.k === 'fn' ? settled(ev.awaited(ev.call(key, [c], node))) : null)), '*': null },
  '@hono/clerk-auth': { ...leaves('clerkMiddleware', 'clerk', () => x({ name: 'clerk', ext: { spec: '@clerk/backend', path: ['clerkClient'] }, always: true })), getAuth: 'getAuth', '*': null },
  '@clerk/hono': { ...passes('clerkMiddleware'), getAuth: 'getAuth', '*': null },
  '@hono/auth-js': { ...passes('initAuthConfig'), verifyAuth: () => guard('verifyAuth', (ev, c, node) => { ev.fw.setVar(ev, c, 'authUser', userOf('authUser')); return [authFact('verifyAuth', { cookie: true, node })]; }), getAuthUser: 'getAuth', authHandler: () => nat('authHandler', () => promise(x({ name: 'response', from: '@hono/auth-js' })), { mw: 'authHandler' }), '*': null },
  '@hono/oidc-auth': { oidcAuthMiddleware: () => guard('oidcAuthMiddleware', (ev, c, node) => [authFact('oidcAuthMiddleware', { cookie: true, node })]), ...passes('initOidcAuthMiddleware'), getAuth: 'getAuth', '*': null },
  '@hono/firebase-auth': { verifyFirebaseAuth: () => guard('verifyFirebaseAuth', (ev, c, node) => [authFact('verifyFirebaseAuth', { node })]), verifySessionCookieFirebaseAuth: () => guard('verifySessionCookieFirebaseAuth', (ev, c, node) => [authFact('verifySessionCookieFirebaseAuth', { cookie: true, node })]), getFirebaseToken: 'getAuth', '*': null },
  '@hono/cloudflare-access': { cloudflareAccess: () => guard('cloudflareAccess', (ev, c, node) => { ev.fw.setVar(ev, c, 'accessPayload', userOf('accessPayload')); return [authFact('cloudflareAccess', { cookie: true, node })]; }), '*': null },
  '@hono/casbin': { casbin: () => guard('casbin', (ev, c, node) => [maybeFact('what @hono/casbin asks of the caller is in its policy', { node })]), '*': null },
  // It answers a request without a good token itself.
  '@cloudflare/workers-oauth-provider': Object.fromEntries(['OAuthProvider', 'default'].map((k) => [k, { make: (ev, [o]) => {
    if (o?.k === 'obj') {
      const table = settled(o.props.get('apiHandlers') ?? UNDEF);
      const app = (v) => { const w = settled(v ?? UNDEF); return w.k === 'app' ? w.core : w.k === 'obj' ? app(w.props.get('fetch')) : w.appFetch?.core ?? w.appFetch ?? null; };
      for (const v of [o.props.get('apiHandler'), ...(table.k === 'obj' ? table.props.values() : [])]) { const core = app(v); if (core) { core.oauth = { file: ev.file, under: [o.props.get('apiRoute'), ...(table.k === 'obj' ? [...table.props.keys()].map(con) : [])].flatMap((r) => (r?.k === 'arr' ? r.items : r ? [r] : [])) }; core.served = true; } }
      const other = app(o.props.get('defaultHandler')); if (other) { other.served = true; other.open = true; }
    }
    return x({ name: k, always: true });
  } }])),
  '@hono/bun-compress': passes('compress'),
  'await-to-js': Object.fromEntries(['to', 'default'].map((k) => [k, ([p], ev) => {
    const before = ev.facts;
    let v = null;
    try { v = ev.awaited(p ?? UNDEF); } catch (e) { if (!(e instanceof Thrown)) throw e; }
    // What the call proves holds only where there is no error, and nobody
    // has looked yet.
    const got = ev.facts;
    ev.facts = before;
    const failed = { v: x({ name: 'err', err: true, always: true }), facts: NONE };
    return promise({ k: 'arr', items: v ? [any([{ v: con(null), facts: got }, failed]), any([{ v, facts: got }, { v: UNDEF, facts: NONE }])] : [failed.v, UNDEF] });
  }])),
  neverthrow: Object.assign(Object.fromEntries([['ok', true], ['okAsync', true], ['err', false], ['errAsync', false]].map(([k, good]) => [k, ([v = UNDEF]) => {
    const r = obj([['value', good ? v : UNDEF], ['error', good ? UNDEF : v], ['isOk', nat('isOk', () => con(good))], ['isErr', nat('isErr', () => con(!good))]]);
    return k.endsWith('Async') ? promise(r) : r;
  }])), (() => {
    const from = ([p, told], ev) => {
      const before = ev.facts;
      let v = null;
      try { v = ev.awaited(p ?? UNDEF); } catch (e) { if (!(e instanceof Thrown)) throw e; }
      const got = ev.facts;
      ev.facts = before;
      const ok = x({ name: 'isOk', deps: v ? [v] : [], when: { T: got, F: NONE } });
      const not = x({ name: 'isErr', deps: v ? [v] : [], when: { T: NONE, F: got } });
      return promise(obj([['value', v ? any([{ v, facts: got }, { v: UNDEF, facts: NONE }]) : UNDEF], ['error', told?.k === 'fn' ? ev.call(told, [x({ name: 'error', err: true, always: true })], told.node) : x({ name: 'error', err: true, always: true })], ['isOk', nat('isOk', () => ok)], ['isErr', nat('isErr', () => not)]]));
    };
    const wait = nat('fromPromise', (ev, args) => from(args, ev));
    return { fromPromise: from, ResultAsync: obj([['fromPromise', wait], ['fromSafePromise', wait]]) };
  })()),
  ...Object.fromEntries(['node:async_hooks', 'async_hooks'].map((k) => [k, { AsyncLocalStorage: { make: () => {
    // Kept for one request, and told by getStore() alone: whoever does not ask
    // is answered as before.
    const held = Object.assign(new Map(), { asked: true });
    const keep = (ev, v) => ev.put(held, 'v', v ?? UNDEF);
    const within = (ev, v, run) => { const was = held.get('v'); keep(ev, v); try { return run(); } finally { keep(ev, was); } };
    return obj([
      ['getStore', nat('getStore', (ev) => (ev.asks++, held.get('v')) ?? (ev.trace ? UNDEF : x({ name: 'store' })))],
      ['run', nat('run', (ev, [v, f, ...more], node) => within(ev, v, () => (f ? ev.call(f, more, node) : UNDEF)))],
      ['exit', nat('exit', (ev, [f, ...more], node) => within(ev, UNDEF, () => (f ? ev.call(f, more, node) : UNDEF)))],
      ['enterWith', nat('enterWith', (ev, [v]) => { keep(ev, v); return UNDEF; })],
    ]);
  } }, '*': null }])),
  ...Object.fromEntries(['node:events', 'events'].map((k) => [k, Object.fromEntries(['EventEmitter', 'default'].map((n) => [n, { make: () => {
    const held = new Map();
    const on = nat('on', (ev, [name, f]) => { if (isStr(name) && f) ev.put(held, name.v, [...held.get(name.v) ?? [], f]); return UNDEF; });
    const emitter = obj([['on', on], ['once', on], ['addListener', on], ['off', nat('off', () => UNDEF)], ['removeListener', nat('off', () => UNDEF)],
      ['emit', nat('emit', (ev, [name, ...args], node) => { for (const f of isStr(name) ? held.get(name.v) ?? [] : []) ev.call(f, args, node); return con(true); })]]);
    return emitter;
  } }]))])),
  ...Object.fromEntries(['node:assert', 'assert', 'node:assert/strict', 'assert/strict', 'tiny-invariant', 'invariant'].map((k) => [k, ASSERT])),
};

