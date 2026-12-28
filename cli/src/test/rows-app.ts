import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// One route that gives every row, one that asks a view no reader of the code can see the limit of, one that looks rows
// up by a column with no index, and one behind a sign-in.
const SERVER = `import Fastify from 'fastify';
import { pool } from './db.js';

const app = Fastify();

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
  if (!request.headers.authorization) return reply.code(401).send({ error: 'sign in' });
  return (await pool.query('select id, total from ledger order by id')).rows;
});

await app.listen({ port: Number(process.env.PORT ?? 3000), host: '127.0.0.1' });
`;
const DB = `import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, statement_timeout: 5000, connectionTimeoutMillis: 2000 });
`;
const TABLES = `create table owners (id serial primary key, name text not null);
create table goods (id serial primary key, owner_id int not null references owners (id), name text not null);
create table events (id serial primary key, kind text not null);
create table ledger (id serial primary key, total int not null);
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
