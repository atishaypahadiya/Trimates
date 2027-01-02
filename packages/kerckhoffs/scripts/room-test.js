// A scan that is about to run out of memory says what it left out, and goes on
// with the rest, where the process would end with no report at all.
//
// Usage: node scripts/room-test.js      exit 0 only when everything passes

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scan, scanLive } from '../bin/kerckhoffs.js';
import { apps, followings } from '../lib/app/index.js';
import { judgeApps } from '../lib/app/judge.js';
import { FOLLOWING, giveTime, noTime, NoRoom, PROBING, timeFor } from '../lib/room.js';
import { Binary, perFile } from '../lib/isolate.js';
import { currentScan, enter, leave } from '../lib/scope.js';

let failed = 0;
const is = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${more}`}`); };

const dir = mkdtempSync(join(tmpdir(), 'room-'));
try {
  const ran = [];
  const fine = (CHECK) => ({ CHECK, run: () => { ran.push(CHECK); return { findings: [], run: {}, incomplete: [] }; } });
  const r = scan(dir, { modules: [fine('one'), { CHECK: 'two', run: () => { throw new NoRoom('it ran out of memory'); } }, fine('three')] });
  is('a check that runs out of memory does not stop the others', ran.join() === 'one,three', ran.join());
  is('it is named, and the report is partial', r.status === 'partial' && /two: [^"]*ran out of memory/.test(JSON.stringify(r)), JSON.stringify(r).slice(0, 600));

  writeFileSync(join(dir, 'package.json'), '{"name":"notes","dependencies":{"fastify":"5.0.0"}}');
  const step = (i) => `  const a${i} = await load(req.body.f${i}); if (!a${i}) return reply.code(404).send({ no: ${i} }); if (a${i}.kind === req.query.k${i}) list.push({ a: a${i}, by: req.headers.h${i} }); else all[req.params.id + ${i}] = { ...a${i}, list };`;
  const route = (n) => `app.post('/notes${n}/:id', async (req, reply) => {\n  const list = []; const all = {};\n${Array.from({ length: 24 }, (_, i) => step(i)).join('\n')}\n  await db.query('update notes set body = $1 where id = $2', [list, all]);\n  return { list, all };\n});`;
  const parts = Array.from({ length: 50 }, (_, p) => p);
  for (const p of parts) writeFileSync(join(dir, `part${p}.js`), `import { db, load } from './db.js';\nexport default async (app) => {\n${Array.from({ length: 6 }, (_, n) => route(p * 6 + n)).join('\n')}\n};\n`);
  writeFileSync(join(dir, 'app.js'), `import Fastify from 'fastify';\n${parts.map((p) => `import part${p} from './part${p}.js';`).join('\n')}\nconst app = Fastify();\n${parts.map((p) => `app.register(part${p});`).join('\n')}\napp.listen({ port: 3000 });\n`);
  writeFileSync(join(dir, 'db.js'), "import pg from 'pg';\nexport const db = new pg.Pool();\nexport const load = async (id) => (await db.query('select * from notes where id = $1', [id])).rows[0];\n");
  let asked = 0;
  const meta = { rule: 'AUZ-02', strength: 'MUST', cwe: ['CWE-862'], top10: ['A01:2025'] };
  const tight = { CHECK: 'four', run: (root) => ({ findings: judgeApps(root, 'four', meta, 'anything', () => { if (++asked === 3) throw new NoRoom('it ran out of memory'); return false; }), run: {}, incomplete: [] }) };
  const left = scan(dir, { modules: [tight] }).findings.find((f) => f.kerckhoffs.notJudged);
  is('a check with no memory left asks of no further route', asked === 3, `${asked}`);
  is('and names each that it left', /298/.test(left?.message) && left.kerckhoffs.notJudged.routes.every((q) => /memory/.test(q.why)), `${left?.kerckhoffs.notJudged.routes.length} ${JSON.stringify(left?.kerckhoffs.notJudged.routes.find((q) => !/memory/.test(q.why)))}`);
  const kiln = mkdtempSync(join(tmpdir(), 'room-live-'));
  try {
    writeFileSync(join(kiln, 'package.json'), '{"name":"kiln","type":"module","dependencies":{"hono":"4.9.0"}}');
    writeFileSync(join(kiln, 'index.js'), "import { Hono } from 'hono';\nimport { db } from './db.js';\nconst app = new Hono();\napp.get('/pots', (c) => c.json(db.pots));\napp.post('/pots', async (c) => { db.pots.push(await c.req.json()); return c.json({}); });\nexport default app;\n");
    writeFileSync(join(kiln, 'db.js'), 'export const db = { pots: [] };\n');
    writeFileSync(join(kiln, 'notes.js'), Buffer.from([255, 0, 1, 2, 254, 3, 0, 5]));
    const seen = [];
    const looks = { CHECK: 'looks', run: (root) => { seen.push(apps(root)); return { findings: [], run: {}, incomplete: [] }; } };
    const before = followings;
    const live = await scanLive(kiln, 'http://127.0.0.1:9', { env: {}, modules: [looks, looks] });
    is('with --live the project is followed once, for the probe and the checks', followings - before === 1 && seen.length === 2 && seen[0] === seen[1], `${followings - before}`);
    const alone = scan(kiln, { modules: [looks] });
    is('and the next scan follows it anew', followings - before === 2 && seen[2] !== seen[0], `${followings - before}`);
    writeFileSync(join(kiln, 'index.js'), "import { Hono } from 'hono';\nimport bcrypt from 'bcrypt';\nimport { db } from './db.js';\nconst app = new Hono();\napp.post('/login', async (c) => { const { email, password } = await c.req.json(); const u = (await db.query('select id, hash from users where email = $1', [email])).rows[0]; if (!u || !(await bcrypt.compare(password, u.hash))) return c.json({}, 401); return c.json({ id: u.id }); });\nexport default app;\n");
    writeFileSync(join(kiln, 'db.js'), "import pg from 'pg';\nexport const db = new pg.Pool();\n");
    const once = followings;
    const looked = scan(kiln);
    is('what is looked up for a report after the checks does not follow the project again', followings - once === 1 && looked.findings.some((f) => f.kerckhoffs.byHand && f.where.endpoints?.length === 1), `${followings - once}`);
    const told = (one) => JSON.stringify([one.kerckhoffs.scope, one.kerckhoffs.routes, one.kerckhoffs.proved]);
    const [whole, probed] = [scan(kiln), await scanLive(kiln, 'http://127.0.0.1:9', { env: {} })].map(told);
    is('what the reading noted before the probe is still told', /notes\.js/.test(whole) && probed === whole, `${probed}\n${whole}`);
    enter(kiln, []);
    perFile([], 'seen-before.bin', () => { throw new Binary('it is binary'); });
    const reading = { scan: currentScan(), scope: { config: null, exclude: [], notes: [], word: { publicRoutes: [], adminChecks: [] } } };
    leave();
    is('a file noted as skipped before the report begins is in it', /seen-before\.bin: skipped/.test(told(scan(kiln, { modules: [], reading }))) && !/seen-before/.test(told(scan(kiln, { modules: [] }))));
  } finally { rmSync(kiln, { recursive: true, force: true }); }
  // So many seconds ago, as if the run had begun then.
  const gone = async (ago, fn) => { giveTime(100, performance.now() - ago * 1000); try { return await fn(); } finally { giveTime(null); } };
  const late = await gone(50, () => scan(dir, { only: ['object-ownership'] }));
  const notes = late.findings.filter((f) => f.kerckhoffs.notJudged).map((f) => f.message).join(' ');
  is('routes that there is no time to follow are left, and the report a person reads says how many', /for 300 of the Fastify routes in this project.*this one was past the time the run was given/.test(notes), notes.slice(0, 500));
  is('so does the line that says why the report is partial', late.status === 'partial' && /300 of 300 routes were not followed to their end, since they were past the time the run was given/.test(late.reason), late.reason?.slice(0, 400));
  is('and each is listed, as the only thing the report lacks', late.kerckhoffs.left?.only === true && late.kerckhoffs.left.routes.length === 300 && late.kerckhoffs.left.routes.every((r) => r.method && r.path), JSON.stringify(late.kerckhoffs.left)?.slice(0, 200));
  const over = await gone(95, () => scan(dir, { only: ['object-ownership', 'csrf'] }));
  is('a check that no time is left for is named, and the report is partial', over.status === 'partial' && /object-ownership: [^;]*there was no time left for it/.test(over.reason) && /csrf: [^;]*there was no time left for it/.test(over.reason), over.reason?.slice(0, 500));
  is('the routes left are not all that the report lacks when a check is missing too', over.kerckhoffs.left?.only !== true, JSON.stringify(over.kerckhoffs.left)?.slice(0, 200));
  let n = 0;
  const midway = await gone(10, () => scan(dir, { modules: [{ CHECK: 'five', run: (root) => ({ findings: judgeApps(root, 'five', meta, 'anything', () => { if (++n === 3) giveTime(100, performance.now() - 95000); return false; }), run: {}, incomplete: [] }) }] }));
  const five = midway.findings.find((f) => f.kerckhoffs.notJudged);
  is('a check whose time ends leaves the routes it did not come to, each with why', n === 3 && five?.kerckhoffs.notJudged.routes.some((q) => q.why === 'there was no time left to judge it'), `${n} ${five?.message.slice(0, 300)}`);
  const unasked = await gone(70, () => scanLive(dir, 'http://127.0.0.1:9', { env: {}, only: ['csp-missing', 'error-detail'] }));
  is('no request is sent once the time for them is over, and the routes left are counted', /live: no time was left to ask \d+ routes?, so/.test(unasked.reason) && !/ECONNREFUSED/.test(unasked.reason) && unasked.kerckhoffs.live.requests === 0, unasked.reason?.slice(0, 500));
  is('each route not asked is listed, and a page with them', unasked.kerckhoffs.left?.only === true && unasked.kerckhoffs.left.routes.some((r) => r.method === 'GET' && r.path === '/'), JSON.stringify(unasked.kerckhoffs.left)?.slice(0, 300));
  const shares = (ago, requestsOnly) => { giveTime(100, performance.now() - ago * 1000, requestsOnly); try { return [noTime(FOLLOWING), noTime(PROBING), timeFor(PROBING, 20000)]; } finally { giveTime(null); } };
  is('requests alone may have the time that the checks would need', String(shares(70, true)) === 'false,false,true' && String(shares(70, false)) === 'true,true,false', `${shares(70, true)} ${shares(70, false)}`);
  is('and they end, with every wait for a limit, before the run does', String(shares(80, true)) === 'false,false,false' && String(shares(96, true)) === 'true,true,false', `${shares(80, true)} ${shares(96, true)}`);
  const cli = (...more) => spawnSync(process.execPath, [new URL('../bin/kerckhoffs.js', import.meta.url).pathname, join(dir, 'nothing-here'), '--out', join(dir, 'r.json'), ...more], { encoding: 'utf8' });
  is('--time takes whole seconds from 10', ['', '9', '-5', '10.5', '1e3', '86401'].every((t) => cli('--time', t).status === 64) && cli('--time').status === 64 && cli('--time', '10').status === 2, `${cli('--time', '10').status}`);
  // Whoever scans twice in one process has both readings in it, one after the other.
  const twice = `import { apps } from ${JSON.stringify(new URL('../lib/app/index.js', import.meta.url).href)}; import { enter, leave } from ${JSON.stringify(new URL('../lib/scope.js', import.meta.url).href)};
    const read = () => { enter(${JSON.stringify(dir)}, []); try { const { routes } = apps(${JSON.stringify(dir)}); return routes.flatMap((r) => [new WeakRef(r), ...r.trace.events.flatMap((e) => [e, e.facts, ...(e.v ? [e.v] : [])].map((o) => new WeakRef(o)))]); } finally { leave(); } };
    const first = read(); await new Promise((r) => setTimeout(r, 10)); read(); await new Promise((r) => setTimeout(r, 10)); gc(); console.log(first.filter((r) => r.deref()).length / first.length);`;
  const again = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', twice], { encoding: 'utf8', timeout: 300000 });
  is('a first reading of the project is let go of before the second', again.status === 0 && Number(again.stdout) < 0.01, again.stdout + again.stderr.slice(0, 300));
  const go = `import { scan } from ${JSON.stringify(new URL('../bin/kerckhoffs.js', import.meta.url).href)}; const r = scan(${JSON.stringify(dir)}, { only: ['object-ownership'] }); console.log(JSON.stringify(r));`;
  const run = (most) => spawnSync(process.execPath, [`--max-old-space-size=${most}`, '--input-type=module', '-e', go], { encoding: 'utf8', timeout: 300000, maxBuffer: 1e9 });
  const [small, large] = [run(200), run(4000)];
  is('routes that there is no memory to follow are left, and the scan ends', small.status === 0, `${small.status} ${small.signal} ${small.stderr.slice(0, 300)}`);
  is('which the report says, with their number', /\d+ of 300 routes were not followed to their end, since they were past the memory there is/.test(small.stdout));
  is('with memory enough nothing is left', large.status === 0 && !/memory/.test(large.stdout));
} finally { rmSync(dir, { recursive: true, force: true }); }

if (failed) { console.error(`room-test: ${failed} failed`); process.exit(1); }
console.log('room-test: all passed');
