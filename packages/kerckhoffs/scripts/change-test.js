// The check that changes a record on purpose: in a copy alone, on a record it
// made itself, and told as seen only where reading it again shows the change.
//
// Usage: node scripts/change-test.js      exit 0 only when everything passes

import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scan, scanLive } from '../bin/kerckhoffs.js';
import { apps } from '../lib/app/index.js';
import { changes } from '../lib/app/change.js';
import { changeAsAnother } from '../checks/live-change.js';

let failed = 0;
const is = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${more}`}`); };

const WORD = 'c'.repeat(32);
const COPY = { copy: WORD, copyAt: { at: '/copy/word', uid: 1000, read: () => WORD, stat: (f) => ({ uid: 0, mode: 0o440, isFile: () => f === '/copy/word', isDirectory: () => f !== '/copy/word' }) }, interfaces: () => ({}) };
const env = { KERCKHOFFS_LIVE_A: 'ann', KERCKHOFFS_LIVE_AP: 'pass-of-ann-771', KERCKHOFFS_LIVE_B: 'bob', KERCKHOFFS_LIVE_BP: 'pass-of-bob-772' };
const BRIEF = { brief: 1, live: { signIn: { method: 'POST', path: '/login', body: { username: '{username}', password: '{password}' } }, accounts: { a: { username: 'KERCKHOFFS_LIVE_A', password: 'KERCKHOFFS_LIVE_AP' }, b: { username: 'KERCKHOFFS_LIVE_B', password: 'KERCKHOFFS_LIVE_BP' } } } };

const HEAD = `import { Hono } from 'hono';
import { jwt } from 'hono/jwt';
import { z } from 'zod';
import { db } from './db.js';
const app = new Hono();
const Note = z.object({ title: z.string().max(200), stars: z.number().optional() });
app.post('/login', async (c) => c.json({}, 401));
app.use('/notes/*', jwt({ secret: process.env.S, alg: 'HS256', cookie: 'sid' }));
app.use('/notes', jwt({ secret: process.env.S, alg: 'HS256', cookie: 'sid' }));
`;
const LIST = "app.get('/notes', async (c) => c.json((await db.query('select * from notes where owner = $1', [c.get('jwtPayload').sub])).rows));\n";
const ONE = "app.get('/notes/:id', async (c) => c.json((await db.query('select * from notes where id = $1 and owner = $2', [c.req.param('id'), c.get('jwtPayload').sub])).rows[0]));\n";
const MAKE = "app.post('/notes', async (c) => { const b = Note.parse(await c.req.json()); const r = await db.query('insert into notes (title, owner) values ($1, $2) returning *', [b.title, c.get('jwtPayload').sub]); return c.json(r.rows[0]); });\n";
const CHANGE = "app.put('/notes/:id', async (c) => { const b = Note.parse(await c.req.json()); await db.query('update notes set title = $1 where id = $2', [b.title, c.req.param('id')]); return c.json({ ok: true }); });\n";
const END = 'export default app;\n';

const top = mkdtempSync(join(tmpdir(), 'change-'));
let n = 0;
const project = (code, head = HEAD) => {
  const dir = join(top, `p${n++}`);
  mkdirSync(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'notes', type: 'module', dependencies: { [/fastify/.test(head) ? 'fastify' : 'hono']: /fastify/.test(head) ? '5.0.0' : '4.9.0', pg: '8.0.0', zod: '3.23.0', 'drizzle-orm': '0.44.0', '@prisma/client': '6.0.0' } }));
  writeFileSync(join(dir, 'index.js'), head + code + (/fastify/.test(head) ? '' : END));
  writeFileSync(join(dir, 'db.js'), "import pg from 'pg';\nexport const db = new pg.Pool();\n");
  writeFileSync(join(dir, 'kerckhoffs.brief.json'), JSON.stringify(BRIEF));
  return dir;
};
const planOf = (code, head, method = 'PUT') => { const { routes } = apps(project(code, head)); const r = routes.find((q) => q.method === method && q.path.includes(':')); return changes(routes)(r, method); };

// An app as the code above would be, with what it does to a change put in.
const serve = async (act, { seesAll = false, readsAll = seesAll, list = true, page = null, empty = false, had = 0 } = {}) => {
  const rows = Array.from({ length: had }, (_, i) => ({ id: String(i + 1), title: 'old', owner: 'bob' }));
  const sent = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    const say = (status, v, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(v)); };
    const body = text && /json/.test(req.headers['content-type'] ?? '') ? JSON.parse(text) : {};
    const who = /sid=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? null;
    sent.push({ method: req.method, url: req.url, who, body });
    if (req.url === '/login' && req.method === 'POST') return [['ann', 'pass-of-ann-771'], ['bob', 'pass-of-bob-772']].some(([u, p]) => body.username === u && body.password === p) ? say(200, {}, { 'set-cookie': `sid=${body.username}; HttpOnly; SameSite=Lax; Path=/` }) : say(401, {});
    if (!req.url.startsWith('/notes')) return say(404, { error: 'no such page' });
    if (!who) return say(401, {});
    const id = req.url.split('/')[2];
    if (!id && req.method === 'GET' && list) return say(200, page ? [...rows.filter((r) => r.owner === who), ...rows.filter((r) => r.owner !== who)].slice(0, page) : rows.filter((r) => seesAll || r.owner === who));
    if (!id && req.method === 'POST') { if (typeof body.title !== 'string') return say(400, {}); rows.push({ id: String(rows.length + 1), title: body.title, owner: who }); return say(200, rows.at(-1)); }
    const row = rows.find((r) => r.id === id);
    if (!row) return say(404, {});
    if (req.method === 'GET') return row.owner === who || readsAll ? say(200, row) : empty ? say(200, null) : say(404, {});
    if (req.method === 'PUT') return say(...act({ row, rows, who, body }));
    return say(405, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { sent, rows, url: `http://127.0.0.1:${server.address().port}`, end: () => new Promise((r) => server.close(r)) };
};
const ask = async (dir, act, o = {}) => {
  const app = await serve(act, o);
  const live = await scanLive(dir, app.url, { env, only: ['object-ownership'], ...(o.copy === false ? {} : COPY), ...(o.unfollowed ? { unfollowed: o.unfollowed } : {}) });
  await app.end();
  const { probed } = live.kerckhoffs.live;
  return { ...app, report: live, row: probed.find((p) => p.method === 'PUT'), seen: live.findings.filter((f) => f.check === 'object-ownership' && f.detection.includes('live') && f.where.endpoints?.some((e) => e.method === 'PUT')) };
};

try {
  const ALL = LIST + ONE + MAKE + CHANGE;
  const plan = planOf(ALL);
  is('the code gives what is needed: how a record is made, changed and read', plan && !plan.why && plan.make.path === '/notes' && plan.list === '/notes' && plan.read === '/notes/:id' && plan.change.marks.join() === 'title' && plan.change.send.map((f) => f.name).join() === 'title', JSON.stringify(plan));
  for (const [name, code, why, head] of [
    ['a change that is not held to the id', ALL.replace('where id = $2', 'where id <> $2'), /held to the id/],
    ['one that takes other records away too', ALL.replace('update notes set title = $1 where id = $2', 'update notes set title = $1 where id = $2; delete from tags'), /may reach other records/],
    ['a record that is made by more than adding', ALL.replace("returning *'", "on conflict (title) do update set owner = $2'"), /does more than add/],
    ['a maker that sends mail', ALL.replace('const r = await', "await fetch('https://mail.example.com/send', { method: 'POST' }); const r = await"), /a request that may change something/],
    ['a maker of something else', ALL.replace('insert into notes', 'insert into tags'), /kind of record/],
    ['no maker', LIST + ONE + CHANGE, /no route was found that makes/],
    ['a field that wants the id of another thing', ALL, /folder_id/, HEAD.replace('stars: z.number().optional()', 'folder_id: z.string().uuid()')],
  ]) { const p = planOf(code, head); is(`not tried: ${name}`, why.test(p?.why ?? ''), JSON.stringify(p)); }

  const visits = "app.use('*', async (c, next) => { await db.query('insert into visits (path) values ($1)', [c.req.path]); await next(); });\n";
  const early = HEAD.replace('app.post(', () => `${visits}app.post(`);
  is('what the app does on every request is not held against the route', !planOf(ALL, early).why, JSON.stringify(planOf(ALL, early)));
  const drizzle = `import { Hono } from 'hono';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, serial, text } from 'drizzle-orm/pg-core';
import { eq } from 'drizzle-orm';
import { getCookie } from 'hono/cookie';
import { verify } from 'hono/jwt';
const db = drizzle(process.env.DATABASE_URL);
const notes = pgTable('notes', { id: serial('id').primaryKey(), title: text('title'), owner: text('owner') });
const app = new Hono();
app.use('/notes/*', async (c, next) => { const p = await verify(getCookie(c, 'sid') ?? '', process.env.S); c.set('me', p.sub); await next(); });
app.get('/notes', async (c) => c.json(await db.select().from(notes).where(eq(notes.owner, c.get('me')))));
app.post('/notes', async (c) => { const b = await c.req.json(); if (!b.title) return c.json({}, 400); const [n] = await db.insert(notes).values({ title: b.title.trim(), owner: c.get('me') }).returning(); return c.json(n); });
app.patch('/notes/:id', async (c) => { const { title } = await c.req.json(); await db.update(notes).set({ title }).where(eq(notes.id, Number(c.req.param('id')))); return c.json({}); });
`;
  const withDrizzle = planOf('', drizzle, 'PATCH');
  is('Drizzle', withDrizzle && !withDrizzle.why && withDrizzle.make.marks.join() === 'title', JSON.stringify(withDrizzle));
  const prisma = `import Fastify from 'fastify';
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
const app = Fastify();
app.get('/notes', async (req) => prisma.note.findMany({ where: { owner: req.headers['x-user'] } }));
app.post('/notes', async (req) => prisma.note.create({ data: { title: req.body.title } }));
app.put('/notes/:id', async (req) => prisma.note.update({ where: { id: req.params.id }, data: { title: req.body.title } }));
app.listen({ port: 3000 });
`;
  const withPrisma = planOf('', prisma);
  is('Prisma in Fastify', withPrisma && !withPrisma.why && withPrisma.list === '/notes' && withPrisma.change.marks.join() === 'title', JSON.stringify(withPrisma));
  const form = ALL.replaceAll('Note.parse(await c.req.json())', 'await c.req.parseBody()');
  is('a form is sent as a form', planOf(form)?.change?.form === true && planOf(form).make.form === true, JSON.stringify(planOf(form)));

  const dir = project(ALL);
  const open = ({ row, body }) => { row.title = body.title; return [200, { ok: true }]; };
  const bad = await ask(dir, open);
  is('a change by another person is seen', bad.seen.length === 1 && bad.row?.outcome === 'seen', JSON.stringify([bad.row, bad.report.kerckhoffs.live.notes]));
  const whole = JSON.stringify(bad.report);
  is('no password, cookie or word that was sent is in the report', !/pass-of-|sid=/.test(whole) && !bad.sent.some((q) => q.body.title && whole.includes(q.body.title)), whole.slice(0, 400));
  is('only records it made itself were changed', bad.sent.filter((q) => q.method === 'PUT').every((q) => q.url === '/notes/1') && bad.sent.every((q) => q.method !== 'DELETE'), JSON.stringify(bad.sent.map((q) => [q.method, q.url])));
  const guarded = await ask(dir, ({ row, who, body }) => { if (row.owner !== who) return [404, {}]; row.title = body.title; return [200, {}]; });
  is('a change that is refused, and that its owner may make, is not seen', !guarded.seen.length && guarded.row?.outcome === 'not-seen', JSON.stringify(guarded.row));
  const lies = await ask(dir, ({ row, who, body }) => { if (row.owner === who) row.title = body.title; return [200, { ok: true }]; });
  is('an answer of 200 alone proves nothing', !lies.seen.length && lies.row?.outcome === 'not-seen', JSON.stringify(lies.row));
  const dead = await ask(dir, () => [200, { ok: true }]);
  is('where the owner changes nothing either, it is not settled', !dead.seen.length && dead.row?.outcome === 'unclear' && /not for its owner either/.test(dead.row.reason), JSON.stringify(dead.row));
  const wide = await ask(dir, ({ rows, body }) => { for (const r of rows) r.title = body.title; return [200, {}]; });
  is('where another record changed as well, it is not settled', !wide.seen.length && wide.row?.outcome === 'unclear' && /another one changed with it/.test(wide.row.reason), JSON.stringify(wide.row));
  const shared = await ask(project(LIST + MAKE + CHANGE), open, { seesAll: true });
  is('where the app shows the record to both, it is not settled', !shared.seen.length && shared.row?.outcome === 'unclear' && /meant to be shared/.test(shared.row.reason), JSON.stringify(shared.row));
  const paged = await ask(dir, open, { list: false });
  is('a list that does not show it is not needed where the app refuses to let the other person read it', paged.seen.length === 1 && /answers b 404/.test(paged.seen[0].message), JSON.stringify(paged.row));
  const reading = await ask(dir, open, { readsAll: true });
  is('where the other person may read it by its id, as by a link that is passed on, it is not settled, whatever the list shows', !reading.seen.length && reading.row?.outcome === 'unclear' && /lets the second person read it/.test(reading.row.reason), JSON.stringify(reading.row));
  const nothing = await ask(dir, open, { empty: true });
  is('an empty answer to the other person keeps the record from them too', nothing.seen.length === 1, JSON.stringify(nothing.row));
  const listed = project(LIST + MAKE + CHANGE);
  const own = await ask(listed, open);
  is('with no route that reads one record, a whole list of the other person says whose it is', own.seen.length === 1 && /list shows b neither/.test(own.seen[0].message), JSON.stringify(own.row));
  const cut = await ask(listed, open, { page: 2, had: 3 });
  is('a list that may go on past its first page does not', !cut.seen.length && cut.row?.outcome === 'unclear' && /may be longer than what it showed/.test(cut.row.reason), JSON.stringify(cut.row));
  const none = await ask(project(ONE + MAKE + CHANGE), open, { list: false, readsAll: true });
  is('nor where there is no list', !none.seen.length && none.row?.outcome === 'unclear' && /lets the second person read it/.test(none.row.reason), JSON.stringify(none.row));

  const first = await ask(dir, open, { unfollowed: 'leave' });
  is('a run that is followed by a count sends none of it, and says so', first.sent.every((q) => q.method === 'GET' || q.url === '/login') && first.row?.outcome === 'skipped' && first.row.reason.endsWith('asked last, after everything else'), JSON.stringify([first.row, first.sent.map((q) => [q.method, q.url])]));
  const last = await ask(dir, open, { unfollowed: 'only' });
  is('the run after it does', last.seen.length === 1, JSON.stringify(last.row));
  const away = await ask(dir, open, { copy: false });
  is('outside a throwaway copy nothing is sent that changes anything', away.sent.every((q) => q.method === 'GET') && !away.seen.length, JSON.stringify(away.sent.map((q) => [q.method, q.url])));

  let text = null;
  scan(dir, { handOver: (t) => { text = t; } });
  is('it is handed on with the rest, as names and kinds alone', /"change":\{"param":"id"/.test(text) && !/200/.test(JSON.stringify(JSON.parse(text).routes.find((r) => r.method === 'PUT').change)), text.slice(0, 300));
} finally { rmSync(top, { recursive: true, force: true }); }

{
  const rows = [];
  const plans = Array.from({ length: 42 }, (_, i) => ({ r: { method: 'PUT', path: `/t${i}/:id` }, plan: { param: 'id', change: { send: [] }, make: { send: [], path: `/t${i}` }, list: null, read: `/t${i}/:id` } }));
  let asked = 0;
  const left = await changeAsAnother(plans, {
    send: async () => { throw new Error('the time is over'); },
    each: async (label, fn) => { if (asked++ < 1) try { await fn(); } catch {} },
    told: (r, outcome, why) => rows.push([r.path, outcome, why]), seen: () => rows.push(['seen']),
  });
  const of = (i) => rows.filter(([p]) => p === `/t${i}/:id`);
  is('every route that was not reached has a row that says so, and they are counted', left === 41 && rows.length === 42 && of(0)[0][1] === 'unclear' && of(1)[0][1] === 'skipped' && /no time was left/.test(of(1)[0][2]) && /only 40 routes/.test(of(41)[0][2]), JSON.stringify([left, rows.length, of(0), of(1), of(41)]));
}

if (failed) { console.error(`change-test: ${failed} failed`); process.exit(1); }
console.log('change-test: all passed');
