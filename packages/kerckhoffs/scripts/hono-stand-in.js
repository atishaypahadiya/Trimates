// What fixtures/live-hono runs on when Hono is not installed: loaded with
// node --import, it answers for hono, hono/cors, hono/csrf, hono/cookie and
// @hono/node-server with the little of each that the fixture uses, and with
// Hono's own words where a probe reads them (404 Not Found, Internal Server
// Error). For tests only. The pair was run on Hono 4.13.28 and 5.0.5 as
// well, with the same findings and the same number of requests.

import http from 'node:http';
import { registerHooks, register } from 'node:module';

const HERE = import.meta.url;
const NAMES = new Set(['hono', 'hono/cors', 'hono/csrf', 'hono/cookie', '@hono/node-server', '@hono/node-server/conninfo']);

if (registerHooks) registerHooks({ resolve: (name, context, next) => (NAMES.has(name) ? { url: HERE, shortCircuit: true } : next(name, context)) });
else register(`data:text/javascript,${encodeURIComponent(`const names = new Set(${JSON.stringify([...NAMES])}); export const resolve = (name, context, next) => (names.has(name) ? { url: ${JSON.stringify(HERE)}, shortCircuit: true } : next(name, context));`)}`);

const join = (a, b) => `${a}/${b}`.replace(/\/{2,}/g, '/').replace(/(?<=.)\/$/, '');
const shape = (path) => new RegExp(`^${path.split('/').map((s) => (s === '*' ? '.*' : s.replace(/^:(\w+)(?:\{(.+)\})?$/, (_, name, re) => `(?<${name}>${re ?? '[^/]+'})`))).join('/').replace(/\/\.\*$/, '(?:/.*)?')}$`);

export class Hono {
  steps = [];
  failed = () => new Response('Internal Server Error', { status: 500 });
  add(method, path, handlers) { for (const run of handlers) this.steps.push({ method, path, run }); return this; }
  use(...args) { return this.add(null, ...(typeof args[0] === 'string' ? [args[0], args.slice(1)] : ['*', args])); }
  get(path, ...handlers) { return this.add('GET', path, handlers); }
  post(path, ...handlers) { return this.add('POST', path, handlers); }
  delete(path, ...handlers) { return this.add('DELETE', path, handlers); }
  route(base, app) { for (const s of app.steps) this.steps.push({ ...s, path: join(base, s.path) }); return this; }
  onError(run) { this.failed = run; return this; }
  fetch = async (request, env) => {
    const url = new URL(request.url);
    const kept = new Map();
    const headers = new Headers();
    let params = {};
    const reply = (body, status, type) => { const h = new Headers(headers); h.set('content-type', type); return new Response(body, { status, headers: h }); };
    const c = {
      env, headers,
      req: { raw: request, url: request.url, method: request.method, param: (k) => params[k], query: (k) => url.searchParams.get(k) ?? undefined, header: (k) => request.headers.get(k) ?? undefined, json: () => request.json() },
      set: (k, v) => kept.set(k, v), get: (k) => kept.get(k),
      json: (v, status = 200) => reply(JSON.stringify(v), status, 'application/json'),
      text: (v, status = 200) => reply(v, status, 'text/plain; charset=UTF-8'),
    };
    const steps = this.steps.map((s) => ({ ...s, hit: url.pathname.match(shape(s.path)) })).filter((s) => s.hit && (!s.method || s.method === request.method));
    const from = async (i) => {
      if (!steps[i]) return void (c.res = c.text('404 Not Found', 404));
      params = Object.fromEntries(Object.entries(steps[i].hit.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
      const out = await steps[i].run(c, () => from(i + 1));
      if (out) c.res = out;
    };
    try { await from(0); } catch (e) { c.res = await this.failed(e, c); }
    for (const [k, v] of headers) if (k !== 'set-cookie') c.res.headers.set(k, v);
    return c.res;
  };
}

export const cors = ({ origin, credentials }) => async (c, next) => {
  const from = c.req.header('origin') ?? '';
  const allow = typeof origin === 'function' ? origin(from) : origin === from ? origin : null;
  if (allow) c.headers.set('access-control-allow-origin', allow);
  if (credentials) c.headers.set('access-control-allow-credentials', 'true');
  if (c.req.method === 'OPTIONS') c.headers.set('access-control-allow-methods', 'GET,HEAD,PUT,POST,DELETE,PATCH');
  if (c.req.method === 'OPTIONS') return new Response(null, { status: 204, headers: c.headers });
  await next();
};
export const csrf = () => async (c, next) => {
  const form = /^\b(?:application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)\b/i.test(c.req.header('content-type') ?? 'text/plain');
  if (!['GET', 'HEAD'].includes(c.req.method) && form && c.req.header('origin') !== new URL(c.req.url).origin) throw new Error('Forbidden');
  await next();
};
export const getCookie = (c, name) => c.req.header('cookie')?.split('; ').find((p) => p.startsWith(`${name}=`))?.slice(name.length + 1);
export const setCookie = (c, name, value, { path, httpOnly, sameSite }) => c.headers.append('set-cookie', `${name}=${value}; Path=${path}${httpOnly ? '; HttpOnly' : ''}; SameSite=${sameSite}`);
export const getConnInfo = (c) => ({ remote: { address: c.env.incoming.socket.remoteAddress } });
export function serve({ fetch, port, hostname }, ready) {
  const server = http.createServer(async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const res = await fetch(new Request(`http://${incoming.headers.host}${incoming.url}`, { method: incoming.method, headers: Object.entries(incoming.headers).map(([k, v]) => [k, String(v)]), ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), { incoming });
    outgoing.writeHead(res.status, [...res.headers].flat());
    outgoing.end(Buffer.from(await res.arrayBuffer()));
  });
  server.listen(port, hostname, () => ready(server.address()));
  return server;
}
