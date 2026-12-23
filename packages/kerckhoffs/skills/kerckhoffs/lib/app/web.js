// What every web framework's reader shares: the request as values that keep
// where in it they came from, the platform's Request and Response, and the
// packages of lib/app/known.js. lib/app/hono.js and lib/app/fastify.js add
// their own apps to it.

import { con, x, nat, obj, promise, settled, isStr, union, within } from './values.js';
import { PACKAGES, authFact, verifies } from './known.js';
import { fieldOf } from './schema.js';

// npm:hono@4/cors, jsr:@hono/hono, https://deno.land/x/hono@v4.0.0/mod.ts
export function plainSpec(spec) {
  const m = spec.match(/^https?:\/\/(?:deno\.land\/x|esm\.sh|cdn\.skypack\.dev|unpkg\.com|jsr\.io)\/((?:@[^/]+\/)?[^/@]+)(?:@[^/]+)?(\/.*)?$/);
  if (m) return `${m[1]}${(m[2] ?? '').replace(/\/(?:mod|index)\.[jt]sx?$/, '').replace(/^\/middleware(?=\/)/, '').replace(/\/(?:index|mod)?\.[jt]s$/, '')}`;
  return spec.replace(/^(?:npm|jsr):\/?/, '').replace(/^((?:@[^/]+\/)?[^/@]+)@[^/]+/, '$1').replace(/^@hono\/hono(?=\/|$)/, 'hono');
}
export const versionIn = (spec) => { const m = spec.match(/(?:@)v?(\d+)[^/]*/g)?.map((s) => s.match(/^@v?(\d+)/)?.[1]).filter(Boolean); return m?.length ? Number(m.at(-1)) : null; };

const FORM = new Set(['get', 'getAll', 'has', 'entries', 'keys', 'values', 'forEach']);

export class Web {
  constructor(modules) {
    this.modules = modules;
    this.models = [];
    this.buildLost = [];
    this.env = x({ name: 'env', env: true, always: true });
    this.current = null;
    this.pathname = null;
    // Rate limiters the project makes: [{ name, options, file, line }].
    this.limiters = [];
    this.tables = new Map();
    // One request is followed at a time, so its parts are the same values
    // for every route: what a helper made of them can be kept.
    this.parts = new Map();
  }

  lost(l) { this.buildLost.push(l); }

  // ---- The request ----

  // A part of the request: where is body, query, param, header, cookie or url.
  input(req, where, path = [], more = {}) {
    const key = more.schema ? null : `${where}:${path.join('\0')}:${more.valid ? 'v' : ''}${more.form ? 'f' : ''}${more.text ? 't' : ''}`;
    const memo = this.parts;
    if (key === null || !memo.has(key)) {
      const { schema, always, ...src } = more;
      memo.set(key, x({ name: path.at(-1) ?? where, src: { in: where, path, ...src }, schema, always: always ?? (path.length === 0 && where !== 'cookie' ? true : undefined) }));
    }
    return memo.get(key);
  }

  headers(req) {
    return (req.headers ??= obj([
      ['get', nat('get', (ev, [n]) => (isStr(n) ? this.input(req, 'header', [n.v.toLowerCase()]) : this.input(req, 'header', ['*'])))],
      ['has', nat('has', (ev, [n]) => ev.asValue(ev.holds(isStr(n) ? this.input(req, 'header', [n.v.toLowerCase()]) : this.input(req, 'header', ['*']))))],
      ...['entries', 'keys', 'values', 'forEach', 'getSetCookie'].map((k) => [k, nat(k, () => this.input(req, 'header'))]),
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
    return { k: 'resp', type, body: body && settled(body), status: status ?? con(200), headers, to, ...ev.at(node), node };
  }
  // status, or { status, headers }, or a Response to copy from.
  statusOf(ev, s) { return !s || s.k === 'c' && s.v === undefined ? con(200) : s.k === 'obj' ? ev.member(s, 'status', null, true).k === 'c' && ev.member(s, 'status', null, true).v === undefined ? con(200) : ev.member(s, 'status', null, true) : s; }

  schemaField(s, k) { return fieldOf(s, k) ?? { type: 'dropped' }; }
  setVar(ev, c, k, v) { if (c?.vars) ev.put(c.vars, k, v); }
  reqOf(c) { return c?.req ?? c?.cred ?? (this.current ??= {}); }
  coversRoute() { return 'maybe'; }

  // ---- Hooks of the evaluator ----

  external(spec, path, ev) {
    const plain = plainSpec(spec);
    for (const m of this.models) { const v = m.external?.(plain, path, ev, spec); if (v) return v; }
    if (path.length === 1 && Object.hasOwn(PACKAGES, plain)) {
      const make = PACKAGES[plain][path[0]];
      if (typeof make === 'function') {
        const key = `${plain}:${path[0]}`;
        if (!this.tables.has(key)) this.tables.set(key, nat(path[0], (e, args, node) => make(args, e, this, node), { from: plain, factory: true }));
        return this.tables.get(key);
      }
    }
    return plain === spec ? null : x({ ext: { spec: plain, path }, name: path.at(-1) ?? plain });
  }

  member(o, k, ev, node, key) {
    for (const m of this.models) { const v = m.member?.(o, k, ev, node, key); if (v) return v; }
    if (o.k !== 'x' || k === null) return null;
    if (o.src?.form && FORM.has(k)) {
      if (k === 'get' || k === 'getAll') return nat(k, (e, [n]) => { const v = e.member(o, isStr(n) ? n : con('*')); return k === 'get' ? v : x({ ...v, id: undefined, memo: undefined, list: true }); });
      if (k === 'forEach') return null;
      return nat(k, () => (k === 'has' ? x({ name: 'has', deps: [o] }) : o));
    }
    // What a request's own URL holds is what the request sent.
    if (o.url && o.args?.[0] && k === 'searchParams' || o.name === 'URLSearchParams' && o.made && FORM.has(k) || o.params && FORM.has(k)) {
      const from = [...within(o)].find((v) => v.src);
      if (!from) return null;
      const req = from.src.req ?? this.current;
      if (k === 'searchParams') return x({ name: 'searchParams', params: true, always: true, deps: [from], src: { in: 'query', path: [] } });
      return k === 'get' || k === 'getAll' ? nat(k, (e, [n]) => this.input(req ?? (this.current ??= {}), 'query', [isStr(n) ? n.v : '*'])) : null;
    }
    if (o.url && k === 'pathname' && this.pathname && o.args?.length === 1 && o.args[0].src?.in === 'url') return this.pathname;
    if (o.url && ['pathname', 'href', 'search', 'host', 'hostname', 'origin', 'protocol', 'port'].includes(k) && o.args?.length === 1 && o.args[0].src?.in === 'url') return x({ name: k, src: { in: ['host', 'hostname', 'origin', 'protocol', 'port'].includes(k) ? 'host' : 'url', path: [k] }, always: true });
    return null;
  }

  set(o, k, v, ev, node) { for (const m of this.models) if (m.set?.(o, k, v, ev, node)) return true; return false; }

  construct(f, args, ev, node) {
    for (const m of this.models) { const v = m.construct?.(f, args, ev, node); if (v) return v; }
    if (f.k === 'x' && f.glob) {
      if (f.name === 'Response') return this.response('raw', args[0], { status: this.statusOf(ev, args[1]), headers: args[1] ? ev.member(args[1], 'headers', node, true) : undefined, node, ev });
      if (f.name === 'Headers' || f.name === 'FormData' || f.name === 'URLSearchParams') { const v = x({ name: f.name, args, call: true, made: true, always: true, ...ev.at(node) }); return v; }
      if (f.name === 'Request') { const r = x({ name: 'Request', args, call: true, made: true, always: true, request: true, ...ev.at(node) }); return r; }
    }
    return null;
  }

  call(f, args, ev, node, self) {
    for (const m of this.models) { const v = m.call?.(f, args, ev, node, self); if (v) return v; }
    if (f.k !== 'x') return null;
    if (f.recv?.glob && f.recv.name === 'Response') {
      if (f.name === 'json') return this.response('json', args[0], { status: this.statusOf(ev, args[1]), headers: args[1] ? ev.member(args[1], 'headers', node, true) : undefined, node, ev });
      if (f.name === 'redirect') return this.response('redirect', null, { status: args[1] ?? con(302), to: args[0], node, ev });
      if (f.name === 'error') return this.response('raw', null, { status: con(500), node, ev });
    }
    // A list of the request's fields picked out of an object.
    if (verifies(f)) {
      const v = ev.unknownCall(f, args, node);
      v.verified = true;
      v.always = true;
      return { k: 'p', v, facts: union(ev.facts, [authFact('verified', { by: v, node })]) };
    }
    return null;
  }

  exports(v, mod, ev) { for (const m of this.models) m.exports?.(v, mod, ev); }

  // hono/validator and the packages built on it, and Fastify's schemas.
  validated(req, where, schema) { return this.input(req, where, [], { valid: true, schema, always: true }); }
}

