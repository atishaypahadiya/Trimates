// What every web framework's reader shares: the request as values that keep
// where in it they came from, the platform's Request and Response, and the
// packages of lib/app/known.js. lib/app/hono.js and lib/app/fastify.js add
// their own apps to it.

import { alts, any, con, UNDEF, x, nat, obj, promise, settled, isStr, isTrue, idOf, fact, union, first, seeks, touched } from './values.js';
import { readOut, PACKAGES, authFact, finds, hold, injected, specOf, throwsEmpty, verifies } from './known.js';
import { fieldOf, isSchemaLib, jsonSchema, schemaOf } from './schema.js';
import { Thrown } from './evaluate.js';
import { asJson } from './builtins.js';

const PARSES = /^(?:create|mask|parse|safeParse|parseAsync|safeParseAsync|validateSync|cast|assert|Check|Parse|Decode|is|validate)$/;

// npm:hono@4/cors, jsr:@hono/hono, https://deno.land/x/hono@v4.0.0/mod.ts
export function plainSpec(spec) {
  const m = spec.match(/^https?:\/\/(?:deno\.land\/x|esm\.sh|cdn\.skypack\.dev|unpkg\.com|jsr\.io)\/((?:@[^/]+\/)?[^/@]+)(?:@[^/]+)?(\/.*)?$/);
  if (m) return `${m[1]}${(m[2] ?? '').replace(/\/(?:mod|index)\.[jt]sx?$/, '').replace(/^\/middleware(?=\/)/, '').replace(/\/(?:index|mod)?\.[jt]s$/, '')}`;
  return spec.replace(/^(?:npm|jsr):\/?/, '').replace(/^((?:@[^/]+\/)?[^/@]+)@[^/]+/, '$1').replace(/^@hono\/hono(?=\/|$)/, 'hono');
}
export const versionIn = (spec) => { const m = spec.match(/(?:@)v?(\d+)[^/]*/g)?.map((s) => s.match(/^@v?(\d+)/)?.[1]).filter(Boolean); return m?.length ? Number(m.at(-1)) : null; };

const FORM = new Set(['get', 'getAll', 'has', 'entries', 'keys', 'values', 'forEach']);

const CONTAINERS = { tsyringe: 'container.resolve', typedi: 'Container.get' };
// HttpStatusCodes.TOO_MANY_REQUESTS
const CODES = /^(?:stoker(?:\/http-status-codes)?|http-status-codes|http-status)$/;
const STATUS_NAMES = { OK: 200, CREATED: 201, ACCEPTED: 202, NO_CONTENT: 204, MOVED_TEMPORARILY: 302, FOUND: 302, SEE_OTHER: 303, NOT_MODIFIED: 304, BAD_REQUEST: 400, UNAUTHORIZED: 401, PAYMENT_REQUIRED: 402, FORBIDDEN: 403, NOT_FOUND: 404, METHOD_NOT_ALLOWED: 405, REQUEST_TIMEOUT: 408, CONFLICT: 409, GONE: 410, REQUEST_TOO_LONG: 413, UNPROCESSABLE_ENTITY: 422, LOCKED: 423, TOO_MANY_REQUESTS: 429, INTERNAL_SERVER_ERROR: 500, NOT_IMPLEMENTED: 501, BAD_GATEWAY: 502, SERVICE_UNAVAILABLE: 503, GATEWAY_TIMEOUT: 504 };

const sentIn = seeks((w) => w.src, undefined, true);

// A body kept in the server's memory by one route may be read by another, and
// says nothing of how that other is asked.
export const ownBody = (ev, where, v) => { if (where === 'body' && ev.trace) (ev.trace.bodies ??= new Set()).add(v); };

export class Web {
  constructor(modules) {
    this.modules = modules;
    this.models = [];
    this.buildLost = [];
    this.midway = new Set();
    // Functions that take a request before any app does: a Worker's own
    // fetch, Bun.serve({ fetch }), createServer().
    this.hosts = [];
    // Where a limit was hit before an app was reached.
    this.short = [];
    this.given = [];
    this.limited = new Set();
    this.schemas = new WeakSet();
    this.fields = new Map();
    this.read = new Map();
    this.forTests = [];
    // The fields of schemas an answer is held to, by the same name.
    this.sent = new Set();
    this.blurred = false;
    this.env = x({ name: 'env', env: true, always: true });
    this.current = null;
    this.pathname = null;
    // One request spelled out, and not every request a route may meet: 'plain'
    // is sent as the router reads it, 'coded' has each letter written as %61 is.
    this.sample = null;
    this.compared = new Set();
    this.looked = false;
    // Rate limiters the project makes: [{ name, options, file, line }].
    this.limiters = [];
    // The registrations of middleware that some route runs.
    this.used = new Set();
    this.tables = new Map();
    // One request is followed at a time, so its parts are the same values
    // for every route: what a helper made of them can be kept.
    this.parts = new Map();
  }

  lost(l) { this.buildLost.push(l); }

  // coded: the letters of every part of the path, or of the one it numbers.
  asSent(path) {
    const { coded } = this.sample;
    return coded === undefined ? path : path.split('/').map((part, i) => (coded === true || coded === i ? part.replace(/[a-z]/gi, (l) => `%${l.charCodeAt(0).toString(16)}`) : part)).join('/');
  }

  // What the path spelled out, or a part of it, is compared with: /files/:name
  // may be let by as /files/x.json where /files/1 is not.
  compares(v, others) {
    if (!isStr(v ?? UNDEF) || v.v && !v.v.includes('/') && !this.sample.parts?.has(v.v)) return;
    for (const o of others) {
      if (o?.k === 're') for (const end of ['css', 'js', 'json', 'png', 'ico', 'html']) this.compared.add(`1.${end}`);
      else if (isStr(o ?? UNDEF) && /[^/.]/.test(o.v)) this.compared.add(o.v);
    }
  }

  // A part of the request: where is body, query, param, header, cookie or url.
  input(req, where, path = [], more = {}) {
    const key = more.schema ? null : `${where}:${path.join('\0')}:${more.valid ? 'v' : ''}${more.form ? 'f' : ''}${more.text ? 't' : ''}${more.parsed ? 'j' : ''}${more.json ? 'o' : ''}${more.parts ? 'p' : ''}`;
    const memo = this.parts;
    if (key === null || !memo.has(key)) {
      const { schema, always, ...src } = more;
      memo.set(key, x({ name: path.at(-1) ?? where, src: { in: where, path, ...src }, schema, always: always === undefined ? (path.length === 0 && where !== 'cookie' ? true : undefined) : always ?? undefined }));
    }
    return memo.get(key);
  }

  headers(req) {
    return (req.headers ??= obj([
      ['get', nat('get', (ev, [n]) => (isStr(n) ? this.input(req, 'header', [n.v.toLowerCase()]) : this.input(req, 'header', ['*'])))],
      ['has', nat('has', (ev, [n]) => ev.asValue(ev.holds(isStr(n) ? this.input(req, 'header', [n.v.toLowerCase()]) : this.input(req, 'header', ['*']))))],
      ['forEach', nat('forEach', (ev, [f], node) => { if (f) { const [name, value] = ev.element(this.input(req, 'header')).items; ev.call(f, [value, name], node); } return UNDEF; })],
      ...['entries', 'keys', 'values', 'getSetCookie'].map((k) => [k, nat(k, () => this.input(req, 'header'))]),
    ], { cred: req, headers: true }));
  }

  // The platform's Request.
  raw(req) {
    if (req.raw) return req.raw;
    const body = (more) => () => promise(this.input(req, 'body', [], more));
    const raw = obj([], { cred: req, request: true });
    for (const [k, f] of Object.entries({ json: body({ parsed: true }), text: body({ text: true }), formData: body({ form: true }), arrayBuffer: body({ text: true }), blob: body({ text: true }), bytes: body({ text: true }), clone: () => raw })) raw.props.set(k, nat(k, f));
    raw.props.set('headers', this.headers(req));
    raw.props.set('body', this.input(req, 'body', [], { text: true }));
    raw.props.set('url', this.input(req, 'url'));
    raw.props.set('method', x({ name: 'method', method: true, always: true }));
    raw.props.set('cf', x({ name: 'cf', platform: true }));
    raw.props.set('signal', x({ name: 'signal', always: true }));
    req.raw = raw;
    return raw;
  }

  response(type, body, { status, headers, node, ev, to } = {}) {
    return { k: 'resp', type, body: body && settled(type === 'json' ? asJson(ev, body, node) : body), status: status ?? con(200), headers, to, ...(ev.trace ? { by: ev.frames.at(-1)?.fn?.name ?? null, seq: ev.trace.events.length, nth: (ev.trace.made = (ev.trace.made ?? 0) + 1) } : {}), ...ev.at(node), node };
  }
  // status, or { status, headers }, or a Response to copy from.
  statusOf(ev, s) { return !s || s.k === 'c' && s.v === undefined ? con(200) : s.k === 'obj' ? ev.member(s, 'status', null, true).k === 'c' && ev.member(s, 'status', null, true).v === undefined ? con(200) : ev.member(s, 'status', null, true) : s; }

  schemaField(s, k) { return fieldOf(s, k) ?? { type: 'dropped' }; }
  setVar(ev, c, k, v) { if (c?.vars) ev.put(c.vars, k, v); }
  reqOf(c) { return c?.c?.req ?? c?.req ?? c?.cred ?? (this.current ??= {}); }
  coversRoute() { return 'maybe'; }

  external(spec, path, ev) {
    const plain = plainSpec(spec);
    if (CODES.test(plain) && Object.hasOwn(STATUS_NAMES, path.at(-1) ?? '')) return con(STATUS_NAMES[path.at(-1)]);
    for (const m of this.models) { const v = m.external?.(plain, path, ev, spec); if (v) return v; }
    if (path.length === 1 && Object.hasOwn(PACKAGES, plain)) {
      const make = PACKAGES[plain][path[0]];
      if (make?.make) return nat(path[0], () => UNDEF, { make: make.make, from: plain });
      if (make?.k) return make;
      if (typeof make === 'function') {
        const key = `${plain}:${path[0]}`;
        if (!this.tables.has(key)) this.tables.set(key, nat(path[0], (e, args, node) => make(args, e, this, node), { from: plain, factory: true }));
        return this.tables.get(key);
      }
    }
    return plain === spec ? null : x({ ext: { spec: plain, path }, name: path.at(-1) ?? plain });
  }

  member(o, k, ev, node, key, base) {
    for (const m of this.models) { const v = m.member?.(o, k, ev, node, key, base); if (v) return v; }
    // new Response(c.req.raw.body).json(): the body, by another way round.
    if (o.k === 'resp' && o.body?.src?.in === 'body' && !o.body.src.path.length && /^(?:json|text|formData|arrayBuffer|blob|bytes)$/.test(k ?? '')) return nat(k, () => promise(x({ ...o.body, id: undefined, memo: undefined, props: undefined, src: { ...o.body.src, text: undefined, ...(k === 'json' ? { parsed: true } : k === 'formData' ? { form: true } : { text: true }) } })));
    if (o.named && k !== null && !o.props.has(k)) return this.input(o.cred, 'header', [k.toLowerCase()]);
    if (o.k !== 'x' || k === null) return null;
    if (o.ext?.spec === 'tsyringe' && o.name === 'container' && k === 'registerSingleton') return nat(k, (e, args) => { for (const c of args) if (c?.k === 'cls') c.single = true; return o; });
    if (o.ext && CONTAINERS[o.ext.spec] === `${o.name}.${k}`) return nat(k, (e, args, at) => (args[0]?.k === 'cls' ? injected(e, args[0], at) : e.unknownCall(x({ name: k, recv: o }), args, at)));
    if (o.src?.form && FORM.has(k)) {
      if (k === 'get' || k === 'getAll') return nat(k, (e, [n]) => { const v = e.member(o, isStr(n) ? n : con('*')); return k === 'get' ? v : x({ ...v, id: undefined, memo: undefined, list: true }); });
      if (k === 'forEach') return null;
      return nat(k, () => (k === 'has' ? x({ name: 'has', deps: [o] }) : o));
    }
    // @hono/node-server hands on Node's own request.
    if (o === this.env && k === 'incoming' && this.current) return this.current.incoming ??= x({ name: 'incoming', recv: o, always: true, props: new Map([['headers', { ...this.headers(this.current), named: true }], ['socket', obj([['remoteAddress', x({ name: 'remoteAddress', peer: true })]])]]) });
    // A Lambda event's headers, or Node's: named, not asked for.
    if (this.hosting && o.headers && k !== null && !o.props.has(k)) return this.input(o.cred, 'header', [k.toLowerCase()]);
    // What a request's own URL holds is what the request sent.
    if (o.url && o.args?.[0] && k === 'searchParams' || o.name === 'URLSearchParams' && o.made && FORM.has(k) || o.params && FORM.has(k)) {
      const from = first(o, (v) => v.src);
      if (!from) return null;
      const req = from.src.req ?? this.current;
      if (k === 'searchParams') return x({ name: 'searchParams', params: true, always: true, deps: [from], src: { in: 'query', path: [] } });
      return k === 'get' || k === 'getAll' ? nat(k, (e, [n]) => this.input(req ?? (this.current ??= {}), 'query', [isStr(n) ? n.v : '*'])) : null;
    }
    if (o.made && o.glob !== true && /^(?:URLSearchParams|FormData)$/.test(o.name ?? '') && (k === 'append' || k === 'set')) return nat(k, (e, [name, v]) => { if (e.trace && name && v) e.field(o, 'args', [...o.args, obj([[isStr(name) ? name.v : '*', v]])]); return UNDEF; });
    if (o.url && k === 'pathname') this.looked = true;
    if (o.url && k === 'pathname' && this.sample && isStr(this.pathname) && !this.ownPath && o.args?.length === 1 && o.args[0].src?.in === 'url') return con(this.asSent(this.pathname.v));
    if (o.url && k === 'pathname' && this.pathname && !this.ownPath && o.args?.length === 1 && o.args[0].src?.in === 'url') return { ...this.pathname, id: undefined, coded: !this.decoded, asSent: true };
    // The router was told to read the path its own way.
    if (o.url && k === 'pathname' && this.pathname && this.ownPath && o.args?.[0]?.src?.in === 'url') return x({ name: 'pathname', path: true, always: true });
    if (o.url && ['pathname', 'href', 'search', 'host', 'hostname', 'origin', 'protocol', 'port'].includes(k) && o.args?.length === 1 && o.args[0].src?.in === 'url') return x({ name: k, src: { in: ['host', 'hostname', 'origin', 'protocol', 'port'].includes(k) ? 'host' : 'url', path: [k] }, always: true });
    return null;
  }

  // What a request asks one tool, or one field, for.
  asked(name) { return this.input(this.current ?? {}, 'body', [], { name: name ?? 'arguments' }); }
  set(o, k, v, ev, node) {
    // app.fetch = async (req) => ...: what a request meets first.
    if (o.k === 'app' && k === 'fetch' && !ev.trace) this.host(v);
    for (const m of this.models) if (m.set?.(o, k, v, ev, node)) return true; return false; }

  construct(f, args, ev, node) {
    for (const m of this.models) { const v = m.construct?.(f, args, ev, node); if (v) return v; }
    if (f.k === 'x' && f.glob) {
      if (f.name === 'Response') return this.response('raw', args[0], { status: this.statusOf(ev, args[1]), headers: args[1] ? ev.member(args[1], 'headers', node, true) : undefined, node, ev });
      if (f.name === 'Headers' || f.name === 'FormData' || f.name === 'URLSearchParams') { const v = x({ name: f.name, args, call: true, made: true, always: true, ...ev.at(node) }); return v; }
      if (f.name === 'Request') { const r = x({ name: 'Request', args, call: true, made: true, always: true, request: true, ...ev.at(node) }); return r; }
    }
    return null;
  }

  // The classes of the project's own that a Worker reaches through a binding,
  // by the kind of Cloudflare's they are.
  workers(ev, kind) {
    this.remote ??= [...ev.files.values()].filter((m) => m.program && /cloudflare:workers|DurableObject|WorkflowEntrypoint/.test(m.text)).flatMap((m) => [...ev.membersOf(m) ?? []]).map(([, v]) => settled(v)).filter((v, i, all) => v.k === 'cls' && all.indexOf(v) === i).map((cls) => { let base = cls; while (base.sup) base = base.sup; return { cls, kind: base.base?.name ?? '' }; });
    return this.remote.filter((w) => kind.test(w.kind)).map((w) => w.cls);
  }

  // env.CHAT.getByName(id).ask(q), env.INVITE.create({ params }): what the one
  // class that has the method does, beside what comes back of it.
  handed(f, args, ev, node) {
    if (!ev.trace || this.far || !f.name || !f.recv) return;
    let top = f;
    let far = 0;
    while (top.recv) { top = top.recv; far++; }
    if (!top.env && !f.recv.recv?.env || far < 2) return;
    const flow = f.name === 'create' && far <= 3 ? this.workers(ev, /^WorkflowEntrypoint$/) : [];
    const has = (cls) => { for (let at = cls; at; at = at.sup) if (at.methods?.has(f.name)) return true; return false; };
    const list = flow.length ? flow : f.name === 'fetch' ? [] : this.workers(ev, /^(?:DurableObject|WorkerEntrypoint)$/).filter(has);
    if (list.length !== 1) return;
    this.far = true;
    try {
      ev.ways([{ run: () => {
        const it = ev.construct(list[0], [x({ name: 'ctx', always: true }), this.env], node);
        if (it.k !== 'obj') return null;
        for (const [k, v] of [['env', this.env], ['ctx', x({ name: 'ctx', always: true })]]) if (!it.props.has(k)) ev.setMember(it, con(k), v, node);
        const step = obj([['do', nat('do', (e, given, n) => { const g = given.findLast((a) => settled(a).k === 'fn'); return g ? e.call(settled(g), [], n) : UNDEF; })], ...['sleep', 'sleepUntil', 'waitForEvent'].map((k) => [k, nat(k, () => promise(x({ name: k })))])]);
        const given = flow.length ? [obj([['payload', args[0] ? ev.member(args[0], 'params', node, true) : UNDEF]]), step] : args;
        ev.awaited(ev.call(ev.member(it, flow.length ? 'run' : f.name, node), given, node));
        return null;
      } }, { run: null }]);
    } finally { this.far = false; }
  }

  call(f, args, ev, node, self) {
    // pick(body, ['name', 'role']): those fields of it, by name.
    if (f.k === 'x' && f.name === 'pick' && /^(?:lodash|es-toolkit|radash|remeda|rambda)(?:[-./]|$)/.test(specOf(f) ?? '') && args[0] && args[1]?.k === 'arr' && !args[1].open && args[1].items.every(isStr)) return obj(args[1].items.map((k) => [k.v, ev.member(args[0], k, node, true)]));
    for (const m of this.models) { const v = m.call?.(f, args, ev, node, self); if (v) return v; }
    if (f.k !== 'x') return null;
    if (!ev.trace) this.given.push({ args, file: ev.file, serves: f.name === 'serve' && /^(?:Bun|Deno)$/.test(f.recv?.name ?? '') });
    if (/^(?:serve|createServer|createAdaptorServer)$/.test(f.name ?? '') && !ev.trace) for (const a of args) { const o = settled(a); if (o.k === 'fn') this.host(o, f.name === 'createServer'); else if (o.k === 'obj') this.host(o.props.get('fetch')); }
    if (f.recv?.glob && f.recv.name === 'Response') {
      if (f.name === 'json') return this.response('json', args[0], { status: this.statusOf(ev, args[1]), headers: args[1] ? ev.member(args[1], 'headers', node, true) : undefined, node, ev });
      if (f.name === 'redirect') return this.response('redirect', null, { status: args[1] ?? con(302), to: args[0], node, ev });
      if (f.name === 'error') return this.response('raw', null, { status: con(500), node, ev });
    }
    const read = this.parsed(f, args, ev, node);
    if (read) return read;
    this.handed(f, args, ev, node);
    // jwt.verify(token, secret, (err, claims) => ...) calls back before it
    // returns, where the key is given and not looked up.
    const told = settled(args.at(-1) ?? UNDEF);
    if (ev.trace && verifies(f) && specOf(f) === 'jsonwebtoken' && args.length > 2 && told.k === 'fn' && settled(args[1]).k !== 'fn') {
      const v = ev.unknownCall(f, args.slice(0, -1), node);
      v.verified = true;
      touched(v);
      v.always = true;
      const proof = authFact('verified', { by: v, node });
      ev.ways([{ run: () => { ev.call(told, [x({ name: 'error', err: true, always: true, told: true }), UNDEF], node); return null; } }, { run: () => { hold(ev, proof); ev.call(told, [con(null), v], node); return null; } }], 'a callback');
      return UNDEF;
    }
    if (verifies(f)) {
      const v = ev.unknownCall(f, args, node);
      v.verified = true;
      touched(v);
      v.always = true;
      const proof = authFact('verified', { by: v, node });
      // These throw at once: there is nothing to wait for.
      if (/^(?:jsonwebtoken|stripe|svix|standardwebhooks)$/.test(specOf(f) ?? '') && !/Async$/.test(f.name) && !args.some((a) => settled(a).k === 'fn')) { hold(ev, proof); return v; }
      return { k: 'p', v, facts: union(ev.facts, [proof]) };
    }
    return null;
  }

  answers(s, depth = 0) {
    if (!s || depth > 8) return;
    if (s.type === 'object') for (const [k, v] of s.fields) { this.sent.add(`${v.file}:${v.line}:${k}`); this.answers(schemaOf(v), depth + 1); }
    if (s.type === 'array' || s.type === 'record') this.answers(schemaOf(s.of), depth + 1);
    if (s.type === 'union' || s.type === 'all') for (const v of s.read ?? s.of.map((q) => schemaOf(q))) this.answers(v, depth + 1);
  }

  // The fields of every schema a request is held to: 'file:line:field', with
  // whether a test of the project's own is part of it.
  seen(s, depth = 0) {
    if (!s || this.schemas.has(s)) return;
    if (depth > 8) { this.blurred = true; return; }
    this.schemas.add(s);
    if (s.type === 'object') for (const [k, v] of s.fields) { const at = `${v.file}:${v.line}:${k}`; this.read.set(at, [...this.read.get(at) ?? [], schemaOf(v)]); }
    if (!s.type) this.blurred = true;
    if (s.type === 'object') for (const [k, v] of s.fields) { const f = schemaOf(v); this.fields.set(`${v.file}:${v.line}:${k}`, !!f.tests || typeof f.min === 'number' && (typeof f.max === 'number' || !!f.max?.v) || !!this.fields.get(`${v.file}:${v.line}:${k}`)); this.seen(f, depth + 1); }
    if (s.type === 'array' || s.type === 'record') this.seen(schemaOf(s.of), depth + 1);
    if (s.type === 'union' || s.type === 'all') for (const v of s.read ?? s.of.map((q) => schemaOf(q))) this.seen(v, depth + 1);
  }

  // A schema's transform, run on what it is given.
  changed(ev, s, v, node) {
    if (s.changed?.k !== 'fn') return v;
    try { const r = settled(ev.call(s.changed, [v, x({ name: 'ctx' })], node)); return r.k === 'c' ? v : r; } catch (e) { if (!(e instanceof Thrown)) throw e; return v; }
  }

  // What holds of a value a schema let through: its own tests, and a field
  // that had to equal something not written in the code.
  passed(ev, s, v, node, depth = 0) {
    if (!depth) this.seen(s);
    if (!s?.type || depth > 6) return [];
    const out = [];
    const { facts } = ev;
    for (const f of s.tests ?? []) { try { out.push(...ev.holds(settled(ev.awaited(ev.call(f, [v, x({ name: 'ctx' })], node)))).T ?? []); } catch (e) { if (!(e instanceof Thrown)) throw e; } }
    // superRefine((value, ctx) => ...): it holds where no issue was added.
    for (const f of s.told ?? []) {
      const stop = nat('addIssue', () => { throw new Thrown(x({ name: 'issue', err: true })); });
      try { ev.awaited(ev.call(f, [v, obj([['addIssue', stop], ['issues', obj([['push', stop]])]])], node)); out.push(...ev.facts); } catch (e) { if (!(e instanceof Thrown)) throw e; }
      ev.facts = facts;
    }
    if (s.starts) out.push(fact({ v: x({ name: 'startsWith', recv: v, args: [s.starts], pure: true }), t: true }));
    if (s.hostname) out.push(fact({ v: x({ name: 'test', args: [ev.member(x({ name: 'URL', url: true, args: [v], call: true, made: true, always: true }), 'hostname', node)], re: s.hostname, pure: true }), t: true }));
    ev.facts = facts;
    if (s.type === 'choice' && s.values?.length === 1 && s.values[0]?.k === 'x') out.push(fact({ eq: [v, s.values[0]], t: true }));
    if (s.type === 'object' && v.k === 'x' && v.src) for (const [k, w] of s.fields) { const f = schemaOf(w); if (f.tests || f.told || f.starts || f.hostname || f.type === 'object' || f.type === 'choice') out.push(...this.passed(ev, f, ev.member(v, k, node), node, depth + 1)); }
    return out;
  }

  // Schema.parse(value) and its kin: the value as the schema lets it through.
  parsed(f, args, ev, node) {
    const spec = specOf(f);
    // const valid = ajv.compile(schema); valid(body)
    const ajv = /^ajv(?:$|\/)/.test(spec ?? '') && (f.call && f.name === 'compile' ? 'made' : f.name === 'validate' && 'given');
    const struct = spec === 'superstruct';
    if (!ajv && (!spec || !isSchemaLib(spec) || !PARSES.test(f.name ?? '') || /^(?:create|mask)$/.test(f.name) && !struct)) return null;
    const free = !(f.recv?.k === 'x' && f.recv.call);
    const [schema, given] = ajv === 'made' ? [f.args?.[0], args[0]] : ajv ? args : free ? (struct ? [args[1], args[0]] : args) : [f.recv, args[0]];
    if (!schema || !given) return null;
    const how = settled(args.at(-1) ?? UNDEF);
    const says = (k) => how.k === 'obj' && how !== settled(given) && isTrue(how.props.get(k) ?? UNDEF);
    const read = ajv ? jsonSchema(settled(schema)) : schemaOf(schema);
    // What an option of the call itself does with the fields nobody named.
    const cleans = f.name === 'Parse' && /typebox/.test(spec ?? '') && read.extra === 'loose';
    const s = read.type !== 'object' ? read : cleans ? { ...read, extra: 'strip' } : says('allowUnknown') ? { ...read, extra: 'loose' } : says('stripUnknown') || f.name === 'mask' && read.extra !== 'loose' ? { ...read, extra: 'strip' } : read;
    const one = (v) => (v.k === 'x' && v.src ? x({ name: v.name, conv: true, always: true, deps: [v], src: { ...v.src, valid: true, text: undefined, ...(s.type ? {} : { unsure: true }) }, schema: s, ...ev.at(node) }) : v);
    // Booking.parse({ nights: Number(form.get('nights')) }): put together from
    // the request, and each part held to its field.
    const shaped = (v, s, depth = 0) => {
      const held = (w) => x({ ...w, id: undefined, memo: undefined, props: undefined, conv: true, always: true, deps: [w], src: { ...w.src, valid: true, text: undefined }, schema: s });
      if (depth > 6 || !s?.type) return v;
      if (v.k === 'any') return any(v.alts.map((a) => ({ v: shaped(a.v, s, depth), facts: a.facts })));
      if (v.k === 'x') return v.src ? held(v) : v.conv && v.deps?.length === 1 && v.deps[0].src ? x({ ...v, id: undefined, memo: undefined, deps: [held(v.deps[0])] }) : v;
      if (v.k !== 'obj' || s.type !== 'object') return v;
      const props = new Map();
      const loose = { k: 'obj', props: new Map(), spread: v.spread };
      for (const k of s.fields.keys()) {
        const w = v.props.get(k) ?? (v.spread.length ? ev.member(loose, con(k), node, true) : null);
        if (w) props.set(k, shaped(settled(w), fieldOf(s, k), depth + 1));
      }
      if (!s.open && s.extra !== 'loose') return obj([...props]);
      return obj([...v.props, ...props], { spread: v.spread });
    };
    const g = settled(given);
    if (g.k === 'x' && !g.src) return null;
    const fine = g.k === 'any' ? any(g.alts.map((a) => ({ v: one(a.v), facts: a.facts }))) : g.k === 'obj' && !ajv && !/^(?:is|Check)$/.test(f.name) && sentIn(g) ? shaped(g, s) : one(g);
    // One that reads the environment, or a file, checks no request.
    const held = this.passed(ev, s, fine, node, sentIn(g) ? 0 : 1);
    // A schema that refuses what it does not name says it of the value it was
    // given too, not only of what it hands back.
    if (s.type === 'object' && ['strict', 'closed'].includes(s.extra) && !s.open) held.push(...alts(g).filter((a) => a.v.src).map((a) => fact({ is: 'kept', how: `kept:${idOf(a.v)}`, of: a.v, schema: s })));
    // if (!validate(body)) return 400: the body itself is what fits.
    if (ajv || /^(?:is|Check)$/.test(f.name)) held.push(...alts(g).filter((a) => a.v.src && s.type).map((a) => fact({ is: 'fits', how: `fits:${idOf(a.v)}:${s.file ?? ''}:${s.line ?? ''}`, of: a.v, schema: s })));
    const v = this.changed(ev, s, fine, node);
    const call = ev.unknownCall(f, args, node);
    // yup's cast() turns '5' into 5 and runs no test.
    if (f.name === 'cast' && /^yup/.test(spec)) return g;
    if (!ajv && !/^safe|^(?:validate|Check|is)$/.test(f.name) || /^yup/.test(spec)) { hold(ev, ...held); return /Async$|^validate/.test(f.name) ? promise(v) : v; }
    const good = x({ name: 'success', recv: call });
    // Joi and valibot hand the value back whether or not it passed: where
    // nothing looked, it is still what the caller sent.
    const always = !/^(?:zod|@zod)/.test(spec);
    const ok = held.length || always ? x({ ...good, id: undefined, memo: undefined, when: { T: [fact({ v: good, t: true }), ...held], F: [fact({ v: good, t: false })] } }) : good;
    if (ajv || /^(?:Check|is)$/.test(f.name)) return ok;
    const bad = x({ name: 'error', recv: call });
    const error = held.length || always ? x({ ...bad, id: undefined, memo: undefined, when: { T: [fact({ v: bad, t: true }), fact({ v: good, t: false })], F: [fact({ v: bad, t: false }), fact({ v: good, t: true }), ...held] } }) : bad;
    const handed = always ? any([true, false].map((t) => ({ v: t ? v : g, facts: union(ev.facts, [fact({ v: good, t, handed: true })]) }))) : v;
    const r = obj([['success', ok], ['data', v], ['output', handed], ...(always ? [['value', handed]] : []), ['typed', ok], ['error', error], ['issues', error]]);
    return /Async$/.test(f.name) ? promise(r) : r;
  }

  unwaited(p, ev) { for (const m of this.models) m.unwaited?.(p, ev); }
  waited(app, ev) { for (const m of this.models) m.waited?.(app, ev); }
  arrived(tokens, ev) { for (const m of this.models) m.arrived?.(tokens, ev); }
  throwsEmpty(v) { return throwsEmpty(v); }
  readOut(v) { return readOut(v); }
  finds(v, nothing) { return finds(v, nothing); }
  exports(v, mod, ev) { if (v.k === 'obj') this.host(v.props.get('fetch')); for (const m of this.models) m.exports?.(v, mod, ev); }
  // A limiter of a package's own that the project makes, to be asked by hand.
  built(v, node, ev) { if (/^(?:Ratelimit|RateLimiter\w*)$/.test(v.name ?? '') && /ratelimit|rate-limit/i.test(v.ext?.spec ?? '') && node) this.limiters.push({ name: v.name, made: v, ...ev.at(node) }); }
  host(f, node = false, more = {}) { const fn = f && settled(f); if ((['fn', 'cls'].includes(fn?.k) || fn?.appFetch && (more.method || more.path)) && !this.hosts.some((h) => h.fn === fn && (h.method ?? null) === (more.method ?? null) && (h.path ?? null) === (more.path ?? null))) this.hosts.push({ fn, node, ran: new Map(), ...more }); }

  // hono/validator and the packages built on it, and Fastify's schemas.
  validated(req, where, schema, more) { return this.input(req, where, [], { valid: true, schema, always: true, ...more }); }
}

