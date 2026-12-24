// What fixtures/live-fastify runs on when Fastify is not installed: loaded
// with node --import, it answers for fastify, @fastify/cookie and
// @fastify/cors with the little of each that the fixture uses, and with
// Fastify's own words where a probe reads them. For tests only. The pair was
// run on Fastify 5.12.10 as well, with the same findings and the same number
// of requests.

import http from 'node:http';
import { registerHooks, register } from 'node:module';

const HERE = import.meta.url;
const AS = new URL(HERE).searchParams.get('as');
const NAMES = { fastify: 'fastify', '@fastify/cookie': 'cookie', '@fastify/cors': 'cors' };
const at = (name) => `${HERE}?as=${NAMES[name]}`;

if (AS) { /* one of the modules it answers for, and not the preload */ } else if (registerHooks) registerHooks({ resolve: (name, context, next) => (Object.hasOwn(NAMES, name) ? { url: at(name), shortCircuit: true } : next(name, context)) });
else register(`data:text/javascript,${encodeURIComponent(`const names = new Map(${JSON.stringify(Object.keys(NAMES).map((n) => [n, at(n)]))}); export const resolve = (name, context, next) => (names.has(name) ? { url: names.get(name), shortCircuit: true } : next(name, context));`)}`);

const shape = (path) => new RegExp(`^${path.replace(/:(\w+)(?:\(\^?((?:[^()])*?)\$?\))?/g, (_, name, re) => `(?<${name}>${re ?? '[^/]+'})`)}$`);
const problem = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code, name: 'FastifyError' });
const STEPS = ['onRequest', 'preHandler'];

class Reply {
  sent = false;
  status = 200;
  headers = {};
  code(n) { this.status = n; return this; }
  header(k, v) { this.headers[k] = v; return this; }
  setCookie(name, value, { path, httpOnly, sameSite }) { return this.header('set-cookie', `${name}=${value}; Path=${path}${httpOnly ? '; HttpOnly' : ''}; SameSite=${sameSite}`); }
  send(v) { this.sent = true; this.body = v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v); if (typeof v === 'object') this.header('content-type', 'application/json; charset=utf-8'); return this; }
}

class Scope {
  constructor(root, prefix = '', hooks = { onRequest: [], preHandler: [] }) { Object.assign(this, { root: root ?? this, prefix, hooks, queue: [], routes: root ? root.routes : [] }); }
  register(plugin, options = {}) { this.queue.push([plugin, options]); return this; }
  addHook(name, run) { this.hooks[name].push(run); return this; }
  decorateRequest() { return this; }
  setErrorHandler(run) { this.root.failed = run; return this; }
  add(method, path, options, handler) { this.routes.push({ method, path: this.prefix + (path === '/' && this.prefix ? '' : path), scope: this, options: handler ? options : {}, handler: handler ?? options }); return this; }
  get(...a) { return this.add('GET', ...a); }
  post(...a) { return this.add('POST', ...a); }
  delete(...a) { return this.add('DELETE', ...a); }
  async load() {
    for (const [plugin, options] of this.queue.splice(0)) {
      const inner = plugin.open ? this : new Scope(this.root, this.prefix + (options.prefix ?? ''), { onRequest: [...this.hooks.onRequest], preHandler: [...this.hooks.preHandler] });
      await plugin(inner, options);
      await inner.load();
    }
  }
  async listen({ port, host }) {
    await this.load();
    this.server = http.createServer((req, res) => this.answer(req, res));
    await new Promise((ready) => { this.server.listen(port, host, ready); });
  }
  async answer(raw, res) {
    const url = new URL(raw.url, 'http://127.0.0.1');
    const reply = new Reply();
    const request = { raw, method: raw.method, url: raw.url, headers: raw.headers, ip: raw.socket.remoteAddress, query: Object.fromEntries(url.searchParams), params: {}, user: null };
    const found = this.routes.map((r) => ({ r, hit: r.method === raw.method && url.pathname.match(shape(r.path)) })).find((f) => f.hit);
    const chunks = [];
    for await (const chunk of raw) chunks.push(chunk);
    try {
      const { r } = found ?? { r: { scope: this, options: {}, handler: async () => reply.code(404).send({ message: `Route ${raw.method}:${raw.url} not found`, error: 'Not Found', statusCode: 404 }) } };
      if (found) request.params = Object.fromEntries(Object.entries(found.hit.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
      for (const name of STEPS) {
        for (const run of [...r.scope.hooks[name], ...[r.options[name] ?? []].flat()]) { await run(request, reply); if (reply.sent) break; }
        if (reply.sent) break;
        if (name === 'onRequest' && found) request.body = this.parse(raw, Buffer.concat(chunks).toString(), r.options.schema?.body);
      }
      if (!reply.sent) { const out = await r.handler(request, reply); if (!reply.sent) reply.send(out); }
    } catch (error) { reply.sent = false; await (this.failed ?? ((e) => reply.code(e.statusCode ?? 500).send({ statusCode: e.statusCode ?? 500, error: 'Internal Server Error', message: e.message })))(error, request, reply); }
    res.writeHead(reply.status, reply.headers);
    res.end(reply.body);
  }
  parse(raw, text, schema) {
    const type = raw.headers['content-type'];
    let body;
    if (text && !['GET', 'HEAD'].includes(raw.method)) {
      if (!/^application\/json\b|^text\/plain\b/i.test(type ?? '')) throw problem(415, 'FST_ERR_CTP_INVALID_MEDIA_TYPE', `Unsupported Media Type: ${type}`);
      if (/^text/i.test(type)) body = text;
      else try { body = JSON.parse(text); } catch { throw problem(400, 'FST_ERR_CTP_INVALID_JSON_BODY', "Body is not valid JSON but content-type is set to 'application/json'"); }
    } else if (/^application\/json\b/i.test(type ?? '') && !['GET', 'HEAD'].includes(raw.method)) throw problem(400, 'FST_ERR_CTP_EMPTY_JSON_BODY', "Body cannot be empty when content-type is set to 'application/json'");
    if (!schema) return body;
    if (body === null || typeof body !== 'object') throw problem(400, 'FST_ERR_VALIDATION', 'body must be object');
    for (const k of schema.required) if (!(k in body)) throw problem(400, 'FST_ERR_VALIDATION', `body must have required property '${k}'`);
    for (const [k, p] of Object.entries(schema.properties)) if (k in body) { body[k] = String(body[k]); if (body[k].length > p.maxLength) throw problem(400, 'FST_ERR_VALIDATION', `body/${k} must NOT have more than ${p.maxLength} characters`); }
    return body;
  }
}

const cookie = Object.assign(async (app) => app.addHook('onRequest', async (request) => { request.cookies = Object.fromEntries((request.headers.cookie ?? '').split('; ').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])); }), { open: true });
const cors = Object.assign(async (app, { origin, credentials, methods = ['GET', 'HEAD', 'POST'] }) => app.addHook('onRequest', async (request, reply) => {
  const allow = origin === true ? request.headers.origin : origin;
  if (allow) reply.header('access-control-allow-origin', allow);
  if (credentials) reply.header('access-control-allow-credentials', 'true');
  if (request.method === 'OPTIONS' && request.headers.origin && request.headers['access-control-request-method']) return reply.code(204).header('access-control-allow-methods', methods.join(', ')).send();
}), { open: true });

export default { fastify: () => new Scope(), cookie, cors }[AS];
