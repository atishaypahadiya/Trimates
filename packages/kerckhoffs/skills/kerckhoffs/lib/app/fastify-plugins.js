// What the plugins a Fastify app is built with do to it: the hooks they add,
// what they decorate the app, its requests and its replies with, and which
// routes they reach. A package that is not here is not known, and a route in
// its scope is not judged on what it might do.

import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { within } from '../env.js';
import { reaches, con, UNDEF, x, nat, obj, arr, promise, quick, settled, alts, any, NONE, isStr, isTrue, union, fact, within as partsOf } from './values.js';
import { authFact, hold, httpError, maybeFact, specOf } from './known.js';
import { Thrown } from './evaluate.js';
import { namesSite, openList } from './origin.js';

const none = (v) => !v || v.k === 'c' && (v.v === undefined || v.v === null);
const opt = (ev, o, k) => (o && o.k !== 'c' ? settled(ev.member(o, k, null, true)) : UNDEF);
const goOn = (ev, args, node) => { const done = settled(args.at(-1) ?? UNDEF); return ['fn', 'nat'].includes(done.k) ? ev.call(done, [], node) : promise(UNDEF); };
const contextOf = (args) => args[0]?.c ?? null;
// A hook that refuses or goes on, and what holds of a request that got past.
const hooked = (name, facts) => nat(name, (ev, args, node) => { hold(ev, ...facts(ev, contextOf(args), node, args)); return goOn(ev, args, node); }, { mw: name });
const http = (status, message, said = null) => { const e = { ...httpError(status, message), error: 'FastifyError', statusCode: status }; if (said && !none(said)) e.props.set('message', said); return e; };

// The caller's address. trustProxy: true takes the first X-Forwarded-For
// there is, which whoever sends the request writes.
const address = ({ ev, web, c }) => {
  const trust = opt(ev, c.core.options, 'trustProxy');
  // trustProxy: () => true trusts whoever sent it as well.
  // trustProxy: isProduction: true where it matters.
  const on = alts(trust).some((a) => isTrue(a.v) || !!a.v.when);
  if (on || trust.k === 'fn' && isTrue(settled(ev.awaited(ev.call(trust, [x({ name: 'address', always: true }), x({ name: 'hop', always: true })], trust.node))))) return c.memo.get('ip') ?? c.memo.set('ip', ev.member(x({ name: 'split', recv: web.input(c.req, 'header', ['x-forwarded-for']), args: [con(',')], pure: true, call: true, always: true }), '0', null)).get('ip');
  return c.memo.get('ip') ?? c.memo.set('ip', x({ name: 'ip', peer: true, always: true })).get('ip');
};
const named = (web, c) => ({ ...web.headers(c.req), named: true });
// request.url: the route's own path as it was sent, and what follows it.
const whole = ({ web, c }) => {
  const path = web.pathname;
  web.looked = true;
  if (web.sample && isStr(path)) return con(web.asSent(path.v) + (web.sample.query ? `?x=${web.sample.query}` : ''));
  if (!path || c.route?.kind !== 'route') return web.input(c.req, 'url');
  return c.memo.get('url') ?? c.memo.set('url', { k: 'tpl', parts: [...path.k === 'tpl' ? path.parts : path.k === 'c' ? [path.v] : [path], x({ name: 'search', src: { in: 'url', path: ['search'] }, search: true, always: true })], coded: !web.decoded, src: { in: 'url', path: [] } }).get('url');
};
const user = (name, more) => x({ name, verified: true, always: true, ...more });
const session = () => x({ name: 'session', session: true, always: true });

export const REQUEST_MEMBERS = {
  body: ({ model, c }) => (c.out.has('early') ? UNDEF : model.body(c)),
  query: ({ web, c }) => c.valid.get('query') ?? web.input(c.req, 'query'),
  params: ({ model, c }) => c.valid.get('param') ?? model.params(c),
  headers: ({ web, c }) => named(web, c),
  cookies: ({ web, c }) => web.input(c.req, 'cookie'),
  ip: address,
  ips: ({ web, c }) => web.input(c.req, 'header', ['x-forwarded-for']),
  url: whole,
  originalUrl: whole,
  host: ({ web, c }) => web.input(c.req, 'host', ['host']),
  hostname: ({ web, c }) => web.input(c.req, 'host', ['hostname']),
  protocol: () => x({ name: 'protocol', always: true }),
  method: ({ ev, c }) => { const m = c.route?.method; if (m && m !== 'ALL' && m !== '?') return con(m); if (ev.trace) ev.trace.byMethod = true; return x({ name: 'method', method: true, always: true }); },
  id: () => x({ name: 'id', always: true }),
  is404: ({ c }) => con(c.route?.kind === 'notFound'),
  log: () => x({ name: 'log', ext: { spec: 'pino', path: ['log'] }, always: true }),
  server: ({ model, c }) => model.appOf(c.inst),
  raw: ({ web, c }) => c.memo.get('raw request') ?? c.memo.set('raw request', x({ name: 'incoming', always: true, cred: c.req, props: new Map([['headers', named(web, c)], ['url', whole({ web, c })], ['method', c.route && c.route.method !== 'ALL' ? con(c.route.method) : x({ name: 'method', method: true, always: true })], ['socket', obj([['remoteAddress', x({ name: 'remoteAddress', peer: true, always: true })]])]]) })).get('raw request'),
  socket: () => obj([['remoteAddress', x({ name: 'remoteAddress', peer: true, always: true })]]),
  routeOptions: ({ ev, model, c }) => obj([['url', con(c.route?.path ?? undefined)], ['method', con(c.route?.method)], ['config', configOf(ev, model, c)], ['schema', model.option(ev, c.route?.opts, 'schema')]]),
  routeConfig: ({ ev, model, c }) => configOf(ev, model, c),
  routerPath: ({ c }) => con(c.route?.path ?? undefined),
  routerMethod: ({ c }) => con(c.route?.method),
  context: ({ ev, model, c }) => obj([['config', configOf(ev, model, c)]]),
  compileValidationSchema: () => nat('compileValidationSchema', (e, [schema]) => nat('validate', (f, [data], node) => f.fw.parsed(x({ name: 'compile', call: true, ext: { spec: 'ajv', path: ['compile'] }, args: [schema ?? UNDEF] }), [data ?? UNDEF], f, node) ?? x({ name: 'valid' }))),
  validateInput: () => nat('validateInput', (f, [data, schema], node) => (schema && settled(schema).k !== 'c' ? f.fw.parsed(x({ name: 'compile', call: true, ext: { spec: 'ajv', path: ['compile'] }, args: [schema] }), [data ?? UNDEF], f, node) : null) ?? x({ name: 'valid' })),
};
const configOf = (ev, model, c) => { const v = settled(model.option(ev, c.route?.opts, 'config')); return v.k === 'c' ? obj([['url', con(c.route?.path ?? undefined)], ['method', con(c.route?.method)]]) : v; };

const cookieWritten = (name, gone) => ({ c }) => nat(name, (ev, args, node) => { ev.emit('cookie', node, { name: args[0], v: args[1], signed: isTrue(opt(ev, args[2], 'signed')), args: [c.reply, ...args], gone }); return c.reply; });
const ERRORS = { badRequest: 400, unauthorized: 401, paymentRequired: 402, forbidden: 403, notFound: 404, methodNotAllowed: 405, notAcceptable: 406, conflict: 409, gone: 410, preconditionFailed: 412, payloadTooLarge: 413, unsupportedMediaType: 415, imateapot: 418, unprocessableEntity: 422, tooManyRequests: 429, internalServerError: 500, notImplemented: 501, badGateway: 502, serviceUnavailable: 503, gatewayTimeout: 504 };
export const REPLY_MEMBERS = {
  setCookie: cookieWritten('setCookie', false),
  cookie: cookieWritten('cookie', false),
  clearCookie: cookieWritten('clearCookie', true),
  context: ({ ev, model, c }) => obj([['config', configOf(ev, model, c)]]),
  routeOptions: ({ ev, model, c }) => obj([['config', configOf(ev, model, c)]]),
};
export const APP_MEMBERS = {
  // middie and @fastify/express: Connect middleware, for all of the scope.
  use: ({ model, inst }) => nat('use', (ev, args, node) => { for (const f of args.map(settled)) if (!isStr(f) && !specOf(f)?.match(/^(?:helmet|compression|morgan|serve-static|cors|cookie-parser|express)$/)) model.hook(ev, inst, 'onRequest', hooked('use', () => [maybeFact(`middleware added with use() at line ${node?.loc?.start.line} was not followed`, { node })]), node); return UNDEF; }),
};

const plugin = (run, more = {}) => nat('plugin', () => promise(UNDEF), { plugin: run, opens: true, ...more });
const adds = (spec, name = spec.split('/').at(-1)) => x({ name, ext: { spec, path: [name] }, always: true });
const decorates = (table) => plugin(({ ev, inst }) => { for (const [k, v] of Object.entries(table)) ev.put(inst.held, k, v()); });

// Limits count per key, and a route has the limiter only when it was added
// after the plugin had loaded.
const limitOn = (model, web, params, node) => hooked('rateLimit', (ev, c, at) => {
  if (!web.dead) web.limited.add(params.made);
  const key = params.key(ev, c, at);
  const most = params.get(ev, 'max');
  const max = most.k === 'fn' ? ev.awaited(ev.call(most, [c.request, key], at)) : most;
  const allow = params.get(ev, 'allowList');
  if (max.k === 'c' && max.v === 0) return [];
  const some = allow.k === 'fn' ? ev.holds(settled(ev.awaited(ev.call(allow, [c.request, key], at)))) : null;
  if (some && !some.F) return [];
  if (some?.T) return [maybeFact('its rate limiter is skipped for some requests', { node: at }), fact({ is: 'limit', how: `rateLimit:${node?.start}`, name: 'rateLimit', max, node, by: key, some: true })];
  return [fact({ is: 'limit', how: `rateLimit:${node?.start}`, name: 'rateLimit', by: key, max: none(max) ? con(1000) : max, windowMs: params.get(ev, 'timeWindow'), node, ...(params.set ? { set: params.set } : {}) })];
});
const merged = (web, made, ...sources) => {
  const get = (ev, k) => { for (const s of sources) { const v = opt(ev, s, k); if (!none(v)) return v; } return UNDEF; };
  return { made, get, key: (ev, c, node) => { const k = get(ev, 'keyGenerator'); return k.k === 'fn' || k.k === 'nat' ? settled(ev.awaited(ev.call(k, [c.request], node))) : address({ ev, web, c }); } };
};
const rateLimit = plugin(({ ev, model, web, inst, options, node }) => {
  const made = options.k === 'c' ? obj([]) : options;
  const all = opt(ev, options, 'global');
  // Asked now: by the time a route is added, another file is being read.
  const here = ev.at(node);
  if (!ev.trace) web.limiters.push({ name: '@fastify/rate-limit', options: made, framework: 'Fastify', ...ev.at(node) });
  const hookOf = (v) => (isStr(v) ? v.v : 'onRequest');
  const entry = (route, e, at) => {
    const own = opt(e, model.option(e, route.opts, 'config'), 'rateLimit');
    if (own.k === 'c' && own.v === false || none(own) && all.k === 'c' && all.v === false) return;
    const params = none(own) ? merged(web, made, options) : merged(web, made, own, options);
    // Whose key it is, the plugin's or this route's own, is where it is put right.
    if (none(opt(e, own, 'keyGenerator'))) params.set = here;
    route.limits.push({ hook: hookOf(params.get(e, 'hook')), fn: limitOn(model, web, params, at) });
  };
  ev.field(inst, 'onRoute', [...inst.onRoute, { entry }]);
  const make = (name, f) => { if (!model.lookup(inst, 'held', name)) ev.put(inst.held, name, nat(name, (e, [o], at) => f(merged(web, made, ...none(o) ? [] : [settled(o)], options), at))); };
  make('rateLimit', (params, at) => limitOn(model, web, params, at));
  // Nobody is on its list when it has none.
  const listed = (params, e) => (none(params.get(e, 'allowList')) ? { memo: new Map([['isAllowed', con(false)]]) } : {});
  make('createRateLimit', (params, at) => nat('limiter', (e, [request], n) => { const c = request?.c; if (!web.dead) web.limited.add(made); return promise(x({ name: 'limit', ext: { spec: '@fastify/rate-limit', path: ['limit'] }, call: true, args: [c ? params.key(e, c, at) : UNDEF], ...listed(params, e), ...e.at(n) })); }));
});

const jwt = plugin(({ ev, model, inst, options, node }) => {
  ev.signedWith(opt(ev, options, 'secret'), node);
  const space = opt(ev, options, 'namespace');
  const at = opt(ev, options, 'decoratorName');
  const name = isStr(at) ? at.v : 'user';
  const cookie = !none(opt(ev, options, 'cookie'));
  const taken = opt(ev, opt(ev, options, 'verify'), 'extractToken');
  // jwt.verify(token, (err, decoded) => ...): it goes on in there.
  const tell = (e, told, node, proof, got) => { e.ways([{ run: () => { e.awaited(e.call(told, [x({ name: 'err', err: true, status: 401, told: true, always: true })], node)); return null; } }, { run: () => { hold(e, ...proof); e.awaited(e.call(told, [con(null), got], node)); return null; } }]); return UNDEF; };
  const last = (args) => { const f = settled(args.at(-1) ?? UNDEF); return ['fn', 'nat'].includes(f.k) ? f : null; };
  const say = (k, or) => { const v = opt(ev, options, k); return isStr(v) ? v.v : isStr(space) ? `${space.v}${or[0].toUpperCase()}${or.slice(1)}` : or; };
  const shape = opt(ev, options, 'formatUser');
  const verified = (e, node, by) => { const v = user(name, { call: true, ext: { spec: '@fastify/jwt', path: ['verify'] }, args: by, ...e.at(node) }); return v; };
  const verify = ({ c }) => nat('jwtVerify', (e, args, node) => {
    const told = args.map(settled).find((a) => ['fn', 'nat'].includes(a.k));
    const token = taken.k === 'fn' ? settled(e.awaited(e.call(taken, [c.request], node))) : null;
    const proof = authFact('verified', { cookie: token ? [...partsOf(token)].some((w) => w.src?.in === 'cookie') : cookie, node, by: verified(e, node, [token ?? (cookie ? model.web.input(c.req, 'cookie') : model.web.input(c.req, 'header', ['authorization']))]) });
    const mine = e.facts;
    if (!told && e.trace) (e.trace.unverified ??= []).push(e.trace.events.length);
    const got = proof.by;
    const held = shape.k === 'fn' ? settled(e.call(shape, [got], node)) : got;
    e.put(c.vars, name, any([{ v: held.k === 'c' ? got : held, facts: [proof] }]));
    if (told) { e.ways([{ run: () => { e.call(told, [x({ name: 'err', err: true, status: 401, told: true, always: true })], node); return null; } }, { run: () => { hold(e, proof); e.call(told, [con(null), got], node); return null; } }]); return UNDEF; }
    return { k: 'p', v: got, facts: union(mine, [proof]) };
  });
  const decode = ({ c }) => nat('jwtDecode', () => promise(x({ name: 'decode', call: true, ext: { spec: '@fastify/jwt', path: ['decode'] }, args: [cookie ? model.web.input(c.req, 'cookie') : model.web.input(c.req, 'header', ['authorization'])] })));
  ev.put(inst.onRequest, say('jwtVerify', 'jwtVerify'), { make: verify });
  ev.put(inst.onRequest, say('jwtDecode', 'jwtDecode'), { make: decode });
  if (!inst.onRequest.has(name)) ev.put(inst.onRequest, name, con(null));
  ev.put(inst.onReply, say('jwtSign', 'jwtSign'), { make: () => nat('jwtSign', (e, args, node) => last(args) ? tell(e, last(args), node, [], x({ name: 'jwtSign', call: true, args: args.slice(0, -1), always: true, ...e.at(node) })) : promise(x({ name: 'jwtSign', call: true, args, always: true, ...e.at(node) }))) });
  const tools = obj([
    ['verify', nat('verify', (e, args, node) => { const got = verified(e, node, [args[0] ?? UNDEF]); if (last(args)) return tell(e, last(args), node, [authFact('verified', { by: got, node })], got); hold(e, authFact('verified', { by: got, node })); return got; })],
    ['sign', nat('sign', (e, args, node) => last(args) ? tell(e, last(args), node, [], x({ name: 'sign', call: true, args: args.slice(0, -1), always: true, ...e.at(node) })) : x({ name: 'sign', call: true, args, always: true, ...e.at(node) }))],
    ['decode', nat('decode', (e, args) => x({ name: 'decode', call: true, args, deps: args }))],
    ['lookupToken', nat('lookupToken', (e, [r]) => (r?.c ? model.web.input(r.c.req, 'header', ['authorization']) : UNDEF))],
  ]);
  if (isStr(space)) { const had = model.lookup(inst, 'held', 'jwt'); if (had?.k === 'obj') ev.put(had.props, space.v, tools); else ev.put(inst.held, 'jwt', obj([[space.v, tools]])); } else ev.put(inst.held, 'jwt', tools);
});

// auth([a, b]): any of them lets the request by, unless told that all must;
// a list inside the list is the other way round.
const either = (model, fns, all) => nat('auth', (ev, args, node) => {
  const c = contextOf(args);
  const one = (f, on) => {
    const v = settled(f);
    if (v.k === 'arr') return run(v.items, !all, on);
    return model.runHook(ev, c, v, node, on);
  };
  const run = (list, every, on) => {
    if (every) { const step = (i) => (i === list.length ? on() : one(list[i], () => step(i + 1))); step(0); return; }
    ev.ways(list.map((f) => ({ run: () => { one(f, on); return null; } })), `auth() at line ${node?.loc?.start.line}`);
  };
  run(fns, all, () => goOn(ev, args, node));
  return UNDEF;
}, { mw: 'auth' });
const auth = plugin(({ ev, model, inst, options }) => {
  const usual = opt(ev, options, 'defaultRelation');
  ev.put(inst.held, 'auth', nat('auth', (e, [fns, o]) => {
    const relation = opt(e, o, 'relation');
    const list = settled(fns ?? UNDEF);
    if (list.k !== 'arr' || list.open) return x({ name: 'auth', why: 'the functions auth() is given could not be told' });
    return either(model, list.items, isStr(relation) ? relation.v === 'and' : isStr(usual) && usual.v === 'and');
  }));
});

const basicAuth = plugin(({ ev, model, web, inst, options }) => {
  const check = opt(ev, options, 'validate');
  ev.put(inst.held, 'basicAuth', nat('basicAuth', (e, args, node) => {
    const c = contextOf(args);
    const sent = web.input(c.req, 'header', ['authorization']);
    const part = (name) => x({ name, conv: true, always: true, deps: [sent], src: sent.src });
    const passed = nat('done', (q, [err], n) => {
      const t = none(err) ? { T: null, F: NONE } : q.holds(settled(err));
      q.ways([...(t.T ? [{ facts: t.T, run: () => { throw new Thrown(http(401, 'Unauthorized')); } }] : []), ...(t.F ? [{ facts: t.F, run: () => { goOn(q, args, n); return null; } }] : [])]);
      return UNDEF;
    });
    const list = [part('username'), part('password'), c.request, c.reply];
    if (check.k !== 'fn') { hold(e, maybeFact('what basic-auth checks could not be told', { node })); return goOn(e, args, node); }
    if (!check.node.async && check.node.params.length > 4) { e.awaited(e.call(check, [...list, passed], node)); return UNDEF; }
    const r = settled(e.awaited(e.call(check, list, node)));
    e.ways(alts(r).map((a) => ({ facts: a.facts, run: () => { if (model.isError(a.v)) throw new Thrown(http(401, 'Unauthorized')); goOn(e, args, node); return null; } })));
    return UNDEF;
  }, { mw: 'basicAuth' }));
});

const bearerAuth = plugin(({ ev, model, web, inst, options, node }) => {
  const keys = opt(ev, options, 'keys');
  const own = opt(ev, options, 'auth');
  const add = opt(ev, options, 'addHook');
  const check = nat('bearerAuth', (e, args, at) => {
    const c = contextOf(args);
    if (own.k !== 'fn') { hold(e, authFact('bearerAuth', { against: keys.k === 'arr' && keys.items.length === 1 ? keys.items[0] : keys, node: at })); return goOn(e, args, at); }
    const sent = web.input(c.req, 'header', ['authorization']);
    const t = e.holds(settled(e.awaited(e.call(own, [x({ name: 'token', conv: true, always: true, deps: [sent], src: sent.src }), c.request], at))));
    if (!t.T) throw new Thrown(http(401, 'Unauthorized'));
    if (!t.F) { e.emit('hollow', at, { how: 'bearerAuth' }); return goOn(e, args, at); }
    e.ways([{ facts: t.F, run: () => { throw new Thrown(http(401, 'Unauthorized')); } }, { facts: t.T, run: () => { goOn(e, args, at); return null; } }]);
    return UNDEF;
  }, { mw: 'bearerAuth' });
  ev.put(inst.held, 'verifyBearerAuth', check);
  ev.put(inst.held, 'verifyBearerAuthFactory', nat('verifyBearerAuthFactory', () => check));
  if (!(add.k === 'c' && add.v === false)) model.hook(ev, inst, isStr(add) ? add.v : 'onRequest', check, node);
});

const csrfProtection = plugin(({ ev, inst, options, web }) => {
  // getToken: (req) => req.cookies.token: the browser sends that by itself.
  const get = opt(ev, options, 'getToken');
  const asked = web.input({}, 'cookie');
  let given = null;
  try { given = get.k === 'fn' && settled(ev.call(get, [obj([['cookies', asked], ...[['headers', 'header'], ['body', 'body'], ['query', 'query'], ['params', 'param']].map(([k, w]) => [k, web.input({}, w)])])], get.node)); } catch (e) { if (!(e instanceof Thrown)) throw e; }
  if (given && reaches((w) => w.src?.in === 'cookie')(given)) { ev.put(inst.held, 'csrfProtection', hooked('csrfProtection', () => [])); return; }
  ev.put(inst.held, 'csrfProtection', hooked('csrfProtection', (e, c, node) => [fact({ is: 'csrf', how: 'csrfProtection', node })]));
  ev.put(inst.onReply, 'generateCsrf', { make: () => nat('generateCsrf', () => x({ name: 'csrf', always: true, call: true })) });
});

const cors = plugin(({ ev, model, web, inst, options, node }) => {
  const by = opt(ev, options, 'delegator');
  model.hook(ev, inst, 'onRequest', hooked('cors', (e, c) => {
    const ways = [];
    if (options.k === 'fn' || by.k === 'fn') return [maybeFact('what cors() lets in is chosen for each request', { node })];
    const origin = opt(e, options, 'origin');
    const sent = web.input(c.req, 'header', ['origin']);
    const allowed = isTrue(opt(e, options, 'credentials'));
    // A sandboxed frame, on whatever page, has the origin null.
    let back = allowed && (isTrue(origin) || (origin.k === 'arr' ? origin.items : [origin]).some((v) => isStr(settled(v)) && settled(v).v === 'null') || origin.k !== 'fn' && openList(origin));
    if (allowed && origin.k === 'fn') {
      const told = nat('callback', (q, [, v]) => { ways.push({ v: settled(v ?? UNDEF), facts: q.facts }); return UNDEF; });
      const r = settled(e.awaited(e.call(origin, [sent, told], node)));
      if (r.k !== 'c') ways.push({ v: r, facts: NONE });
      back = ways.some((w) => (isTrue(w.v) || w.v === sent) && ![...w.facts].some(namesSite));
    }
    return [fact({ is: 'cors', how: `cors:${node?.start}`, options, node, ...(back ? { reflects: true } : {}) })];
  }), node);
});

const forms = (more = {}) => plugin(({ ev, inst, options }) => {
  ev.field(inst, 'forms', true);
  // attachFieldsToBody: true: each field is an object around what was sent.
  if (isTrue(opt(ev, options, 'attachFieldsToBody'))) ev.field(inst, 'attached', true);
  for (const [k, v] of Object.entries(more)) ev.put(inst.onRequest, k, { make: v });
});
const upload = (web, c, k) => x({ name: k, src: { in: 'body', path: [], form: true, parsed: true }, always: true, memo: new Map([['fields', web.input(c.req, 'body', [], { parts: true })]]) });

const sessions = (name) => plugin(({ ev, inst, options }) => {
  const own = opt(ev, options, 'sessionName');
  const at = isStr(own) ? own.v : name;
  // A store elsewhere is written to before an answer leaves.
  if (!none(opt(ev, options, 'store'))) ev.field(inst, 'stored', true);
  ev.put(inst.onRequest, at, { make: ({ c }) => c.memo.get(`session ${at}`) ?? c.memo.set(`session ${at}`, session()).get(`session ${at}`) });
  if (inst.onRequest.has('createSecureSession')) return;
  ev.put(inst.held, 'createSecureSession', nat('createSecureSession', () => session()));
});

const sensible = plugin(({ ev, inst }) => {
  const make = nat('createError', (e, args) => { const [s, m] = args.map(settled); return http(s?.k === 'c' ? s.v : 500, isStr(m) ? m.v : '', m); });
  const errors = obj([...Object.entries(ERRORS).map(([k, status]) => [k, nat(k, (e, [m], node) => ({ ...http(status, isStr(m) ? m.v : k, m), ...e.at(node), ...(m && !isStr(m) ? { said: m } : {}) }))]), ['createError', make], ['getHttpError', make]]);
  ev.put(inst.held, 'httpErrors', errors);
  ev.put(inst.held, 'assert', nat('assert', (e, args, node) => {
    const t = e.holds(settled(args[0] ?? UNDEF));
    const status = settled(args[1] ?? UNDEF);
    const bad = () => { throw new Thrown({ ...http(status.k === 'c' && typeof status.v === 'number' ? status.v : 500, 'refused'), ...e.at(node) }); };
    if (!t.T) bad();
    if (!t.F) return UNDEF;
    e.ways([{ facts: t.F, run: bad }, { facts: t.T, run: null }]);
    return UNDEF;
  }));
  ev.put(inst.held, 'to', nat('to', (e, [p], node) => { const v = settled(e.awaited(p ?? UNDEF)); const err = x({ name: 'err', err: true, ...e.at(node) }); return promise(any([{ v: arr([con(null), v]), facts: NONE }, { v: arr([err, UNDEF]), facts: NONE }])); }));
  for (const [k, status] of Object.entries(ERRORS)) ev.put(inst.onReply, k, { make: ({ c }) => nat(k, (e, [m], node) => { e.emit('respond', node, { v: e.fw.response('json', obj([['message', m ?? con(k)]]), { status: con(status), node, ev: e }) }); e.put(c.out, 'sent', con(true)); return c.reply; }) });
});

const cookies = plugin(({ ev, inst }) => {
  const unsign = nat('unsignCookie', (e, [v], node) => { const got = x({ name: 'unsignCookie', call: true, verified: true, signed: true, args: [v ?? UNDEF], ...e.at(node) }); const ok = x({ name: 'valid', recv: got }); const proof = authFact('verified', { by: got, cookie: true, node }); return obj([['valid', x({ ...ok, when: { T: [fact({ v: ok, t: true }), proof], F: [fact({ v: ok, t: false })] } })], ['value', any([{ v: got, facts: [proof] }, { v: con(null), facts: NONE }])], ['renew', x({ name: 'renew' })]]); });
  for (const t of ['onRequest', 'onReply']) ev.put(inst[t], 'unsignCookie', { make: () => unsign });
  ev.put(inst.held, 'unsignCookie', unsign);
  ev.put(inst.held, 'signCookie', nat('signCookie', (e, args) => x({ name: 'signCookie', args, call: true, always: true })));
  ev.put(inst.held, 'parseCookie', nat('parseCookie', (e, [v]) => x({ name: 'parseCookie', deps: [v ?? UNDEF], src: v?.src ? { in: 'cookie', path: [] } : undefined, always: true })));
});

// Files that become plugins, each under the folder it is in.
const SCRIPT = /(?:(?:^.?|\.[^d]|[^.]d|[^.][^d])\.ts|\.js|\.cjs|\.mjs|\.cts|\.mts)$/iu;
const INDEX = /^index\.(?:ts|js|cjs|mjs|cts|mts)$/iu;
const HOOKS = /^[_.]?auto_?hooks\.(?:ts|js|cjs|mjs|cts|mts)$/iu;
// path.join(__dirname, 'routes'), fileURLToPath(new URL('./routes', import.meta.url)).
export function folderOf(v, file, depth = 0) {
  const o = settled(v ?? UNDEF);
  if (depth > 8) return null;
  if (isStr(o)) return o.v;
  const here = posix.dirname(file);
  const parts = (list) => { const all = list.map((a) => folderOf(a, file, depth + 1)); return all.includes(null) ? null : all; };
  if (o.k === 'tpl') { const all = o.parts.map((p) => (typeof p === 'string' ? p : folderOf(p, file, depth + 1))); return all.includes(null) ? null : posix.normalize(all.join('')); }
  if (o.k !== 'x') return null;
  if (o.name === '__dirname') return `./${here}`;
  if (o.name === '__filename') return `./${file}`;
  if (o.recv?.name === 'import.meta') return o.name === 'dirname' ? `./${here}` : ['url', 'filename'].includes(o.name) ? `./${file}` : null;
  const args = o.args ?? [];
  if (['join', 'resolve'].includes(o.name)) { const all = parts(args); return all && posix.join(...all); }
  if (o.name === 'dirname') { const at = folderOf(args[0], file, depth + 1); return at === null ? null : posix.dirname(at); }
  if (['fileURLToPath', 'toString'].includes(o.name)) return folderOf(args[0] ?? o.recv, file, depth + 1);
  if (['pathname', 'href'].includes(o.name)) return folderOf(o.recv, file, depth + 1);
  if (o.name === 'URL') { const [to, base] = [folderOf(args[0], file, depth + 1), folderOf(args[1], file, depth + 1)]; return to === null ? null : base === null ? to : posix.join(posix.dirname(base), to); }
  if (o.name === 'cwd' || o.recv?.name === 'process' && o.name === 'cwd') return '.';
  return null;
}
const autoload = plugin(({ ev, model, core, inst, options, node }) => {
  const at = folderOf(opt(ev, options, 'dir'), ev.file ?? '');
  const dir = at === null ? null : posix.normalize(at).replace(/^\.\//, '').replace(/\/$/, '');
  const list = (d) => { if (posix.normalize(d) !== '.' && !within(ev.root, join(ev.root, d), 'dir')) return null; try { return readdirSync(join(ev.root, d), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)); } catch { return null; } };
  const lost = (why) => ev.lost(why, node, { mount: true, app: core, path: inst.prefix || null });
  if (dir === null || dir.startsWith('..') || !list(dir)) { lost(`the folder autoload reads ${dir === null ? 'could not be told' : `(${dir}) is not in the project`}`); return; }
  const says = (k) => opt(ev, options, k);
  for (const k of ['matchFilter', 'ignoreFilter']) if (!none(says(k))) { lost(`autoload picks its files with ${k}, which was not followed`); return; }
  // A pattern it is told, its own, or false where it could not be read.
  const pattern = (k, or, does) => {
    const v = says(k);
    if (none(v)) return or;
    const re = v.k === 're' ? v.v : isStr(v) ? v.v : null;
    const why = re === null || re.length > 200 ? 'could not be told' : !quick(re, 300) ? 'is too slow to try here' : null;
    if (!why) { try { return new RegExp(re, (v.flags ?? '').replace(/[gy]/g, '')); } catch { /* said below */ } }
    lost(`autoload ${does} by a pattern that ${why ?? 'could not be read'}`);
    return false;
  };
  const skip = pattern('ignorePattern', null, 'leaves out files');
  const SCRIPTS = pattern('scriptPattern', SCRIPT, 'picks its files');
  const INDEXES = pattern('indexPattern', INDEX, 'picks the file that stands for a folder');
  const HOOKED = pattern('autoHooksPattern', HOOKS, 'picks the files of hooks');
  if ([skip, SCRIPTS, INDEXES, HOOKED].includes(false)) return;
  const plainNames = !(says('dirNameRoutePrefix').k === 'c' && says('dirNameRoutePrefix').v === false);
  if (['fn', 'x'].includes(says('dirNameRoutePrefix').k)) { lost('autoload names its prefixes with a function, which was not followed'); return; }
  const shared = opt(ev, options, 'options');
  const base = opt(ev, shared, 'prefix');
  const whole = isTrue(says('encapsulate')) || none(says('encapsulate'));
  const deepest = says('maxDepth');
  const param = (p) => (!isTrue(says('routeParams')) ? p : /__/.test(p) ? p.replace(/__/g, ':') : p.replace(/\/_/g, '/:'));
  const load = (file) => { const mod = ev.load(file); const ex = mod.cjs?.props.get('exports'); const main = ev.exported(mod, 'default') ?? ex; return { mod, main: main && settled(main), say: (k) => { const v = ev.exported(mod, k) ?? (main?.k === 'fn' ? main.props?.get(k) : null); return v ? settled(v) : UNDEF; } }; };
  const register = (to, file, prefix) => {
    if (!within(ev.root, join(ev.root, file))) { lost(`autoload reads ${file}, which the scan leaves out: it is excluded, or a link out of the project`); return; }
    const { mod, main, say } = load(file);
    if (mod.unparsed) return;
    const off = say('autoload');
    if (off.k === 'c' && off.v === false) return;
    if (!main || main.k === 'c' || main.k === 'obj' && !main.props.has('method')) return;
    const own = say('autoPrefix');
    const over = say('prefixOverride');
    const tail = isStr(own) ? (prefix && isTrue(says('appendAutoPrefix')) ? `${prefix}/${own.v}` : own.v) : prefix;
    // autoConfig = (app) => ({ guard: app.authenticate }), asked with the app
    // it is registered on; its prefix is not read.
    const set = say('autoConfig');
    const config = set.k === 'fn' ? settled(ev.awaited(ev.call(set, [model.appOf(to)], node))) : set;
    const under = none(base) && set.k !== 'fn' ? opt(ev, config, 'prefix') : base;
    const first = isStr(under) ? under.v.replace(/\/$/, '') : '';
    const full = isStr(over) ? over.v : tail ? `${first}${tail.replace(/\/+/g, '/')}` : first;
    const opts = obj([...(config.k === 'obj' ? config.props : []), ...(shared.k === 'obj' ? shared.props : [])]);
    if (none(base) || isStr(base) || isStr(over)) opts.props.set('prefix', con(param(full))); else opts.props.set('prefix', { k: 'tpl', parts: [base, tail ?? ''] });
    const f = main.k === 'obj' ? nat('route', (e, [app], n) => { model.route(e, app, main, n); return promise(UNDEF); }) : whole ? main : model.open(main);
    model.enqueue(ev, core, { node, run: () => { ev.stack.push({ mod, node: mod.program ?? node }); try { model.load(ev, core, to, f, opts, node); } finally { ev.stack.pop(); } } });
  };
  // One whose dependencies another file adds is loaded after it.
  const waiting = [];
  const go = (one) => {
    if (one.done) return;
    one.done = true;
    for (const name of one.main?.needs ?? []) { const before = waiting.find((q) => q.main?.called === name); if (before) go(before); }
    register(...one.args);
  };
  const later = (...args) => waiting.push({ args, main: within(ev.root, join(ev.root, args[1])) ? load(args[1]).main : null });
  const visit = (d, prefix, depth, hooks) => {
    const all = list(d) ?? [];
    const found = isTrue(says('autoHooks')) ? all.find((q) => HOOKED.test(q.name) && q.isFile()) : null;
    const mine = found ? [...(isTrue(says('overwriteHooks')) ? [] : hooks), `${d}/${found.name}`] : hooks;
    let to = inst;
    if (mine.length) {
      to = model.instance(core, inst, inst.prefix);
      for (const h of mine) { if (!within(ev.root, join(ev.root, h))) { lost(`autoload reads ${h}, which the scan leaves out: it is excluded, or a link out of the project`); continue; } const { main } = load(h); if (main) model.enqueue(ev, core, { node, run: () => model.load(ev, core, to, model.open(main), shared, node) }); }
    }
    const index = all.find((q) => q.isFile() && INDEXES.test(q.name));
    if (index) later(to, `${d}/${index.name}`, prefix);
    for (const q of all) {
      const file = posix.join(d, q.name);
      if (skip?.test(posix.relative(dir, file))) continue;
      if (q.isDirectory()) { if (!(deepest.k === 'c' && deepest.v <= depth)) visit(file, `${prefix ?? ''}${plainNames ? `/${q.name}` : ''}` || null, depth + 1, isTrue(says('cascadeHooks')) ? mine : []); } else if (!index && q.isFile() && SCRIPTS.test(q.name) && !HOOKED.test(q.name)) later(to, file, prefix);
    }
  };
  visit(dir, null, 0, []);
  waiting.forEach(go);
});

const passport = () => {
  const authenticate = nat('authenticate', (ev, [o0, o, told], node) => nat('authenticate', (e, args, at) => {
    const c = contextOf(args);
    if ([o, told].map((q) => q && settled(q)).some((q) => q?.k === 'fn')) hold(e, maybeFact('what its passport callback does with a caller was not followed', { node: at }));
    else if (alts(settled(o0 ?? UNDEF)).flatMap(({ v }) => (v.k === 'arr' ? v.items : [v])).some((v) => isStr(v) && /^(?:session|anonymous)$/.test(v.v))) { /* These let everyone by. */ }
    else {
      // The local strategy compares the password in the body with the one it keeps.
      if (alts(settled(o0 ?? UNDEF)).some(({ v }) => isStr(v) && /^(?:local|login|password|ldap)/i.test(v.v))) e.emit('call', at, { v: x({ name: 'verifyPassword', ext: { spec: 'passport-local', path: [] }, args: [e.member(e.fw.asked?.('request') ?? c.request, 'body', at)].flatMap((b) => [e.member(b, 'username', at, true), e.member(b, 'password', at, true)]), call: true }) });
      hold(e, authFact('authenticate', { cookie: !(o && isTrue(opt(e, o, 'session')) === false && opt(e, o, 'session').k === 'c' && opt(e, o, 'session').v === false), node: at }));
    }
    e.put(c.vars, 'user', user('user'));
    return goOn(e, args, node);
  }, { mw: 'authenticate' }));
  const fine = { user: () => x({ name: 'user', session: true }), isAuthenticated: () => nat('isAuthenticated', (e, _, node) => { const v = x({ name: 'isAuthenticated', call: true, ...e.at(node) }); return x({ ...v, when: { T: [fact({ v, t: true }), authFact('isAuthenticated', { cookie: true, node })], F: [fact({ v, t: false })] } }); }), isUnauthenticated: () => x({ name: 'isUnauthenticated' }), logIn: () => nat('logIn', () => promise(UNDEF)), login: () => nat('login', () => promise(UNDEF)), logout: () => nat('logout', () => promise(UNDEF)) };
  const init = plugin(({ ev, inst }) => { for (const [k, v] of Object.entries(fine)) ev.put(inst.onRequest, k, { make: v }); });
  const it = () => obj([['authenticate', authenticate], ['initialize', nat('initialize', () => init)], ['secureSession', nat('secureSession', () => plugin(() => {}))], ...['use', 'unuse', 'registerUserSerializer', 'registerUserDeserializer'].map((k) => [k, nat(k, () => UNDEF)])]);
  return { default: it, fastifyPassport: it, Authenticator: () => nat('Authenticator', () => UNDEF, { make: it }) };
};

const headers = plugin(({ ev, model, inst, options, node }) => {
  if (opt(ev, options, 'global').k === 'c' && opt(ev, options, 'global').v === false) return;
  model.hook(ev, inst, 'onRequest', hooked('helmet', () => [fact({ is: 'headers', how: 'helmet', options, node })]), node);
});

const later = (name, spec) => plugin(({ ev, inst }) => { ev.put(inst.held, name, adds(spec, name)); });
// The names a database plugin gives its client under.
const client = (name, spec) => plugin(({ ev, inst, options }) => {
  const own = opt(ev, options, 'name');
  const space = opt(ev, options, 'namespace');
  const v = adds(spec, name);
  ev.put(inst.held, name, isStr(own) ? obj([[own.v, v]]) : v);
  if (isStr(space)) ev.put(inst.held, space.v, v);
});

// { pg: { transact: true } } on a route: request.pg is a client inside a
// transaction of its own.
const postgres = plugin((given) => {
  const { ev, model, inst } = given;
  client('pg', 'pg').plugin(given);
  ev.put(inst.onRequest, 'pg', { make: ({ ev: e, c }) => (none(opt(e, model.option(e, c.route?.opts, 'pg'), 'transact')) ? UNDEF : adds('pg', 'pg')) });
});

const KNOWN = {
  '@fastify/rate-limit': rateLimit, 'fastify-rate-limit': rateLimit,
  '@fastify/jwt': jwt, 'fastify-jwt': jwt,
  '@fastify/auth': auth, 'fastify-auth': auth,
  '@fastify/basic-auth': basicAuth, 'fastify-basic-auth': basicAuth,
  '@fastify/bearer-auth': bearerAuth, 'fastify-bearer-auth': bearerAuth,
  '@fastify/csrf-protection': csrfProtection, 'fastify-csrf-protection': csrfProtection, 'fastify-csrf': csrfProtection,
  '@fastify/cors': cors, 'fastify-cors': cors,
  '@fastify/helmet': headers, 'fastify-helmet': headers,
  '@fastify/formbody': forms(), 'fastify-formbody': forms(),
  '@fastify/multipart': forms(Object.fromEntries(['file', 'files', 'parts', 'saveRequestFiles', 'formData'].map((k) => [k, ({ web, c }) => nat(k, () => promise(upload(web, c, k)))]))),
  '@fastify/cookie': cookies, 'fastify-cookie': cookies,
  '@fastify/session': sessions('session'), 'fastify-session': sessions('session'), '@fastify/secure-session': sessions('session'), 'fastify-secure-session': sessions('session'),
  '@fastify/sensible': sensible, 'fastify-sensible': sensible,
  '@fastify/autoload': autoload, 'fastify-autoload': autoload,
  '@fastify/postgres': postgres, 'fastify-postgres': postgres,
  '@fastify/mysql': client('mysql', 'mysql2'), '@fastify/redis': client('redis', 'ioredis'), 'fastify-redis': client('redis', 'ioredis'),
  '@fastify/mongodb': client('mongo', 'mongodb'), 'fastify-mongodb': client('mongo', 'mongodb'),
  '@fastify/env': plugin(({ ev, web, inst, options }) => { const at = opt(ev, options, 'confKey'); ev.put(inst.held, isStr(at) ? at.v : 'config', web.env); ev.put(inst.held, 'getEnvs', nat('getEnvs', () => web.env)); }),
  '@fastify/oauth2': plugin(({ ev, inst, options }) => { const at = opt(ev, options, 'name'); if (isStr(at)) ev.put(inst.held, at.v, adds('@fastify/oauth2', at.v)); }),
  '@fastify/http-proxy': plugin(({ ev, inst, core, node }) => { ev.lost('requests are passed on to another server here, and what that asks of a caller is not in this project', node, { mount: true, app: core, path: inst.prefix || null }); }, { opens: false }),
  '@fastify/reply-from': plugin(({ ev, inst, options }) => { const fixed = !none(opt(ev, options, 'base')); ev.put(inst.onReply, 'from', { make: ({ c }) => nat('from', (e, args, node) => { e.unknownCall(x({ name: 'from', ext: { spec: '@fastify/reply-from', path: ['from'] } }), fixed ? [] : args, node); e.put(c.out, 'sent', con(true)); return c.reply; }) }); }),
  '@fastify/static': plugin(({ ev, inst }) => { for (const k of ['sendFile', 'download']) ev.put(inst.onReply, k, { make: ({ c }) => nat(k, (e, args, node) => { e.unknownCall(x({ name: k, ext: { spec: '@fastify/static', path: [k] } }), args, node); e.emit('respond', node, { v: e.fw.response('raw', x({ name: 'file', file: true, deps: args }), { node, ev: e }) }); e.put(c.out, 'sent', con(true)); return c.reply; }) }); }),
  '@fastify/view': plugin(({ ev, inst }) => { for (const k of ['view', 'render', 'viewAsync']) ev.put(inst.onReply, k, { make: ({ c }) => nat(k, (e, args, node) => { e.emit('respond', node, { v: e.fw.response('html', x({ name: k, deps: args, call: true, args }), { node, ev: e }) }); e.put(c.out, 'sent', con(true)); return c.reply; }) }); }),
  '@fastify/websocket': plugin(() => {}),
  '@fastify/awilix': plugin(({ ev, model, inst }) => { ev.put(inst.held, 'diContainer', container(model)); ev.put(inst.onRequest, 'diScope', { make: () => container(model) }); }),
  'fastify-stripe': later('stripe', 'stripe'), '@fastify/schedule': later('scheduler', 'toad-scheduler'), '@fastify/request-context': plugin(({ ev, inst }) => { ev.put(inst.onRequest, 'requestContext', { make: ({ c }) => obj([['get', nat('get', (e, [k]) => (isStr(k) && c.vars.get(`context ${k.v}`)) || UNDEF)], ['set', nat('set', (e, [k, v]) => { if (isStr(k)) e.put(c.vars, `context ${k.v}`, settled(v ?? UNDEF)); return UNDEF; })]]) }); }),
  '@clerk/fastify': plugin(() => {}),
  'fastify-raw-body': decorates({}),
};
// awilix: what is registered under a name is made when it is asked for, and
// given everything else that is.
const container = (model) => model.keep('awilix', () => {
  const held = new Map();
  const making = new Set();
  const byName = (v) => (isStr(v) ? v.v === 'CLASSIC' : v?.name === 'CLASSIC');
  const make = (ev, name, node) => {
    const how = held.get(name);
    if (!how || making.has(name)) return x({ name, why: `nothing that was followed registers ${name}` });
    making.add(name);
    const mode = opt(ev, how.props.get('options'), 'injectionMode');
    const classic = how.props.has('mode') ? isTrue(how.props.get('mode')) : byName(mode);
    try {
      const v = settled(how.props.get('made'));
      if (how.props.get('as').v === 'value') return v;
      const needs = v.node?.params ?? v.ctor?.node.params ?? [];
      const given = classic ? needs.map((p) => { const q = p.parameter ?? p; return make(ev, (q.left ?? q).name ?? '', node); }) : needs.length ? [cradle(ev, node)] : [];
      return settled(v.k === 'cls' ? ev.construct(v, given, node) : ev.call(v, given, node));
    } finally { making.delete(name); }
  };
  const cradle = (ev, node) => obj([...held.keys()].filter((n) => !making.has(n)).map((n) => [n, make(ev, n, node)]));
  const register = nat('register', (ev, [first, second]) => {
    const all = settled(first ?? UNDEF);
    for (const [name, v] of isStr(all) ? [[all.v, second]] : all.k === 'obj' ? all.props : []) { const how = settled(v ?? UNDEF); if (how.k === 'obj' && how.props.has('made')) ev.put(held, name, how); }
    return own;
  });
  const own = obj([['register', register], ['resolve', nat('resolve', (ev, [name], node) => (isStr(name) ? make(ev, name.v, node) : x({ name: 'resolve', call: true })))], ['hasRegistration', nat('hasRegistration', (ev, [name]) => con(isStr(name) && held.has(name.v)))], ['createScope', nat('createScope', () => own)], ['dispose', nat('dispose', () => promise(UNDEF))]]);
  own.props.set('cradle', { k: 'obj', props: held, spread: [], lazy: make });
  return own;
});
const registered = (as) => nat(as, (ev, [made, options]) => {
  const how = obj([['as', con(as.slice(2).toLowerCase())], ['made', made ?? UNDEF], ['options', options ?? UNDEF]]);
  for (const k of ['singleton', 'scoped', 'transient', 'disposer', 'setLifetime', 'inject']) how.props.set(k, nat(k, () => how));
  for (const k of ['classic', 'proxy', 'setInjectionMode']) how.props.set(k, nat(k, (e, [to]) => { e.put(how.props, 'mode', con(k === 'classic' || k === 'setInjectionMode' && (isStr(to) ? to.v : settled(to ?? UNDEF).name) === 'CLASSIC')); return how; }));
  return how;
});
// They add nothing that decides who gets in.
const QUIET = /^(?:@fastify\/(?:swagger|swagger-ui|compress|etag|caching|under-pressure|accepts|accepts-serializer|circuit-breaker|url-data|routes|routes-stats|response-validation|early-hints|hotwire|one-line-logger|kafka|leveldb|elasticsearch|flash|zipkin|bankai|vite|react|vue|nextjs|diagnostics-channel|otel|error|middie|express|funky|throttle|aws-lambda|type-provider-[\w-]+)|fastify-(?:swagger|compress|metrics|healthcheck|graceful-shutdown|print-routes|favicon|qs|no-icon|tsconfig|blipp|disablecache|custom-healthcheck|now|prisma-client|supabase|zod-openapi|zod-to-openapi|type-provider-[\w-]+|static|websocket|socket\.io|sse(?:-v2)?|better-sqlite3|mongoose|sentry|request-timing|server-timing|language-parser|i18n)|middie|@scalar\/fastify-api-reference|@sentry\/(?:node|fastify)|@bull-board\/fastify|@opentelemetry\/.*|@immobiliarelabs\/fastify-sentry|close-with-grace|@autotelic\/fastify-opentelemetry|under-pressure|fastify-plugin)$/;
const TYPES = /^(?:validatorCompiler|serializerCompiler|createJsonSchemaTransform\w*|jsonSchemaTransform\w*|createSerializerCompiler|TypeBoxValidatorCompiler|TypeBoxTypeProvider|hasZodFastifySchemaValidationErrors|isResponseSerializationError)$/;

export function pluginOf(spec, path, model) {
  const [name = 'default'] = path;
  if (spec === 'fastify-multer') return path.at(-1) === 'contentParser' ? forms() : null;
  if (path.length > 1) return null;
  if (/^as(?:Class|Function|Value)$/.test(name) && ['awilix', '@fastify/awilix'].includes(spec)) return registered(name);
  if (spec === '@fastify/awilix' && /^diContainer/.test(name)) return container(model);
  if (spec === '@fastify/awilix' && name === 'fastifyAwilixPlugin') return KNOWN[spec];
  if (spec === '@fastify/passport') { const make = passport()[name === '*' ? 'default' : name]; return make ? make() : null; }
  if (spec === '@fastify/error' && ['default', 'createError', 'fastifyError'].includes(name)) return nat('createError', (ev, args) => {
    const [code, message, status] = args.map(settled);
    // createError('CODE', 'Could not load %s', 422): each %s is an argument.
    const make = (e, more, at) => { const text = (message?.v ?? '').split(/%[sdifjoO]/); const said = text.length > 1 && more.length ? { k: 'tpl', parts: text.flatMap((t, i) => (i ? [more[i - 1] ?? con(''), t] : [t])) } : null; return { ...http(status?.k === 'c' && status.v ? status.v : 500, message?.v ?? '', said), ...e.at(at) }; };
    return nat(code?.v ?? 'FastifyError', make, { make });
  });
  if (spec === '@fastify/request-context' && name === 'requestContext') return obj([['get', nat('get', (ev, [k]) => { ev.asks++; const c = ev.fw.models.find((m) => m.now?.fw === 'fastify')?.now; return isStr(k) && c?.vars.get(`context ${k.v}`) || UNDEF; })], ['set', nat('set', (ev, [k, v]) => { const c = ev.fw.models.find((m) => m.now?.fw === 'fastify')?.now; if (isStr(k) && c) ev.put(c.vars, `context ${k.v}`, settled(v ?? UNDEF)); return UNDEF; })]]);
  if (spec === '@clerk/fastify' && name !== 'clerkPlugin') return null;
  if (TYPES.test(name)) return null;
  if (Object.hasOwn(KNOWN, spec)) return /^(?:default|fastify\w*|\w*[pP]lugin|rateLimit|ajvFilePlugin)$/.test(name) && name !== 'ajvFilePlugin' ? KNOWN[spec] : null;
  if (QUIET.test(spec) && /^(?:default|fastify\w*|\w*[pP]lugin|sentry\w*)$/.test(name)) return plugin(() => {});
  return null;
}
