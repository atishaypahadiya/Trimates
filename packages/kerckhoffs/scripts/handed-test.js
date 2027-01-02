// What one run writes down of a project's routes is enough for the next to
// send the same requests and say the same, and it holds nothing of the code's
// own values.
//
// Usage: node scripts/handed-test.js      exit 0 only when everything passes

import { createServer } from 'node:http';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scan, scanLive } from '../bin/kerckhoffs.js';
import { followings } from '../lib/app/index.js';

let failed = 0;
const is = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${more}`}`); };

const WORD = 'c'.repeat(32);
const COPY = { copy: WORD, copyAt: { at: '/copy/word', uid: 1000, read: () => WORD, stat: (f) => ({ uid: 0, mode: 0o440, isFile: () => f === '/copy/word', isDirectory: () => f !== '/copy/word' }) }, interfaces: () => ({}) };
const VALUE = 'kiln-value-7731';
const HONO = `import { Hono } from 'hono';
import { jwt } from 'hono/jwt';
import { rateLimiter } from 'hono-rate-limiter';
import { db } from './db.js';
const app = new Hono();
const KEY = '${VALUE}';
app.get('/', (c) => c.html('<p>pots</p>'));
app.get('/pots', async (c) => c.json((await db.query('select * from pots')).rows));
app.get('/pots/:id', async (c) => c.json((await db.query('select * from pots where id = $1', [c.req.param('id')])).rows[0]));
app.post('/login', rateLimiter({ windowMs: 60000, limit: 5, keyGenerator: (c) => c.req.header('x-forwarded-for') }), async (c) => c.json({ ok: (await c.req.json()).password === KEY }, 401));
app.post('/pots', async (c) => { await db.query('insert into pots (name) values ($1)', [(await c.req.json()).name]); return c.json({}); });
app.delete('/pots/:id', async (c) => { await db.query('delete from pots where id = $1', [c.req.param('id')]); return c.json({}); });
app.delete('/pots', async (c) => { await db.query('delete from pots'); return c.json({}); });
app.get('/fetch', async (c) => c.text(await (await fetch(c.req.query('url'))).text()));
app.use('/mine/*', jwt({ secret: process.env.S, alg: 'HS256' }));
app.put('/mine/:id', async (c) => { await db.query('update pots set name = $1 where id = $2', [(await c.req.json()).name, c.req.param('id')]); return c.json({}); });
app.put('/files/*', async (c) => { await db.query('update files set seen = true'); return c.json({}); });
app.all('/any', (c) => c.text('any'));
export default app;
`;
const FASTIFY = `import Fastify from 'fastify';
import { db } from './db.js';
const app = Fastify();
app.get('/pots', async () => (await db.query('select * from pots')).rows);
app.post('/login', async (req, reply) => { const u = (await db.query('select * from users where email = $1', [req.body.email])).rows[0]; if (!u) return reply.code(401).send({}); return { ok: true }; });
app.patch('/pots/:id', async (req) => { await db.query('update pots set name = $1 where id = $2', [req.body.name, req.params.id]); return {}; });
app.listen({ port: 3000 });
`;
const EXPRESS = `import express from 'express';
const app = express();
app.get('/pots', (req, res) => res.json([]));
app.post('/login', (req, res) => res.status(401).json({}));
app.delete('/pots/:id', (req, res) => res.json({}));
app.listen(3000);
`;

const top = mkdtempSync(join(tmpdir(), 'handed-'));
try {
  for (const [name, main, dependencies] of [['hono', HONO, { hono: '4.9.0', 'hono-rate-limiter': '0.4.0', pg: '8.0.0' }], ['fastify', FASTIFY, { fastify: '5.0.0', pg: '8.0.0' }], ['express', EXPRESS, { express: '4.21.0' }]]) {
    const dir = join(top, name);
    mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, type: 'module', dependencies }));
    writeFileSync(join(dir, 'index.js'), main);
    if (dependencies.pg) writeFileSync(join(dir, 'db.js'), "import pg from 'pg';\nexport const db = new pg.Pool();\n");
    let text = null;
    const plain = scan(dir);
    const before = followings;
    const read = scan(dir, { handOver: (t) => { text = t; } });
    is(`${name}: it is written by the run that reads the code, which follows it once and says the same`, followings - before === 1 && JSON.stringify(read.findings) === JSON.stringify(plain.findings) && text.length > 200, `${followings - before}`);
    is(`${name}: and holds no value of the code`, !text.includes(VALUE), text);

    const came = [];
    const app = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
      came.push(`${q.method} ${q.url} ${q.headers['x-forwarded-for'] ?? ''} ${q.headers.origin ?? ''} ${b}`);
      r.writeHead(q.url === '/login' ? 401 : /^\/(?:pots|mine|fetch|any|$)/.test(q.url.slice(0, 6)) ? 200 : 404, { 'content-type': 'application/json' }); r.end('{"error":"at index.js:3 no"}'); }); });
    await new Promise((up) => app.listen(0, '127.0.0.1', up));
    const url = `http://127.0.0.1:${app.address().port}`;
    const ask = async (more) => {
      came.length = 0;
      const was = followings;
      const report = await scanLive(dir, url, { env: {}, requestsOnly: true, ...COPY, ...more });
      const { started, finished, ...rest } = report;
      return { report, requests: came.join('\n').replaceAll(/kerckhoffs-[a-f0-9]{8,}|[a-f0-9]{16,}/g, 'made-up').replaceAll(/127\.0\.0\.1%3A\d+/g, 'the callback'), said: JSON.stringify({ ...rest, kerckhoffs: { ...rest.kerckhoffs, memory: null } }).replaceAll(/"(?:first|median|net|baseline|controlFirst|control)":[\d.]+|[\d.]+ ms|[a-f0-9]{16,}/g, 'n'), times: followings - was };
    };
    const [without, withIt] = [await ask({}), await ask({ handed: text })];
    const far = (a, b) => { const i = [...a].findIndex((c, n) => c !== b[n]); return `${a.slice(Math.max(0, i - 160), i + 200)}\n<>\n${b.slice(Math.max(0, i - 160), i + 200)}`; };
    is(`${name}: with it nothing is followed`, without.times === 1 && withIt.times === 0, `${without.times} ${withIt.times}`);
    is(`${name}: the same requests are sent, in the same order`, without.requests.length > 200 && withIt.requests === without.requests, far(without.requests, withIt.requests));
    is(`${name}: and the same is reported`, withIt.said === without.said, far(without.said, withIt.said));
    appendFileSync(join(dir, 'index.js'), '// one line more\n');
    const other = await ask({ handed: text });
    is(`${name}: of code that has changed since it is not used, and the report says so`, other.times === 1 && /not used: index\.js is not as it was/.test(other.said), `${other.times} ${other.said.slice(0, 300)}`);
    for (const [what, given] of [['what is not JSON', '{'], ['what another version wrote', text.replace(/"version":"[^"]+"/, '"version":"0.0.0"')], ['one that was cut', JSON.stringify({ ...JSON.parse(text), routes: null })]]) {
      const got = await ask({ handed: given });
      is(`${name}: nor is ${what}`, got.times === 1 && /was not used: /.test(got.said), got.said.slice(0, 300));
    }
    await new Promise((down) => app.close(down));
  }
} finally { rmSync(top, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
