// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createServer } from 'node:http';

// A router in the shape Express uses: app.METHOD(path, ...handlers), app.use.
export function createApp() {
  const stack = [];
  const add = (method) => (path, ...fns) => { stack.push({ method, path, fns }); };
  const app = { get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE') };
  app.use = (...args) => { const path = typeof args[0] === 'string' ? args.shift() : '/'; stack.push({ method: null, path, fns: args }); };
  app.listen = (port, host) => {
    if (host !== '127.0.0.1') { console.error('fixture: binds 127.0.0.1 only'); process.exit(1); }
    return createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      req.path = url.pathname; req.query = Object.fromEntries(url.searchParams); req.params = {};
      let raw = ''; for await (const chunk of req) raw += chunk;
      try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = {}; }
      res.json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      const layers = stack.filter((l) => matches(l, req));
      let i = 0;
      const next = async () => { const fn = layers.flatMap((l) => l.fns)[i++]; if (fn) await fn(req, res, next); else if (!res.writableEnded) res.json(404, { error: 'not found' }); };
      try { await next(); } catch { if (!res.writableEnded) res.json(500, { error: 'internal' }); }
    }).listen(port, host);
  };
  return app;
}

function matches(layer, req) {
  if (layer.method && layer.method !== req.method) return false;
  if (!layer.method) return req.path === layer.path || req.path.startsWith(layer.path.endsWith('/') ? layer.path : `${layer.path}/`);
  const want = layer.path.split('/');
  const got = req.path.split('/');
  if (want.length !== got.length) return false;
  const params = {};
  for (let k = 0; k < want.length; k++) { if (want[k].startsWith(':')) params[want[k].slice(1)] = decodeURIComponent(got[k]); else if (want[k] !== got[k]) return false; }
  Object.assign(req.params, params);
  return true;
}
