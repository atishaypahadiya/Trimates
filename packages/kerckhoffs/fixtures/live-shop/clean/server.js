// Kerckhoffs fixture. Local only, never deployed, never installed.
import { readFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createApp } from './server/router.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const app = createApp();
const USERS = [{ id: 'u-alice', email: 'alice@example.test', password: 'fixture-password-a' }, { id: 'u-bob', email: 'bob@example.test', password: 'fixture-password-b' }];
const SERVICE_KEY = randomBytes(16).toString('hex');
const SPACES = { garden: { name: 'Garden' } };
const PRODUCTS = { mug: { id: 'mug', name: 'Mug', priceCents: 1200 }, tee: { id: 'tee', name: 'Tee', priceCents: 2400 } };
const ORDERS = [{ id: 'o-alice-1', userId: 'u-alice', productId: 'mug', quantity: 1, totalCents: 1200, status: 'paid' }, { id: 'o-bob-1', userId: 'u-bob', productId: 'tee', quantity: 2, totalCents: 4800, status: 'paid' }];
const SESSIONS = new Map();
const userOf = (req) => SESSIONS.get((req.headers.cookie ?? '').match(/(?:^|; )session=([^;]+)/)?.[1]) ?? null;
const requireUser = async (req, res, next) => { req.user = userOf(req); if (!req.user) return res.json(401, { error: 'sign in' }); await next(); };
// Attempts per key; over max, 429.
const limiter = (keyOf, max) => { const seen = new Map(); return async (req, res, next) => { const k = keyOf(req); const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); if (n > max) return res.json(429, { error: 'too many attempts' }); await next(); }; };
const resetLimiter = limiter((req) => req.socket.remoteAddress, 5);
const loginLimiter = limiter((req) => req.socket.remoteAddress, 10);
// Attempts per account: each after the third waits 25 ms more than the
// last, up to a second, and none is ever refused.
const slowDown = () => { const seen = new Map(); return async (req, res, next) => { const k = String(req.body.email ?? ''); const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); await new Promise((done) => setTimeout(done, Math.min(Math.max(0, n - 3) * 25, 1000))); await next(); }; };
// Counts attempts per address in RateLimit-Limit, -Remaining and -Reset,
// and refuses only after 1000 in an hour.
const countedLimiter = () => { const seen = new Map(); return async (req, res, next) => { const k = req.socket.remoteAddress; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); res.setHeader('RateLimit-Limit', '1000'); res.setHeader('RateLimit-Remaining', String(Math.max(0, 1000 - n))); res.setHeader('RateLimit-Reset', '3600'); if (n > 1000) return res.json(429, { error: 'too many attempts' }); await next(); }; };
// Counts attempts per address in the single RateLimit field, and
// refuses only after 1000 in an hour.
const codeLimiter = () => { const seen = new Map(); return async (req, res, next) => { const k = req.socket.remoteAddress; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); res.setHeader('RateLimit', `"sign-in-code";r=${Math.max(0, 1000 - n)};t=3600`); res.setHeader('RateLimit-Policy', '"sign-in-code";q=1000;w=3600'); if (n > 1000) return res.json(429, { error: 'too many attempts' }); await next(); }; };
// Attempts per address: each after the third waits 20 ms more than the
// last, up to 200 ms, and none is ever refused.
const cappedDelay = () => { const seen = new Map(); return async (req, res, next) => { const k = req.socket.remoteAddress; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); await new Promise((done) => setTimeout(done, Math.min(Math.max(0, n - 3) * 20, 200))); await next(); }; };

// Headers on every response.
app.use(async (req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'nonce-kerckhoffsfixture' 'strict-dynamic'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  await next();
});

// CORS.
app.use(async (req, res, next) => {
  const origin = req.headers.origin;
  if (origin === `http://${req.headers.host}`) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Access-Control-Allow-Credentials', 'true'); }
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  await next();
});

// Cross-site writes are refused: Origin must be this site.
app.use(async (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return res.json(403, { error: 'cross-site request' });
  await next();
});

// Static files.
app.use(async (req, res, next) => {
  if (req.method !== 'GET') return next();
  if (req.path.split('/').some((p) => p.startsWith('.'))) return next();
  const file = join(HERE, 'public', req.path === '/' ? 'index.html' : req.path);
  let body;
  try { body = await readFile(file); } catch { return next(); }
  res.writeHead(200, { 'content-type': extname(file) === '.html' ? 'text/html; charset=utf-8' : 'text/plain' });
  res.end(body);
});

app.get('/admin', async (req, res) => {
  // The policy is the one every response gets.
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><title>Admin</title><p>Sign in to manage the shop.</p>\n');
});

app.get('/api/health', async (req, res) => res.json(200, { ok: true }));

app.post('/api/login', loginLimiter, async (req, res) => {
  const user = USERS.find((u) => u.email === req.body.email && u.password === req.body.password);
  if (!user) return res.json(401, { error: 'wrong email or password' });
  const token = randomBytes(16).toString('hex');
  SESSIONS.set(token, user);
  res.setHeader('Set-Cookie', `session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax`);
  res.json(200, { ok: true });
});

app.post('/api/password/forgot', resetLimiter, async (req, res) => res.json(200, { sent: true }));

app.post('/api/otp/verify', slowDown(), async (req, res) => res.json(401, { error: 'wrong code' }));

app.post('/api/magic-link', countedLimiter(), async (req, res) => res.json(200, { sent: true }));

app.post('/api/sign-in/code', codeLimiter(), async (req, res) => res.json(200, { sent: true }));

app.post('/api/token', cappedDelay(), async (req, res) => res.json(401, { error: 'wrong email or password' }));

app.get('/api/me', requireUser, async (req, res) => res.json(200, { id: req.user.id, email: req.user.email }));

app.get('/api/orders', requireUser, async (req, res) => res.json(200, ORDERS.filter((o) => o.userId === req.user.id)));

app.get('/api/orders/:id', requireUser, async (req, res) => {
  const order = ORDERS.find((o) => o.id === req.params.id && o.userId === req.user.id);
  if (!order) return res.json(404, { error: 'no such order' });
  res.json(200, order);
});

app.post('/api/orders', requireUser, async (req, res) => {
  if (req.bodyError) return res.json(400, { error: 'the body is not JSON' });
  const product = PRODUCTS[req.body.productId];
  if (!product) return res.json(400, { error: 'no such product' });
  const quantity = req.body.quantity;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) return res.json(400, { error: 'quantity must be 1 to 100' });
  const order = { id: `o-${randomBytes(4).toString('hex')}`, userId: req.user.id, productId: product.id, quantity, totalCents: product.priceCents * quantity, status: 'pending' };
  ORDERS.push(order);
  res.json(201, order);
});

app.patch('/api/orders/:id', requireUser, async (req, res) => {
  const order = ORDERS.find((o) => o.id === req.params.id && o.userId === req.user.id);
  if (order && typeof req.body.note === 'string') order.note = req.body.note.slice(0, 200);
  res.json(200, { updated: order ? 1 : 0 });
});

app.delete('/api/addresses/:id', requireUser, async (req, res) => res.json(200, { deleted: 0 }));

app.get('/api/products/:id', async (req, res) => {
  const product = PRODUCTS[req.params.id];
  if (!product) return res.json(404, { error: 'no such product' });
  res.json(200, product);
});

app.delete('/api/products/:id', requireUser, async (req, res) => {
  const deleted = PRODUCTS[req.params.id] ? 1 : 0;
  delete PRODUCTS[req.params.id];
  res.json(200, { deleted });
});

// Told nothing but 404, a stranger does not learn that the route is there.
const onlyOurServices = async (req, res, next) => (req.headers['x-service-key'] === SERVICE_KEY ? next() : res.json(404, { error: 'not found' }));
app.delete('/api/service/users/:id', onlyOurServices, async (req, res) => res.json(200, { deleted: 0 }));

const spaceOf = async (req, res, next) => (SPACES[req.params.space] ? next() : res.json(404, { error: 'no such space' }));
app.delete('/api/spaces/:space/items/:id', spaceOf, requireUser, async (req, res) => res.json(200, { deleted: 0 }));
let copies = 0;
app.post('/api/products/:id/copies', requireUser, async (req, res) => res.json(201, { id: ++copies, at: new Date().toISOString(), createdBy: req.user?.id ?? null }));
app.post('/api/products/:id/restock', async (req, res) => res.json(200, { ok: true, queued: userOf(req) !== null }));
// Open to everyone, and meant to be.
app.post('/api/spaces/:space/join', async (req, res) => res.json(200, { joined: false }));
app.delete('/api/coupons/:id', async (req, res) => res.json(200, { ok: false, error: 'sign in first' }));

app.post('/api/preview', requireUser, async (req, res) => {
  let url;
  try { url = new URL(String(req.body.url)); } catch { return res.json(400, { error: 'not a URL' }); }
  if (url.protocol !== 'https:' || url.host !== 'images.shop.example') return res.json(400, { error: 'only images.shop.example' });
  const page = await fetch(url, { redirect: 'error' });
  const title = (await page.text()).match(/<title>([^<]*)/)?.[1] ?? '';
  res.json(200, { title });
});

app.listen(Number(process.env.PORT ?? 0), '127.0.0.1');
