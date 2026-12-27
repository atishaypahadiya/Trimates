// Tests of Rehearse that need no load, no database and no quiet machine.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as guard from '../lib/rehearse/guard.js';
import { findPostgres, startDatabase } from '../lib/rehearse/database.js';
import { climb, judge } from '../lib/rehearse/climb.js';
import { step } from '../lib/rehearse/step.js';
import { startApp } from '../lib/rehearse/app.js';
import { rehearse } from '../lib/rehearse/run.js';
import { migrationFor } from '../lib/rehearse/migration.js';
import { bySite, fullest, settle, verdictOf, whatRanOut, whoseLine } from '../lib/rehearse/blame.js';
import { compare, fixedCopy, improve, knownFix } from '../lib/rehearse/improve.js';
import { framesOf } from '../lib/rehearse/probes.js';
import { fenceHolds } from '../lib/rehearse/fence.js';
import { standIn } from '../lib/rehearse/stand-in.js';

let failed = 0;
const ok = (name, pass, more = '') => { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : `: ${more}`}`); if (!pass) failed++; };
const refused = (f) => { try { f(); return null; } catch (e) { return e instanceof guard.Refused ? e.message : `other: ${e.stack}`; } };
const says = (name, f, re) => { const got = refused(f); ok(name, got !== null && re.test(got), String(got)); };

const DIR = mkdtempSync(join(tmpdir(), 'erlang-rehearse-'));
const app = (name, code) => { const d = join(DIR, name); writeFileSync(`${d}.mjs`, code); return { root: DIR, entry: `${name}.mjs` }; };
const SERVER = "import http from 'node:http'\n";

// ---- What load may go to.
{
  const child = spawn(process.execPath, ['-e', 'process.on("message", () => {}); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  for (const address of ['0.0.0.0', '192.168.1.4', '10.0.0.1', '::', '::1', 'localhost', 'example.com', '127.0.0.2', '']) says(`guard: an app on ${address || 'no address'} is refused`, () => guard.claim(child, { address, port: 3000 }), /only to 127\.0\.0\.1/);
  for (const port of [0, -1, 65536, '80', 1.5, undefined]) says(`guard: port ${port} is refused`, () => guard.claim(child, { address: '127.0.0.1', port }), /not a port/);
  says('guard: a process that is not a child of ours is refused', () => guard.claim({ pid: 1 }, { address: '127.0.0.1', port: 3000 }), /process Erlang started/);
  const mine = guard.claim(child, { address: '127.0.0.1', port: 3000 });
  ok('guard: our own app is let through', guard.urlOn(mine, '/a?b=1') === 'http://127.0.0.1:3000/a?b=1');
  for (const path of ['//evil.example/x', 'http://evil.example/x', '/\\evil.example/x', 'x', '', '@evil.example', null, 7]) says(`guard: the path ${path} is refused`, () => guard.urlOn(mine, path), /single \/|leads away/);
  for (const fake of [{ ...mine }, { pid: child.pid, base: 'http://evil.example' }, 'http://127.0.0.1:3000', null, JSON.parse(JSON.stringify(mine))]) says(`guard: ${JSON.stringify(fake)}, which we did not start, is refused`, () => guard.urlOn(fake, '/'), /this run started/);
  let changed = false;
  try { mine.base = 'http://evil.example'; changed = mine.base !== 'http://127.0.0.1:3000'; } catch { /* frozen */ }
  ok('guard: an app cannot be pointed elsewhere', !changed);
  says('guard: a rate over the cap is refused', () => guard.checkLoad({ rate: guard.CAPS.rate + 1, seconds: 5 }), /over the cap/);
  says('guard: a step over the cap is refused', () => guard.checkLoad({ rate: 5, seconds: 21 }), /over the cap/);
  for (const rate of [0, -5, NaN, undefined]) says(`guard: a rate of ${rate} is refused`, () => guard.checkLoad({ rate, seconds: 5 }), /positive/);
  child.kill('SIGKILL');
  await new Promise((r) => child.on('close', r));
  says('guard: an app that has stopped is refused, as its port may be another\'s', () => guard.urlOn(mine, '/'), /has stopped/);
}

// ---- What an app may reach.
const outside = createServer((q, r) => { reached.push(q.url); r.end('real'); });
const reached = [];
await new Promise((r) => outside.listen(0, '127.0.0.1', r));
const elsewhere = outside.address().port;
const stub = await standIn({ 'slow.example': { delayMs: 2000 }, 'pay.example': { status: 201, body: { paid: true } } });
const ask = async (name, body, { path = '/', prove } = {}) => {
  const run = await startApp({ ...app(name, `${SERVER}http.createServer(async (q, r) => { try { r.end(String(await (async () => { ${body} })())) } catch (e) { r.statusCode = 500; r.end(String(e.message)) } }).listen(Number(process.env.PORT ?? 3000), '0.0.0.0')`), standIn: stub, ...(prove ? { prove } : {}) });
  try { const r = await fetch(guard.urlOn(run.app, path), { signal: AbortSignal.timeout(10_000) }); return { status: r.status, text: await r.text(), left: await run.escapes(), programs: run.programs() }; } finally { await run.stop(); }
};
try {
  const paid = await ask('paid', "const r = await fetch('https://pay.example/charge', { method: 'POST', body: '1' }); return r.status + ' ' + await r.text()");
  ok('outside: fetch is answered by the stand-in', paid.text === '201 {"paid":true}' && !paid.left.length, JSON.stringify(paid));
  const old = await ask('old', "const https = (await import('node:https')).default; return new Promise((ok, no) => https.get('https://pay.example/x', (r) => ok(r.statusCode)).on('error', no))");
  ok('outside: node:https is answered by the stand-in', old.text === '201' && !old.left.length, JSON.stringify(old));
  const plain = await ask('plain', "const { Agent, get } = (await import('node:http')).default; const agent = new Agent({ keepAlive: true, maxSockets: 1 }); const one = () => new Promise((ok, no) => get('http://pay.example:8080/x', { agent }, (r) => { r.resume(); r.on('end', () => ok(r.statusCode)); }).on('error', no)); return [await one(), await one()].join() + ' ' + Object.values(agent.freeSockets).flat().length");
  ok('outside: an agent of the app keeps its own sockets', plain.text === '201,201 1' && !plain.left.length, JSON.stringify(plain));
  const slow = await ask('slow', "return fetch('https://slow.example/', { signal: AbortSignal.timeout(50) }).then(() => 'came', (e) => e.name)");
  ok("outside: the app's own time limit still ends a slow call", slow.text === 'TimeoutError', JSON.stringify(slow));
  const unknown = await ask('unknown', "return (await fetch('https://nobody.example/')).status");
  ok('outside: a host with no answer written for it stops the run and is named', unknown.left.some((e) => /nobody\.example/.test(e.what)), JSON.stringify(unknown));
  const raw = await ask('raw', `const net = await import('node:net'); return new Promise((ok, no) => net.connect(${elsewhere}, '127.0.0.1').on('connect', () => ok('in')).on('error', no))`);
  ok('outside: a connection to another program on this machine is refused', raw.text !== 'in' && raw.left.some((e) => e.what.includes(String(elsewhere))), JSON.stringify(raw));
  const direct = await ask('direct', "const net = await import('node:net'); return new Promise((ok, no) => net.connect(80, '192.0.2.1').on('connect', () => ok('in')).on('error', no))");
  ok('outside: a connection to another machine is refused', direct.text !== 'in' && direct.left.some((e) => /192\.0\.2\.1/.test(e.what)), JSON.stringify(direct));
  const tls = await ask('tls', "const tls = await import('node:tls'); return new Promise((ok, no) => tls.connect(443, 'nobody.example').on('secureConnect', () => ok('in')).on('error', no))");
  ok('outside: node:tls is refused', tls.text !== 'in' && tls.left.some((e) => /nobody\.example/.test(e.what)), JSON.stringify(tls));
  const udp = await ask('udp', "const d = (await import('node:dgram')).createSocket('udp4'); return new Promise((ok, no) => { d.on('error', no); d.send('x', 53, '192.0.2.1', (e) => e ? no(e) : ok('in')) })");
  ok('outside: a datagram is refused', udp.text !== 'in' && udp.left.some((e) => /192\.0\.2\.1/.test(e.what)), JSON.stringify(udp));
  const none = async () => ({ holds: false, why: 'a test without one' });
  const program = await ask('program', "const { execFileSync } = await import('node:child_process'); return execFileSync('/bin/echo', ['in'])", { prove: none });
  ok('outside: with no second fence another program is refused, as nothing would watch what it reaches', !/^in/.test(program.text) && program.left.some((e) => /\/bin\/echo/.test(e.what)), JSON.stringify(program));
  const held = await fenceHolds();
  const bare = await fenceHolds({ wrap: (_, argv) => argv });
  ok('fence: without the system behind it, the test of it says that it does not hold', !bare.holds && /was not refused|was reached|no fence/.test(bare.why), JSON.stringify(bare));
  if (held.holds) {
    const beside = await ask('beside', "const { execFileSync } = await import('node:child_process'); return execFileSync('/bin/echo', ['in'])");
    ok('fence: behind it a program runs, and is named', /^in/.test(beside.text) && !beside.left.length && beside.programs.some((p) => p === '/bin/echo'), JSON.stringify(beside));
    const curl = await ask('curl', `const { spawnSync } = await import('node:child_process'); return ['http://127.0.0.1:${elsewhere}/curl', 'http://192.0.2.1/'].map((u) => spawnSync('/usr/bin/curl', ['-s', '-m', '2', u]).status).join()`);
    ok('fence: what it starts reaches neither another program here nor an address outside', curl.text === '7,7', JSON.stringify(curl));
    const node = await ask('node', "const { spawnSync } = await import('node:child_process'); return spawnSync(process.execPath, ['-e', \"fetch('https://nobody.example/').catch(() => console.log('no'))\"], { encoding: 'utf8' }).stdout");
    ok('fence: a Node program the app starts is watched like the app', /^no/.test(node.text) && node.left.some((e) => /nobody\.example/.test(e.what)), JSON.stringify(node));
  } else console.log(`SKIP  fence: ${held.why}`);
  const worker = await ask('worker', "const { Worker } = await import('node:worker_threads'); return new Promise((ok, no) => new Worker(\"const net = require('node:net'); const p = require('node:worker_threads').parentPort; net.connect(80, '192.0.2.1').on('connect', () => p.postMessage('in')).on('error', (e) => p.postMessage('no ' + e.message))\", { eval: true }).on('message', ok).on('error', no))");
  ok('outside: a worker is held to the same', /^no/.test(worker.text) && worker.left.some((e) => /192\.0\.2\.1/.test(e.what)), JSON.stringify(worker));
  ok('outside: nothing reached the program beside it', reached.length === 0, reached.join());
} finally { outside.close(); await stub.stop(); }

// ---- Starting and stopping.
{
  const none = await startApp({ ...app('none', 'setTimeout(() => {}, 200)'), standIn: { port: 1, hosts: [] }, waitMs: 3000 }).then(() => null, (e) => e.message);
  ok('start: an app that never listens is said to', /stopped before it listened|did not listen/.test(none ?? ''), String(none));
  const bad = await startApp({ ...app('bad', "throw new Error('no config')"), standIn: { port: 1, hosts: [] }, waitMs: 3000 }).then(() => null, (e) => e.message);
  ok('start: an app that fails to start says why', /no config/.test(bad ?? ''), String(bad));
  const stuck = await startApp({ ...app('stuck', `${SERVER}process.on('SIGTERM', () => {}); http.createServer((q, r) => r.end('x')).listen(3000)`), standIn: { port: 1, hosts: [] } });
  const began = Date.now(); await stuck.stop();
  let alive = true; try { process.kill(stuck.app.pid, 0); } catch { alive = false; }
  ok('stop: an app that will not stop is ended', !alive && Date.now() - began < 6000);
}
// ---- The database, where there is a PostgreSQL to run.
let postgres = null;
try { postgres = findPostgres(); } catch (e) { console.log(`SKIP  database: ${e.message}`); }
ok('database: a folder without PostgreSQL is said to be one', (() => { try { findPostgres({ ERLANG_POSTGRES: DIR }); return false; } catch (e) { return /ERLANG_POSTGRES/.test(e.message); } })());
const running = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (f, ms = 12_000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
if (postgres) {
  const db = await startDatabase({ seed: 'create table shops (id int primary key, name text);\ninsert into shops select i, $$a; b$$ from generate_series(1, 50) i;\n' });
  ok('database: it listens on 127.0.0.1 and gives the app a role of its own', /^postgres:\/\/app:[0-9a-f]{48}@127\.0\.0\.1:\d+\/app$/.test(db.url));
  await db.stop();
  ok('database: it is stopped and its folder removed', !running(db.pid) && !existsSync(db.dir));
  const wrong = await startDatabase({ seed: 'create table a (id int);\ninsert into nowhere values (1);\n' }).then(() => null, (e) => e.message);
  ok('database: a seed that fails is said to', /nowhere/.test(wrong ?? ''), String(wrong));

  writeFileSync(join(DIR, 'served.mjs'), `${SERVER}http.createServer((q, r) => r.end('x')).listen(1, () => setTimeout(() => { for (;;); }, 50))`);
  writeFileSync(join(DIR, 'run.mjs'), `import { startDatabase } from ${JSON.stringify(new URL('../lib/rehearse/database.js', import.meta.url).href)};
import { startApp } from ${JSON.stringify(new URL('../lib/rehearse/app.js', import.meta.url).href)};
const db = await startDatabase(); const a = await startApp({ root: ${JSON.stringify(DIR)}, entry: 'served.mjs', standIn: { port: 1, hosts: [] } });
console.log(JSON.stringify({ db: db.pid, dir: db.dir, app: a.app.pid, home: a.dir })); setInterval(() => {}, 1000);`);
  for (const signal of ['SIGKILL', 'SIGINT']) {
    const run = spawn(process.execPath, [join(DIR, 'run.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
    const at = JSON.parse(await new Promise((r) => run.stdout.once('data', (d) => r(String(d)))));
    const up = running(at.db) && running(at.app);
    run.kill(signal);
    ok(`crash: after ${signal} neither an app stuck in a loop, the database nor their folders are left`, up && await until(() => !running(at.app) && !running(at.db) && !existsSync(at.dir) && !existsSync(at.home)), JSON.stringify(at));
  }
}
// ---- What the database says of a query, and the fix it leads to.
// pg is no dependency of Erlang: ERLANG_PG names a folder that holds one.
const PG = process.env.ERLANG_PG ?? join(import.meta.dirname, '..', 'node_modules', 'pg');
if (postgres && existsSync(PG)) {
  const seed = `create table people (id int primary key, email text, town text);
insert into people select i, 'P' || i || '@x.test', 't' || i % 2 from generate_series(1, 20000) i;
create table trips (id int primary key, person_id int references people, kind text);
insert into trips select i, i, 'k' || i from generate_series(1, 20000) i;
create table plans (id int primary key, code text);
insert into plans select i, 'c' || i from generate_series(1, 40) i;
analyze;
`;
  const root = join(DIR, 'asks'); mkdirSync(join(root, 'node_modules'), { recursive: true });
  symlinkSync(realpathSync(PG), join(root, 'node_modules', 'pg'));
  writeFileSync(join(root, 'db.mjs'), "import pg from 'pg';\nexport const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });\nexport const spare = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });\nexport const all = (sql, values) => pool.query(sql, values);\n");
  const QUERIES = {
    helper: ['select * from trips where person_id = $1', [7]],
    expression: ['select * from people where lower(email) = $1', ['p7@x.test']],
    two: ['select (select count(*) from trips where kind = $1) as a, (select count(*) from people where email = $2) as b', ['k7', 'P7@x.test']],
    small: ['select * from plans where code = $1', ['c7']],
    like: ['select * from people where email like $1', ['%7%']],
    half: ['select * from people where town = $1', ['t1']],
    writes: ['delete from trips where kind = $1', ['nobody']],
  };
  writeFileSync(join(root, 's.mjs'), `import http from 'node:http';
import { all, spare } from './db.mjs';
const Q = ${JSON.stringify(QUERIES)};
http.createServer(async (q, r) => {
  const name = q.url.slice(1);
  if (name === 'spare') { await spare.query('select pg_sleep(0.3)'); return r.end('x'); }
  const [sql, values] = Q[name];
${Object.keys(QUERIES).map((k) => `  if (name === '${k}') await all(sql, values);`).join('\n')}
  r.end('x');
}).listen(1);
`);
  const lines = readFileSync(join(root, 's.mjs'), 'utf8').split('\n');
  const at = (k) => `s.mjs:${lines.findIndex((l) => l.includes(`=== '${k}') await all`)) + 1}`;
  const db = await startDatabase({ seed });
  const run = await startApp({ root, entry: 's.mjs', standIn: { port: 1, hosts: [] }, database: db.port, env: { DATABASE_URL: db.url } });
  try {
    const get = (k) => fetch(guard.urlOn(run.app, `/${k}`), { signal: AbortSignal.timeout(10_000) }).then((r) => r.text());
    await run.ask('start');
    for (const k of Object.keys(QUERIES)) await get(k);
    const plan = {};
    for (const k of Object.keys(QUERIES)) plan[k] = await run.ask('plan', { at: at(k) });
    const sql = (k) => plan[k].read?.map((r) => r.index?.sql ?? null).join('; ');
    ok('plan: a query that goes through a helper is asked about at the line that calls it', sql('helper') === 'create index trips_person_id_idx on trips (person_id);', JSON.stringify(plan.helper));
    ok('plan: an index on an expression is written as the query has it', sql('expression') === 'create index people_email_lower_idx on people ((lower(email)));', JSON.stringify(plan.expression));
    ok('plan: how many rows a table had is told', plan.helper.read[0].rows === 20000 && plan.small.read[0].rows === 40);
    ok('plan: a condition many rows pass, or one an index cannot serve, asks for none', plan.half.read[0].index === null && plan.like.read[0].index === null, JSON.stringify([plan.half, plan.like]));
    ok('plan: a statement that writes is planned and not run', plan.writes.read[0].index?.sql === 'create index trips_kind_idx on trips (kind);', JSON.stringify(plan.writes));
    ok('plan: no value of a query leaves the app', !/k7|P7|p7@/.test(JSON.stringify(plan)));
    const fixOf = (k, o) => knownFix(root, { resource: 'database', line: at(k), ...o }, plan[k]);
    const one = fixOf('helper');
    ok('fix: an index measured to be missing is taken, and said to be measured', one.measured?.sql === sql('helper') && one.measured.rows === 20000 && one.fix.seed === one.measured.sql, JSON.stringify(one));
    ok('fix: of two that are missing neither is taken', plan.two.read.filter((r) => r.index).length === 2 && fixOf('two').fix === null, JSON.stringify(plan.two));
    ok('fix: a small table gets none', fixOf('small').fix === null);
    ok('fix: a measured index is not for a wall that is not the database', fixOf('helper', { resource: 'pool' }).fix === null);
    const own = migrationFor(['db/0001_a.sql', 'db/0012_b.sql', 'seed.sql'], { name: 'x_idx', sql: 'create index x;' });
    ok('fix: the index goes in the next numbered migration, and nowhere where none are numbered', own.create === 'db/0013_x_idx.sql' && migrationFor(['seed.sql'], { name: 'x', sql: '' }) === null);
    await run.ask('start');
    await Promise.all([1, 2, 3, 4].map(() => get('spare')));
    const { pools, sites } = await run.ask('stop');
    ok('pool: of two the one requests waited for is known, and a hold says which it took from', pools.find((p) => p.at[0].line === 3).waiting > 0 && pools.find((p) => p.at[0].line === 2).waiting === 0 && sites.filter((x) => x.kind === 'hold').every((x) => x.pool?.file === 'db.mjs'), JSON.stringify([pools, sites]));
    const small = whoseLine(root, { resource: 'pool', small: true }, { seen: { pools } });
    ok('pool: the full one is named where it is made', small.line === 'db.mjs:3' && small.pool === 'db.mjs:3', JSON.stringify(small));
  } finally { await run.stop(); await db.stop(); }
} else console.log('SKIP  plan: no PostgreSQL or no pg here');

// ---- The climb, against apps whose limit is known.
{
  const root = join(DIR, 'many', 'apps', 'one');
  for (const d of [root, join(DIR, 'many', 'node_modules', 'pkg')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(DIR, 'many', 'node_modules', 'pkg', 'index.js'), '');
  writeFileSync(join(root, 'rehearse.json'), '{}');
  const copy = fixedCopy(root, { kind: 'auto', edits: [] });
  ok('fix: the copy finds packages installed in a folder above the app', existsSync(join(copy.dir, 'node_modules', 'pkg', 'index.js')));
  copy.remove();
  ok('fix: taking the copy away leaves the packages', existsSync(join(DIR, 'many', 'node_modules', 'pkg', 'index.js')));
}
{
  const root = join(DIR, 'fewer'); mkdirSync(root);
  writeFileSync(join(root, 'package.json'), '{"type":"module","dependencies":{"pg":"8.23.1"}}');
  writeFileSync(join(root, 's.mjs'), "import pg from 'pg';\nimport http from 'node:http';\nconst pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });\nhttp.createServer(async (q, r) => { await pool.query('SELECT 1'); r.end('x'); }).listen(process.env.PORT);\n");
  const k = knownFix(root, { resource: 'pool', line: 's.mjs:3' });
  ok('fix: one for something else on the same line is not taken for the wall\'s', k.fix === null, JSON.stringify(k));
}
{
  const told = await improve(DIR, { wall: { line: 's.mjs:1' } }, { fixed: join(DIR, 'not-there') }).catch((e) => e);
  ok('fix: a run of the fixed app that fails is told, and does not take the first run with it', !(told instanceof Error) && told.applied === null && /the run with the fix stopped/.test(told.why), String(told.why ?? told));
}
{
  // What Node really prints when its heap is full: some 4,500 characters of stack after the line that says so.
  const full = await startApp({ ...app('fills', `${SERVER}const kept = []; function keepIt() { kept.push(Array.from({ length: 400 }, (_, j) => ({ j, s: 'x' + j + kept.length }))); }
let on = false; setInterval(() => { if (on) for (let i = 0; i < 3; i++) keepIt(); }, 1); http.createServer((q, r) => { on = true; r.end('x') }).listen(1)`), standIn: { port: 1, hosts: [] }, args: ['--max-old-space-size=64'] });
  await full.ask('start');
  await fetch(guard.urlOn(full.app, '/'), { signal: AbortSignal.timeout(10_000) }).catch(() => {});
  await Promise.race([full.gone, new Promise((r) => setTimeout(r, 30_000))]);
  const dead = { died: true, seen: null, heap: full.heap(), output: full.output() };
  const said = whatRanOut(dead);
  ok('blame: a real death out of memory is known, whatever Node prints after it', said.resource === 'memory', full.output().slice(0, 300));
  ok('blame: what filled the heap is known from before the app died', whoseLine(DIR, said, dead).line === 'fills.mjs:2', JSON.stringify([whoseLine(DIR, said, dead), dead.heap?.kept.places.slice(0, 2)]));
  await full.stop();
  const calm = await startApp({ ...app('calm', `${SERVER}setInterval(() => { const t = Date.now(); while (Date.now() - t < 10); }, 200); http.createServer((q, r) => r.end('x')).listen(1)`), standIn: { port: 1, hosts: [] } });
  await calm.ask('start');
  await new Promise((r) => setTimeout(r, 1500));
  const { loop } = await calm.ask('stop');
  ok('probes: a main thread that is mostly idle is not called busy by being watched', loop.busy < 0.3, String(loop.busy));
  await calm.stop();
}
const fake = ({ limit = Infinity, leakAfter = Infinity, slump = false, blip = null, sendable = Infinity }) => {
  let sent = 0; let hurt = false; let n = 0; const rates = [];
  const run = async (rate, { seconds, fresh }) => {
    if (fresh) { sent = 0; hurt = false; }
    rates.push(rate); sent += rate * seconds; n++;
    const bad = rate > limit || sent > leakAfter || (slump && hurt) || n === blip;
    if (bad) hurt = true;
    return { answered: rate * seconds, errors: 0, unsent: rate > sendable ? rate : 0, p95Ms: bad ? 2000 : 20 };
  };
  return { run, rates };
};
for (const limit of [7, 34, 90, 150]) {
  const c = await climb(fake({ limit }).run);
  ok(`climb: a limit of ${limit} is found to about a tenth`, c.holds <= limit && c.bendsAt > limit && c.bendsAt / c.holds <= 1.12 && c.recovered === true && !c.overTime, JSON.stringify([c.holds, c.bendsAt, c.recovered]));
}
{
  const none = await climb(fake({}).run);
  ok('climb: an app that never bends is given no wall', none.holds === guard.CAPS.rate && none.sender === null && none.bendsAt === null && none.wall === null);
  const slump = await climb(fake({ limit: 60, slump: true }).run);
  ok('climb: an app that stays slow after the load drops is said to, and its limit is still right', slump.recovered === false && slump.holds > 53 && slump.holds <= 60, JSON.stringify(slump.holds));
  const leak = await climb(fake({ leakAfter: 5000 }).run);
  ok('climb: a wall that comes with time and not with the rate is told apart', leak.overTime && leak.wall !== null, JSON.stringify([leak.holds, leak.heldFor]));
  const fills = (after) => { let sent = 0; return async (rate, { seconds, fresh }) => { if (fresh) sent = 0; sent += rate * seconds; return sent > after ? { died: true, served: after } : { answered: rate * seconds, errors: 0, unsent: 0, p95Ms: 5 }; }; };
  const filled = await climb(fills(1900));
  ok('climb: an app that lasts a number of requests is said to, whatever the rate', Math.abs(filled.lasts - 1900) < 20, JSON.stringify([filled.holds, filled.lasts]));
  ok('climb: an app that dies of the rate is not said to last a number of requests', (await (() => { let sent = 0; return climb(async (rate, { seconds, fresh }) => { if (fresh) sent = 0; const had = sent; sent += rate * seconds; return rate > 90 ? { died: true, served: had + rate / 2 } : { answered: rate * seconds, errors: 0, unsent: 0, p95Ms: 5 }; }); })()).lasts === null);
  const blip = await climb(fake({ limit: 90, blip: 3 }).run);
  ok('climb: one bad step is tried again before it counts', blip.holds > 80 && blip.holds <= 90, String(blip.holds));
  const at = fake({ limit: 100 }); await climb(at.run, { cap: 60 });
  ok('climb: it stays under its cap', Math.max(...at.rates) === 60);
  const weak = await climb(fake({ sendable: 50 }).run);
  ok('climb: a load that could not be sent is not blamed on the app, and the rate is told', weak.holds === 40 && weak.sender === 80 && weak.wall === null && weak.bendsAt === null, JSON.stringify([weak.holds, weak.sender]));
  { const f = fake({ limit: 90 }); let n = 0;
    const thawed = await climb((rate, o) => ([3, 4, 9].includes(++n) ? { frozen: true, answered: 0, errors: 0, unsent: 0, p95Ms: null } : f.run(rate, o)));
    ok('climb: a step in which the run itself was frozen is done again, and says nothing of the app', thawed.holds > 80 && thawed.holds <= 90 && thawed.sender === null, JSON.stringify([thawed.holds, thawed.sender])); }
  { const held = (bad) => { let holds = 0; const kinds = []; return climb(async (rate, { seconds, fresh }) => { if (seconds === 20) { holds++; kinds.push(fresh ? 'new' : 'same'); if (bad(holds)) return { answered: 10, errors: 0, unsent: 90, p95Ms: 5 }; } return { answered: rate * seconds, errors: 0, unsent: 0, p95Ms: 5 }; }, { cap: 20 }).then((c) => ({ ...c, kinds: kinds.join() })); };
    const again = await held((n) => n === 2);
    ok('climb: a hold that had to start the app again counts from the start', again.heldFor === 40 && again.kinds === 'new,same,new,same' && again.holdUnsure === false, JSON.stringify([again.heldFor, again.kinds]));
    const never = await held((n) => n % 2 === 0);
    ok('climb: a hold that keeps being broken off is said not to be known, and is no wall', never.holdUnsure === true && never.heldFor < 40 && never.wall === null && never.overTime === false, JSON.stringify([never.heldFor, never.holdUnsure, never.kinds])); }
  const none2 = await climb(fake({ sendable: 1 }).run).then(() => null, (e) => e.message);
  ok('climb: where not even the first rate could be sent, there is no result', /could not be sent/.test(none2 ?? ''), String(none2));
  { const f = fake({ limit: 90 }); let n = 0;
    const once = await climb((rate, o) => (++n === 4 ? { answered: 10, errors: 0, unsent: 90, p95Ms: 5 } : f.run(rate, o))).then((c) => c.holds, (e) => e.message);
    ok('climb: one step whose load could not be sent is sent again before the run is given up', once > 80 && once <= 90, String(once)); }
  ok('climb: errors over 1% bend it, and 1% does not', judge({ answered: 980, errors: 20, unsent: 0, p95Ms: 5 }) === 'errors' && judge({ answered: 990, errors: 10, unsent: 0, p95Ms: 5 }) === null);
  ok('climb: an app that dies bends', judge({ died: true }) === 'it died');
}
if (spawnSync(process.env.ERLANG_K6 ?? 'k6', ['version']).status === 0) {
  const run = await startApp({ ...app('steps', `${SERVER}let n = 0; const seen = new Set(); http.createServer((q, r) => { if (q.url === '/seen') return r.end(String(seen.size)); seen.add(q.url); if (q.url.startsWith('/die')) process.exit(1); r.statusCode = ++n % 2 ? 200 : 500; r.end('x') }).listen(1)`), standIn: { port: 1, hosts: [] } });
  const dir = mkdtempSync(join(DIR, 'k6-'));
  const s = await step({ app: run.app, request: { path: '/a/$i', among: 7 }, rate: 10, seconds: 2, dir });
  ok('step: it counts answers and errors', s.answered >= 9 && s.errors >= 9 && s.answered + s.errors <= 22 && s.p95Ms > 0, JSON.stringify(s));
  ok('step: each request asks for another of as many as were named', await (await fetch(guard.urlOn(run.app, '/seen'), { signal: AbortSignal.timeout(10_000) })).text() === '7');
  const cold = step({ app: run.app, request: { path: '/a' }, rate: 5, seconds: 2, dir });
  await new Promise((r) => setTimeout(r, 500));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
  ok('step: a run that was stopped for a while is said to be', (await cold).frozen === true);
  const dead = await step({ app: run.app, request: { path: '/die' }, rate: 5, seconds: 5, dir });
  ok('step: an app that dies is said to, and the load stops', dead.died === true, JSON.stringify(dead));
  { const root = join(DIR, 'between'); mkdirSync(root);
    writeFileSync(join(root, 'rehearse.json'), JSON.stringify({ entry: 's.mjs', outside: {}, request: { path: '/' } }));
    writeFileSync(join(root, 's.mjs'), `${SERVER}let n = 0; process.on('message', (m) => { if (m.erlang === 'start' && ++n === 2) process.exit(1); }); http.createServer((q, r) => r.end('x')).listen(1)`);
    const r = await rehearse(root, { seconds: 1, cap: 10, hold: 1, holdStep: 1 }).catch((e) => e);
    ok('run: an app that dies between two steps is said to have died', !(r instanceof Error) && r.steps.some((x) => x.died), String(r.message ?? JSON.stringify(r.steps?.map((x) => x.bent)))); }
  const over = await step({ app: run.app, request: { path: '/' }, rate: 5, seconds: 1, dir }).then(() => null, (e) => e);
  ok('step: no load goes to an app that has died', over instanceof guard.Refused, String(over));
  await run.stop();
} else console.log('SKIP  step: no k6 here');
// ---- What ran out, whose line it is, and what a fix did.
{
  const at = (line, file = 'a.js') => ({ file, line });
  const site = (kind, places, o) => ({ kind, at: places, count: 100, totalMs: 100, waitMs: 0, queryMs: 0, maxMs: 1, ...o });
  const seen = (o = {}) => ({ loop: { busy: 0.3, ms: 8000, cpu: { totalMs: 100, places: [] }, ...o.loop }, memory: { usedBytes: 2e7, limitBytes: 1e9, gcMs: 20, gcMajor: 0, kept: { totalBytes: 0, places: [] }, ...o.memory }, pools: [{ at: [at(2)], max: o.max ?? 10 }], waits: { samples: 100, waiting: o.waiting ?? 0, busy: 0 }, sites: o.sites ?? [] });
  const what = (o, good) => whatRanOut({ rate: 50, seen: seen(o) }, good ? { seen: seen(good) } : null);
  ok('blame: a full main thread is the event loop', what({ loop: { busy: 0.97 } }).resource === 'event loop');
  ok('blame: a full heap is memory, though the collector keeps the thread busy too', what({ loop: { busy: 0.99 }, memory: { usedBytes: 9e8 } }).resource === 'memory');
  ok('blame: a death out of memory is told from another', whatRanOut({ died: true, output: 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory' }).resource === 'memory' && whatRanOut({ died: true, output: 'TypeError: x' }).resource === null);
  const idle = [site('hold', [at(7)], { totalMs: 9000, queryMs: 100 }), site('hold', [at(20)], { totalMs: 500, queryMs: 480 }), site('query', [at(8)], { totalMs: 100 })];
  const held = what({ waiting: 90, sites: idle });
  ok('blame: connections held and not used are the pool, at the line that holds them', held.resource === 'pool' && whoseLine('/x', held, { seen: seen({ sites: idle }) }).line === 'a.js:7');
  const full = (max) => what({ waiting: 90, max, sites: [site('hold', [at(7)], { totalMs: 9000, queryMs: 8900 }), site('query', [at(7)], { totalMs: 8900 })] });
  ok('blame: connections all querying are not judged before a wider pool was tried', full(2).resource === null && full(2).ask === 'pool');
  ok('blame: a small pool is told from a slow query', settle(full(2), { bent: null }, 4).resource === 'pool' && settle(full(10), { bent: null }, 4).resource === 'database' && settle(full(2), { bent: 'slow' }, 4).resource === 'database');
  ok('blame: a main query twice as slow as at the last good rate is the database', what({ sites: [site('query', [at(9)], { totalMs: 4000 })] }, { sites: [site('query', [at(9)], { totalMs: 1000 })] }).resource === 'database');
  ok('blame: when nothing stands out it says so', what({ sites: [site('query', [at(9)])] }, { sites: [site('query', [at(9)])] }).resource === null && whoseLine('/x', { resource: null }, { seen: seen() }).line === null);
  const helper = bySite([site('query', [at(3, 'db.js'), at(10)], { totalMs: 900 }), site('query', [at(3, 'db.js'), at(20)], { totalMs: 90 })], 'query');
  ok('blame: a helper two places use is not named, the place that called it is', helper.map((h) => `${h.file}:${h.line}`).sort().join() === 'a.js:10,a.js:20');
  const two = whoseLine('/x', { resource: 'database' }, { seen: seen({ sites: [site('query', [at(3)]), site('query', [at(4)])] }) });
  ok('blame: of two that cost the same, neither is named', two.line === null && /several/.test(two.why));
  writeFileSync(join(DIR, 'keep.js'), 'const all = [];\nfunction add(q) {\n  const own = [];\n  own.push(q);\n  all.push(own);\n}\n');
  ok('blame: of what a function makes, the line that keeps it is named', whoseLine(DIR, { resource: 'memory' }, { seen: seen({ memory: { kept: { totalBytes: 9, places: [{ file: 'keep.js', name: 'add', from: 2, column: 13, bytes: 9 }] } } }) }).line === 'keep.js:5');
  const lies = (files, places) => { const d = mkdtempSync(join(DIR, 'kept-')); for (const [f, text] of Object.entries(files)) writeFileSync(join(d, f), text); return whoseLine(d, { resource: 'memory' }, { died: true, heap: { kept: { totalBytes: 9, places } } }); };
  const drawn = [{ file: 'draw.js', name: 'draw', from: 1, column: 21, bytes: 9, via: [{ file: 'sheets.js', name: 'sheetFor', from: 4, column: 25 }] }];
  const sheets = (body) => ({ 'draw.js': 'export function draw(q) {\n  return [q];\n}\n', 'sheets.js': `import { draw } from './draw.js';\nconst all = new Map();\nfunction keep(k, v) { all.set(k, v); return v; }\nexport function sheetFor(q) {\n  ${body}\n}\n` });
  ok('blame: what is kept by a function it is handed to is named there', lies(sheets('return keep(q.id, draw(q));'), drawn).line === 'sheets.js:3', JSON.stringify(lies(sheets('return keep(q.id, draw(q));'), drawn)));
  ok('blame: what is only passed on, and not kept, gets no line', lies(sheets('all.set(q.id, 1); return draw(q);'), drawn).line === null);
  ok('blame: a timer in another file that is handed the whole thing keeps it', lies({ ...sheets("const one = draw(q); const whole = { id: 1, one }; later(whole); return whole;"), 'sheets.js': "import { draw } from './draw.js';\nimport { later } from './later.js';\n\nexport function sheetFor(q) {\n  const one = draw(q); const whole = { id: 1, one }; later(whole); return whole;\n}\n", 'later.js': 'const f = () => {};\nexport function later(v) {\n  setTimeout(f, 9e6, v).unref();\n}\n' }, drawn).line === 'later.js:3');
  const asks = (waiting, more) => ({ seen: seen({ waiting, sites: [site('hold', [at(7)], { totalMs: 9000, queryMs: 8900 })] }), bent: 'slow', rate: 100, ...more });
  const last = asks(47);
  ok('blame: a last step at the very edge is read with the ones that bent before it', verdictOf([asks(97), asks(92), last], last, null).verdict.ask === 'pool');
  const other = { seen: seen({ loop: { busy: 0.97 } }), bent: 'slow', rate: 100 };
  ok('blame: steps that bent of different things settle nothing', verdictOf([asks(97), other, last], last, null).verdict.resource === null && !verdictOf([asks(97), other, last], last, null).verdict.ask);
  const near = fullest({ seen: seen({ loop: { busy: 0.75, ms: 8000, cpu: { totalMs: 6000, places: [{ file: 'a.js', name: 'f', from: 1, column: 1, line: 5, ms: 5000 }] } } }) }, '/x');
  ok('blame: where nothing bent, what was fullest is told with its line, and is no wall', near?.resource === 'event loop' && near.line === 'a.js:5' && near.share === 0.75, JSON.stringify(near));
  ok('blame: where nothing was near full, nothing is told', fullest({ seen: seen() }, '/x') === null);
  ok("blame: a stack is cut to the app's own frames", framesOf(`Error\n at f (/x/node_modules/pg/a.js:1:1)\n at g (/x/lib/a.js:4:2)\n at file:///x/b.mjs:9:1\n at node:internal/x:1:1\n at h (/y/c.js:2:2)`, '/x').map((f) => `${f.file}:${f.line}`).join() === 'lib/a.js:4,b.mjs:9');
  const run = (holds, bendsAt, overTime = false) => ({ holds, bendsAt, overTime, wall: null });
  ok('compare: better, worse, and too close to tell', [[run(20, 22), run(80, 88)], [run(80, 88), run(20, 22)], [run(20, 22), run(21, 23)], [run(50, 55), run(200, null)], [run(60, 66, true), run(60, 66)]].map((p) => compare(...p).verdict).join() === 'better,worse,no difference measured,better,better');
}

rmSync(DIR, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
