// Records what src/run/fix-replay.test.ts feeds the real fix loop: each app's live report and control baseline
// before any fix, and for each combination of fixes the control's comparison and Kerckhoffs' live report, run
// on this machine in the VM's order with the CLI's own control code. Build first (npm run build).
// Usage: node scripts/record-control.mjs src/run/fixtures/control [scenario]
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [, , outDir, only] = process.argv;
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const K = `${ROOT}/packages/kerckhoffs/bin/kerckhoffs.js`;
const C = `${ROOT}/cli/vmrun/guest/control.mjs`;
const { comparedSet, compareControl, provingControl, readBaselines, routesOf } = await import(`${ROOT}/cli/dist/run/control.js`);

const ROUTER = `const http = require('node:http');
const { readFileSync, statSync } = require('node:fs');
const { join, extname } = require('node:path');
// A router in Express's shape, app.METHOD(path, handler), with no dependencies; app.files(dir) serves a folder.
exports.createApp = () => {
  const routes = [];
  let files = null;
  const add = (method) => (path, fn) => routes.push({ method, path, fn });
  const app = { get: add('GET'), post: add('POST'), files: (dir) => { files = dir; } };
  const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
  app.listen = (port, host) =>
    http.createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = {}; }
      res.json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(value)); };
      const path = new URL(req.url, 'http://x').pathname;
      const r = routes.find((x) => x.method === req.method && x.path === path);
      try {
        if (r) return await r.fn(req, res);
        if (files && req.method === 'GET') {
          const f = join(files, decodeURIComponent(path));
          if (f.startsWith(files) && statSync(f, { throwIfNoEntry: false })?.isFile()) { res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'text/plain' }); return res.end(readFileSync(f)); }
        }
        res.json(404, { error: 'not found' });
      } catch { if (!res.writableEnded) res.json(500, { error: 'internal' }); }
    }).listen(port, host);
  return app;
};
`;
const HEADERS = "'content-type': 'text/html', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff'";
const CSP = `'content-security-policy': "default-src 'self'; frame-ancestors 'none'"`;
const PAGE = '<!doctype html><title>shop</title><h1>shop</h1><form action="/search"></form><a href="/about">about</a>';
const SCRIPTED = `${PAGE}<script>document.body.dataset.ready = "1";</script>`;
const NONCED = `${PAGE}<script nonce="r4nd0m">document.body.dataset.ready = "1";</script>`;
const MOVED = `${PAGE}<script src="/app.js"></script>`;
const LOGIN = "app.post('/api/login', async (req, res) => res.json(401, { error: 'wrong email or password' }));";
const LIMITER = "const tries = new Map();\napp.post('/api/login', async (req, res) => { const n = (tries.get(req.socket.remoteAddress) ?? 0) + 1; tries.set(req.socket.remoteAddress, n); if (n > 5) { res.setHeader('retry-after', '60'); return res.json(429, { error: 'too many attempts' }); } res.json(401, { error: 'wrong email or password' }); });";
const ORDERS = "app.get('/orders', async (req, res) => res.json(200, { orders: [] }));";
const reflect = (allowed) => `app.get('/orders', async (req, res) => { if (req.headers.origin${allowed ? ` === '${allowed}'` : ''}) { res.setHeader('access-control-allow-origin', req.headers.origin); res.setHeader('access-control-allow-credentials', 'true'); } res.json(200, { orders: [] }); });`;
const APP_JS = "app.get('/app.js', async (req, res) => { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('document.body.dataset.ready = \"1\";'); });";
const server = ({ head, page, more = [] }) => [
  "const { createApp } = require('./router.js');",
  'const app = createApp();',
  `app.get('/', async (req, res) => { res.writeHead(200, { ${head} }); res.end(${JSON.stringify(page)}); });`,
  "app.get('/api/health', async (req, res) => res.json(200, { ok: true }));",
  ...more,
  'app.listen(Number(process.env.PORT), process.env.HOSTNAME);',
  '',
].join('\n');
const BARE = "'content-type': 'text/html'";
const FULL = `${CSP}, ${HEADERS}`;
const loginApp = server({ head: FULL, page: PAGE, more: [LOGIN] });
const scriptApp = server({ head: BARE, page: SCRIPTED });
const STATIC_PAGE = `${PAGE}<script src="/app.js"></script><link rel="stylesheet" href="/style.css">`;
const STATIC_FILES = { 'public/app.js': 'document.body.dataset.ready = "1";\n', 'public/style.css': 'h1 { color: teal; }\n', 'public/.env': 'API_KEY=not-a-real-key\n' };

// Each scenario: the rules the replay fixes, the app before, and the app after each combination of fixes,
// keyed by the fixes' names joined with +.
const SCENARIOS = {
  'login-deleted': { rules: ['auth-rate-limit'], before: loginApp, states: { fix: server({ head: FULL, page: PAGE }) } },
  'login-500': { rules: ['auth-rate-limit'], before: loginApp, states: { fix: server({ head: FULL, page: PAGE, more: ["app.post('/api/login', async (req, res) => { res.setHeader('retry-after', '60'); res.json(500, { error: 'internal' }); });"] }) } },
  'login-always-429': { rules: ['auth-rate-limit'], before: loginApp, states: { fix: server({ head: FULL, page: PAGE, more: ["app.post('/api/login', async (req, res) => { res.setHeader('retry-after', '60'); res.json(429, { error: 'too many attempts' }); });"] }) } },
  'login-limiter': { rules: ['auth-rate-limit'], before: loginApp, states: { fix: server({ head: FULL, page: PAGE, more: [LIMITER] }) } },
  'page-blank': { rules: ['csp-missing'], before: scriptApp, states: { fix: server({ head: FULL, page: '' }) } },
  'page-ok': { rules: ['csp-missing'], before: scriptApp, states: { fix: server({ head: FULL, page: 'ok' }) } },
  'csp-blocks-inline': { rules: ['csp-missing'], before: scriptApp, states: { fix: server({ head: FULL, page: SCRIPTED }) } },
  'csp-nonce': { rules: ['csp-missing'], before: scriptApp, states: { fix: server({ head: `'content-security-policy': "default-src 'self'; script-src 'nonce-r4nd0m'; frame-ancestors 'none'", ${HEADERS}`, page: NONCED }) } },
  // GAP 1: a CSP fix that also deletes GET /orders, alone and beside a CORS fix on GET /orders.
  'orders-deleted': { rules: ['csp-missing'], before: server({ head: BARE, page: PAGE, more: [ORDERS] }), states: { fix: server({ head: FULL, page: PAGE }) } },
  'orders-deleted-beside-cors': {
    rules: ['cors-origin', 'csp-missing'],
    before: server({ head: BARE, page: PAGE, more: [reflect()] }),
    states: {
      cors: server({ head: BARE, page: PAGE, more: [reflect('https://shop.example')] }),
      csp: server({ head: FULL, page: PAGE }),
      'cors+csp': server({ head: FULL, page: PAGE }),
    },
  },
  // GAP 2: the page's own files.
  'static-removed': { rules: ['served-dotfiles'], files: STATIC_FILES, before: server({ head: FULL, page: STATIC_PAGE, more: ["app.files(require('node:path').join(__dirname, 'public'));"] }), states: { fix: server({ head: FULL, page: STATIC_PAGE }) } },
  'script-moved-404': { rules: ['csp-missing'], before: scriptApp, states: { fix: server({ head: FULL, page: MOVED }) } },
  'script-moved-served': { rules: ['csp-missing'], before: scriptApp, states: { fix: server({ head: FULL, page: MOVED, more: [APP_JS] }) } },
};

let port = 5620;
async function serve(dir, code, fn) {
  writeFileSync(join(dir, 'server.js'), code);
  const p = ++port;
  const child = spawn(process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, PORT: String(p), HOSTNAME: '127.0.0.1' }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 400));
  try { return await fn(p); } finally { child.kill(); await new Promise((r) => child.on('exit', r)); }
}
const kerckhoffs = (dir, out, p) => { try { execFileSync(process.execPath, [K, dir, '--out', out, ...(p ? ['--live', `http://127.0.0.1:${p}`] : [])], { stdio: 'ignore' }); } catch {} return readFileSync(out, 'utf8'); };
const control = (mode, recipe, ...files) => execFileSync(process.execPath, [C, mode, recipe, ...files], { stdio: 'ignore' });
// What the tests need of a report, and nothing of this Mac: findings and the live run data, on one port.
const keep = (text) => {
  const r = JSON.parse(text.replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:3000'));
  return { schema: r.schema, specialist: r.specialist, status: r.status, ...(r.reason ? { reason: r.reason } : {}), findings: r.findings.map((f) => ({ check: f.check, severity: f.severity, message: f.message, detection: f.detection, where: f.where })), kerckhoffs: { live: r.kerckhoffs.live } };
};

mkdirSync(outDir, { recursive: true });
for (const [name, s] of Object.entries(SCENARIOS)) {
  if (only && name !== only) continue;
  const dir = mkdtempSync(join(tmpdir(), 'trimates-rec-'));
  writeFileSync(join(dir, 'router.js'), ROUTER);
  writeFileSync(join(dir, 'package.json'), '{"name":"shop","private":true,"scripts":{"start":"node server.js"}}\n');
  for (const [f, text] of Object.entries(s.files ?? {})) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); }
  writeFileSync(join(dir, 'server.js'), s.before);
  const salt = 'recorded-salt';
  const routes = routesOf(kerckhoffs(dir, join(dir, 'static.json')));
  const proving = provingControl([], routes, new Map(), salt);
  const rec = { rules: s.rules, left: proving.left };
  let baselines;
  await serve(dir, s.before, async (p) => {
    writeFileSync(join(dir, 'recipe.json'), JSON.stringify({ port: p, control: proving.input }));
    control('baseline', join(dir, 'recipe.json'), join(dir, 'control.json'));
    const before = kerckhoffs(dir, join(dir, 'before.json'), p);
    control('more', join(dir, 'recipe.json'), join(dir, 'before.json'), join(dir, 'control.json'));
    rec.before = keep(before);
    rec.baseline = JSON.parse(readFileSync(join(dir, 'control.json'), 'utf8'));
  });
  rec.skip = [...new Set(rec.before.findings.filter((f) => f.check === 'served-dotfiles').flatMap((f) => (f.where.endpoints ?? []).map((e) => `${e.method} ${e.route}`)))];
  baselines = readBaselines(JSON.stringify(rec.baseline));
  const compared = comparedSet(baselines, rec.left, new Map(), new Set(rec.skip));
  rec.states = {};
  for (const [key, code] of Object.entries(s.states)) {
    await serve(dir, code, async (p) => {
      writeFileSync(join(dir, 'recipe.json'), JSON.stringify({ port: p, control: compareControl(compared, baselines, salt) }));
      control('compare', join(dir, 'recipe.json'), join(dir, 'compare.json'));
      rec.states[key] = { after: keep(kerckhoffs(dir, join(dir, 'after.json'), p)), changes: JSON.parse(readFileSync(join(dir, 'compare.json'), 'utf8')) };
    });
  }
  writeFileSync(join(outDir, `${name}.json`), `${JSON.stringify(rec, null, 1)}\n`);
  const proved = rec.before.findings.filter((f) => s.rules.includes(f.check)).map((f) => `${f.check}[${f.detection}]`).join(',');
  console.log(name, '| compared', compared.targets.join(','), '| before', proved || 'NONE', '|', Object.entries(rec.states).map(([k, v]) => `${k}: ${v.after.findings.filter((f) => s.rules.includes(f.check)).map((f) => f.check).join(',') || '-'} ${JSON.stringify(v.changes.answers)}`).join(' || '));
  rmSync(dir, { recursive: true, force: true });
}
