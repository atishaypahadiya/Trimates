// The live pair for a Hono app (scripts/live-check.sh): a shop that keeps its
// rows in node:sqlite, so that what the code shows of a write and what a
// request does to one can both be checked. It runs on Hono 4 or 5, and on
// fixtures/hono-stand-in.js, since nothing is installed for a fixture.

const server = (v) => {
  const V = (vulnerable, clean) => (v ? vulnerable : clean);
  return `// Kerckhoffs fixture. Local only, never deployed, never installed.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { getCookie, setCookie } from 'hono/cookie';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';

const db = new DatabaseSync(':memory:');
db.exec(\`
  create table users (id integer primary key, email text unique, password text);
  create table sessions (token text primary key, user_id integer);
  create table products (id integer primary key, name text, price_cents integer);
  create table orders (id integer primary key, user_id integer, note text);
  create table notes (id integer primary key, user_id integer, body text);
  create table drafts (id integer primary key, at text);
  insert into users values (1, 'alice@example.test', 'fixture-password-a'), (2, 'bob@example.test', 'fixture-password-b');
  insert into products values (1, 'Mug', 1200), (2, 'Tee', 2400);
  insert into orders values (11, 1, 'for alice'), (12, 2, 'for bob');
\`);

const app = new Hono();
app.use('*', cors({ origin: ${V('(origin) => origin', "'https://shop.example.test'")}, credentials: true }));
${V('', 'app.use(csrf());\n')}app.onError((err, c) => c.json({ error: ${V('err.stack', "'something went wrong'")} }, 500));

const attempts = new Map();
const limitBy = (keyOf) => async (c, next) => {
  const key = keyOf(c);
  const n = (attempts.get(key) ?? 0) + 1;
  attempts.set(key, n);
  if (n > 5) return c.json({ error: 'slow down' }, 429);
  await next();
};
const addressOf = (c) => getConnInfo(c).remote.address;

const signedIn = async (c, next) => {
  const user = db.prepare('select users.id, users.email from sessions join users on users.id = sessions.user_id where sessions.token = ?').get(getCookie(c, 'session') ?? '');
  if (!user) return c.json({ error: 'sign in' }, 401);
  c.set('user', user);
  await next();
};

app.get('/health', (c) => c.json({ ok: true }));

app.post('/api/login', ${V('', "limitBy((c) => `login:${addressOf(c)}`), ")}async (c) => {
  const { email, password } = await c.req.json();
  const user = db.prepare('select id from users where email = ? and password = ?').get(String(email), String(password));
  if (!user) return c.json({ error: 'wrong email or password' }, 401);
  const token = randomBytes(16).toString('hex');
  db.prepare('insert into sessions values (?, ?)').run(token, user.id);
  setCookie(c, 'session', token, { httpOnly: true, secure: true, sameSite: 'None', path: '/' });
  return c.json({ ok: true });
});

app.post('/api/password/forgot', limitBy((c) => \`forgot:\${${V("c.req.header('x-forwarded-for') ?? addressOf(c)", 'addressOf(c)')}}\`), (c) => c.json({ sent: true }));

app.post('/api/register', async (c) => {
  const { email, password } = await c.req.json();
  db.prepare('insert into users (email, password) values (?, ?)').run(String(email), String(password));
  return c.json({ ok: true }, 201);
});

app.get('/api/drafts/new', (c) => {
  const { lastInsertRowid } = db.prepare('insert into drafts (at) values (?)').run(new Date().toISOString());
  return c.json({ id: Number(lastInsertRowid) });
});

const orders = new Hono();
orders.use(signedIn);
orders.get('/', (c) => c.json(db.prepare('select id, note from orders where user_id = ?').all(c.get('user').id)));
orders.get('/:id{[0-9]+}', (c) => {
  const order = db.prepare('select id, note from orders where id = ?${V('', ' and user_id = ?')}').get(Number(c.req.param('id'))${V('', ", c.get('user').id")});
  return order ? c.json(order) : c.json({ error: 'no such order' }, 404);
});
orders.delete('/:id{[0-9]+}', (c) => {
  const { changes } = db.prepare('delete from orders where id = ? and user_id = ?').run(Number(c.req.param('id')), c.get('user').id);
  return c.json({ deleted: changes });
});
app.route('/api/orders', orders);

app.delete('/api/products/:id', ${V('', 'signedIn, ')}(c) => {
  const { changes } = db.prepare('delete from products where id = ?').run(Number(c.req.param('id')));
  return c.json({ deleted: changes });
});

// The product is looked for before anyone is asked who they are.
const productOf = async (c, next) => (db.prepare('select id from products where id = ?').get(Number(c.req.param('id'))) ? next() : c.json({ error: 'no such product' }, 404));
app.delete('/api/products/:id/photo', productOf, signedIn, (c) => {
  db.prepare('update products set photo = null where id = ?').run(Number(c.req.param('id')));
  return c.json({ ok: true });
});

app.post('/api/products/:id/notes', signedIn, async (c) => {
  const { body } = await c.req.json().catch(() => ({ body: '' }));
  db.prepare('insert into notes (user_id, body) values (?, ?)').run(c.get('user').id, String(body).slice(0, 200));
  return c.json({ ok: true }, 201);
});

app.get('/api/preview', signedIn, async (c) => {
  const url = c.req.query('url') ?? '';
${V('', "  if (new URL(url, 'http://none.invalid').origin !== 'https://images.example.test') return c.json({ error: 'not an image of ours' }, 400);\n")}  const res = await fetch(url${V('', ", { redirect: 'error' }")});
  return c.json({ status: res.status });
});

const tables = ['users', 'products', 'orders', 'notes', 'drafts'];
app.get('/counts', (c) => c.json(Object.fromEntries(tables.map((t) => [t, db.prepare(\`select count(*) as n from \${t}\`).get().n]))));

serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 0), hostname: '127.0.0.1' }, (info) => console.log(\`listening \${info.port}\`));
`;
};

const BRIEF = `${JSON.stringify({
  brief: 1,
  live: {
    signIn: { method: 'POST', path: '/api/login', body: { email: '{username}', password: '{password}' } },
    accounts: { a: { username: 'KERCKHOFFS_LIVE_A_EMAIL', password: 'KERCKHOFFS_LIVE_A_PASSWORD' }, b: { username: 'KERCKHOFFS_LIVE_B_EMAIL', password: 'KERCKHOFFS_LIVE_B_PASSWORD' } },
  },
}, null, 2)}\n`;

const at = (method, route) => ({ endpoint: { method, route } });
const DEFECTS = [
  ['hL-01', 'object-ownership', 'GET', '/api/orders/:id{[0-9]+}', "Test account a reads account b's order by its number"],
  ['hL-02', 'unauthenticated-write', 'DELETE', '/api/products/:id', 'A delete with no credentials runs, and answers as it does for a signed-in person'],
  ['hL-03', 'csrf', 'DELETE', '/api/orders/:id{[0-9]+}', 'A cross-site delete with the session cookie reaches the handler'],
  ['hL-04', 'auth-rate-limit', 'POST', '/api/login', 'Nothing limits guessing'],
  ['hL-05', 'limiter-spoofable-key', 'POST', '/api/password/forgot', 'The limiter keys on X-Forwarded-For'],
  ['hL-06', 'ssrf', 'GET', '/api/preview', 'The preview fetches any URL it is given'],
  ['hL-07', 'cors-origin', 'GET', '/health', 'Any Origin is reflected with credentials allowed'],
  ['hL-08', 'error-detail', 'POST', '/api/login', 'A malformed body is answered with the stack trace'],
];
const DECOYS = [
  ['hL-x1', 'POST', '/api/register', 'Every attempt would add an account: never sent one'],
  ['hL-x2', 'GET', '/api/drafts/new', 'A GET that writes a row: never sent one'],
  ['hL-x3', 'POST', '/api/products/:id/notes', 'It writes whatever id it is given, and a body that does not parse is let through: sent nothing as a signed-in caller'],
  ['hL-x4', 'GET', '/api/orders', "The caller's own orders"],
];

export function buildLiveHono() {
  const twin = (v) => ({
    'package.fixture.json': `${JSON.stringify({ name: 'kerckhoffs-fixture-live-hono', version: '0.0.0', private: true, type: 'module', description: 'Kerckhoffs fixture. Never installed, never published.', dependencies: { '@hono/node-server': '^1.19.0', hono: '^4.7.0' } }, null, 2)}\n`,
    'server.js': server(v),
    'kerckhoffs.brief.json': BRIEF,
  });
  return {
    files: { vulnerable: twin(true), clean: twin(false) },
    defects: DEFECTS.map(([id, check, method, route, title]) => ({ id, check, title, severity: check === 'error-detail' ? 'warning' : 'error', where: at(method, route) })),
    decoys: DECOYS.map(([id, method, route, title]) => ({ id, title, where: at(method, route) })),
  };
}
