// Tests of Rehearse that need no load, no database and no quiet machine.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as guard from '../lib/rehearse/guard.js';
import { findPostgres, startDatabase } from '../lib/rehearse/database.js';
import { climb, judge } from '../lib/rehearse/climb.js';
import { step } from '../lib/rehearse/step.js';
import { startApp } from '../lib/rehearse/app.js';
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
  says('guard: a rate over the cap is refused', () => guard.checkLoad({ rate: 201, seconds: 5 }), /over the cap/);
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
const ask = async (name, body, { path = '/' } = {}) => {
  const run = await startApp({ ...app(name, `${SERVER}http.createServer(async (q, r) => { try { r.end(String(await (async () => { ${body} })())) } catch (e) { r.statusCode = 500; r.end(String(e.message)) } }).listen(Number(process.env.PORT ?? 3000), '0.0.0.0')`), standIn: stub });
  try { const r = await fetch(guard.urlOn(run.app, path), { signal: AbortSignal.timeout(10_000) }); return { status: r.status, text: await r.text(), left: await run.escapes() }; } finally { await run.stop(); }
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
  const program = await ask('program', "const { execFileSync } = await import('node:child_process'); return execFileSync('/bin/echo', ['in'])");
  ok('outside: another program is refused, as nothing would watch what it reaches', !/^in/.test(program.text) && program.left.some((e) => /\/bin\/echo/.test(e.what)), JSON.stringify(program));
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
// ---- The climb, against apps whose limit is known.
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
  ok('climb: an app that never bends is given no wall', none.holds === 200 && none.bendsAt === null && none.wall === null);
  const slump = await climb(fake({ limit: 60, slump: true }).run);
  ok('climb: an app that stays slow after the load drops is said to, and its limit is still right', slump.recovered === false && slump.holds > 53 && slump.holds <= 60, JSON.stringify(slump.holds));
  const leak = await climb(fake({ leakAfter: 5000 }).run);
  ok('climb: a wall that comes with time and not with the rate is told apart', leak.overTime && leak.wall !== null, JSON.stringify([leak.holds, leak.heldFor]));
  const blip = await climb(fake({ limit: 90, blip: 3 }).run);
  ok('climb: one bad step is tried again before it counts', blip.holds > 80 && blip.holds <= 90, String(blip.holds));
  const at = fake({ limit: 100 }); await climb(at.run, { cap: 60 });
  ok('climb: it stays under its cap', Math.max(...at.rates) === 60);
  const weak = await climb(fake({ sendable: 50 }).run).then(() => null, (e) => e.message);
  ok('climb: a load that could not be sent is not blamed on the app', /could not be sent/.test(weak ?? ''), String(weak));
  ok('climb: errors over 1% bend it, and 1% does not', judge({ answered: 980, errors: 20, unsent: 0, p95Ms: 5 }) === 'errors' && judge({ answered: 990, errors: 10, unsent: 0, p95Ms: 5 }) === null);
  ok('climb: an app that dies bends', judge({ died: true }) === 'it died');
}
if (spawnSync(process.env.ERLANG_K6 ?? 'k6', ['version']).status === 0) {
  const run = await startApp({ ...app('steps', `${SERVER}let n = 0; const seen = new Set(); http.createServer((q, r) => { if (q.url === '/seen') return r.end(String(seen.size)); seen.add(q.url); if (q.url.startsWith('/die')) process.exit(1); r.statusCode = ++n % 2 ? 200 : 500; r.end('x') }).listen(1)`), standIn: { port: 1, hosts: [] } });
  const dir = mkdtempSync(join(DIR, 'k6-'));
  const s = await step({ app: run.app, request: { path: '/a/$i', among: 7 }, rate: 10, seconds: 2, dir });
  ok('step: it counts answers and errors', s.answered >= 9 && s.errors >= 9 && s.answered + s.errors <= 22 && s.p95Ms > 0, JSON.stringify(s));
  ok('step: each request asks for another of as many as were named', await (await fetch(guard.urlOn(run.app, '/seen'), { signal: AbortSignal.timeout(10_000) })).text() === '7');
  const dead = await step({ app: run.app, request: { path: '/die' }, rate: 5, seconds: 5, dir });
  ok('step: an app that dies is said to, and the load stops', dead.died === true, JSON.stringify(dead));
  const over = await step({ app: run.app, request: { path: '/' }, rate: 5, seconds: 1, dir }).then(() => null, (e) => e);
  ok('step: no load goes to an app that has died', over instanceof guard.Refused, String(over));
  await run.stop();
} else console.log('SKIP  step: no k6 here');
rmSync(DIR, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
