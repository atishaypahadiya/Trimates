// Fastify, 4 and 5, for lib/app/evaluate.js: an app as Fastify keeps it, a
// tree of instances. register() makes a child that inherits what its parent
// has; a plugin wrapped in fastify-plugin adds to the instance it is given.
//
// Plugins load in avvio's order, not where they are written: each waits
// until the one that registers it is done, or awaits the instance. addHook()
// passes a hook down to instances that exist already, so a hook covers its
// scope whenever it is added; onRoute hooks and decorators are there only
// for what comes after them.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { projectOf } from '../refs.js';
import { any, con, UNDEF, x, nat, obj, promise, fact, quick, settled, alts, NONE, isStr, isTrue, shape, union, born, within } from './values.js';
import { covers, plain } from './paths.js';
import { baseOf, sameWay, textOf } from './bases.js';
import { jsonSchema, schemaOf } from './schema.js';
import { heedOwner, hold, maybeFact, specOf } from './known.js';
import { Thrown } from './evaluate.js';
import { pathOf, Refused } from './hono.js';
import { APP_MEMBERS, pluginOf, REPLY_MEMBERS, REQUEST_MEMBERS } from './fastify-plugins.js';

const METHODS = ['get', 'head', 'post', 'put', 'delete', 'options', 'patch', 'trace', 'search', 'propfind', 'copy', 'move', 'lock', 'unlock', 'all'];
const BEFORE = ['onRequest', 'preParsing', 'preValidation'];
const AFTER = ['onSend', 'onResponse'];
// Packages whose plugin is a set of routes.
const SERVES = /^(?:mercurius|fastify-gql|graphql-yoga|fastify-decorators|@ts-rest\/|@trpc\/|@orpc\/|@connectrpc\/|@as-integrations\/|@apollo\/|fastify-openapi-glue|@payloadcms\/|better-sse)/;
const LIFECYCLE = new Set([...BEFORE, 'preHandler', 'preSerialization', ...AFTER, 'onError', 'onTimeout', 'onRequestAbort']);
const PARTS = [['body', 'body'], ['querystring', 'query'], ['query', 'query'], ['params', 'param'], ['headers', 'header']];
const none = (v) => !v || v.k === 'c' && (v.v === undefined || v.v === null);
const given = (v) => (none(v) ? [] : v.k === 'arr' ? v.items : [v]);
const STATUS = 'status';
const SENT = 'sent';
const EARLY = 'early';
const FORMS = ['application/x-www-form-urlencoded', 'application/x-www-form-urlencoded; charset="utf-8"', 'multipart/form-data', 'multipart/form-data; boundary="x"', 'text/plain', 'text/plain; charset="utf-8"'];
// /json/ takes text/plain; x="json", which another site's page may send.
const takesForms = (v) => !(v.v.startsWith('^') && !/\|/.test(v.v.replace(/\((?:[^()\\]|\\.)*\)/g, '')) && quick(v.v, 40) && !FORMS.some((f) => new RegExp(v.v, v.flags ?? '').test(f)));

// find-my-way's patterns as lib/app/paths.js has them: /:id(\\d+) is
// /:id{\\d+}, and :: is a colon.
export function patternOf(path) {
  if (path === null) return null;
  return path.replace(/::/g, '\0').replace(/(:\w+)\(((?:[^()\\]|\\.|\([^()]*\))*)\)(?=\/|$)/g, (_, p, re) => `${p}{${re.replace(/^\^|\$$/g, '')}}`).replace(/\0/g, ':');
}
const paramsOf = (path) => [...(path ?? '').matchAll(/:(\w+)/g)].map((m) => m[1]);

// Fastify's own joining: no slash is added between a prefix and a route.
const under = (prefix, path) => (prefix === null || path === null ? null : prefix.endsWith('/') && path[0] === '/' ? prefix + path.slice(1) : prefix + path);
function nested(prefix, more) {
  if (!more) return prefix;
  const part = prefix.endsWith('/') && more[0] === '/' ? more.slice(1) : more[0] !== '/' && !prefix.endsWith('/') ? `/${more}` : more;
  return prefix + part;
}

// "start": "fastify start -l info dist/app.js", where src/app.ts is what
// dist/app.js is built from.
function startedBy(root, file) {
  const dir = projectOf(root, file) ?? '.';
  let scripts;
  try { ({ scripts } = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'))); } catch { return false; }
  const stem = (f) => posix.normalize(f).replace(/\.[cm]?[jt]s$/, '').replace(/^(?:src|dist|build|out|lib)\//, '');
  const own = stem(dir === '.' ? file : file.slice(dir.length + 1));
  return Object.values(scripts ?? {}).some((s) => [...String(s).matchAll(/\bfastify\s+start\b([^&|;]*)/g)].some(([, args]) => args.split(/\s+/).some((a) => /\.[cm]?[jt]s$/.test(a) && stem(a) === own)));
}

export class FastifyModel {
  constructor(web) {
    this.web = web;
    this.cores = [];
    this.claimed = new Set();
    this.memo = new Map();
  }

  make(ev, options, node, kind, version) {
    const core = {
      fw: 'fastify', id: this.cores.length, way: ev.way(), inside: null, routes: [], kind, ...ev.at(node), version, onError: null, notFound: null, mounted: false, served: false,
      calls: [], conds: [...ev.conds], options: options ?? UNDEF, hosts: [], loading: [], limiters: [],
    };
    core.root = this.instance(core, null, '');
    core.loading.push({ queue: [], inst: core.root });
    this.cores.push(core);
    return this.appOf(core.root);
  }

  instance(core, parent, prefix) {
    const made = { core, parent, prefix, hooks: [], onRoute: [...parent?.onRoute ?? []], held: new Map(), onRequest: new Map(), onReply: new Map(), schemas: new Map(), onError: null, notFound: null, forms: false, compiler: null };
    (core.insts ??= []).push(made);
    return made;
  }
  appOf(inst) { return inst.app ??= { k: 'app', fw: 'fastify', core: inst.core, inst }; }
  claim(ev, node) { if (!ev.trace) this.claimed.add(node); else this.web.midway.add(node); }
  versionOf(ev) { return this.web.modules.version(ev.file ?? '', 'fastify'); }

  // The scopes an instance is inside of, the outermost first.
  scopes(inst) { const out = []; for (let i = inst; i; i = i.parent) out.unshift(i); return out; }
  nearest(inst, key) { for (let i = inst; i; i = i.parent) if (i[key]) return i[key]; return null; }
  lookup(inst, table, name) { for (let i = inst; i; i = i.parent) if (i[table].has(name)) return i[table].get(name); return null; }

  external(spec, path) {
    if (spec === 'fastify') {
      if (!path.length || path.length === 1 && ['default', 'fastify', 'Fastify'].includes(path[0])) return this.keep('fastify', () => nat('fastify', (e, [o], node) => this.make(e, o, node, 'Fastify', this.versionOf(e)), { props: new Map(), maker: true }));
      return null;
    }
    if (spec === 'fastify-plugin' && path.length < 2) return this.keep('fp', () => nat('fp', (e, [f, o], n) => (o && isTrue(settled(o.k === 'c' ? UNDEF : e.member(settled(o), 'encapsulate', n, true))) ? f ?? UNDEF : Object.assign(this.open(f ?? UNDEF), this.metaOf(e, o)))));
    const plugin = pluginOf(spec, path, this);
    return plugin ? this.keep(`${spec}:${path.join('.')}`, () => plugin) : null;
  }
  keep(key, make) { if (!this.memo.has(key)) this.memo.set(key, make()); return this.memo.get(key); }
  // authenticate(request, reply); done(): it answers once the handler ran.
  unwaited(p, ev) {
    const sent = this.now && ev.trace && ev.trail.slice(p.from).find((t) => t.map === this.now.out && t.key === SENT);
    if (!sent) return;
    if (sent.had) ev.put(sent.map, SENT, sent.old); else ev.cut(sent.map, SENT);
  }
  metaOf(ev, o) {
    const of = (k) => { const v = o && settled(o).k === 'obj' ? settled(settled(o).props.get(k) ?? UNDEF) : UNDEF; return v; };
    const needs = of('dependencies');
    return o ? { called: isStr(of('name')) ? of('name').v : null, needs: needs.k === 'arr' ? needs.items.map(settled).filter(isStr).map((v) => v.v) : [] } : {};
  }
  open(f) { const v = settled(f); return v.k === 'c' ? v : { ...v, id: undefined, memo: undefined, opens: true }; }

  enqueue(ev, core, item) {
    const at = core.loading.at(-1);
    ev.field(at, 'queue', [...at.queue, { ...item, conds: [...ev.conds], stack: [...ev.stack], done: false }]);
  }

  // Loads what is waiting, in order, and what that registers in its turn.
  drain(ev, core) {
    const at = core.loading.at(-1);
    for (let n = 0; at.queue.length; n++) {
      const [item, ...rest] = at.queue;
      ev.field(at, 'queue', rest);
      if (item.done) continue;
      item.done = true;
      if (n > 5000) { ev.lost('too many plugins are registered to follow', item.node, { mount: true }); return; }
      const was = [ev.conds, ev.stack];
      ev.conds = [...item.conds];
      ev.stack = [...item.stack];
      try { item.run(); } catch (e) { if (!(e instanceof Thrown)) throw e; } finally { [ev.conds, ev.stack] = was; }
    }
  }
  // await app.register(...), await app.after(), await app: a thenable that
  // loads what was registered so far.
  waited(app, ev) { if (app.fw === 'fastify' && !ev.trace) this.drain(ev, app.core); }

  // Plugins that no code in the project registers. The one that
  // `fastify start app.js` names is the app itself; what another adds is
  // somewhere below a prefix and hooks that nobody can see.
  starts(ev, own, outside, how) {
    const main = ({ file }) => {
      const mod = ev.files.get(file);
      const f = mod?.program && settled(ev.exported(mod, 'default') ?? mod.cjs?.props.get('exports') ?? UNDEF);
      const first = f?.k === 'fn' && f.mod.file === file && f.node.params[0];
      return first?.type === 'Identifier' && new RegExp(`\\b${first.name.replace(/\$/g, '\\$')}\\s*\\.\\s*(?:register|get|post|put|patch|delete|all|route|addHook|decorate\\w*)\\s*[(<]`).test(mod.text) ? { mod, f, file } : null;
    };
    const run = ({ mod, f, file }, kind, foreign) => outside(mod, f.node, file, () => {
      const app = this.make(ev, UNDEF, f.node, kind, this.versionOf(ev));
      Object.assign(app.core, foreign ? { foreign } : { served: true });
      this.register(ev, app, [f], f.node);
      this.drain(ev, app.core);
    });
    const all = own.map(main).filter(Boolean);
    if (how === 'cli') for (const p of all) if (!ev.ran.has(p.f.node) && startedBy(ev.root, p.file)) run(p, 'cli');
    if (how === 'given') for (const p of all) if (!ev.ran.has(p.f.node)) run(p, 'given', `the plugin in ${p.file} adds it, and nothing in the project was found to register that plugin`);
  }

  // What only starting the server would load.
  finish(ev, outside) {
    for (let i = 0; i < this.cores.length; i++) {
      const core = this.cores[i];
      const [item] = core.loading[0].queue;
      if (item) outside(item.stack[0]?.mod, item.node, core.file, () => { core.loading.length = 1; this.drain(ev, core); });
      for (const h of core.onReady ?? []) outside(h.mod, h.node, h.file, () => ev.awaited(ev.call(h.fn, [nat('done', () => UNDEF)], h.node, h.app)));
    }
    for (const c of this.cores) {
      c.onError = c.root.onError;
      c.notFound = c.root.notFound;
      for (const r of c.routes) r.errors = settled(this.option(ev, r.opts, 'errorHandler')).k === 'fn' ? settled(this.option(ev, r.opts, 'errorHandler')) : this.nearest(r.inst, 'onError');
    }
  }

  register(ev, app, [plugin, options], node) {
    this.claim(ev, node);
    const { core, inst } = app;
    this.enqueue(ev, core, { node, run: () => this.load(ev, core, inst, plugin ?? UNDEF, options ?? UNDEF, node) });
    return app;
  }

  load(ev, core, parent, given, options, node) {
    for (const { v: p } of alts(ev.awaited(given))) {
      let f = settled(p);
      // await import('./routes.js'), or a module with a default.
      if (f.k === 'obj' && f.props.has('default') || f.k === 'x' && f.mod && f.name === '*') f = settled(ev.member(f, 'default', node, true));
      f = settled(ev.awaited(f));
      if (f.k === 'c') continue;
      const app = this.appOf(parent);
      const opts = settled(ev.awaited(options.k === 'fn' ? ev.call(options, [app], node) : options));
      const said = opts.k === 'c' ? UNDEF : ev.member(opts, 'prefix', node, true);
      const base = none(said) ? '' : baseOf(said).path;
      const inst = f.opens ? parent : this.instance(core, parent, base === null || parent.prefix === null ? null : nested(parent.prefix, base));
      if (f.plugin) { f.plugin({ ev, model: this, web: this.web, core, inst: f.opens === false ? inst : parent, options: opts, node }); continue; }
      if (f.k !== 'fn' && f.k !== 'nat') { this.unknown(ev, core, parent, f, node); continue; }
      core.loading.push({ queue: [], inst });
      try {
        ev.awaited(ev.call(f, [this.appOf(inst), opts.k === 'c' ? obj([]) : opts, nat('done', () => UNDEF)], node));
        this.drain(ev, core);
      } finally { core.loading.pop(); }
    }
  }

  // A plugin that is not in the project may refuse a request, or add routes.
  unknown(ev, core, inst, f, node) {
    const spec = specOf(f);
    const what = spec ? `${f.name && f.name !== spec ? `${f.name} of ` : ''}${spec}` : f.name ?? 'a plugin';
    if (SERVES.test(spec ?? '')) ev.lost(`${what} answers requests of its own, which are not read`, node, { mount: true, app: core, path: plain(inst.prefix) || null });
    if (!spec) { ev.lost(`the plugin registered here could not be followed${f.why ? `: ${f.why}` : ''}`, node, { mount: true, app: core, path: plain(inst.prefix) || null }); }
    this.hook(ev, inst, 'onRequest', nat(what, (e, args, n) => { hold(e, maybeFact(`${what}, registered at line ${node?.loc?.start.line}, is not known`, { spec, name: f.name })); return e.call(args.at(-1), [], n); }, { mw: what }), node);
  }

  hook(ev, inst, name, fn, node) { ev.field(inst, 'hooks', [...inst.hooks, { name, fn, node, ...ev.at(node), conds: [...ev.conds], nth: this.added = (this.added ?? 0) + 1 }]); }

  addHook(ev, app, [name, fn], node) {
    this.claim(ev, node);
    const { inst, core } = app;
    if (!isStr(name)) return void ev.lost('a hook is added by a name known only at run time', node, { app: core });
    if (name.v === 'onRoute') { if (fn) ev.field(inst, 'onRoute', [...inst.onRoute, fn]); return; }
    // Run once the plugins are there and before a request is: what it makes is there for each.
    if (/^on(?:Ready|Listen)$/.test(name.v) && fn && !ev.trace) { (core.onReady ??= []).push({ fn, app, node, mod: ev.stack.at(-1)?.mod, file: ev.file }); return; }
    if (!LIFECYCLE.has(name.v) || !fn) return;
    this.hook(ev, inst, name.v, fn, node);
    // It waits its turn behind the plugins registered before it, whose own
    // hooks are there first.
    const h = inst.hooks.at(-1);
    if (!ev.trace && core.loading.at(-1).queue.some((q) => !q.done)) this.enqueue(ev, core, { node, run: () => { h.nth = this.added = (this.added ?? 0) + 1; } });
  }

  option(ev, opts, name) { return !opts || opts.k === 'c' ? UNDEF : ev.member(opts, name, null, true); }

  route(ev, app, options, node, methods = null, url = null, handler = null) {
    this.claim(ev, node);
    const { inst, core } = app;
    const from = options && settled(options);
    const opts = obj(from?.k === 'obj' ? [...from.props] : []);
    if (from?.k === 'obj') opts.spread.push(...from.spread);
    else if (from && from.k !== 'c') opts.spread.push(from);
    if (handler) opts.props.set('handler', handler);
    if (methods) opts.props.set('method', con(methods));
    if (url) opts.props.set('url', url);
    const at = this.option(ev, opts, 'url');
    const where = none(at) ? this.option(ev, opts, 'path') : at;
    const read = none(where) ? { path: '' } : textOf(where);
    const full = under(inst.prefix, read.path);
    const path = full === null ? null : full === '/' ? full : read.path === '/' && inst.prefix ? inst.prefix : full || '/';
    const said = settled(this.option(ev, opts, 'method'));
    const list = said.k === 'arr' && !said.open ? said.items : [said];
    const entry = {
      path: patternOf(path), handler: UNDEF, node, kind: 'route', ...ev.at(node?.callee?.property ?? node), conds: [...ev.conds], late: [], reg: node, base: inst.prefix ?? '/',
      shown: path === null ? `${plain(inst.prefix) ?? ''}${read.shown ?? shape(where) ?? ''}` : null, inst, opts, limits: [], method: null,
    };
    for (const f of inst.onRoute) {
      if (f.entry) { f.entry(entry, ev, node); continue; }
      const was = entry.opts;
      if (path !== null) { opts.props.set('url', con(path)); opts.props.set('path', con(path)); opts.props.set('routePath', where); opts.props.set('prefix', con(inst.prefix)); }
      try { ev.awaited(ev.call(f, [was], node, app)); } catch (e) { if (!(e instanceof Thrown)) throw e; }
    }
    entry.handler = settled(this.option(ev, opts, 'handler'));
    for (const m of list) for (const { v } of alts(settled(m))) ev.field(core, 'routes', [...core.routes, { ...entry, method: isStr(v) ? (v.v === 'all' ? 'ALL' : v.v.toUpperCase()) : '?' }]);
  }

  shorthand(ev, app, method, args, node) {
    const [url, ...rest] = args;
    const last = rest.at(-1);
    const options = rest.length > 1 ? rest[0] : last && ['fn', 'nat'].includes(settled(last).k) ? null : last;
    const handler = rest.length > 1 || !options ? last : null;
    this.route(ev, app, options, node, method, url ?? UNDEF, handler);
  }

  // The hooks of one name a route has: its scopes' first, then its own.
  hooksOf(ev, route, name) {
    const out = [];
    for (const s of this.scopes(route.inst)) for (const h of s.hooks) if (h.name === name) { h.gate ??= { kind: 'use', path: !s.parent ? '*' : s.prefix ? `${s.prefix}/*` : null, shown: 'one plugin', node: h.node, file: h.file, line: h.line }; out.push(h); }
    // One added to a scope runs after what the scopes inside it had by then.
    out.sort((a, b) => a.nth - b.nth);
    const own = settled(this.option(ev, route.opts, name));
    if (!this.early(route.core ?? route.inst.core, own)) for (const f of given(own)) out.push({ name, fn: f, node: route.node, file: route.file, line: route.line, conds: route.conds, mine: true });
    for (const l of route.limits) if (l.hook === name) out.push({ name, fn: l.fn, node: route.node, file: route.file, line: route.line, conds: route.conds });
    return out;
  }

  // { onRequest: app.authenticate }, read before the plugin that adds it has
  // loaded, or where it was not added: undefined, which Fastify takes for no
  // hook at all. In a list, or given to addHook, it stops the app from starting.
  early(core, v) { return v.k === 'x' && !!v.decorator && core.insts.some((i) => i.held.has(v.decorator)); }

  // A decorator read before it was found: by the time a request comes, every
  // plugin has loaded.
  resolve(ev, core, f) {
    const v = settled(f);
    if (v.k !== 'x' || !v.decorator) return v;
    const all = [];
    const visit = (i) => { if (i.held.has(v.decorator)) all.push(i.held.get(v.decorator)); };
    for (const r of core.routes) for (const s of this.scopes(r.inst)) if (!all.length) visit(s);
    visit(core.root);
    return all.length ? settled(all[0]) : v;
  }

  context(req, route, core) {
    const c = born({ k: 'fctx', fw: 'fastify', req, cred: req, route, core, inst: route?.inst ?? core.root, vars: born(new Map()), out: born(new Map()), valid: born(new Map()), memo: new Map() });
    // decorateRequest('user', null): null, until a hook puts something there.
    for (const s of this.scopes(c.inst)) for (const [k, v] of s.onRequest) if (v.k === 'c') c.vars.set(k, v);
    c.request = { k: 'freq', c, cred: req };
    c.reply = { k: 'freply', c };
    return c;
  }

  body(c) {
    if (c.valid.has('body')) return c.valid.get('body');
    if (/^(?:GET|HEAD)$/.test(c.route?.method ?? '')) return UNDEF;
    return this.web.input(c.req, 'body', [], { parsed: true, always: null, ...(this.forms(c) ? {} : { json: true }), ...(this.scopes(c.inst).some((i) => i.attached) ? { parts: true } : {}) });
  }
  said(c) { const v = c.out.get(STATUS); return none(v) ? null : v; }
  // Whether something reads a body a page of another site can send.
  forms(c) { return this.scopes(c.inst).some((i) => i.forms); }

  answer(ev, c, v, node, how = {}) {
    const { web } = this;
    for (const a of alts(settled(v))) {
      const r = a.v;
      if (r.k === 'freply' || none(r) && !how.always) continue;
      const at = node && node === c.route?.node ? { file: c.route.file } : {};
      if (r.k === 'resp') { ev.emit('respond', node, { v: r, facts: union(ev.facts, a.facts), ...at }); continue; }
      const err = this.isError(r);
      // reply.send(err), return err: the error handler's to answer, and one
      // that is sent there goes to the next above it.
      const above = err && !c.out.get('type') ? c.failing ? this.nearest(c.failing.parent, 'onError') : how.always && !how.sent ? null : c.route?.errors ?? this.nearest(c.inst, 'onError') : null;
      if (above?.k === 'fn') { ev.trace.handled.add(above); ev.emit('throw', node, { v: { ...r, status: this.statusOf(ev, r, this.said(c)).v }, facts: union(ev.facts, a.facts) }); continue; }
      const said = how.status ?? this.said(c) ?? con(200);
      const code = err ? this.statusOf(ev, r, said) : said;
      const type = c.out.get('type');
      const kind = err ? 'json' : isStr(type) && /html/.test(type.v) ? 'html' : r.k === 'c' && typeof r.v === 'string' || r.k === 'tpl' ? 'text' : 'json';
      const body = this.rewritten(ev, c, err ? obj([['message', ev.member(r, 'message', node, true)]]) : this.shown(ev, c, this.serialized(ev, c, r, node), code), code, node);
      if (err && how.sent) ev.emit('throw', node, { v: r });
      ev.emit('respond', node, { v: web.response(kind, body, { status: code, node, ev }), facts: union(ev.facts, a.facts), ...at });
    }
  }
  // An onSend hook that puts another text in the place of an error's.
  rewritten(ev, c, body, status, node) {
    if (!c.route || c.out.has('rewriting') || ![...within(body)].some((w) => w.err)) return body;
    const { events } = ev.trace;
    const [length, facts, mark] = [events.length, ev.facts, ev.trail.length];
    let v = body;
    try {
      ev.put(c.out, 'rewriting', con(true));
      ev.put(c.out, STATUS, status);
      for (const h of this.hooksOf(ev, c.route, 'onSend')) {
        const f = this.resolve(ev, c.core, h.fn);
        if (f.k !== 'fn') continue;
        const payload = x({ name: 'payload', conv: true, always: true, deps: [v] });
        let told = null;
        const out = ev.awaited(ev.call(f, [c.request, c.reply, payload, nat('done', (e, [, p]) => { told = p ?? null; return UNDEF; })], node, this.appOf(c.inst)));
        const got = settled(told ?? out ?? UNDEF);
        if (alts(got).every((a) => !none(settled(a.v)) && ![...within(a.v)].includes(payload))) v = got;
      }
    } catch (e) { if (!(e instanceof Thrown)) throw e; }
    events.length = length;
    ev.undo(mark);
    ev.facts = facts;
    return v;
  }
  // preSerialization hooks change what is sent, where it is not a text.
  serialized(ev, c, r, node) {
    if (!c.route || r.k === 'c' && typeof r.v === 'string' || r.k === 'tpl' || c.out.get('serializing')) return r;
    let v = r;
    ev.put(c.out, 'serializing', con(true));
    for (const h of this.hooksOf(ev, c.route, 'preSerialization')) {
      const f = this.resolve(ev, c.core, h.fn);
      if (f.k !== 'fn') continue;
      let told = null;
      const out = ev.awaited(ev.call(f, [c.request, c.reply, v, nat('done', (e, [, p]) => { told = p ?? null; return UNDEF; })], node, this.appOf(c.inst)));
      const got = told ?? out;
      if (!none(got)) v = settled(got);
    }
    ev.cut(c.out, 'serializing');
    return v;
  }
  isError(r) { return !!r.error || !!r.err && !r.leak || r.k === 'obj' && !!r.cls && /Error$/.test(r.cls.name ?? '') || r.k === 'x' && r.made && /Error$/.test(r.name ?? ''); }
  statusOf(ev, v, or) {
    if (v.status >= 400) return con(v.status);
    for (const k of ['statusCode', 'status']) { const s = v.k === 'c' ? UNDEF : settled(ev.member(v, k, null, true)); if (s.k === 'c' && s.v >= 400) return s; }
    return or?.k === 'c' && or.v >= 400 ? or : or && or.k !== 'c' ? or : con(500);
  }

  // A response schema leaves out what it does not name.
  shown(ev, c, r, status) {
    const table = settled(this.option(ev, settled(this.option(ev, c.route?.opts, 'schema')), 'response'));
    if (table.k !== 'obj' || r.k !== 'obj' || status.k !== 'c') return r;
    const s = settled(table.props.get(String(status.v)) ?? table.props.get(`${String(status.v)[0]}xx`) ?? table.props.get(`${String(status.v)[0]}XX`) ?? table.props.get('default') ?? UNDEF);
    const open = (q) => q.k === 'obj' && isTrue(q.props.get('additionalProperties') ?? UNDEF);
    const only = (v, given, depth) => {
      const read = given.k === 'c' || depth > 6 ? null : this.schema(ev, c.inst, given);
      if (v.k !== 'obj' || read?.type !== 'object' || read.extra === 'loose' && open(given)) return v;
      const inner = (k) => { const p = given.k === 'obj' && settled(given.props.get('properties') ?? UNDEF); return p?.k === 'obj' ? settled(p.props.get(k) ?? UNDEF) : UNDEF; };
      return { ...v, id: undefined, props: new Map([...v.props].filter(([k]) => read.fields.has(k)).map(([k, w]) => [k, only(settled(w), inner(k), depth + 1)])) };
    };
    return only(r, s, 0);
  }

  // A schema as Fastify compiles it: JSON Schema with Ajv told to take out
  // what additionalProperties: false does not name, or another library's.
  schema(ev, inst, given, how = null) {
    let s = settled(given);
    if (s.k === 'obj' && s.props.has('content')) {
      // One for each kind of body: the caller picks which, among those that are read.
      const kinds = [...settled(s.props.get('content')).props ?? []].filter(([k]) => /json|^\*/.test(k) || this.scopes(inst).some((i) => i.forms));
      const all = kinds.map(([, v]) => this.schema(ev, inst, ev.member(v, 'schema', null, true), how));
      return all.find((a) => a.type !== 'object') ?? all.find((a) => a.extra === 'loose') ?? all[0] ?? schemaOf(s);
    }
    const ajv = how ?? settled(this.option(ev, settled(this.option(ev, settled(this.option(ev, inst.core.options, 'ajv')), 'customOptions')), 'removeAdditional'));
    const cut = (read) => (read.type === 'object' && isStr(ajv) && ajv.v === 'all' ? { ...read, extra: 'strip' } : read);
    if (s.k !== 'obj') return cut(schemaOf(s));
    const full = this.referred(ev, inst, s);
    // { name: { type: 'string' } }: Fastify 4 takes the properties alone.
    const read = full.props.has('type') || full.props.has('properties') || full.props.has('$ref') || full.props.has('anyOf') || full.props.has('oneOf') || full.props.has('allOf') || full.props.has('enum') ? jsonSchema(full) : jsonSchema(obj([['type', con('object')], ['properties', full]]));
    return cut(read);
  }
  // { $ref: 'user#' }: what addSchema() was given under that name.
  referred(ev, inst, s, depth = 0) {
    const v = settled(s);
    if (v.k !== 'obj' || depth > 6) return v;
    const ref = v.props.get('$ref');
    if (isStr(ref)) {
      const [id, at] = ref.v.split('#');
      let hit = this.lookup(inst, 'schemas', id);
      for (const k of (at ?? '').split('/').filter(Boolean)) hit = hit && settled(ev.member(hit, k, null, true));
      return hit?.k === 'obj' ? this.referred(ev, inst, hit, depth + 1) : v;
    }
    const props = new Map([...v.props].map(([k, w]) => [k, ['properties', 'items', 'anyOf', 'oneOf', 'allOf', 'type'].includes(k) || depth ? this.each(ev, inst, w, depth) : w]));
    return { ...v, id: undefined, props };
  }
  each(ev, inst, w, depth) { const v = settled(w); return v.k === 'obj' ? this.referred(ev, inst, v, depth + 1) : v.k === 'arr' ? { ...v, items: v.items.map((i) => this.each(ev, inst, i, depth)) } : w; }

  // Before preHandler: a request that does not fit its schemas is refused.
  validate(ev, c, next) {
    const { route } = c;
    const schema = settled(this.option(ev, route.opts, 'schema'));
    const own = settled(this.option(ev, route.opts, 'validatorCompiler'));
    const compiler = none(own) ? settled(this.nearest(c.inst, 'compiler') ?? UNDEF) : own;
    const how = schema.k !== 'c' && compiler.k === 'fn' ? this.ownAjv(ev, compiler) : null;
    const back = schema.k === 'c' ? UNDEF : settled(this.option(ev, schema, 'response'));
    if (back.k === 'obj') for (const s of back.props.values()) this.web.answers(this.schema(ev, c.inst, s));
    const checks = schema.k === 'c' ? [] : PARTS.flatMap(([k, where]) => { const s = this.option(ev, schema, k); return none(s) ? [] : [{ where, s: this.schema(ev, c.inst, s, how), given: s }]; });
    if (!checks.length) return next();
    if (compiler.k === 'fn' && how === null) return this.compiled(ev, c, compiler, checks, next);
    const attached = isTrue(this.option(ev, route.opts, 'attachValidation'));
    const good = () => {
      for (const { where, s } of checks) {
        // request.body = body.data, in a hook that runs before this.
        const put = where === 'body' && c.vars.get('body');
        const fits = (q) => (q.k === 'any' ? any(q.alts.map((a) => ({ v: fits(a.v), facts: a.facts }))) : q.k === 'x' && q.src ? x({ name: q.name, conv: true, always: true, deps: [q], src: { ...q.src, valid: true, text: undefined }, schema: s, ...ev.at(route.node) }) : q);
        const fine = put ? fits(put) : this.web.validated(c.req, where, s, { header: where === 'body' && !this.forms(c) });
        if (put) ev.cut(c.vars, 'body');
        const v = this.web.changed(ev, s, fine, route.node);
        ev.put(c.valid, where, v);
        hold(ev, ...this.web.passed(ev, s, fine, route.node));
      }
      next();
      return null;
    };
    if (attached) { ev.ways([{ run: () => { ev.put(c.vars, 'validationError', x({ name: 'validationError', issues: true, always: true })); next(); return null; } }, { run: () => { ev.put(c.vars, 'validationError', UNDEF); return good(); } }]); return null; }
    ev.ways([{ run: () => { ev.emit('respond', route.node, { v: this.web.response('json', x({ name: 'issues', issues: true }), { status: con(400), node: route.node, ev }) }); return { done: 'return' }; } }, { run: good }]);
    return null;
  }

  // setValidatorCompiler(({ schema }) => ajv.compile(schema)): what that Ajv
  // was told to do with the fields nobody named, or null.
  ownAjv(ev, compiler) {
    const probe = x({ name: 'schema' });
    let made;
    try { made = settled(ev.awaited(ev.call(compiler, [obj([['schema', probe]])], compiler.node))); } catch (e) { if (!(e instanceof Thrown)) throw e; return null; }
    if (made.k !== 'x' || made.name !== 'compile' || made.args?.[0] !== probe) return null;
    const removes = settled(this.option(ev, settled(made.recv?.args?.[0] ?? UNDEF), 'removeAdditional'));
    return none(removes) ? con(false) : removes;
  }
  // The project's own validator: what it gives back as value is the body from
  // then on, and with no value the body is left as it was sent.
  compiled(ev, c, compiler, checks, next) {
    const raw = { body: () => this.body(c), query: () => this.web.input(c.req, 'query'), param: () => this.params(c), header: () => REQUEST_MEMBERS.headers({ web: this.web, c }) };
    const refuse = () => { ev.emit('respond', c.route.node, { v: this.web.response('json', x({ name: 'issues', issues: true }), { status: con(400), node: c.route.node, ev }) }); return { done: 'return' }; };
    const step = (i) => {
      if (i === checks.length) { next(); return null; }
      const { where, given: schema } = checks[i];
      const f = settled(ev.awaited(ev.call(compiler, [obj([['schema', schema], ['httpPart', con({ query: 'querystring', param: 'params', header: 'headers' }[where] ?? where)], ['method', con(c.route.method)], ['url', con(c.route.path)]])], c.route.node)));
      const r = ev.awaited(ev.call(f, [raw[where]()], c.route.node));
      const ways = [];
      for (const a of alts(settled(r))) {
        const v = settled(ev.awaited(a.v));
        if (v.k === 'c') { ways.push({ facts: a.facts, run: v.v === false ? refuse : () => step(i + 1) }); continue; }
        // (data) => schema.parse(data): what is neither an error nor under value is
        // not taken, and the body stays as it was sent.
        if (v.k === 'x' && v.src && !v.recv) { ways.push({ facts: a.facts, run: () => step(i + 1) }); continue; }
        const error = ev.member(v, 'error', c.route.node, true);
        const t = none(error) ? { T: null, F: NONE } : ev.holds(settled(error));
        if (t.T) ways.push({ facts: union(a.facts, t.T), run: refuse });
        if (t.F) ways.push({ facts: union(a.facts, t.F), run: () => { const value = ev.member(v, 'value', c.route.node, true); if (!none(value)) ev.put(c.valid, where, settled(value)); return step(i + 1); } });
      }
      ev.ways(ways);
      return null;
    };
    return step(0);
  }

  // One hook: it goes on where it calls done(), or, without one, where what
  // it returns is settled, and nowhere once an answer was sent.
  runHook(ev, c, given, node, next, payload = null) {
    const f = this.resolve(ev, c.core, given);
    if (f.k === 'any') { ev.ways(f.alts.map((a) => ({ facts: a.facts, run: () => { this.runHook(ev, c, a.v, node, next, payload); return null; } }))); return; }
    if (f.k === 'c') { next(); return; }
    if (f.k !== 'fn' && f.k !== 'nat') {
      const why = f.why ?? `${f.name ?? 'a hook'}${specOf(f) ? ` of ${specOf(f)}` : ''} (line ${node?.loc?.start.line}) runs before it and is not known`;
      ev.trace.lost.push({ why, ...ev.at(node), handler: false, name: f.name ?? null, spec: specOf(f), facts: ev.facts, own: false });
      hold(ev, maybeFact(why, { spec: specOf(f), name: f.name }));
      next();
      return;
    }
    const go = () => {
      const sent = c.out.get(SENT);
      if (sent) { const t = ev.holds(sent); if (!t.F) return; hold(ev, ...t.F); this.prune(ev, c.vars); }
      next();
    };
    const done = nat('done', (e, [err]) => {
      const t = none(err) ? { T: null, F: NONE } : e.holds(settled(err));
      const ways = [];
      if (t.T) ways.push({ facts: t.T, run: () => { throw new Thrown(settled(err)); } });
      if (t.F) ways.push({ facts: t.F, run: () => { go(); return null; } });
      if (ways.length === 1 && t.F) go(); else e.ways(ways);
      return UNDEF;
    });
    const args = [c.request, c.reply, ...(payload ? [payload] : [])];
    const own = f.bound?.f.k === 'fn' ? f.bound : null;
    if (f.k === 'nat' && !own || !(own?.f ?? f).node.async && (own?.f ?? f).node.params.length > args.length + (own?.given ?? 0)) { ev.awaited(ev.call(f, [...args, done], node, this.appOf(c.inst))); return; }
    const back = settled(ev.awaited(ev.call(f, args, node, this.appOf(c.inst))) ?? UNDEF);
    // An answer waits for what onSend does in its own time. A hook that does
    // not wait for the answer is over by then, and the request goes on. One that
    // gives the reply back waits, whatever it gives back where it sent nothing.
    const waits = alts(back).every((a) => settled(a.v).k === 'freply' || back.k === 'any' && ![...a.facts].some((q) => q.is === 'sent'));
    if ((own?.f ?? f).node.async && !waits && c.out.has(SENT) && c.route && this.sendsLate(ev, c)) ev.cut(c.out, SENT);
    go();
  }

  sendsLate(ev, c) { return this.scopes(c.inst).some((i) => i.stored) || this.hooksOf(ev, c.route, 'onSend').some((h) => { const f = this.resolve(ev, c.core, h.fn); return f.k === 'fn' && f.node.async; }); }

  // What was kept on the way that sent an answer is not there on this one:
  // request.user is what was found, and never the undefined of a refusal.
  prune(ev, map) {
    for (const [k, v] of [...map]) {
      if (v?.k !== 'any') continue;
      const left = v.alts.filter((a) => ![...a.facts].some((f) => f.is === 'sent'));
      if (left.length && left.length < v.alts.length) ev.put(map, k, any(left));
    }
    ev.prune(map);
  }

  steps(ev, route) {
    const out = [];
    for (const name of BEFORE) out.push(...this.hooksOf(ev, route, name));
    out.push({ validates: true, conds: route.conds, node: route.node });
    out.push(...this.hooksOf(ev, route, 'preHandler'));
    return out;
  }

  // Follows a request through a route. Events are left in ev.trace.
  follow(ev, core, route, start = NONE) {
    const req = {};
    route = route.inst ? route : { ...route, inst: core.root, opts: UNDEF, limits: [] };
    const c = this.context(req, route, core);
    const { web } = this;
    web.current = req;
    this.now = c;
    web.coversRoute = (p) => covers(p, route.path);
    web.pathname = pathOf(route.path, (n) => this.param(c, n));
    web.ownPath = false;
    ev.facts = start;
    const steps = this.steps(ev, route);
    const chain = steps.filter((s) => s.fn).map((s, i) => ({ e: { handler: s.fn, node: s.node, file: s.file, line: s.line, kind: 'use', path: route.path, method: 'ALL' }, i, own: false, mine: !!s.mine, cover: 'yes' }));
    chain.push({ e: route, i: chain.length, own: true, cover: 'yes' });
    for (const s of steps) if (s.fn) web.used.add(s.node);
    const seen = new Set();
    const taken = new Map();
    c.out.set(EARLY, con(true));
    const run = (i) => {
      const s = steps[i];
      const key = `${[...taken].join()}|${i}|${ev.facts.map((f) => f.key).sort().join('|')}|${[...c.vars, ...c.out, ...c.valid].map(([k, v]) => `${k}=${v?.id ?? v?.v}`).join(',')}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (!s) { this.handle(ev, c, route, core); return; }
      const left = s.conds.filter((d) => !route.conds.some((q) => sameWay(d, q)));
      const one = left.length === 1 && left[0].test && left[0].n > 1 && left[0].n < 9 ? left[0] : null;
      // if (dev) addHook(a) else addHook(b): one of the two runs.
      if (one && !taken.has(one.test)) { ev.ways(Array.from({ length: one.n }, (_, k) => ({ run: () => { taken.set(one.test, k); try { run(i); } finally { taken.delete(one.test); } return null; } }))); return; }
      const go = () => {
        if (s.validates) return this.validate(ev, c, () => run(i + 1));
        if (s.name === 'preValidation' || s.name === 'preHandler') ev.cut(c.out, EARLY);
        const before = ev.facts;
        this.guarded(ev, c, s, core, false, !!s.mine, () => this.runHook(ev, c, s.fn, s.node, () => { heedOwner(ev, s.fn); if (s.gate) this.gate(ev, s.gate, before); const w = [ev.trace.own, ev.trace.mine, ev.trace.step]; try { run(i + 1); } finally { [ev.trace.own, ev.trace.mine, ev.trace.step] = w; } }, s.name === 'preParsing' ? x({ name: 'payload' }) : null));
        return null;
      };
      if (one) { if (taken.get(one.test) === one.i) go(); else run(i + 1); return; }
      if (!left.length) { go(); return; }
      ev.ways([{ run: go }, { run: () => { run(i + 1); return null; } }]);
    };
    run(0);
    return { chain, c };
  }

  // What every way through a hook has shown, for whoever asks what guards a scope.
  gate(ev, e, before) {
    const { gates } = ev.trace;
    const got = ev.facts.filter((f) => !before.has?.(f.key));
    gates.set(e, gates.has(e) ? gates.get(e).filter((f) => got.some((g) => g.key === f.key)) : got);
  }

  handle(ev, c, route, core) {
    const h = this.resolve(ev, core, route.handler);
    const { trace } = ev;
    ev.cut(c.out, EARLY);
    if (!['fn', 'nat', 'any'].includes(h.k)) {
      const why = h.why ?? `${h.name ?? 'its handler'}${specOf(h) ? ` of ${specOf(h)}` : ''} is not in the project`;
      trace.lost.push({ why, ...ev.at(route.node), file: route.file, handler: true, name: h.name ?? null, spec: specOf(h), facts: ev.facts, own: true });
      trace.opaque = why;
      hold(ev, maybeFact(why, { spec: specOf(h), name: h.name }));
      return;
    }
    this.guarded(ev, c, route, core, true, true, () => {
      const socket = isTrue(settled(this.option(ev, route.opts, 'websocket')));
      if (socket) ev.trace.socket = true;
      // Beside the handler, for whoever asks for a socket on the same path.
      const other = settled(this.option(ev, route.opts, 'wsHandler'));
      if (other.k === 'fn') ev.ways([{ run: () => { ev.awaited(ev.call(other, [this.socket(c), c.request], route.node, this.appOf(c.inst))); return null; } }, { run: null }]);
      const r = settled(ev.awaited(ev.call(h, socket ? [this.socket(c), c.request] : [c.request, c.reply], route.node, this.appOf(c.inst))));
      if (socket) return;
      const sent = c.out.get(SENT);
      const t = sent ? ev.holds(sent) : { F: NONE };
      if (t.F) { const was = ev.facts; hold(ev, ...t.F); this.answer(ev, c, r, route.node); ev.facts = was; }
      // They run once there is an answer, and may write headers or keep things.
      for (const name of AFTER) for (const s of this.hooksOf(ev, route, name)) this.runHook(ev, c, s.fn, s.node, () => {}, x({ name: 'payload' }));
    });
  }

  // What arrives on a socket is the client's, as a body is. Before version 9
  // of @fastify/websocket the handler got a stream that holds it.
  socket(c) {
    const data = this.web.input(c.req, 'body', [], { text: true });
    const on = (wrap) => (e, [name, f], n) => { const g = settled(f ?? UNDEF); if (g.k === 'fn') e.ways([{ run: () => { e.awaited(e.call(g, isStr(name) && ['message', 'data'].includes(name.v) ? [wrap(data)] : [], n)); return null; } }, { run: null }]); return UNDEF; };
    const ws = x({ name: 'ws', stream: true, socket: true, always: true, memo: new Map() });
    for (const k of ['on', 'once']) ws.memo.set(k, nat(k, on((v) => v)));
    ws.memo.set('addEventListener', nat('addEventListener', on((v) => obj([['data', v]]))));
    ws.memo.set('socket', ws);
    ws.hears = (e, f, n) => on((v) => obj([['data', v]]))(e, [con('message'), f], n);
    return ws;
  }

  // Runs one function of a route, and what an error in it comes to.
  guarded(ev, c, at, core, own, mine, run) {
    const { trace } = ev;
    const was = [trace.own, trace.mine, trace.step, trace.thrown];
    [trace.own, trace.mine, trace.step] = [own, mine, { own, e: c.route }];
    const handler = c.route.errors ?? this.nearest(c.inst, 'onError');
    trace.thrown = handler?.k === 'fn' ? null : (v, facts) => { const had = ev.facts; ev.facts = facts; try { this.unhandled(ev, c, v, at.node); } finally { ev.facts = had; } };
    try { run(); } catch (q) {
      if (!(q instanceof Thrown)) throw q;
      if (q instanceof Refused) throw q;
      const v = settled(q.v);
      const home = v.file ? { file: v.file, line: v.line, column: v.column } : { ...ev.at(at.node), ...(at.file ? { file: at.file } : {}) };
      const status = this.statusOf(ev, v, this.said(c));
      ev.emit('throw', at.node, { v: v.k === 'c' || v.k === 'any' ? v : { ...v, status: status.k === 'c' ? status.v : v.status }, ...home });
      if (handler?.k === 'fn') trace.handled.add(handler);
      else this.unhandled(ev, c, v, at.node);
      trace.threw.push({ v, own, facts: ev.facts });
      throw new Refused(q.v);
    } finally { [trace.own, trace.mine, trace.step, trace.thrown] = was; }
  }
  // With no error handler, whatever was thrown is answered with its message.
  // One the app made says what the app put there; what a library's error at
  // 500 says is not known.
  unhandled(ev, c, v, node) {
    const status = this.statusOf(ev, v, this.said(c));
    const own = v.k === 'obj' || v.k === 'x' && v.made;
    if (own || status.k === 'c' && status.v < 500) this.answer(ev, c, v.k === 'x' || v.k === 'obj' ? { ...v, id: undefined, error: v.error ?? 'Error' } : v, node, { always: true });
  }

  // setErrorHandler's function, as a request that failed reaches it.
  followError(ev, core, f) {
    const c = this.context({}, null, core);
    c.failing = (core.insts ?? []).find((i) => i.onError === f) ?? core.root;
    this.web.current = c.req;
    this.now = c;
    ev.facts = NONE;
    const err = x({ name: 'err', err: true, always: true });
    const r = ev.awaited(ev.call(f, [err, c.request, c.reply], f.node, this.appOf(core.root)));
    if (c.out.has(SENT)) return;
    ev.stack.push({ mod: f.mod, node: f.node });
    try { this.answer(ev, c, r, f.node); } finally { ev.stack.pop(); }
  }

  param(c, name) {
    const m = c.route?.path?.match(new RegExp(`:${name}(?:\\{((?:[^{}]|\\{[^}]*\\})*)\\})?(?![\\w])`));
    const s = m?.[1] ? { type: 'string', max: /^(?:\\d|\[[^\]]+\]|\\w)(?:\{\d+(?:,\d+)?\})$/.test(m[1]) ? 100 : null, pattern: `^${m[1]}$` } : null;
    return this.web.input(c.req, 'param', [name], s ? { schema: s, always: true } : { always: m ? true : undefined });
  }
  params(c) { return obj([...paramsOf(c.route?.path).map((n) => [n, this.param(c, n)]), ...(/\*/.test(c.route?.path ?? '') ? [['*', this.web.input(c.req, 'param', ['*'], { always: true })]] : [])], { always: true }); }

  member(o, k, ev, node) {
    if (o.k === 'freq') return this.requestMember(ev, o.c, k, node);
    if (o.k === 'freply') return this.replyMember(ev, o.c, k, node);
    if (o.k === 'fctx') return UNDEF;
    if (o.k !== 'app' || o.fw !== 'fastify') return null;
    return this.appMember(ev, o, k, node);
  }

  requestMember(ev, c, k, node) {
    if (k === null) return x({ name: null, recv: c.request });
    if (c.vars.has(k)) return c.vars.get(k);
    if (k === 'id') return x({ name: 'id', recv: c.request, anew: true });
    if (k === 'getDecorator') return nat(k, (e, [name], n) => (isStr(name) ? this.requestMember(e, c, name.v, n) : x({ name: k, call: true })));
    if (k === 'setDecorator') return nat(k, (e, [name, v], n) => { if (isStr(name)) this.set(c.request, name.v, v ?? UNDEF, e, n); return UNDEF; });
    const own = REQUEST_MEMBERS[k]?.({ ev, model: this, web: this.web, c, node });
    if (own) return own;
    const set = this.lookup(c.inst, 'onRequest', k);
    if (set) return this.decorated(ev, set, c.request, node);
    const key = `req:${k}`;
    // What nothing that was followed set, something that was not may have.
    if (!c.memo.has(key)) c.memo.set(key, x({ name: k, recv: c.request, unset: true, why: `request.${k} is set by nothing that was followed` }));
    return c.memo.get(key);
  }
  decorated(ev, v, self, node) {
    if (v.make) return v.make({ ev, model: this, web: this.web, c: self.c, node });
    if (v.k === 'obj' && settled(v.props.get('getter') ?? UNDEF).k === 'fn') return ev.call({ ...settled(v.props.get('getter')), id: undefined, self }, [], node, self);
    return v.k === 'fn' && v.node.type !== 'ArrowFunctionExpression' ? { ...v, id: undefined, self } : v;
  }

  replyMember(ev, c, k, node) {
    if (k === null) return x({ name: null, recv: c.reply });
    const own = c.out.get(`:${k}`);
    if (k === 'getDecorator') return nat(k, (e, [name], n) => (isStr(name) ? this.replyMember(e, c, name.v, n) : x({ name: k, call: true })));
    if (own) return own;
    const same = (f) => nat(k, (e, args, n) => { f(e, args, n); return c.reply; });
    switch (k) {
      case 'code': case 'status': return same((e, [v]) => e.put(c.out, STATUS, settled(v ?? UNDEF)));
      case 'send': return same((e, [v], n) => {
        this.answer(e, c, v ?? UNDEF, n, { always: true, sent: true });
        e.put(c.out, SENT, con(true));
        // What this way keeps, no request that goes on has.
        hold(e, fact({ is: 'sent', how: 'sent' }));
        // Where this way is joined with one that goes on, 401 is not that one's.
        e.put(c.out, STATUS, UNDEF);
      });
      case 'type': return same((e, [v]) => e.put(c.out, 'type', settled(v ?? UNDEF)));
      case 'header': return same((e, [name, v], n) => { if (isStr(name) && /^content-type$/i.test(name.v)) e.put(c.out, 'type', settled(v ?? UNDEF)); e.emit('header', n, { name, v }); });
      case 'headers': return same((e, [all], n) => { const o = settled(all ?? UNDEF); if (o.k === 'obj') for (const [name, v] of o.props) e.emit('header', n, { name: con(name), v }); });
      case 'redirect': return same((e, args, n) => {
        const [a, b] = args.map(settled);
        const [to, status] = a?.k === 'c' && typeof a.v === 'number' ? [args[1], a] : [args[0], b ?? this.said(c) ?? con(302)];
        e.emit('respond', n, { v: this.web.response('redirect', null, { status, to, node: n, ev: e }) });
        e.put(c.out, SENT, con(true));
      });
      case 'callNotFound': return same((e, _, n) => { e.emit('respond', n, { v: this.web.response('json', con('Not Found'), { status: con(404), node: n, ev: e }) }); e.put(c.out, SENT, con(true)); });
      case 'hijack': return same((e) => e.put(c.out, SENT, con(true)));
      case 'request': return c.request;
      case 'server': return this.appOf(c.inst);
      case 'sent': return c.out.get(SENT) ?? con(false);
      case 'statusCode': return this.said(c) ?? con(200);
      case 'log': return x({ name: 'log', ext: { spec: 'pino', path: ['log'] }, always: true });
      case 'raw': return this.rawReply(c);
      case 'getHeader': case 'getHeaders': case 'hasHeader': case 'removeHeader': case 'serializer': case 'serialize': case 'serializeInput': case 'trailer': case 'elapsedTime': return x({ name: k, always: true });
      case 'then': return UNDEF;
      default: break;
    }
    const known = REPLY_MEMBERS[k]?.({ ev, model: this, web: this.web, c, node });
    if (known) return known;
    const set = this.lookup(c.inst, 'onReply', k);
    return set ? this.decorated(ev, set, c.reply, node) : x({ name: k, recv: c.reply, ...ev.at(node) });
  }
  // Node's own answer: reply.raw.end(body).
  rawReply(c) {
    return c.memo.get('raw') ?? c.memo.set('raw', obj([
      ...['end', 'write'].map((k) => [k, nat(k, (e, [v], n) => { if (v) e.emit('respond', n, { v: this.web.response('raw', v, { status: this.said(c) ?? undefined, node: n, ev: e }) }); e.put(c.out, SENT, con(true)); return UNDEF; })]),
      ['writeHead', nat('writeHead', (e, [status, headers], n) => { if (status) e.put(c.out, STATUS, settled(status)); const h = settled(headers ?? UNDEF); if (h.k === 'obj') for (const [name, v] of h.props) e.emit('header', n, { name: con(name), v }); return UNDEF; })],
      ['setHeader', nat('setHeader', (e, [name, v], n) => { e.emit('header', n, { name, v }); return UNDEF; })],
      ...['on', 'once', 'addListener'].map((k) => [k, nat(k, (e, [, f], n) => { if (settled(f ?? UNDEF).k === 'fn') e.ways([{ run: () => { e.awaited(e.call(settled(f), [], n)); return null; } }, { run: null }]); return UNDEF; })]),
      ['flushHeaders', nat('flushHeaders', () => UNDEF)],
    ])).get('raw');
  }

  appMember(ev, o, k, node) {
    const { inst, core } = o;
    if (k === null) return x({ name: null, recv: o });
    const held = this.lookup(inst, 'held', k);
    if (held) return held.make ? held.make({ ev, model: this, web: this.web, c: this.now, node }) : held.k === 'obj' && settled(held.props.get('getter') ?? UNDEF).k === 'fn' ? ev.call({ ...settled(held.props.get('getter')), id: undefined, self: o }, [], node, o) : held;
    const fn = (f) => nat(k, (e, args, n) => f(e, args, n) ?? o, { ofApp: o });
    if (METHODS.includes(k)) return fn((e, args, n) => this.shorthand(e, o, k, args, n));
    switch (k) {
      case 'route': return fn((e, [opts], n) => this.route(e, o, opts, n));
      case 'register': return fn((e, args, n) => this.register(e, o, args, n));
      case 'addHook': return fn((e, args, n) => this.addHook(e, o, args, n));
      case 'after': return fn((e, [f], n) => { if (f && !e.trace) this.enqueue(e, core, { node: n, run: () => {
        // What it registers is loaded before what is registered after it.
        core.loading.push({ queue: [], inst });
        try { e.awaited(e.call(f, settled(f).node?.params.length > 1 ? [UNDEF, o, nat('done', () => UNDEF)] : [UNDEF], n, o)); this.drain(e, core); } finally { core.loading.pop(); }
      } }); });
      case 'ready': case 'listen': return nat(k, (e, args, n) => {
        ev.field(core, 'served', true);
        core.hosted ??= e.file;
        if (!e.trace) this.drain(e, core);
        const f = args.map(settled).find((a) => a.k === 'fn');
        if (f && !e.trace) { e.awaited(e.call(f, [UNDEF], n, o)); return UNDEF; }
        return promise(k === 'ready' ? o : x({ name: 'address' }));
      });
      case 'decorate': return fn((e, [name, v]) => { if (isStr(name)) e.put(inst.held, name.v, settled(v ?? UNDEF)); });
      case 'decorateRequest': return fn((e, [name, v]) => { if (isStr(name)) e.put(inst.onRequest, name.v, settled(v ?? UNDEF)); });
      case 'decorateReply': return fn((e, [name, v]) => { if (isStr(name)) e.put(inst.onReply, name.v, settled(v ?? UNDEF)); });
      case 'hasDecorator': return nat(k, (e, [name]) => con(isStr(name) && !!this.lookup(inst, 'held', name.v)));
      case 'hasRequestDecorator': return nat(k, (e, [name]) => con(isStr(name) && !!this.lookup(inst, 'onRequest', name.v)));
      case 'setErrorHandler': return fn((e, [f]) => { e.field(inst, 'onError', settled(f ?? UNDEF)); });
      case 'setNotFoundHandler': return fn((e, args) => { e.field(inst, 'notFound', settled(args.at(-1) ?? UNDEF)); });
      case 'addSchema': return fn((e, [s]) => { for (const one of given(settled(s ?? UNDEF))) { const id = settled(e.member(one, '$id', null, true)); if (isStr(id)) e.put(inst.schemas, id.v.replace(/#$/, ''), settled(one)); } });
      case 'getSchema': return nat(k, (e, [id]) => (isStr(id) && this.lookup(inst, 'schemas', id.v)) || UNDEF);
      case 'getDefaultJsonParser': return nat(k, () => x({ name: 'parser', always: true }));
      case 'addContentTypeParser': return fn((e, [type]) => { const t = given(settled(type ?? UNDEF)); if (t.some((v) => v.k === 're' ? takesForms(v) : !isStr(v) || /urlencoded|multipart|^\*$|text\//.test(v.v))) e.field(inst, 'forms', true); });
      case 'setValidatorCompiler': return fn((e, [f]) => { e.field(inst, 'compiler', settled(f ?? UNDEF)); });
      case 'getDecorator': return nat(k, (e, [name], n) => (isStr(name) ? this.appMember(e, o, name.v, n) : x({ name: k, call: true })));
      case 'withTypeProvider': case 'setSerializerCompiler': case 'setSchemaErrorFormatter': case 'setReplySerializer': case 'setSchemaController': case 'setGenReqId': case 'setChildLoggerFactory':
      case 'removeContentTypeParser': case 'removeAllContentTypeParsers': case 'addConstraintStrategy': case 'addHttpMethod': return fn(() => {});
      case 'inject': return nat(k, () => promise(x({ name: 'inject', always: true })));
      case 'close': return nat(k, () => promise(UNDEF));
      case 'server': return x({ name: 'server', always: true, memo: new Map([['emit', nat('emit', () => { core.served = true; return UNDEF; })]]) });
      case 'routing': core.served = true; return nat(k, () => UNDEF);
      case 'log': return x({ name: 'log', ext: { spec: 'pino', path: ['log'] }, always: true });
      case 'prefix': return inst.prefix === null ? x({ name: 'prefix' }) : con(inst.prefix);
      case 'initialConfig': case 'version': case 'pluginName': case 'listeningOrigin': return x({ name: k, always: true });
      case 'then': return UNDEF;
      default: break;
    }
    const known = APP_MEMBERS[k]?.({ ev, model: this, web: this.web, core, inst, app: o, node });
    if (known) return known;
    return x({ name: k, decorator: k, app: o, ...ev.at(node) });
  }

  set(o, k, v, ev, node) {
    // plugin[Symbol.for('skip-override')] = true
    if (['fn', 'nat'].includes(o.k) && (k === '@@for skip-override' || k === null && /skip-override/.test(ev.stack.at(-1)?.mod.text?.slice(node?.left?.start ?? 0, node?.left?.end ?? 0) ?? ''))) { o.opens = true; return true; }
    if (o.k === 'x' && o.hears && k === 'onmessage') { o.hears(ev, v, node); return true; }
    if (o.k === 'freq') { if (k !== null) { ev.put(o.c.vars, k, settled(v)); ev.emit('var', node, { key: k, v }); } return true; }
    if (o.k === 'freply') { if (k !== null) ev.put(o.c.out, k === 'statusCode' ? STATUS : `:${k}`, settled(v)); return true; }
    if (o.k === 'app' && o.fw === 'fastify' && k !== null) { ev.put(o.inst.held, k, settled(v)); return true; }
    return false;
  }

  call(f, args, ev, node) {
    if (f.k !== 'x') return null;
    if (f.decorator) {
      const real = this.resolve(ev, f.app.core, f);
      if (real !== f) return ev.call(real, args, node, f.app);
      if (!ev.trace) return ev.lost(`${f.name}() is called on an app, and no plugin that was followed adds it`, node, { app: f.app.core });
      return null;
    }
    const apps = args.map(settled).flatMap((a) => (a.k === 'app' ? [a] : a.k === 'obj' ? [...a.props.values()].map(settled).filter((p) => p.k === 'app') : [])).filter((a) => a.fw === 'fastify');
    for (const a of apps) {
      ev.field(a.core, 'served', true);
      if (!ev.trace && !specOf(f) && args.some((q) => settled(q) === a)) ev.lost(`an app is handed to ${f.name ?? 'a function'}, which ${f.why ? `could not be read: ${f.why}` : 'is not in the project'}`, node, { app: a.core });
    }
    return null;
  }

  exports(v, mod) { for (const a of [v, ...(v.k === 'obj' ? v.props.values() : [])]) if (a.k === 'app' && a.fw === 'fastify') a.core.exported ??= mod?.file; }

  // What a request for a path no route names meets.
  unlisted(core, entry, path) {
    const inst = this.scopes(core.routes.find((r) => path.startsWith(r.inst.prefix ?? '\0') && r.inst.prefix)?.inst ?? core.root).findLast((i) => i.notFound || !i.parent) ?? core.root;
    return { ...entry, inst, opts: obj([]), limits: [] };
  }
}
