// Kerckhoffs fixture. Local only, never deployed, never installed.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';

const db = new DatabaseSync(':memory:');
db.exec(`
  create table users (id integer primary key, email text unique, password text);
  create table sessions (token text primary key, user_id integer);
  create table products (id integer primary key, name text, price_cents integer);
  create table orders (id integer primary key, user_id integer, note text);
  create table notes (id integer primary key, user_id integer, body text);
  create table drafts (id integer primary key, at text);
  insert into users values (1, 'alice@example.test', 'fixture-password-a'), (2, 'bob@example.test', 'fixture-password-b');
  insert into products values (1, 'Mug', 1200), (2, 'Tee', 2400);
  insert into orders values (11, 1, 'for alice'), (12, 2, 'for bob');
`);

const app = Fastify();
app.register(cookie);
app.register(cors, { origin: 'https://shop.example.test', methods: ['GET', 'POST', 'DELETE'], credentials: true });
app.addHook('onRequest', async (request, reply) => {
  const { origin } = request.headers;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && origin !== 'https://shop.example.test') return reply.code(403).send({ error: 'not from here' });
});
app.setErrorHandler((error, request, reply) => reply.code(error.statusCode ?? 500).send({ error: 'something went wrong' }));

const attempts = new Map();
const limitBy = (keyOf) => async (request, reply) => {
  const key = keyOf(request);
  const n = (attempts.get(key) ?? 0) + 1;
  attempts.set(key, n);
  if (n > 5) return reply.code(429).send({ error: 'slow down' });
};

app.decorateRequest('user', null);
const signedIn = async (request, reply) => {
  const user = db.prepare('select users.id, users.email from sessions join users on users.id = sessions.user_id where sessions.token = ?').get(request.cookies.session ?? '');
  if (!user) return reply.code(401).send({ error: 'sign in' });
  request.user = user;
};

const credentials = { body: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', maxLength: 200 }, password: { type: 'string', maxLength: 200 } } } };

app.get('/health', async () => ({ ok: true }));

app.post('/api/login', { schema: credentials, onRequest: limitBy((request) => `login:${request.ip}`) }, async (request, reply) => {
  const { email, password } = request.body;
  const user = db.prepare('select id from users where email = ? and password = ?').get(email, password);
  if (!user) return reply.code(401).send({ error: 'wrong email or password' });
  const token = randomBytes(16).toString('hex');
  db.prepare('insert into sessions values (?, ?)').run(token, user.id);
  reply.setCookie('session', token, { httpOnly: true, sameSite: 'lax', path: '/' });
  return { ok: true };
});

app.post('/api/password/forgot', { onRequest: limitBy((request) => `forgot:${request.ip}`) }, async () => ({ sent: true }));

app.post('/api/register', { schema: credentials }, async (request, reply) => {
  const { email, password } = request.body;
  db.prepare('insert into users (email, password) values (?, ?)').run(email, password);
  return reply.code(201).send({ ok: true });
});

app.get('/api/drafts/new', async () => {
  const { lastInsertRowid } = db.prepare('insert into drafts (at) values (?)').run(new Date().toISOString());
  return { id: Number(lastInsertRowid) };
});

app.register(async (orders) => {
  orders.addHook('onRequest', signedIn);
  orders.get('/', async (request) => db.prepare('select id, note from orders where user_id = ?').all(request.user.id));
  orders.get('/:id(^\\d+$)', async (request, reply) => {
    const order = db.prepare('select id, note from orders where id = ? and user_id = ?').get(Number(request.params.id), request.user.id);
    return order ?? reply.code(404).send({ error: 'no such order' });
  });
  orders.delete('/:id(^\\d+$)', async (request, reply) => {
    const { changes } = db.prepare('delete from orders where id = ? and user_id = ?').run(Number(request.params.id), request.user.id);
    return changes ? { ok: true } : reply.code(404).send({ error: 'no such order' });
  });
}, { prefix: '/api/orders' });

app.delete('/api/products/:id', { onRequest: signedIn }, async (request, reply) => {
  const { changes } = db.prepare('delete from products where id = ?').run(Number(request.params.id));
  return changes ? { ok: true } : reply.code(404).send({ error: 'no such product' });
});

app.post('/api/products/:id/notes', { onRequest: signedIn }, async (request, reply) => {
  db.prepare('insert into notes (user_id, body) values (?, ?)').run(request.user.id, String(request.body?.body).slice(0, 200));
  return reply.code(201).send({ ok: true });
});

app.get('/api/preview', { onRequest: signedIn }, async (request, reply) => {
  const url = request.query.url ?? '';
  if (new URL(url, 'http://none.invalid').origin !== 'https://images.example.test') return reply.code(400).send({ error: 'not an image of ours' });
  const res = await fetch(url, { redirect: 'error' });
  return { status: res.status };
});

const tables = ['users', 'products', 'orders', 'notes', 'drafts'];
app.get('/counts', async () => Object.fromEntries(tables.map((t) => [t, db.prepare(`select count(*) as n from ${t}`).get().n])));

await app.listen({ port: Number(process.env.PORT ?? 0), host: '127.0.0.1' });
console.log(`listening ${app.server.address().port}`);
