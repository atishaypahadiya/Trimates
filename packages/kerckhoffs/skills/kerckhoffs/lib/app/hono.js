// Hono, 4 and 5, for lib/app/evaluate.js: an app as Hono keeps it, a flat
// list of (method, path, handler) in the order they were added, where
// app.route() copies what the other app holds at that moment and use() is a
// route for every method. The middleware of a route is whatever of that
// list matches it and stands before it.
//
// Where 4 and 5 differ and it matters here: app.mount() is only in 4,
// defineHandler's schemas are only in 5. What either's routers disagree on
// (lib/app/paths.js) is never taken as a protection.

import { setUpAs, quick, con, UNDEF, x, nat, obj, arr, promise, settled, any, alts, NONE, isStr, isTrue, shape, union, born, text } from './values.js';
import { mergePath, covers, alias, plain, prefixOf } from './paths.js';
import { baseOf, prefixed, sameWay, textOf } from './bases.js';
import { schemaOf } from './schema.js';
import { heedOwner, hold, maybeFact, specOf } from './known.js';
import { ownBody, versionIn } from './web.js';
import { Thrown } from './evaluate.js';
import { marked, turnedOn } from './switched.js';

const METHODS = ['get', 'post', 'put', 'delete', 'options', 'patch', 'query', 'all'];
const TARGETS = { json: 'body', form: 'body', query: 'query', param: 'param', header: 'header', cookie: 'cookie', body: 'body' };
const VALIDATORS = { '@hono/zod-validator': 'zValidator', '@hono/standard-validator': 'sValidator', '@hono/valibot-validator': 'vValidator', '@hono/typebox-validator': 'tbValidator', '@hono/arktype-validator': 'arktypeValidator', '@hono/typia-validator': 'typiaValidator', '@hono/effect-validator': 'effectValidator', '@hono/ajv-validator': 'ajvValidator', '@hono/conform-validator': 'conformValidator', '@hono/class-validator': 'classValidator', '@hono/typanion-validator': 'tValidator', '@hono/superstruct-validator': 'superstructValidator', 'hono-openapi': 'validator', 'hono-openapi/zod': 'validator', 'hono-openapi/valibot': 'validator', 'hono-openapi/typebox': 'validator', 'hono-openapi/arktype': 'validator', 'hono-openapi/effect': 'validator' };
// Functions an app may be handed to that add no route a request can reach
// with the project's own code behind it.
const TAKES_APP = /^(?:serve|serveStatic|showRoutes|inspectRoutes|handle|handleSSE|testClient|hc|createNodeWebSocket|createBunWebSocket|injectWebSocket|toSSG|generateSpecs|openAPISpecs|openAPIRouteHandler|createServer|createAdaptorServer|getRequestListener|toFetchHandler|streamHandle|withSentry|sentry|instrument|createHonoServer|listen|toNodeHandler)$/;
const BUILDERS = new Set(['hono', 'hono/tiny', 'hono/quick', 'hono/hono-base', 'hono/preset']);
// In a chain of calls, each one's own line is where its name is.
const at = (node) => node?.callee?.property ?? node;
const conDefault = (v) => !v || (v.k === 'c' && v.v === undefined);

// replaceRequest: false, or (req) => req: the inner app is given the path whole.
const wholly = (cut) => cut?.k === 'c' && cut.v === false || cut?.k === 'fn' && cut.node.body?.type === 'Identifier' && cut.node.params[0]?.name === cut.node.body.name;

// One path a route's pattern takes, or null where none is sure to be taken.
export function samplePath(path, one = '1') {
  const fits = (re, s) => { try { return quick(re, s.length) && new RegExp(`^(?:${re})$`).test(s); } catch { return false; } };
  const out = path?.replace(/:[^/{}?*().-]+(?:\{((?:[^{}]|\{[^}]*\})*)\})?/g, (_, re) => (re ? [one, '1', 'a'].find((s) => fits(re, s)) ?? '*' : one));
  return out && /^\/[\w./~-]*$/.test(out) ? out : null;
}

// What the path of a request for this route is, for the code that reads it.
export function pathFor(web, path, param) {
  if (!web.sample) return pathOf(path, param);
  const at = samplePath(path, web.sample.one);
  return at === null ? pathOf(path, param) : con(at);
}

// The path a route's requests have, as far as its pattern says it.
export function pathOf(path, param) {
  if (!path) return null;
  // /ai/:model?, /files/*: how it begins is known, and not how it ends.
  const open = path.search(/\/[^/]*[*?]/);
  if (open >= 0) return open ? text([pathOf(path.slice(0, open), param), x({ name: 'pathname', src: { in: 'url', path: ['pathname'] } })]) : null;
  const before = prefixOf(path);
  // process.env.PREFIX ?? '/api': code that asks after its own path was
  // written for the one it usually has.
  const usual = before && plain(before);
  if (before) return text([/^\/[^{]*$/.test(usual) ? usual : x({ name: 'base path' }), pathOf(path.slice(before.length) || '/', param)]);
  return text(path.split(/(:[^/{}?]+(?:\{(?:[^{}]|\{[^}]*\})*\})?)/).filter(Boolean).map((p) => (p[0] === ':' ? param(p.slice(1).replace(/\{.*$/, '')) : p)));
}

const OWN_LIMIT = /^(?:\w*rate_?limit\w*|limiter|throttle)$/i;
const SET = new Set(['on', 'use', 'notFound', 'onError', 'fetch', 'request', 'fire']);

// Where c.status() is kept: beside the variables, under a name none can have.
const STATUS = '\0status';
// if (!mine) c.status(403): one that was not set is 200.
const orOk = (v) => (v.k === 'any' ? any(v.alts.map((a) => (a.v.k === 'c' && a.v.v === undefined ? { ...a, v: con(200) } : a))) : v);

// (request, env) => inner.fetch(request, env): the inner app itself.
function passedOn(ev, f, node) {
  if (f?.k !== 'fn') return f;
  const { body } = f.node;
  const one = body.type !== 'BlockStatement' ? body : body.body.length === 1 && body.body[0].type === 'ReturnStatement' ? body.body[0].argument : null;
  if (one?.type !== 'CallExpression' || !/^[\w$.]+\.fetch\(/.test(f.mod.text.slice(one.start, one.end))) return f;
  let r = null;
  try { r = settled(ev.awaited(ev.call(f, f.node.params.map((p) => x({ name: p.name ?? 'argument', unknown: true })), node))); } catch (e) { if (!(e instanceof Thrown)) throw e; }
  return r?.inner ? nat('fetch', () => UNDEF, { appFetch: r.inner }) : f;
}

// The path a request made by hand is for: app.request('/ask'), or
// new Request(new URL('/ask', c.req.url), c.req.raw). False where it is not told.
const sentTo = (v) => {
  const o = settled(v ?? UNDEF);
  if (o.k === 'x' && /^(?:Request|URL)$/.test(o.name ?? '') && o.args?.length) return sentTo(o.args[0]);
  const text = isStr(o) ? o.v : o.k === 'tpl' && typeof o.parts[0] === 'string' && o.parts.every((p) => typeof p === 'string') ? o.parts.join('') : null;
  const m = text?.match(/^(?:https?:\/\/[^/?#]+)?(\/[^?#]*)?/);
  return m && m[0] ? m[1] ?? '/' : false;
};

// The schemas and helpers of stoker/openapi, as its source has them.
function stoker(spec, name, ev) {
  if (!/^stoker\/openapi(?:\/|$)/.test(spec)) return null;
  const which = name === 'default' ? spec.split('/').at(-1).replace(/-(\w)/g, (_, w) => w.toUpperCase()) : name[0].toLowerCase() + name.slice(1);
  if (which === 'jsonContent' || which === 'jsonContentRequired') return nat(name, (e, [schema, description]) => obj([['content', obj([['application/json', obj([['schema', schema ?? UNDEF]])]])], ['description', description ?? UNDEF], ...(which === 'jsonContentRequired' ? [['required', con(true)]] : [])]));
  const z = (names, args = []) => ev.call(ev.member(names.slice(0, -1).reduce((o, n) => ev.member(o, n), x({ ext: { spec: 'zod', path: ['z'] }, name: 'z' })), names.at(-1)), args);
  if (/^idParams(?:Schema)?$/.test(which)) return z(['object'], [obj([['id', z(['coerce', 'number'])]])]);
  if (/^id(?:UUID|Uuid)Params(?:Schema)?$/.test(which)) return z(['object'], [obj([['id', z(['uuid'])]])]);
  if (/^slugParams(?:Schema)?$/.test(which)) return z(['object'], [obj([['slug', z(['string'])]])]);
  return null;
}

export class HonoModel {
  constructor(web) {
    this.web = web;
    this.cores = [];
    this.aliased = new Map();
    this.claimed = new Set();
    this.memo = new Map();
  }

  make(ev, options, node, kind, version) {
    const strict = options ? ev.member(options, 'strict', node, true) : UNDEF;
    const core = { fw: 'hono', id: this.cores.length, way: ev.way(), inside: ev.inside ?? null, routes: [], kind, ...ev.at(node), version, strict: !(strict.k === 'c' && strict.v === false), onError: null, notFound: null, mounted: false, served: false, calls: [], conds: [...ev.conds], openapi: null, hook: options ? ev.member(options, 'defaultHook', node, true) : UNDEF, options, getPath: options ? !conDefault(ev.member(options, 'getPath', node, true)) : false, hosts: [] };
    this.cores.push(core);
    return { k: 'app', fw: 'hono', core, base: '/', path: '/' };
  }

  // What came late and was waited for stands where the waiting ended.
  arrived(tokens, ev) {
    for (const c of this.cores) {
      const moved = c.routes.filter((r) => r.late?.some((t) => tokens.includes(t)) && r.late.every((t) => t.done));
      if (moved.length) ev.field(c, 'routes', [...c.routes.filter((r) => !moved.includes(r)), ...moved]);
    }
  }

  // What a request adds is gone when its trace ends, and so is to be named.
  claim(ev, node) { if (!ev.trace) this.claimed.add(node); else this.web.midway.add(node); }
  versionOf(ev, spec) {
    const inline = versionIn(spec ?? '');
    if (inline) return { major: inline, version: String(inline), from: ev.file };
    return this.web.modules.version(ev.file ?? '', 'hono');
  }

  add(ev, app, method, path, handler, node, kind, base) {
    if (handler?.parts) { for (const p of handler.parts) this.add(ev, app, method, path, p, node, kind, base); return; }
    const full = path === null || app.base === null ? null : mergePath(app.base, path);
    const inner = handler?.mw === 'mount' && handler.inner ? { inner: handler.inner, whole: handler.whole } : {};
    if (inner.inner) inner.inner.mounted = inner.inner.passed = true;
    const entry = { ...inner, method: method.toUpperCase(), path: full, handler: handler ?? UNDEF, node, kind, ...ev.at(at(node)), conds: [...ev.conds], late: ev.lateness(), reg: node, base: app.base, shown: app.base === null && path !== null ? mergePath(app.baseShown, path) : null };
    ev.field(app.core, 'routes', [...app.core.routes, entry]);
    this.claim(ev, node);
  }

  register(ev, app, method, args, node, kind) {
    let handlers = args;
    let path = app.path;
    let shown = null;
    const first = args[0];
    const isPath = first && (isStr(first) || first.k === 'tpl' || (first.k === 'x' && !first.ext && args.length > 1 && !first.factory));
    if (isPath) {
      handlers = args.slice(1);
      const p = textOf(first);
      path = p.path;
      shown = p.shown;
      ev.field(app, 'path', path ?? app.path);
    } else if (first?.k === 'any' && first.alts.every((a) => isStr(a.v))) {
      for (const a of first.alts) { ev.conds.push({ text: `the path ${a.v.v}`, file: ev.file, i: a.v.v }); try { this.register(ev, app, method, [a.v, ...args.slice(1)], node, kind); } finally { ev.conds.pop(); } }
      return app;
    } else if (first?.k === 'any' && args.length > 1 && prefixed(first)?.after) { handlers = args.slice(1); path = textOf(first).path; ev.field(app, 'path', path);
    } else if (kind === 'use') { path = '*'; ev.field(app, 'path', '*'); }
    if (!handlers.length && isPath) { this.claim(ev, node); return app; }
    // app.use('/search', rateLimit): one of the project's own, told by its name.
    if (kind === 'use') for (const [i, h] of args.entries()) { const n = node?.arguments?.[i]; const name = n?.type === 'Identifier' ? n.name : n?.type === 'CallExpression' && n.callee.type === 'Identifier' ? n.callee.name : ''; if (h.k === 'fn' && OWN_LIMIT.test(name)) this.web.limiters.push({ name, at: node, ...ev.at(node) }); }
    for (const h of handlers) {
      if (h.spreadOf) { this.add(ev, app, method, path, x({ name: null, why: 'a list of handlers that could not be read' }), node, kind); continue; }
      this.add(ev, app, method, path, h, node, kind);
    }
    if (path === null) for (const e of app.core.routes) if (e.node === node) e.shown = shown ? mergePath(app.base ?? app.baseShown, shown) : null;
    return app;
  }

  on(ev, app, args, node) {
    const list = (v) => (v?.k === 'arr' ? (v.open ? null : v.items) : v ? [v] : null);
    const methods = list(args[0]);
    const paths = list(args[1]);
    const texts = methods?.map((m) => (isStr(m) ? m.v : null)) ?? [null];
    for (const p of paths ?? [UNDEF]) {
      const at = textOf(p);
      ev.field(app, 'path', at.path ?? app.path);
      for (const m of texts) for (const h of args.slice(2)) this.add(ev, app, m ?? '?', at.path, h, node, 'on');
      if (at.path === null) for (const e of app.core.routes) if (e.node === node) e.shown = at.shown;
    }
    this.claim(ev, node);
    return app;
  }

  // app.route(path, other): what other holds now, under path.
  route(ev, app, [path, other], node) {
    this.claim(ev, node);
    if (!other) return app;
    const p = baseOf(path);
    for (const o of alts(settled(other))) {
      const sub = o.v;
      if (sub.k !== 'app' || sub.fw !== 'hono') {
        if (sub.k === 'c') continue;
        ev.lost(`the app mounted at ${plain(p.path) ?? shape(path) ?? 'a path built at run time'} could not be followed${sub.why ? `: ${sub.why}` : ''}`, node, { mount: true, path: p.path === null || app.base === null ? null : plain(mergePath(app.base, p.path)) });
        this.add(ev, app, 'ALL', p.path === null ? null : mergePath(p.path, '*'), x({ name: null, why: 'an app that could not be followed is mounted here' }), node, 'use');
        app.core.routes.at(-1).unseen = true;
        continue;
      }
      ev.field(sub.core, 'mounted', true);
      const base = p.path === null || app.base === null ? null : mergePath(app.base, p.path);
      // What is not added yet is not copied.
      const now = ev.lateness();
      const copies = sub.core.routes.filter((r) => r.late.every((t) => t.done || now.includes(t))).map((r) => ({ ...r, late: [...new Set([...r.late, ...now])], path: base === null || r.path === null ? null : mergePath(base, r.path), shown: r.path === null ? r.shown && base && mergePath(base, r.shown) : base === null ? r.path : null, conds: [...r.conds, ...ev.conds], errors: r.errors ?? sub.core.onError }));
      ev.field(app.core, 'routes', [...app.core.routes, ...copies]);
      if (sub.core.openapi) ev.field(app.core, 'openapi', [...(app.core.openapi ?? []), ...sub.core.openapi]);
      if (!sub.core.parent) sub.core.parent = app.core;
    }
    return app;
  }

  // app.mount(path, handler): another application, given the raw request.
  mount(ev, app, [path, given, options], node) {
    const handler = passedOn(ev, given, node);
    this.claim(ev, node);
    const p = baseOf(path);
    const full = p.path === null ? null : /(?:^|\/)\*$/.test(p.path) ? p.path : mergePath(p.path, '*');
    this.add(ev, app, 'ALL', full, handler ?? UNDEF, node, 'use');
    const e = app.core.routes.at(-1);
    if (handler?.appFetch) { e.inner = handler.appFetch; handler.appFetch.mounted = handler.appFetch.passed = true; const cut = options?.k === 'obj' ? settled(options.props.get('replaceRequest') ?? UNDEF) : UNDEF; e.whole = wholly(cut); if (cut.k === 'fn' && !e.whole) ev.lost(`what replaceRequest leaves of the path under ${p.path} could not be told`, node, { app: handler.appFetch }); } else e.unseen = true;
    e.mount = true;
    return app;
  }

  openapi(ev, app, [route, handler, hook], node) {
    this.claim(ev, node);
    const method = ev.member(route ?? UNDEF, 'method', node, true);
    const p = textOf(ev.member(route ?? UNDEF, 'path', node, true));
    const path = p.path === null ? null : p.path.replaceAll(/\/{(.+?)}/g, '/:$1');
    const own = ev.member(route ?? UNDEF, 'middleware', node, true);
    const before = conDefault(own) ? [] : own.k === 'arr' ? own.items : [own];
    const request = ev.member(route ?? UNDEF, 'request', node, true);
    const checks = [];
    const use = conDefault(hook) ? x({ name: 'hook', lazy: () => app.core.hook, always: true }) : hook;
    const part = (k, target) => { const s = ev.member(request, k, node, true); if (!conDefault(s) && request.k !== 'c') checks.push(this.validator(target, s, use, 'openapi')); };
    if (!conDefault(request)) {
      part('query', 'query'); part('params', 'param'); part('headers', 'header'); part('cookies', 'cookie');
      const body = ev.member(request, 'body', node, true);
      const content = conDefault(body) ? UNDEF : ev.member(body, 'content', node, true);
      const must = conDefault(body) ? UNDEF : ev.member(body, 'required', node, true);
      if (content.k === 'obj') for (const [type, media] of content.props) {
        const target = /json/i.test(type) ? 'json' : /form/i.test(type) ? 'form' : null;
        // A body that is not required is let through empty, not unchecked.
        if (target) checks.push(this.validator(target, ev.member(media, 'schema', node, true), use, 'openapi', !(must.k === 'c' && must.v === true)));
      }
    }
    const back = ev.member(route ?? UNDEF, 'responses', node, true);
    if (back.k === 'obj') for (const r of back.props.values()) { const all = settled(ev.member(settled(r), 'content', node, true)); if (all.k === 'obj') for (const m of all.props.values()) this.web.answers(schemaOf(ev.member(settled(m), 'schema', node, true))); }
    for (const h of [...before, ...checks, handler ?? UNDEF]) this.add(ev, app, isStr(method) ? method.v : '?', path, h, node, 'route');
    ev.field(app.core, 'openapi', [...(app.core.openapi ?? []), route]);
    return app;
  }

  validator(target, schema, hook, how, optional = false) {
    return nat(`${how} validator`, (ev, [c, next], node) => {
      const where = TARGETS[target];
      const read = schemaOf(schema);
      const s = optional && read.extra === 'loose' ? { ...read, extra: 'strip' } : read;
      const raw = this.target(ev, c, target);
      const fine = this.web.validated(c.req, where, s, { header: target === 'json' });
      ownBody(ev, where, fine);
      const v = this.web.changed(ev, s, fine, node);
      let out = UNDEF;
      const good = () => { this.setValid(ev, c, target, v); if (optional && target === 'json') ev.put(c.valid, 'optional', con(true)); hold(ev, ...this.web.passed(ev, s, fine, node)); out = ev.call(next, [], node); return null; };
      const h = hook?.lazy ? hook.lazy() : hook;
      const ways = [];
      if (h && (h.k === 'fn' || h.k === 'nat')) {
        const answer = (success) => settled(ev.awaited(ev.call(h, [obj([['success', con(success)], ['data', success ? v : raw], ['target', con(target)], ['error', success ? UNDEF : x({ name: 'error', always: true })], ['issues', success ? UNDEF : x({ name: 'issues', always: true })]]), c], node)));
        const [some, every] = ['some', 'every'].map((k) => (r) => alts(r)[k]((a) => settled(a.v).k === 'resp'));
        ways.push({ run: () => { const r = answer(false); if (some(r)) this.answer(ev, c, r, node); if (!every(r)) this.answer(ev, c, this.web.response('json', x({ name: 'issues' }), { status: con(400), node, ev }), node); return { done: 'return' }; } });
        ways.push({ run: () => { const r = answer(true); if (some(r)) this.answer(ev, c, r, node); return every(r) ? { done: 'return' } : good(); } });
      } else ways.push({ run: () => { this.answer(ev, c, this.web.response('json', x({ name: 'issues' }), { status: con(400), node, ev }), node); return { done: 'return' }; } }, { run: good });
      if (h && !['fn', 'nat'].includes(h.k) && !conDefault(h)) hold(ev, maybeFact('the hook of its validator could not be found'));
      ev.ways(ways);
      return out;
    }, { mw: how, validates: target, schema });
  }

  setValid(ev, c, target, v) { ev.put(c.valid, target, v); if (target === 'body') { ev.put(c.valid, 'json', v); ev.put(c.valid, 'form', v); } }

  // What a target of the validator reads.
  target(ev, c, target) {
    const { web } = this;
    switch (target) {
      case 'json': return web.input(c.req, 'body', [], { parsed: true });
      case 'form': return web.input(c.req, 'body', [], { form: true });
      case 'query': return web.input(c.req, 'query');
      case 'param': return web.input(c.req, 'param');
      case 'header': return web.input(c.req, 'header');
      case 'cookie': return web.input(c.req, 'cookie');
      default: return web.input(c.req, 'body');
    }
  }

  // validator('json', (value, c) => ...) of hono/validator.
  plainValidator(ev, [target, f]) {
    const t = isStr(target) ? target.v : null;
    return nat('validator', (e, [c, next], node) => {
      if (!t || !f) { hold(e, maybeFact('what its validator reads could not be told')); return e.call(next, [], node); }
      const r = settled(e.awaited(e.call(f, [this.target(e, c, t), c], node)));
      let out = UNDEF;
      const list = alts(r);
      const good = list.filter((a) => a.v.k !== 'resp');
      const ways = list.filter((a) => a.v.k === 'resp').map((a) => ({ facts: a.facts, run: () => { this.answer(e, c, a.v, node); return { done: 'return' }; } }));
      if (good.length) ways.push({ facts: good.length === 1 ? good[0].facts : undefined, run: () => { this.setValid(e, c, t, any(good)); out = e.call(next, [], node); return null; } });
      e.ways(ways);
      return out;
    }, { mw: 'validator', validates: t });
  }

  context(req, vars = new Map()) { return born({ k: 'ctx', fw: 'hono', req, vars: born(vars), valid: born(new Map()), memo: new Map(), cred: req }); }

  param(ev, c, name) {
    // Hono gives each function the parameters of the path it was added on.
    const at = c.params && ev.trace?.step?.e;
    if (at && !at.path?.includes('\x01') && at.path && at.path !== c.route && !this.web.hosting) {
      const own = this.aliases(at.path, c.route);
      if (!own.has(name) && !at.path.endsWith('?')) return UNDEF;
      const to = own.get(name);
      if (to?.lit !== undefined) return con(to.lit);
      if (to) name = to.param; else if (own.has(name) && c.params.has(name)) return this.web.input(c.req, 'param', [`${name} of ${at.path}`], { always: true });
    }
    const pattern = c.params?.get(name);
    return this.web.input(c.req, 'param', [name], pattern ? { schema: pattern, always: true } : { always: c.params?.has(name) ? true : undefined });
  }

  answer(ev, c, v, node) {
    for (const a of alts(settled(v))) {
      const r = a.v;
      if (r.k === 'c') continue;
      // Sent from a middleware, written in the handler: the place is the handler's.
      ev.emit('respond', r.node ?? node, { v: r, facts: union(ev.facts, a.facts), ...(r.file ? { file: r.file, line: r.line, column: r.column } : {}) });
    }
  }

  ctxMember(ev, c, k, node) {
    const { web } = this;
    const fn = (f) => nat(k, f);
    const reply = (type) => fn((e, [body, status, headers], n) => web.response(type, body, { status: c.vars.has(STATUS) && (!status || status.k === 'c' && status.v === undefined) ? orOk(c.vars.get(STATUS)) : web.statusOf(e, status), headers: headers ?? (status?.k === 'obj' ? e.member(status, 'headers', n, true) : undefined), node: n, ev: e }));
    switch (k) {
      case 'req': return { k: 'hreq', c, cred: c.req };
      case 'env': return this.envOf(c);
      case 'var': return { k: 'vars', c };
      case 'json': case 'text': case 'html': return reply(k);
      case 'body': case 'newResponse': return reply('raw');
      case 'render': return fn((e, args, n) => { const r = c.renderer && c.renderer.k === 'fn' ? settled(e.awaited(e.call(c.renderer, args, n))) : null; return r?.k === 'resp' ? r : web.response('html', args[0], { node: n, ev: e }); });
      case 'setRenderer': return fn((e, [f]) => { e.field(c, 'renderer', f); return UNDEF; });
      case 'redirect': return fn((e, [to, status], n) => { const r = web.response('redirect', null, { status: status ?? con(302), to, node: n, ev: e }); return r; });
      case 'notFound': return fn((e, _, n) => web.response('text', con('404 Not Found'), { status: con(404), node: n, ev: e }));
      case 'get': return fn((e, [key]) => this.getVar(e, c, key));
      case 'set': return fn((e, [key, v], n) => { if (isStr(key)) e.put(c.vars, key.v, settled(v ?? UNDEF)); e.emit('var', n, { key: key?.v, v }); return UNDEF; });
      case 'header': return fn((e, [name, v], n) => { e.emit('header', n, { name, v }); return UNDEF; });
      case 'status': return fn((e, [v]) => { e.put(c.vars, STATUS, settled(v ?? UNDEF)); return UNDEF; });
      case 'res': return x({ name: 'res', response: true, always: true, memo: new Map([['headers', x({ name: 'headers', response: true, always: true, memo: new Map(['set', 'append', 'delete'].map((m) => [m, nat(m, (e, [name, v], n) => { e.emit('header', n, { name, v }); return UNDEF; })])) })]]) });
      // Set by the time next() comes back, when what ran after it threw.
      case 'error': return c.error ?? (ev.trace ? (c.failed ??= any([{ v: UNDEF, facts: NONE }, { v: x({ name: 'error', err: true }), facts: NONE }])) : UNDEF);
      case 'finalized': return x({ name: 'finalized' });
      case 'executionCtx': case 'event': return x({ name: k, always: true, memo: new Map([['waitUntil', nat('waitUntil', (e, [p]) => { if (p) e.awaited(p); return UNDEF; })], ['passThroughOnException', nat(k, () => UNDEF)]]) });
      default: return x({ name: k, recv: c, ...ev.at(node) });
    }
  }

  getVar(ev, c, key) {
    if (!isStr(key)) return x({ name: 'var', deps: [c] });
    if (c.vars.has(key.v)) return c.vars.get(key.v);
    const own = `var:${key.v}`;
    // Nothing that was followed set it: something that was not may have.
    if (!c.memo.has(own)) c.memo.set(own, c.opaque ? x({ name: key.v, unset: true, why: `${key.v} is set by something that could not be followed` }) : UNDEF);
    return c.memo.get(own);
  }

  reqMember(ev, c, k, node) {
    const { web } = this;
    const { req } = c;
    const fn = (f) => nat(k, f);
    const pick = (where) => fn((e, [name]) => (conDefault(name) ? (where === 'param' && c.params ? this.params(e, c) : web.input(req, where)) : where === 'param' && isStr(name) ? this.param(e, c, name.v) : web.input(req, where, [isStr(name) ? (where === 'header' ? name.v.toLowerCase() : name.v) : '*'])));
    // Read again after a validator let it through: what the validator said of
    // its fields holds, and what it would have dropped is still there.
    const checked = (target) => {
      const v = c.valid.get(target);
      if (v?.k !== 'x' || v.schema?.type !== 'object' || v.src?.unsure) return null;
      // Not asked of a body sent as plain text, where the route does not say it is required.
      const src = target === 'json' && c.valid.get('optional') ? { ...v.src, header: undefined, json: undefined } : v.src;
      return (c.again ??= new Map()).get(target) ?? (c.again.set(target, x({ ...v, id: undefined, memo: undefined, props: undefined, src, schema: { ...v.schema, extra: 'loose', changed: undefined } })), c.again.get(target));
    };
    switch (k) {
      case 'json': return fn(() => promise(checked('json') ?? web.input(req, 'body', [], { parsed: true })));
      case 'text': case 'arrayBuffer': case 'blob': case 'bytes': return fn(() => promise(web.input(req, 'body', [], { text: true })));
      case 'formData': return fn(() => promise(checked('form') ?? web.input(req, 'body', [], { form: true })));
      case 'parseBody': return fn(() => promise(checked('form') ?? web.input(req, 'body', [])));
      case 'query': case 'param': case 'header': return pick(k);
      case 'queries': return pick('query');
      case 'cookie': return pick('cookie');
      case 'valid': return fn((e, [t], n) => {
        const v = isStr(t) ? c.valid.get(t.v) : null;
        if (v) return v;
        const l = isStr(t) && TARGETS[t.v] ? this.target(e, c, t.v) : web.input(req, 'body');
        return c.opaque ? x({ ...l, id: undefined, memo: undefined, schema: { type: null }, src: { ...l.src, valid: true, unsure: true } }) : e.lost(`c.req.valid(${isStr(t) ? `'${t.v}'` : '...'}) is read and no validator for it was found before it`, n);
      });
      case 'raw': { const raw = web.raw(req); if (isStr(c.method)) raw.props.set('method', c.method); return raw; }
      case 'url': return web.input(req, 'url');
      case 'path': web.looked = true; return web.pathname ? { ...web.pathname, id: undefined, path: true, coded: undefined } : web.input(req, 'url', ['pathname']);
      case 'method': if (ev.trace && !isStr(c.method)) ev.trace.byMethod = true; return isStr(c.method) ? c.method : x({ name: 'method', method: true, always: true });
      // Of what is running now: in middleware, the middleware's own.
      case 'routePath': { const p = ev.trace?.step?.e.path ?? c.route; return p ? con(p) : x({ name: k }); }
      case 'headers': return web.headers(req);
      case 'bodyCache': return x({ name: k });
      default: return x({ name: k, recv: c, ...ev.at(node) });
    }
  }
  aliases(path, route) {
    const key = `${path}\0${route}`;
    if (!this.aliased.has(key)) this.aliased.set(key, alias(path, route));
    return this.aliased.get(key);
  }
  // Every parameter of the path, as one object.
  params(ev, c) { const at = ev.trace?.step?.e; return obj([...(at?.path && at.path !== c.route && !at.path.includes('\x01') ? this.aliases(at.path, c.route) : c.params).keys()].map((n) => [n, this.param(ev, c, n)]), { always: true }); }

  external(spec, path, ev, full) {
    const [name] = path;
    if (spec === '@hono/zod-openapi' && name === 'z') return x({ ext: { spec: 'zod', path: ['z', ...path.slice(1)] }, name: path.at(-1) });
    if (path.length !== 1) return null;
    const key = `${full}:${name}`;
    if (this.memo.has(key)) return this.memo.get(key);
    const v = stoker(spec, name, ev) ?? this.value(spec, name, full);
    if (v) this.memo.set(key, v);
    return v;
  }

  value(spec, name, full) {
    const cls = (kind) => nat(name, () => UNDEF, { hono: kind, make: (ev, args, node) => this.make(ev, args[0], node, kind, this.versionOf(ev, full)) });
    if (BUILDERS.has(spec) && (name === 'Hono' || name === 'default' || name === 'HonoBase')) return cls('Hono');
    if (spec === '@hono/zod-openapi') {
      if (name === 'OpenAPIHono') return cls('OpenAPIHono');
      if (name === 'createRoute' || name === 'defineOpenAPIRoute') return nat(name, (ev, [r]) => { if (r?.k === 'obj') { const p = ev.member(r, 'path', null, true); r.props.set('getRoutingPath', nat('getRoutingPath', () => (isStr(p) ? con(p.v.replaceAll(/\/{(.+?)}/g, '/:$1')) : p))); } return r ?? UNDEF; });
    }
    // What it answers is which fields were wrong.
    if (/^stoker\/openapi(?:\/|$)/.test(spec) && (name === 'defaultHook' || name === 'default' && /default-hook$/.test(spec))) return nat('defaultHook', (ev, [result, c], node) => { const t = ev.holds(ev.member(result ?? UNDEF, 'success', node)); if (!t.F) return UNDEF; let out = UNDEF; ev.ways([{ facts: t.F, run: () => { out = ev.call(ev.member(c, 'json', node), [obj([['success', con(false)]]), con(422)], node); return null; } }, ...(t.T ? [{ facts: t.T, run: () => null }] : [])]); return any([...(t.T ? [{ v: UNDEF, facts: t.T }] : []), { v: out, facts: t.F }]); });
    if (/^stoker\/middlewares(?:\/|$)/.test(spec)) {
      const which = name === 'default' ? spec.split('/').at(-1).replace(/-(\w)/g, (_, w) => w.toUpperCase()) : name;
      if (which === 'serveEmojiFavicon') return nat(which, () => nat(which, (ev, [, next], node) => (next ? ev.call(next, [], node) : UNDEF), { mw: which }));
      const says = (ev, c, props, status, node) => ev.call(ev.member(c, 'json', node), [obj(props), con(status)], node);
      if (which === 'notFound') return nat(which, (ev, [c], node) => says(ev, c, [['message', con('Not Found')]], 404, node));
      if (which === 'onError') return nat(which, (ev, [err, c], node) => says(ev, c, [['message', ev.member(err, 'message', node)]], 500, node));
    }
    if (spec === 'hono/factory') {
      if (name === 'createFactory' || name === 'Factory') { const f = (ev, [init]) => this.factory(ev, init, full); return nat(name, f, { make: f }); }
      if (name === 'createMiddleware' || name === 'defineMiddleware') return nat(name, (ev, [f]) => f ?? UNDEF);
      if (name === 'defineHandler') return this.defineHandler();
    }
    if (spec === 'hono/handler') {
      if (name === 'defineMiddleware') return nat(name, (ev, [f]) => f ?? UNDEF);
      if (name === 'defineHandler') return this.defineHandler();
      if (name === 'composeHandlers') return nat(name, (ev, hs) => (hs.length === 1 ? hs[0] : this.composed(hs)));
    }
    if (spec === 'hono/validator' && name === 'validator') return nat(name, (ev, args) => this.plainValidator(ev, args));
    if (VALIDATORS[spec] === name) return nat(name, (ev, [t, s, hook, strip]) => (isStr(t) && Object.hasOwn(TARGETS, t.v) ? this.validator(t.v, s, hook, name, isTrue(strip)) : x({ name, why: 'what its validator reads could not be told' })));
    if (spec === 'hono/cookie') return this.cookies(name);
    if (spec === 'hono/http-exception' && name === 'HTTPException') return nat(name, () => UNDEF, { hono: name, make: (ev, [status, o], node) => {
      const res = o ? ev.member(o, 'res', node, true) : UNDEF;
      const message = o ? ev.member(o, 'message', node, true) : UNDEF;
      return obj([['status', status ?? con(500)], ['message', message], ['cause', o ? ev.member(o, 'cause', node, true) : UNDEF], ['res', res], ['getResponse', nat('getResponse', (e, _, n) => (conDefault(res) ? this.web.response('text', message, { status: status ?? con(500), node: n, ev: e }) : res))]], { error: 'HTTPException', status: status?.v, ...ev.at(node) });
    } });
    if (spec === 'hono/adapter' && name === 'env') return nat(name, () => this.web.env);
    if (spec === 'hono/adapter' && name === 'getRuntimeKey') return nat(name, () => x({ name: 'runtime' }));
    if (name === 'getConnInfo') return nat(name, () => obj([['remote', obj([['address', x({ name: 'address', peer: true })], ['port', x({ name: 'port', anew: true })], ['addressType', x({ name: 'addressType' })]])]]));
    if (name === 'getContext' && spec === 'hono/context-storage') return nat(name, (ev) => (ev.asks++, this.now) ?? x({ name: 'getContext()' }));
    if (spec === 'hono/streaming') return nat(name, (ev, args, node) => {
      const [, f, bad] = args;
      const s = x({ name: 'stream', stream: true, always: true });
      if (f?.k === 'fn') ev.ways([{ run: () => { ev.awaited(ev.call(f, [s], node)); return null; } }, { run: null }]);
      if (bad?.k === 'fn') ev.ways([{ run: () => { ev.awaited(ev.call(bad, [x({ name: 'error', err: true }), s], node)); return null; } }, { run: null }]);
      return this.web.response('stream', UNDEF, { node, ev });
    });
    if (name === 'upgradeWebSocket') return this.socket();
    if (name === 'createBunWebSocket' || name === 'createNodeWebSocket') return nat(name, () => obj([['upgradeWebSocket', this.socket()], ['injectWebSocket', nat('injectWebSocket', () => UNDEF)], ['websocket', x({ name: 'websocket' })], ['wss', x({ name: 'wss' })]]));
    if (spec === 'hono/mount' && name === 'mount') return nat(name, (ev, [h, o]) => nat('mount', (e, [c, next], node) => { hold(e, maybeFact('another application is mounted here')); void c; void next; return e.call(h ?? UNDEF, [this.web.raw(this.web.reqOf(c))], node); }, { mw: 'mount', inner: h?.appFetch, whole: wholly(settled(o?.k === 'obj' ? o.props.get('replaceRequest') ?? UNDEF : UNDEF)), unseen: !h?.appFetch }));
    // -1 is the last one that matched: the route itself.
    if (spec === 'hono/route' && name === 'matchedRoutes') return nat(name, (ev, _, node) => this.matched(ev, node));
    if (spec === 'hono/route') return nat(name, (ev, [c, i]) => { const p = /^(?:routePath|baseRoutePath)$/.test(name) && (i?.k === 'c' && i.v === -1 ? this.lastPath() : !i && ev.trace?.step?.e.path); return p && name === 'routePath' ? { ...con(p), path: true } : x({ name, args: [c ?? UNDEF], call: true, ...ev.at(null) }); });
    if (name === 'getRequestListener') return nat(name, (ev, [f]) => { if (!f?.appFetch) this.web.host(f); return f?.appFetch ? f : x({ name, args: [f ?? UNDEF] }); });
    if (name === 'handle' || name === 'streamHandle' || name === 'handleSSE') return nat(name, (ev, [app]) => { if (app?.k === 'app') { app.core.served = true; app.core.hosted ??= ev.file; return this.fetchOf(app); } return x({ name, args: [app ?? UNDEF] }); });
    if (name === 'serveStatic') return nat(name, () => nat('serveStatic', (ev, [c, next], node) => { let out = UNDEF; ev.ways([{ run: () => { this.answer(ev, c, this.web.response('raw', x({ name: 'file', file: true }), { node, ev }), node); return { done: 'return' }; } }, { run: () => { out = ev.call(next, [], node); return null; } }]); return out; }, { mw: 'serveStatic' }));
    if (spec === 'hono/html' || spec === 'hono/css') return nat(name, (ev, args, node) => x({ name, jsx: name === 'html', rawHtml: name === 'raw', deps: args, ...ev.at(node) }));
    if (['@scalar/hono-api-reference', '@hono/swagger-ui', '@hono/swagger-editor'].includes(spec)) return nat(name, () => nat(name, (ev, _, node) => this.web.response('html', con(name), { node, ev }), { mw: name }));
    return null;
  }

  factory(ev, init, full) {
    const initApp = init ? ev.member(init, 'initApp', null, true) : UNDEF;
    const opts = init ? ev.member(init, 'defaultAppOptions', null, true) : UNDEF;
    return obj([
      ['createApp', nat('createApp', (e, [o], node) => { const app = this.make(e, conDefault(o) ? opts : o, node, 'Hono', this.versionOf(e, full)); if (!conDefault(initApp)) e.call(initApp, [app], node); return app; })],
      ['createMiddleware', nat('createMiddleware', (e, [f]) => f ?? UNDEF)],
      ['defineMiddleware', nat('defineMiddleware', (e, [f]) => f ?? UNDEF)],
      ['defineHandler', this.defineHandler()],
      ['createHandlers', nat('createHandlers', (e, hs) => arr(hs.filter((h) => !conDefault(h)), !!hs.open))],
    ]);
  }

  composed(hs) { return nat('composeHandlers', (ev, [c, next], node) => { const run = (i) => (i === hs.length ? (next ? ev.call(next, [], node) : UNDEF) : ev.call(hs[i], [c, nat('next', () => run(i + 1))], node)); return run(0); }, { parts: hs }); }

  // Hono 5: defineHandler(...middleware, handler), or with schemas of its
  // own: defineHandler({ json: schema })(...middleware, handler).
  defineHandler() {
    const wrap = (h, more = []) => nat('handler', (e, [c], node) => { const r = settled(e.awaited(e.call(h, [c, ...more.map((f) => f(e, c))], node))); return any(alts(r).map((a) => ({ facts: a.facts, v: a.v.k === 'resp' ? a.v : this.web.response('json', a.v, { node, ev: e }) }))); }, { own: h });
    return nat('defineHandler', (ev, args) => {
      if (args[0]?.k !== 'obj') { const h = args.at(-1); return h ? this.composed([...args.slice(0, -1), wrap(h)]) : UNDEF; }
      const targets = ['param', 'query', 'header', 'cookie', 'form', 'json', 'body'].filter((t) => args[0].props.has(t));
      const checks = targets.map((t) => { const s = args[0].props.get(t); return s.k === 'fn' ? this.plainValidator(ev, [con(t), s]) : this.validator(t, s, null, 'defineHandler'); });
      return nat('defineHandler', (e, hs) => (hs.length ? this.composed([...hs.slice(0, -1), ...checks, wrap(hs.at(-1), [(q, c) => obj(targets.map((t) => [t, c.valid.get(t) ?? UNDEF]))])]) : UNDEF));
    });
  }

  cookies(name) {
    const { web } = this;
    if (name === 'getCookie') return nat(name, (ev, [c, k]) => (conDefault(k) ? web.input(web.reqOf(c), 'cookie') : web.input(web.reqOf(c), 'cookie', [isStr(k) ? k.v : '*'])));
    // A signed cookie holds what the server put there.
    if (name === 'getSignedCookie') return nat(name, (ev, [c, secret, k], node) => { const v = x({ name: k?.v ?? 'cookie', recv: web.input(web.reqOf(c), 'cookie', [isStr(k) ? k.v : '*']), args: [secret ?? UNDEF], call: true, verified: true, signed: true, ...ev.at(node) }); return promise(v); });
    if (['setCookie', 'setSignedCookie', 'deleteCookie', 'generateCookie'].includes(name)) return nat(name, (ev, args, node) => { ev.emit('cookie', node, { name: args[1], v: args[2], args, gone: name === 'deleteCookie' }); return name === 'deleteCookie' ? x({ name }) : promise(UNDEF); });
    return null;
  }

  // Of everything registered that matches, whether or not it is reached:
  // app.all('*', notFound) after the route comes last.
  lastPath() { const q = this.chain?.at(-1); return q && q.cover !== 'maybe' ? q.e.path : null; }
  matched() { return this.chain ? arr(this.chain.map(({ e }) => obj([['method', con(e.method)], ['path', e.path === null ? x({ name: 'path' }) : con(plain(e.path))], ['basePath', con(e.base ?? '/')], ['handler', e.handler ?? UNDEF]])), this.chain.some((q) => q.cover !== 'yes')) : x({ name: 'matchedRoutes', always: true }); }

  // Bun.serve hands an app what it likes: app.fetch(req, { ip }).
  envOf(c) {
    const given = this.now?.core?.env;
    return given ? c.given ??= { ...obj([...given.props]), over: this.web.env } : this.web.env;
  }
  fetchOf(app) { return nat('fetch', (ev, args, node) => { app.core.served = true; if (args[1]?.k === 'obj' && args[1].props.size && (this.web.hosting || !app.core.env)) app.core.env = args[1]; if (ev.trace) { if (!this.web.hosting) { app.core.calls.push(ev.facts); const same = settled(args[0] ?? UNDEF) === this.web.current?.raw; (app.core.callsAt ??= []).push(same ? this.now?.route ?? null : null); (app.core.callsFrom ??= []).push(same ? ev.trace.entry : null); (app.core.callsTo ??= []).push(same ? null : sentTo(args[0])); } ev.emit('dispatch', node, { core: app.core }); } return promise(x({ name: 'response', response: true, inner: app.core, always: true })); }, { appFetch: app.core }); }

  member(o, k, ev, node, key, base) {
    if (o.k === 'ctx' && o.fw === 'hono') {
      if (k === null) return x({ name: null, recv: o });
      if (o.memo.has(k)) return o.memo.get(k);
      const v = this.ctxMember(ev, o, k, node);
      if (['req', 'var', 'res', 'executionCtx'].includes(k)) o.memo.set(k, v);
      return v;
    }
    if (o.k === 'hreq') return k === null ? x({ name: null, recv: o.c }) : this.reqMember(ev, o.c, k, node);
    if (o.k === 'vars') return this.getVar(ev, o.c, k === null ? UNDEF : con(k));
    if (o.over && k !== null && !o.props.has(k)) return ev.member(o.over, k, node);
    if (o.k !== 'app' || o.fw !== 'hono') return null;
    if (o.props?.has(k)) return o.props.get(k);
    // Hono's constructor sets the others on the app itself, over a subclass's
    // methods of the same name.
    if (o.cls && !base && !METHODS.includes(k) && !SET.has(k)) { const m = ev.method(o.cls, k, o); if (m) return m.getter ? ev.call(m, [], node, o) : m; }
    const fn = (f) => nat(k, (e, args, n) => f(e, args, n) ?? o, { ofApp: o });
    if (METHODS.includes(k)) return fn((e, args, n) => this.register(e, o, k === 'all' ? 'ALL' : k, args, n, 'route'));
    switch (k) {
      case 'use': return fn((e, args, n) => this.register(e, o, 'ALL', args, n, 'use'));
      case 'on': return fn((e, args, n) => this.on(e, o, args, n));
      case 'route': return fn((e, args, n) => this.route(e, o, args, n));
      case 'basePath': return fn((e, [p]) => { const to = baseOf(p); return { ...o, id: undefined, base: to.path === null || o.base === null ? null : mergePath(o.base, to.path), baseShown: mergePath(o.base ?? o.baseShown ?? '/', to.path ?? to.shown ?? '${}'), path: '/' }; });
      case 'mount': return fn((e, args, n) => this.mount(e, o, args, n));
      case 'onError': return fn((e, [f], n) => { e.field(o.core, 'onError', f); e.field(o.core, 'errorAt', { node: n, ...e.at(n) }); return o; });
      case 'notFound': return fn((e, [f]) => { e.field(o.core, 'notFound', f); return o; });
      case 'openapi': return fn((e, args, n) => this.openapi(e, o, args, n));
      case 'openapiRoutes': return fn((e, [list], n) => { const all = list?.k === 'arr' && !list.open ? list.items.filter((r) => { const add = e.member(r, 'addRoute', n, true); return !(add.k === 'c' && add.v === false); }) : null; if (!all) e.lost('openapiRoutes() is given a list that could not be read', n); for (const r of all ?? []) this.openapi(e, o, ['route', 'handler', 'hook'].map((q) => e.member(r, q, n, true)), n); return o; });
      case 'doc': case 'doc31': return fn((e, [p], n) => this.register(e, o, 'GET', [p ?? con('/doc'), nat('doc', (q, _, m) => this.web.response('json', x({ name: 'document' }), { node: m, ev: q }), { mw: 'doc' })], n, 'route'));
      case 'getOpenAPIDocument': case 'getOpenAPI31Document': return nat(k, () => x({ name: 'document' }));
      case 'openAPIRegistry': return x({ name: k, always: true });
      case 'fetch': case 'request': case 'fire': return this.fetchOf(o);
      case 'routes': if (!ev.trace) o.core.copied = true; return arr(o.core.routes.map((r) => obj([['method', con(r.method)], ['path', con(r.path)], ['handler', r.handler ?? UNDEF]])));
      case 'errorHandler': return o.core.onError ?? UNDEF;
      default: return x({ name: k, recv: o });
    }
  }

  construct(f, args, ev, node) {
    if (f.hono && f.make) return f.make(ev, args, node);
    return null;
  }

  // An app handed to something that could not be read may get routes there.
  call(f, args, ev, node) {
    if (f.k !== 'x') return null;
    if (f.recv?.k === 'app' && f.recv.fw === 'hono') return ev.lost(`${f.name}() is called on an app, and is not a method of Hono this reader knows`, node, { app: f.recv.core });
    const apps = args.flatMap((a) => (a.k === 'app' ? [a] : a.k === 'obj' ? [...a.props.values()].filter((p) => p.k === 'app') : [])).filter((a) => a.fw === 'hono');
    if (/^(?:serve|createServer|createAdaptorServer)$/.test(f.name ?? '')) for (const a of args) for (const p of a.k === 'obj' ? a.props.values() : [a]) if (p.appFetch ?? p.core) (p.appFetch ?? p.core).direct = true;
    // An app given to a server of another kind, which may ask who calls first.
    if (!ev.trace && /^(?:use|all|get|post|mount|on|route|register|addHook)$/.test(f.name ?? '')) for (const a of args) if (a.appFetch) {
      const before = ev.stack.at(-1).mod.text?.slice(0, node?.start ?? 0) ?? '';
      if (/\.\s*(?:use|addHook|register)\s*\(/.test(before)) a.appFetch.behind ??= `it is served through ${f.recv?.name ?? 'another server'} at ${ev.file}:${node?.loc?.start.line}, and what that asks of a caller first was not followed`;
      a.appFetch.direct = true;
    }
    if (!apps.length) return null;
    for (const a of apps) ev.field(a.core, 'served', a.core.served || TAKES_APP.test(f.name ?? ''));
    if (!TAKES_APP.test(f.name ?? '') && args.some((a) => a.k === 'app')) for (const a of apps) ev.lost(`an app is handed to ${f.name ?? 'a function'}${specOf(f) ? ` of ${specOf(f)}` : ''}, which ${f.why ? `could not be read: ${f.why}` : 'is not in the project'}; a route added there is not known`, node, { app: a.core });
    return null;
  }

  exports(v, mod) { for (const a of [v, ...(v.k === 'obj' ? v.props.values() : [])]) if (a.k === 'app') { a.core.served = true; a.core.exported ??= mod?.file; } }

  // The entries of an app that take requests a route does, in order, up to
  // and including its own; what follows them runs only if they pass on.
  chainOf(core, route) {
    const out = [];
    const slashed = core.strict && route.slash && route.path !== null && !/[/*?]$/.test(route.path) ? `${route.path}/` : null;
    for (const [i, e] of core.routes.entries()) {
      if (e.reg === route.reg && e.path === route.path && e.method === route.method) { out.push({ e, i, own: true, cover: 'yes' }); continue; }
      if (e.method !== 'ALL' && route.method !== 'ALL' && e.method !== route.method && e.method !== '?') continue;
      let cover = e.path === null ? 'maybe' : covers(e.path, route.path);
      // Of an app mounted with the path left whole: only what the mount takes reaches it.
      for (const w of e.within ?? []) { const also = cover === 'no' ? 'no' : covers(w, route.path); cover = ['no', 'maybe', 'part', 'yes'].find((k) => k === cover || k === also); }
      // use('/old', auth) stands before /old, and not before /old/.
      if (slashed && !e.strip && e.path !== null) { const also = covers(e.path, slashed); if (also !== cover) cover = cover === 'maybe' || also === 'maybe' ? 'maybe' : 'part'; }
      if (cover === 'no') continue;
      const sure = cover === 'yes' && (e.method === 'ALL' || e.method === route.method) && e.conds.every((c) => route.conds.some((d) => sameWay(c, d)));
      const left = e.conds.filter((c) => !route.conds.some((d) => sameWay(c, d)));
      out.push({ e, i, own: false, one: cover === 'yes' && left.length === 1 && left[0].test ? left[0] : null, cover: sure ? 'yes' : cover === 'maybe' || e.method === '?' ? 'maybe' : 'part', conds: cover === 'yes' });
    }
    // What stands before the last handler of a registration is middleware.
    out.filter((q) => q.own).slice(0, -1).forEach((q) => { q.own = false; q.mine = true; });
    const last = out.findLastIndex((q) => q.own);
    for (const q of out.slice(0, last)) if (q.e.kind === 'use') this.web.used.add(q.e.node);
    return out;
  }

  // Follows a request through a route. Events are left in ev.trace.
  follow(ev, core, route, start = NONE) {
    const chain = this.chain = this.chainOf(core, route);
    const req = {};
    const c = this.context(req);
    c.route = route.path;
    c.method = route.method === 'ALL' || route.method === '?' ? null : con(route.method);
    c.params = new Map();
    for (const m of (route.path ?? '').matchAll(/:([^/{}?]+)(?:\{((?:[^{}]|\{[^}]*\})*)\})?/g)) c.params.set(m[1], m[2] ? { type: 'string', max: /^(?:\\d|\[[^\]]+\]|\\w)(?:\{\d+(?:,\d+)?\})$/.test(m[2]) ? 100 : null, pattern: m[2] } : null);
    this.web.current = req;
    this.now = c;
    c.core = core;
    this.web.coversRoute = (p) => covers(p, route.path);
    this.web.pathname = pathFor(this.web, route.path, (n) => this.param(ev, c, n));
    // Each :name of such a path is one whole segment, and never empty.
    if (this.web.pathname?.k === 'tpl' && /^(?:\/(?::\w+|[\w.~-]*))+$/.test(route.path)) this.web.pathname = { ...this.web.pathname, id: undefined, segments: true };
    this.web.ownPath = !!core.getPath;
    ev.facts = start;
    const seen = new Map();
    // if (kv) app.use(a); else app.use(b): one of the two runs, never neither.
    const taken = new Map();
    const run = (i) => {
      if (i >= chain.length) return UNDEF;
      const { one } = chain[i];
      if (one && one.n > 1 && one.n < 9 && !taken.has(one.test)) {
        ev.ways(Array.from({ length: one.n }, (_, k) => ({ facts: [setUpAs(`t${one.test}`, k)], run: () => { taken.set(one.test, k); try { run(i); } finally { taken.delete(one.test); } return null; } })));
        return UNDEF;
      }
      if (one && taken.has(one.test) && taken.get(one.test) !== one.i) return run(i + 1);
      const key = `${[...taken].join()}|${i}|${ev.facts.map((f) => f.key).sort().join('|')}|${[...c.vars].map(([k, v]) => `${k}=${v.id ?? v.v}`).join(',')}`;
      if (seen.has(key)) return seen.get(key);
      seen.set(key, UNDEF);
      const { e, own, cover, mine } = chain[i];
      const go = () => {
        const [was, had] = [ev.trace.own, ev.trace.mine];
        ev.trace.own = own;
        // Of this route, though middleware by its place.
        ev.trace.mine = own || !!mine;
        const step = { own, e, i };
        const outer = ev.trace.step;
        const mark = ev.trace.events.length;
        ev.trace.step = step;
        try { this.invoke(ev, c, e, own, () => { const [w, s, q] = [ev.trace.own, ev.trace.step, ev.trace.mine]; try { return run(i + 1); } finally { ev.trace.own = w; ev.trace.step = s; ev.trace.mine = q; } }, core); } finally {
          ev.trace.own = was;
          ev.trace.mine = had;
          ev.trace.step = outer;
          // Another route that answers some of the same requests: they are
          // its own to be judged by.
          if (!own && !mine && e.kind === 'route' && !ev.trace.through.has(e)) ev.trace.events.length = mark;
        }
        return null;
      };
      if (cover === 'yes' || one && taken.get(one.test) === one.i) go();
      else ev.ways([{ run: () => { if (cover === 'maybe') hold(ev, { ...maybeFact(`whether ${e.path ?? 'middleware on a path built at run time'} takes its requests could not be told`), path: true }); return go(); } }, { run: () => { run(i + 1); return null; } }]);
      return UNDEF;
    };
    run(0);
    return { chain, c };
  }

  // What an app mounted under a prefix sees of a path is what follows it.
  invoke(ev, c, e, own, next, core) {
    const whole = this.web.pathname;
    if (!e.strip || !whole) return this.asked(ev, c, e, own, next, core);
    const inner = c.route?.startsWith(e.strip) ? pathFor(this.web, c.route.slice(e.strip.length) || '/', (n) => this.param(ev, c, n)) : null;
    this.web.pathname = inner;
    try { return this.asked(ev, c, e, own, () => { this.web.pathname = whole; try { return next(); } finally { this.web.pathname = inner; } }, core); } finally { this.web.pathname = whole; }
  }

  asked(ev, c, e, own, next, core) {
    const { trace } = ev;
    const h = e.handler;
    const before = ev.facts;
    // if (skipAuth) return next(): the app is judged as it runs until somebody
    // sets that, unless there is no other way on.
    let went = own;
    let late = null;
    const passOn = nat('next', () => {
      // LIMIT_ON === 'true' ? limiter : (c, next) => next(): what is turned on
      // there is a check, and no way past one.
      const got = own || went ? [] : ev.facts.filter((f) => !before.has?.(f.key));
      const by = !got.some((f) => f.is && !['mode', 'setup', 'switch'].includes(f.is)) && got.find(turnedOn);
      if (by) { late ??= { by, facts: ev.facts }; return promise(UNDEF); }
      went = true;
      if (late) hold(ev, marked(late.by, late.facts, ev.facts));
      (own ? trace.passes : trace.through).add(e);
      if (!own) { const got = ev.facts.filter((f) => !before.has?.(f.key)); trace.gates.set(e, trace.gates.has(e) ? trace.gates.get(e).filter((f) => got.some((g) => g.key === f.key)) : got); }
      heedOwner(ev, h);
      next();
      return promise(UNDEF);
    }, { goesOn: true });
    if (e.unseen || (h.k === 'x' && !h.call) || h.k === 'x') {
      const why = h.why ?? `${h.name ?? 'its handler'}${specOf(h) ? ` of ${specOf(h)}` : ''} is not in the project`;
      const l = { why, ...ev.at(e.node), file: e.file, handler: own, name: h.name ?? null, spec: specOf(h), facts: ev.facts, own };
      trace.lost.push(l);
      if (own) trace.opaque = why;
      c.opaque = true;
      hold(ev, maybeFact(own ? why : `${h.name ?? 'middleware'}${specOf(h) ? ` of ${specOf(h)}` : ''} (line ${e.line}) runs before it and is not known`, { spec: specOf(h), name: h.name }));
      next();
      return;
    }
    // Hono answers for what each step throws before the step above hears of it:
    // a guard's own try around next() catches none of it.
    const { tries } = ev;
    ev.tries = 0;
    try {
      const r = ev.awaited(ev.call(h, [c, passOn], e.node));
      if (own || settled(r).k !== 'c') this.answer(ev, c, r, e.node);
    } catch (q) {
      if (!(q instanceof Thrown)) throw q;
      const v = settled(q.v);
      // By what was thrown, or where the handler was registered: never the
      // middleware this passes through.
      const home = v.file ? { file: v.file, line: v.line, column: v.column } : e.node ? { ...ev.at(e.node), file: e.file } : { file: e.file, line: e.line };
      ev.emit('throw', e.node, { v, ...home });
      const f = e.errors ?? core.onError;
      if (f?.k === 'fn' && !trace.handled.has(f)) trace.handled.add(f);
      const res = v.error === 'HTTPException' && !f ? v.props?.get('res') : null;
      if (res?.k === 'resp') this.answer(ev, c, res, e.node);
      else if (v.error === 'HTTPException' && !f && v.props?.get('message')) this.answer(ev, c, { ...this.web.response('text', v.props.get('message'), { status: v.props.get('status'), node: e.node, ev }), ...home }, e.node);
      trace.threw.push({ v, own, facts: ev.facts });
      // A refusal ends this way of the request.
      throw new Refused(q.v);
    } finally {
      ev.tries = tries;
      if (late && !went) { const was = ev.facts; ev.facts = late.facts; late = null; (own ? trace.passes : trace.through).add(e); try { next(); } finally { ev.facts = was; } }
    }
  }

  // upgradeWebSocket((c) => ({ onMessage(event, ws) { ... } })): what arrives
  // on the socket is the client's, as a body is, and what ws.send() is given
  // goes to them. A request that asks for no socket goes on.
  socket() {
    return nat('upgradeWebSocket', (ev, args) => nat('upgradeWebSocket', (e, [c, next], node) => {
      let out = UNDEF;
      e.ways([{ run: () => {
        const on = settled(e.awaited(args[0]?.k === 'fn' ? e.call(args[0], [c], node) : args[0] ?? UNDEF));
        const ws = x({ name: 'ws', stream: true, socket: true, always: true });
        const data = this.web.input(this.web.reqOf(c), 'body', [], { text: true });
        for (const k of ['onOpen', 'onMessage', 'onClose', 'onError']) {
          const all = e.member(on, k, node, true);
          for (const { v: f } of alts(settled(all ?? UNDEF))) if (f.k === 'fn') e.ways([{ run: () => { e.awaited(e.call(f, [obj([['data', data]]), ws], node)); return null; } }, { run: null }]);
        }
        this.answer(e, c, this.web.response('raw', UNDEF, { status: con(101), node, ev: e }), node);
        return { done: 'return' };
      } }, { run: () => { out = e.call(next, [], node); return null; } }]);
      return out;
    }, { mw: 'upgradeWebSocket' }));
  }

  // onError and notFound, as a request that failed reaches them.
  followError(ev, core, f) {
    const c = this.context({});
    this.web.current = c.req;
    this.now = c;
    const err = x({ name: 'err', err: true, always: true });
    c.error = err;
    ev.facts = NONE;
    // One of a package's: said of the line that names it.
    const node = f.node ?? core.errorAt.node;
    this.answer(ev, c, ev.awaited(ev.call(f, [err, c], node)), node);
  }
}

// How a refused request leaves every middleware it is inside of.
export class Refused extends Thrown { constructor(v) { super(v); this.refused = true; } }
