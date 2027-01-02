import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { createServer as plain } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGzip, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { give } from '../../vmrun/guest/accounts.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { rowsOf, text, askedBy, claim, count, endsLoose, fill, flows, get, getWhenLet, pageFiles, readsIn, refusal, tableOf, hold, waits } from '../../vmrun/guest/count.mjs';

// A real Postgres, 16 or later: the one GitHub's Ubuntu has, or one named here, which has to be there. Without one these are skipped.
const BINS = process.env.TRIMATES_POSTGRES ? [process.env.TRIMATES_POSTGRES] : ['/usr/lib/postgresql/17/bin', '/usr/lib/postgresql/16/bin'].filter((b): b is string => Boolean(b && existsSync(join(b, 'initdb'))));
const PSQL = process.env.TRIMATES_PSQL || ['/usr/bin/psql', '/opt/homebrew/opt/libpq/bin/psql'].find((p): p is string => Boolean(p && existsSync(p)));
const MARK = 'a'.repeat(32);

describe('the claim on a database', () => {
  const url = 'postgresql://app:app@127.0.0.1:5432/app';
  const refused = (over: object) => {
    try {
      claim({ url, mark: MARK, psql: '/usr/bin/false', ...over });
    } catch (error) {
      return (error as Error).message;
    }
    return undefined;
  };
  it('is refused before anything is asked when a setting of the app names another database', () => {
    for (const DATABASE_URL of ['postgres://u:p@db.example.com/app', 'postgresql://app:app@10.0.0.5:5432/app', 'postgres://app:app@127.0.0.1:5433/app', 'postgres://app:app@127.0.0.1:5432/other', 'postgres://app:app@127.0.0.1:5432/app?host=db.example.com', 'POSTGRES://u:p@db.example.com/app', 'postgres:///app?host=/tmp'])
      expect([DATABASE_URL, refused({ env: { DATABASE_URL } })]).toEqual([DATABASE_URL, "DATABASE_URL names another database than the copy's own"]);
    expect(refused({ env: { OTHER: 'x', READ_REPLICA: 'postgres://u:p@db.example.com/app' } })).toContain('READ_REPLICA names another database');
    expect(refused({ env: { PGHOST: 'db.example.com' } })).toContain('PGHOST names another machine');
  });
  it('is refused for an address off this machine, without a mark, and where the database does not answer with it', () => {
    for (const own of ['postgres://app:app@db.example.com/app', 'postgres://app:app@localhost/app', 'mysql://app:app@127.0.0.1/app', '']) expect(refused({ url: own })).toBe('the database is not on 127.0.0.1');
    for (const mark of [undefined, '', 'a', "x' or true"]) expect(refused({ mark })).toContain('no mark');
    expect(refused({ env: { DATABASE_URL: 'postgres://app:app@localhost:5432/app?schema=public' } })).toContain('could not be asked');
  });
  it('is the only way to fill a table', () => {
    expect(() => fill({ url, stats: url, psql: '/usr/bin/true' }, { schema: 'public', table: 't', columns: [], unique: [], links: [] }, 10)).toThrow('only to a database that was claimed');
  });
});

describe('what an answer and a plan say', () => {
  it('quotes a value so that no backslash in it can end the quote, whatever the database is set to', () => {
    expect(text("o'hara")).toBe("E'o''hara'");
    expect(text("\\' ; \\! id")).toBe("E'\\\\'' ; \\\\! id'");
  });

  it('measures the scripts and styles of the app’s own start page, asked for compressed, and says what it asked for', async () => {
    const big = 'let a = 1;\n'.repeat(3000);
    const html = '<!doctype html><head><!-- <script src="/old.js"></script> --><link rel=stylesheet href="/app.css"><link rel="icon" href="/icon.svg"><script type="module" src="assets/app.js?v=2"></script><script src="https://cdn.example.com/x.js"></script><script src="/gone.js"></script></head>';
    const seen: string[] = [];
    const site = createServer((q, s) => {
      seen.push(`${q.url} ${q.headers['accept-encoding'] ?? '-'}`);
      const say = (type: string, body: string | Buffer, more = {}) => void s.writeHead(200, { 'content-type': type, ...more }).end(body);
      if (q.url === '/') return void s.writeHead(302, { location: '/app/' }).end();
      if (q.url === '/app/assets/app.js?v=2') return say('text/javascript', big);
      if (q.url === '/app.css') return say('text/css', gzipSync(big), { 'content-encoding': 'gzip' });
      return say('text/html; charset=utf-8', html);
    });
    await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
    try {
      const { files } = await pageFiles(`http://127.0.0.1:${(site.address() as { port: number }).port}`);
      expect(files).toEqual([
        { path: '/app.css', bytes: gzipSync(big).length, text: true, packed: true, asked: 'gzip, br' },
        { path: '/app/assets/app.js', bytes: big.length, text: true, packed: false, asked: 'gzip, br' },
      ]);
      expect(seen).toContain('/app.css gzip, br');
      expect(seen.join()).not.toMatch(/old\.js|icon\.svg/);
    } finally { site.close(); }
  });

  it('does not take the files of a page for all of them where the page itself was not read to its end', async () => {
    const script = '<script src="/a.js"></script>';
    const pages = { whole: script, long: `${script}${' '.repeat(2 * 1024 * 1024)}<script src="/b.js"></script>`, cut: script };
    for (const [name, want] of [['whole', true], ['long', false], ['cut', false]] as const) {
      const site = createServer((q, s) => {
        if (q.url !== '/') return void s.writeHead(200, { 'content-type': 'text/javascript' }).end('a();');
        s.writeHead(200, { 'content-type': 'text/html', ...(name === 'cut' ? { 'content-length': '9000' } : {}) });
        if (name === 'cut') return void s.write(pages.cut, () => s.destroy());
        s.end(pages[name]);
      });
      await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
      try {
        const got = await pageFiles(`http://127.0.0.1:${(site.address() as { port: number }).port}`);
        expect([name, got.files.length, got.whole]).toEqual([name, 1, want]);
      } finally { site.close(); }
    }
  });

  it('tells a live stream that arrives from one that is packed and stands still', async () => {
    const live = createServer((q, s) => {
      const beat = ': here\n\n';
      if (q.url === '/silent') return void s.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders();
      if (q.url === '/plain') return void s.writeHead(200, { 'content-type': 'text/event-stream' }).write(beat);
      s.writeHead(200, { 'content-type': 'text/event-stream', 'content-encoding': 'gzip' });
      const pack = createGzip();
      pack.pipe(s);
      pack.write(beat);
      if (q.url === '/flushed') pack.flush();
    });
    await new Promise<void>((ok) => live.listen(0, '127.0.0.1', ok));
    const at = `http://127.0.0.1:${(live.address() as { port: number }).port}`;
    try {
      expect(await Promise.all(['/plain', '/flushed', '/held', '/silent'].map((p) => flows(at, p, {}, 700)))).toEqual([true, true, false, false]);
    } finally { live.closeAllConnections(); live.close(); }
  });

  it('ends a request at its time, also where the answer keeps sending and never ends', async () => {
    const app = createServer((q, s) => {
      if (q.url === '/quick') return void s.end('ok');
      if (q.url === '/hangs') return;
      s.writeHead(200, { 'content-type': 'text/event-stream' }).write(': here\n\n');
      const beat = setInterval(() => s.write(': here\n\n'), 50);
      s.on('close', () => clearInterval(beat));
    });
    await new Promise<void>((up) => app.listen(0, '127.0.0.1', up));
    const at = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
    try {
      const [quick, hangs, stream] = await Promise.all(['/quick', '/hangs', '/stream'].map((path) => get(at, path, {}, 400)));
      expect(refusal(quick)).toBeUndefined();
      expect(refusal(hangs)).toEqual({ silent: true, why: 'it did not answer' });
      expect(refusal(stream)).toEqual({ endless: true, why: 'it began an answer and did not end it' });
    } finally {
      app.closeAllConnections();
      await new Promise((down) => app.close(down));
    }
  });

  it('waits as long as the app says when it asks too often, and gives up where that does not help', async () => {
    const plan: Record<string, (n: number) => [number, Record<string, string>?]> = {
      '/soon': (n) => (n === 1 ? [429, { 'retry-after': '1' }] : [200]),
      '/reset': (n) => (n === 1 ? [429, { 'ratelimit-reset': '1' }] : [200]),
      '/both': (n) => (n === 1 ? [429, { ratelimit: 'limit=120, remaining=0, reset=1' }] : [200]),
      '/at': (n) => (n === 1 ? [429, { 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 1) }] : [200]),
      '/late': () => [429, { 'retry-after': '900' }],
      '/silent': () => [429],
      '/never': () => [429, { 'retry-after': '1' }],
      '/after': () => [429, { 'retry-after': '1' }],
    };
    const times: Record<string, number> = {};
    const app = createServer((q, s) => {
      const n = (times[q.url!] = (times[q.url!] ?? 0) + 1);
      const [status, headers] = plan[q.url!]!(n);
      s.writeHead(status, headers).end('{}');
    });
    await new Promise<void>((up) => app.listen(0, '127.0.0.1', up));
    const at = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
    try {
      const lets = waits(Date.now() + 60_000);
      for (const p of ['/soon', '/reset', '/both', '/at']) expect([p, await getWhenLet(at, p, {}, 1000, lets)]).toMatchObject([p, { status: 200, waited: true }]);
      expect(await getWhenLet(at, '/late', {}, 1000, lets)).toMatchObject({ status: 429, spent: true });
      expect((await getWhenLet(at, '/silent', {}, 1000, lets)).status).toBe(429);
      expect((await getWhenLet(at, '/soon', {}, 1000, waits(Date.now() + 500))).status).toBe(200);
      expect((await getWhenLet(at, '/never', {}, 1000, lets)).status).toBe(429);
      expect((await getWhenLet(at, '/never', {}, 1000, lets)).status).toBe(429);
      // It did not help twice, so nothing waits again.
      expect((await getWhenLet(at, '/after', {}, 1000, lets)).status).toBe(429);
      expect(times).toEqual({ '/soon': 3, '/reset': 2, '/both': 2, '/at': 2, '/late': 1, '/silent': 1, '/never': 4, '/after': 1 });
      times['/soon'] = 0;
      expect((await getWhenLet(at, '/soon', {}, 1000, waits(Date.now() + 500))).status).toBe(429);
    } finally {
      app.close();
    }
  }, 20_000);
  it('gets every answer of an app that lets few requests in at a time, until the time for waits is used up', async () => {
    let from = 0;
    let had = 0;
    const app = createServer((_, s) => {
      if (Date.now() - from >= 1000) { from = Date.now(); had = 0; }
      if (++had > 3) s.writeHead(429, { 'retry-after': '1' }).end();
      else s.end('{}');
    });
    await new Promise<void>((up) => app.listen(0, '127.0.0.1', up));
    const at = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
    const ask = async (lets: ReturnType<typeof waits>) => {
      const got: { status: number }[] = [];
      for (let i = 0; i < 11; i++) got.push(await getWhenLet(at, '/', {}, 1000, lets));
      return got;
    };
    try {
      expect((await ask(waits(Date.now() + 60_000))).map((a) => a.status)).toEqual(Array(11).fill(200));
      const short = await ask(waits(Date.now() + 60_000, 2000));
      expect(short.at(-1)).toMatchObject({ status: 429, spent: true });
      expect(refusal(short.at(-1)!)).toEqual({ why: 'it answered 429, too many requests, and there was no time left to wait for it' });
    } finally {
      app.close();
    }
  }, 20_000);
  it('tells a sign-in from any other refusal', () => {
    expect(refusal({ status: 200, to: '' })).toBeUndefined();
    for (const r of [{ status: 401, to: '' }, { status: 403, to: '' }, { status: 302, to: '/login?next=/x' }, { status: 307, to: 'https://x/sign-in' }]) expect(refusal(r)).toMatchObject({ signIn: true });
    for (const r of [{ status: 302, to: '/home' }, { status: 404, to: '' }, { status: 500, to: '' }, { status: 0, to: '' }]) expect(refusal(r)).not.toHaveProperty('signIn');
  });
  it('does not ask for a sign-in of somebody who is signed in', () => {
    expect(refusal({ status: 403, to: '' }, true)).toEqual({ rights: true, why: 'it turned away the person made here, who was signed in (403)' });
    expect(refusal({ status: 401, to: '' }, true)).toMatchObject({ signIn: true });
  });
  it('knows when a limit cuts where two rows can be equal in the order', () => {
    const lists = { schema: 'public', table: 'lists', columns: [{ name: 'id', n: 1 }, { name: 'made_at', n: 2 }], unique: [{ cols: [1], key: true }] };
    const scan = { 'Node Type': 'Seq Scan', 'Relation Name': 'lists', Schema: 'public', Alias: 'l', 'Plan Rows': 9 };
    const ends = (...keys: string[]) => ({ 'Node Type': 'Limit', Plans: [{ 'Node Type': 'Sort', 'Sort Key': keys, Plans: [{ 'Node Type': 'Aggregate', Plans: [scan] }] }] });
    expect(endsLoose(ends('l.made_at DESC'), [lists])).toBe(true);
    expect(endsLoose(ends('l.made_at DESC NULLS LAST', 'l.id'), [lists])).toBe(false);
    for (const plan of [undefined, scan, ends('l.made_at').Plans[0], { 'Node Type': 'Limit', Plans: [scan] }]) expect(endsLoose(plan, [lists])).toBe(false);
  });
  it('does not take a walk along another index for finding by one, and knows when a limit ends it early', () => {
    const scan = { 'Relation Name': 'goods', Schema: 'public', Alias: 'goods', 'Plan Rows': 20 };
    const walk = { ...scan, 'Node Type': 'Index Scan', Filter: '(goods.owner_id = $1)' };
    const under = (node: object, type: string) => ({ 'Node Type': type, 'Plan Rows': 2, Plans: [node] });
    const read = (plan: object, gave?: number) => readsIn(plan, gave)[0];
    expect(read(under(walk, 'Limit'), 50)).toMatchObject({ whole: true, cond: '' });
    expect(read(under(walk, 'Limit'), 3)).toMatchObject({ whole: false, cond: '' });
    expect(read(under(under(walk, 'Nested Loop'), 'Limit'), 50)).toMatchObject({ whole: false });
    expect(read(under(under(walk, 'Sort'), 'Limit'), 3)).toMatchObject({ whole: true });
    expect(read({ ...scan, 'Node Type': 'Index Scan', 'Index Cond': '(goods.owner_id = $1)' })).toMatchObject({ whole: false, cond: '(goods.owner_id = $1)' });
  });
  it('names only the columns the table itself is asked by', () => {
    const [a, b] = readsIn({ 'Node Type': 'Hash Join', 'Hash Cond': '(e.user_id = u.id)', Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'events', Schema: 'public', Alias: 'e', Filter: "(e.kind = 'status'::text)", 'Plan Rows': 5 }, { 'Node Type': 'Hash', Plans: [{ 'Node Type': 'Index Scan', 'Relation Name': 'users', Schema: 'public', Alias: 'u', 'Index Cond': '(u.id = 7)', 'Plan Rows': 1 }] }] });
    expect(askedBy(a, ['id', 'user_id', 'kind', 'status'])).toEqual(['user_id', 'kind']);
    expect([b.whole, askedBy(b, ['id', 'user_id'])]).toEqual([false, ['id']]);
  });
});

// Skipped in silence, nobody would see that the counting is not tested.
it.runIf(process.env.GITHUB_ACTIONS)('has a Postgres to count on, on GitHub', () => {
  expect(BINS.length && existsSync(join(BINS[0]!, 'initdb'))).toBe(true);
  expect(PSQL && existsSync(PSQL)).toBe(true);
});

describe.skipIf(!BINS.length || !PSQL)('counting on a real Postgres', { timeout: 120_000 }, () => {
  let dir: string;
  let server: ChildProcess;
  let app: Server;
  let url: string;
  let base: string;
  const psql = (on: string, sql: string) => {
    const r = spawnSync(PSQL!, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', on], { input: sql, encoding: 'utf8', maxBuffer: 1 << 27 });
    if (r.status !== 0) throw new Error(r.stderr || String(r.error ?? r.signal));
    return r.stdout.trim();
  };

  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-pg-')));
    chmodSync(dir, 0o700);
    const port = await new Promise<number>((ok) => {
      const s = plain().listen(0, '127.0.0.1', () => {
        const { port: p } = s.address() as { port: number };
        s.close(() => ok(p));
      });
    });
    const bin = BINS[0]!;
    const made = spawnSync(join(bin, 'initdb'), ['-D', join(dir, 'data'), '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-sync'], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
    if (made.status !== 0) throw new Error(made.stderr);
    server = spawn(join(bin, 'postgres'), ['-D', join(dir, 'data'), '-p', String(port), '-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories=', '-c', 'shared_preload_libraries=pg_stat_statements', '-c', 'fsync=off'], { stdio: 'ignore', env: { ...process.env, LC_ALL: 'C' } });
    const root = (db: string) => `postgresql://postgres@127.0.0.1:${port}/${db}`;
    for (let i = 0; ; i++) {
      try {
        psql(root('postgres'), 'select 1');
        break;
      } catch (error) {
        if (i > 100) throw error;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    psql(root('postgres'), `create role app login password 'app' createdb;\ncreate database app owner app;\ncreate database trimates;\nalter database app set trimates.copy to '${MARK}';`);
    psql(root('trimates'), 'create extension pg_stat_statements');
    url = `postgresql://app:app@127.0.0.1:${port}/app`;
    psql(url, `
create table owners (id serial primary key, email varchar(40) not null unique);
create table goods (id uuid primary key default gen_random_uuid(), owner_id int not null references owners, name text not null, kind text not null, made_at timestamptz not null default now(), label text generated always as (upper(name)) stored);
create table parts (id bigint generated always as identity primary key, good_id uuid not null references goods);
create index parts_good on parts (good_id);
create table halls (owner_id int primary key references owners, note text);
create table bare (id serial primary key);
create table firsts (id serial primary key, owner_id int not null references owners, name text not null);
insert into owners (email) select 'person' || g || '@example.com' from generate_series(1, 4) g;
insert into goods (owner_id, name, kind) select 1 + g % 4, 'good ' || g, 'k' from generate_series(1, 8) g;
insert into parts (good_id) select id from goods;
insert into firsts (owner_id, name) select 1 + g % 4, 'first ' || g from generate_series(1, 12) g;
insert into halls select id, 'x' from owners;`);
    const list = (sql: string) => psql(url, `select coalesce(json_agg(t), '[]') from (${sql}) t`);
    const answers: Record<string, (id: string) => string> = {
      'whole': () => list('select id, name from goods order by name'),
      'capped': () => list('select id, name from goods order by name limit 50'),
      'summed': () => psql(url, 'select count(*) from goods'),
      'each': () => {
        const ids = psql(url, 'select id from goods limit 5000').split('\n');
        return psql(url, ids.map((id) => `select id from parts where good_id = '${id}';`).join('\n'));
      },
      'halls': () => list('select * from halls'),
      'bare': () => list('select * from bare'),
      'packed': () => list('select id, name from goods'),
      'none': () => 'hello',
      'firsts': (id) => psql(url, `select id, name from firsts where owner_id = ${Number(id)} order by id limit 50`),
      'mine': (id) => list(`select g.id, g.name from goods g where g.owner_id = ${Number(id)}`),
    };
    app = createServer((q, s) => {
      const parts = q.url!.slice(1).split('/');
      if (parts[0] === 'private') return void s.writeHead(401).end();
      if (parts[0] === 'hangs') return;
      if (parts[0] === 'whole' && parts[1] === 'office' && q.headers.cookie !== 'sid=admin') return void s.writeHead(q.headers.cookie ? 403 : 401).end();
      if (parts[0] === 'stream') {
        s.writeHead(200, { 'content-type': 'text/event-stream' }).write(': here\n\n');
        const beat = setInterval(() => s.write(': here\n\n'), 100);
        return void s.on('close', () => clearInterval(beat));
      }
      const one = answers[parts[0] === 'owners' ? 'mine' : parts[0]!];
      if (!one) return void s.writeHead(404).end();
      const text = one(parts[1] ?? '');
      const pack = parts[0] === 'packed' && /gzip/.test(String(q.headers['accept-encoding']));
      s.writeHead(200, { 'content-type': 'application/json', ...(pack ? { 'content-encoding': 'gzip' } : {}) }).end(pack ? gzipSync(text) : text);
    });
    await new Promise<void>((ok) => app.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    app?.close();
    if (server) {
      const gone = new Promise((ok) => server.once('close', ok));
      server.kill('SIGINT');
      await gone;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes no row to a database without the mark, or with another', () => {
    const port = new URL(url).port;
    psql(`postgresql://postgres@127.0.0.1:${port}/postgres`, 'create database theirs owner app');
    const theirs = `postgresql://app:app@127.0.0.1:${port}/theirs`;
    psql(theirs, 'create table t (id serial primary key); insert into t default values');
    expect(() => claim({ url: theirs, mark: MARK, psql: PSQL })).toThrow("does not hold the mark of the copy's own");
    expect(() => claim({ url, mark: 'b'.repeat(32), psql: PSQL })).toThrow("does not hold the mark of the copy's own");
    expect(psql(theirs, 'select count(*) from t')).toBe('1');
  });

  it('counts what each request costs with few rows and with many, and says why it could not', async () => {
    const r = await count({ url: base, routes: ['GET /whole', 'GET /capped', 'GET /summed', 'GET /each', 'GET /halls', 'GET /bare', 'GET /none', 'GET /packed', 'GET /private', 'GET /gone', 'GET /owners/:id', 'GET /firsts/:id', 'GET /unknown/:id', 'POST /whole'], env: { DATABASE_URL: url }, mark: MARK, database: url, psql: PSQL });
    const of = (route: string) => r.routes.find((x: { route: string }) => x.route === route);
    const top = (x: { statements: { calls: number }[] }) => Math.max(...x.statements.map((s) => s.calls));
    expect(of('GET /whole').many.statements).toEqual([{ id: expect.stringMatching(/^-?\d+$/), calls: 1, rows: 1 }]);
    // The app here has the database write its JSON, so what grows is the answer.
    expect(of('GET /whole').many.bytes / of('GET /whole').few.bytes).toBeGreaterThan(2.5);
    expect(of('GET /capped').many.bytes / of('GET /capped').few.bytes).toBeLessThan(1.3);
    expect([of('GET /each').first, of('GET /each').few, of('GET /each').many].map(top)).toEqual([8, 1000, 3000]);
    expect(of('GET /owners/:id').many.bytes / of('GET /owners/:id').few.bytes).toBeGreaterThan(2.5);
    expect(of('GET /whole').sent).toMatchObject({ text: true, packed: false });
    expect(of('GET /packed').sent).toMatchObject({ text: true, packed: true });
    expect(r.tables['public.halls']).toMatchObject({ was: 4, rows: 4, why: 'one of its rules lets no copy of a row in' });
    expect(r.tables['public.bare']).toMatchObject({ rows: 0, why: 'it is empty in the copy' });
    expect(of('GET /none').why).toContain('asked the database nothing');
    expect(of('GET /private')).toMatchObject({ signIn: true });
    expect(of('GET /gone').why).toBe('it answered 404');
    expect(of('GET /unknown/:id').why).toContain('no row in the copy');
    expect(of('POST /whole').why).toContain('only plain reading routes');
    // The index that is there is used, and the one that is not leaves the table read whole for a few rows.
    const mine = of('GET /owners/:id').reads.find((x: { table: string }) => x.table === 'public.goods');
    expect(mine).toMatchObject({ by: ['owner_id'], found: [], whole: true });
    expect(of('GET /firsts/:id').reads[0]).toMatchObject({ by: ['owner_id'], found: [], whole: true });
    expect(mine.keeps).toBeLessThan(mine.rows / 10);
    expect(of('GET /each').reads.find((x: { table: string }) => x.table === 'public.parts')).toMatchObject({ by: ['good_id'], found: ['good_id'], whole: false });
    expect(JSON.stringify(r)).not.toMatch(/person\d|good \d|select/i);
  });

  it('counts an app that lets few requests in at a time as it counts any other', async () => {
    let from = 0;
    let had = 0;
    const gate = createServer((q, s) => {
      if (Date.now() - from >= 1000) { from = Date.now(); had = 0; }
      if (++had > 4) { s.writeHead(429, { 'retry-after': '1' }).end(); return; }
      q.pipe(request(new URL(q.url!, base), { method: q.method, headers: q.headers }, (r) => { s.writeHead(r.statusCode!, r.headers); r.pipe(s); }));
    });
    await new Promise<void>((up) => gate.listen(0, '127.0.0.1', up));
    try {
      const r = await count({ url: `http://127.0.0.1:${(gate.address() as { port: number }).port}`, routes: ['GET /whole', 'GET /capped', 'GET /each'], env: { DATABASE_URL: url }, mark: MARK, database: url, psql: PSQL });
      for (const x of r.routes) expect(x).toMatchObject({ first: expect.anything(), few: expect.anything(), many: expect.anything() });
    } finally {
      gate.close();
    }
  });
  it('holds the tables a route reads, and says whether its request gives up', async () => {
    const db = claim({ url, mark: MARK, psql: PSQL });
    let asked: ChildProcess | undefined;
    const slow = createServer((q, s) => {
      if (q.url === '/kept') return void s.end('[]');
      asked = spawn(PSQL!, ['-X', '-q', '-A', '-t', '-d', url, '-c', 'select count(*) from goods'], { stdio: 'ignore', env: { ...process.env, PGOPTIONS: q.url === '/bounded' ? '-c statement_timeout=700' : '' } });
      asked.on('close', (code) => s.writeHead(code ? 500 : 200).end());
    });
    await new Promise<void>((ok) => slow.listen(0, '127.0.0.1', ok));
    const at = `http://127.0.0.1:${(slow.address() as { port: number }).port}`;
    const goods = [tableOf(db, 'public', 'goods')];
    try {
      expect(await hold(db, goods, at, '/endless', { ms: 2500 })).toEqual({ held: true, reached: true, ended: false });
      // Let go again: the same request is answered.
      expect((await fetch(`${at}/endless`)).status).toBe(200);
      expect(await hold(db, goods, at, '/bounded', { ms: 2500 })).toEqual({ held: true, reached: true, ended: true });
      expect(await hold(db, goods, at, '/kept', { ms: 2500 })).toEqual({ held: true, reached: false, ended: true });
      await expect(hold({ url, psql: PSQL }, goods, at, '/kept', { ms: 500 })).rejects.toThrow('claimed');
      expect(psql(url, "select count(*) from pg_stat_activity where application_name = 'trimates-hold'")).toBe('0');
    } finally {
      asked?.kill();
      slow.close();
    }
  });

  it('gives a person made in the copy rows of their own, and leaves everyone else theirs', () => {
    const db = claim({ url, mark: MARK, psql: PSQL });
    psql(url, "insert into owners (email) values ('new@example.com')");
    const others = psql(url, "select md5(string_agg(f::text, ',' order by id)) from firsts f");
    // With another's password row beside their own, whose password opens the account is chance.
    psql(url, "create table logins (id serial primary key, owner_id int not null references owners (id), \"passwordHash\" text); insert into logins (owner_id, \"passwordHash\") select id, 'x' from owners limit 1");
    expect(give(db, 'new@example.com').sort()).toEqual(['firsts', 'goods', 'halls']);
    psql(url, 'drop table logins');
    expect(psql(url, "select count(*) from firsts where owner_id = (select id from owners where email = 'new@example.com')")).toBe('3');
    expect(psql(url, "select md5(string_agg(f::text, ',' order by id)) from firsts f where owner_id <> (select id from owners where email = 'new@example.com')")).toBe(others);
    expect(give(db, 'nobody@example.com')).toEqual([]);
  });

  it('keeps what a copied row belongs to, makes every key new, and leaves a table it cannot copy as it was', () => {
    const db = claim({ url, mark: MARK, psql: PSQL });
    const t = tableOf(db, 'public', 'owners');
    const before = Number(psql(url, 'select count(*) from owners'));
    expect(fill(db, t, before + 500)).toEqual({ rows: before + 500, added: 500 });
    // The app's own next row still gets a key of its own.
    expect(psql(url, "insert into owners (email) values ('next@example.com') returning id > (select max(id) from owners)")).toBe('t');
    expect(psql(url, 'select count(distinct email) = count(*) and max(length(email)) <= 40 from owners')).toBe('t');
    const halls = Number(psql(url, 'select count(*) from halls'));
    expect(fill(db, tableOf(db, 'public', 'halls'), 100)).toMatchObject({ rows: halls, why: 'one of its rules lets no copy of a row in' });
    expect(psql(url, 'select count(*) from halls')).toBe(String(halls));
  });

  it('reads and writes as UTF-8, whatever encoding the app gave its database', () => {
    const own = claim({ url, mark: MARK, psql: PSQL });
    psql(url, "alter database app set client_encoding = 'GBK'");
    try {
      // In GBK the letter would take the first of the two quotes with it.
      expect(rowsOf(own, `select ${text("\u00ff' as x, 1 as y --")} as v`)).toEqual([{ v: "\u00ff' as x, 1 as y --" }]);
    } finally {
      psql(url, 'alter database app reset client_encoding');
    }
  });

  it('gives up on an app that no longer answers, and has written down what it knew by then', async () => {
    const kept: { routes: { route: string; why?: string }[] }[] = [];
    const ask = { url: base, env: { DATABASE_URL: url }, mark: MARK, database: url, psql: PSQL, patience: 1_500, keep: (so: (typeof kept)[0]) => kept.push(JSON.parse(JSON.stringify(so))) };
    const r = await count({ ...ask, routes: ['GET /capped', 'GET /hangs/1', 'GET /hangs/2', 'GET /hangs/3', 'GET /summed'] });
    expect(r.routes.map((x: { why?: string }) => x.why)).toEqual([undefined, 'it did not answer', 'it did not answer', 'it did not answer', 'the app had stopped answering']);
    expect(r.routes[0].many).toBeDefined();
    expect(kept[0]!.routes).toMatchObject([{ route: 'GET /capped', why: 'the time for it ran out' }]);
    const streams = await count({ ...ask, routes: ['GET /stream/1', 'GET /stream/2', 'GET /stream/3', 'GET /capped'] });
    expect(streams.routes.map((x: { why?: string }) => x.why)).toEqual([...Array(3).fill('it began an answer and did not end it'), undefined]);
    // One that hangs says nothing of the next.
    expect((await count({ ...ask, routes: ['GET /hangs/1', 'GET /summed'] })).routes[1].why).toBeUndefined();
    expect((await count({ ...ask, budget: -1, routes: ['GET /capped'] })).routes[0].why).toBe('the time for it ran out');
  });

  it('asks as an administrator only what turned an ordinary person away, and says so', async () => {
    const ask = async (more: object) => (await count({ url: base, routes: ['GET /whole/office', 'GET /capped'], env: { DATABASE_URL: url }, mark: MARK, database: url, psql: PSQL, ...more })).routes as { why?: string; admin?: true; first?: object }[];
    const session = { cookie: 'sid=ann' };
    const [office, capped] = await ask({ session, chief: { cookie: 'sid=admin' } });
    expect(office).toMatchObject({ admin: true, first: {} });
    expect(capped).not.toHaveProperty('admin');
    for (const chief of [undefined, { cookie: 'sid=nobody' }]) {
      const [no] = await ask({ session, chief });
      expect(no!.why).toBe('it turned away the person made here, who was signed in (403)');
      expect(no).not.toHaveProperty('admin');
    }
  });
});
