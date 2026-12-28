import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// One route that gives every row, one that asks a view no reader of the code can see the limit of, one that looks rows
// up by a column with no index, a pool whose queries may wait for ever, and one behind a sign-in nobody can pass. With an account of its own, one user can read
// another's note, and not another's letter.
const SERVER = `import Fastify from 'fastify';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { pool } from './db.js';

const app = Fastify();
const hashed = (password, salt) => scryptSync(password, salt, 32).toString('hex');

async function whoAsks(request, reply) {
  const token = (request.headers.authorization ?? '').replace('Bearer ', '');
  const { rows } = await pool.query('select user_id from sessions where token = $1', [token]);
  if (!rows[0]) return reply.code(401).send({ error: 'sign in' });
  request.userId = rows[0].user_id;
}

app.post('/register', { schema: { body: { type: 'object', required: ['email', 'password', 'nickname'], properties: { email: { type: 'string' }, password: { type: 'string', minLength: 10 }, nickname: { type: 'string' } } } } }, async function register(request, reply) {
  const { email, password, nickname } = request.body;
  const salt = randomBytes(8).toString('hex');
  await pool.query('insert into users (email, nickname, salt, hash) values ($1, $2, $3, $4)', [email, nickname, salt, hashed(password, salt)]);
  return reply.code(201).send({ ok: true });
});

app.post('/login', async function login(request, reply) {
  const { rows } = await pool.query('select id, salt, hash from users where email = $1', [request.body.email]);
  const known = rows[0] && timingSafeEqual(Buffer.from(hashed(request.body.password, rows[0].salt)), Buffer.from(rows[0].hash));
  if (!known) return reply.code(401).send({ error: 'wrong email or password' });
  const token = randomBytes(24).toString('hex');
  await pool.query('insert into sessions (token, user_id) values ($1, $2)', [token, rows[0].id]);
  return { token };
});

app.get('/notes', { preHandler: whoAsks }, async function listNotes(request) {
  return (await pool.query('select id, body from notes where user_id = $1 order by id limit 50', [request.userId])).rows;
});

app.get('/notes/:id', { preHandler: whoAsks }, async function oneNote(request, reply) {
  const { rows } = await pool.query('select id, body from notes where id = $1', [request.params.id]);
  return rows[0] ?? reply.code(404).send({ error: 'no such note' });
});

app.get('/letters', { preHandler: whoAsks }, async function listLetters(request) {
  return (await pool.query('select id, body from letters where user_id = $1 order by id limit 50', [request.userId])).rows;
});

app.get('/letters/:id', { preHandler: whoAsks }, async function oneLetter(request, reply) {
  const { rows } = await pool.query('select id, body from letters where id = $1 and user_id = $2', [request.params.id, request.userId]);
  return rows[0] ?? reply.code(404).send({ error: 'no such letter' });
});

app.get('/events', async function listEvents() {
  return (await pool.query('select id, kind from events order by id desc')).rows;
});

app.get('/latest', async function listLatest() {
  return (await pool.query('select id, kind from latest_events')).rows;
});

app.get('/owners/:id/goods', async function ownerGoods(request) {
  return (await pool.query('select id, name from goods where owner_id = $1 order by id limit 50', [request.params.id])).rows;
});

app.get('/ledger', async function listLedger(request, reply) {
  if (request.headers['x-ledger'] !== process.env.LEDGER_KEY) return reply.code(401).send({ error: 'sign in' });
  return (await pool.query('select id, total from ledger order by id')).rows;
});

await app.listen({ port: Number(process.env.PORT ?? 3000), host: '127.0.0.1' });
`;
const DB = `import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 2000 });
`;
const TABLES = `create table owners (id serial primary key, name text not null);
create table goods (id serial primary key, owner_id int not null references owners (id), name text not null);
create table events (id serial primary key, kind text not null);
create table ledger (id serial primary key, total int not null);
create table users (id serial primary key, email text not null unique, nickname text not null, salt text not null, hash text not null);
create table sessions (token text primary key, user_id int not null references users (id));
create table notes (id serial primary key, user_id int not null references users (id), body text not null);
create table letters (id serial primary key, user_id int not null references users (id), body text not null);
create index notes_user on notes (user_id);
create index letters_user on letters (user_id);
create index sessions_user on sessions (user_id);
create view latest_events as select id, kind from events order by id desc limit 50;
`;
const MIGRATE = `import { readFileSync } from 'node:fs';
import { pool } from '../src/db.js';

await pool.query(readFileSync(new URL('../migrations/001_init.sql', import.meta.url), 'utf8'));
await pool.end();
`;
const SEED = `import { pool } from '../src/db.js';

await pool.query("insert into owners (name) select 'owner ' || g from generate_series(1, 4) g");
await pool.query("insert into goods (owner_id, name) select 1 + g % 4, 'good ' || g from generate_series(1, 12) g");
await pool.query("insert into events (kind) select 'kind' from generate_series(1, 60) g");
await pool.query("insert into users (email, nickname, salt, hash) select 'user' || g || '@example.com', 'user ' || g, 'x', 'y' from generate_series(1, 3) g");
await pool.query("insert into notes (user_id, body) select 1 + g % 3, 'note ' || g from generate_series(1, 6) g");
await pool.query("insert into letters (user_id, body) select 1 + g % 3, 'letter ' || g from generate_series(1, 6) g");
await pool.query('insert into ledger (total) select g from generate_series(1, 5) g');
await pool.end();
`;
export const ROWS_APP: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'rows', private: true, type: 'module', scripts: { start: 'node src/server.js', 'db:migrate': 'node scripts/migrate.js', 'db:seed': 'node scripts/seed.js' }, dependencies: { fastify: '5.6.2', pg: '8.23.1' } }, null, 2),
  '.env.example': 'DATABASE_URL=postgres://user:password@localhost:5432/rows\nPORT=3000\n',
  'src/server.js': SERVER,
  'src/db.js': DB,
  'migrations/001_init.sql': TABLES,
  'scripts/migrate.js': MIGRATE,
  'scripts/seed.js': SEED,
};

export function rowsApp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-rows-')));
  const project = join(root, 'rows');
  for (const [path, text] of Object.entries(ROWS_APP)) {
    mkdirSync(join(project, path, '..'), { recursive: true });
    writeFileSync(join(project, path), text);
  }
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '-m', 'rows']]) execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project });
  return { root, project };
}
