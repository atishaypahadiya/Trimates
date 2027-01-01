// A guard on the way to a route is named in a report, and a report never goes
// away or gets milder for it: each kind of guard has twins in which it stands
// there and does not hold.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from '../bin/kerckhoffs.js';

let failed = 0;
const is = (name, ok, saw = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `: ${saw}`}`); if (!ok) failed++; };
function reported(deps, files, check, route) {
  const dir = mkdtempSync(join(tmpdir(), 'before-'));
  try {
    const all = { 'package.json': JSON.stringify({ name: 'mooring', type: 'module', dependencies: { pg: '8.11.0', jsonwebtoken: '9.0.2', bcryptjs: '2.4.3', ...deps } }), 'db.js': "import pg from 'pg';\nexport const db = new pg.Pool();\n", ...files };
    for (const [name, text] of Object.entries(all)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
    const { findings, reason = '' } = scan(dir);
    if (/an error stopped/.test(reason)) is('every file is read', false, reason);
    return findings.filter((f) => f.check === check && f.where.endpoints?.some((e) => e.route.endsWith(route)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Express, read by its tokens.
const ROLES = `import jwt from 'jsonwebtoken';
import { db } from './db.js';
export function signedIn(req, res, next) { try { req.user = jwt.verify(req.headers.authorization, process.env.JWT_SECRET, { algorithms: ['HS256'] }); next(); } catch { res.status(401).end(); } }
export const hasRole = (role) => (req, res, next) => (req.user.role === role ? next() : res.status(403).end());
export async function mayEdit(id, user) { const { rows } = await db.query('select user_id from berths where id = $1', [id]); if (rows[0]?.user_id !== user.id) { const e = new Error('no'); e.status = 403; throw e; } return true; }
`;
const express = ({ front = '', on = 'signedIn, ', inside = '', later = '', after = '' }) => ({
  'guards.js': ROLES,
  'server.js': `import express from 'express';
import { db } from './db.js';
import { signedIn, hasRole, mayEdit } from './guards.js';
const app = express();
app.use(express.json());
${front}
app.put('/berths/:id', ${on}async (req, res) => {
  ${inside}
  const { rows } = await db.query('update berths set name = $1 where id = $2 returning *', [req.body.name, req.params.id]);
  ${later}
  res.json(rows[0]);
});
${after}
app.listen(3000);
`,
});
const berth = (parts) => reported({ express: '4.21.0' }, express(parts), 'object-ownership', '/berths/:id');
const bare = berth({});
is('with a sign-in alone, a record of anybody is reported', bare.length === 1, String(bare.length));
const LEVELS = ['info', 'warning', 'error'];
const stays = (name, got, than = bare) => is(`${name}: the report stays as it was`, got.length === 1 && LEVELS.indexOf(got[0].severity) >= LEVELS.indexOf(than[0].severity), got.map((f) => f.severity).join() || 'gone');
const names = (name, got, re, yes = true) => is(`${name}: ${yes ? 'it is named with its line' : 'it is not named'}`, got.length === 1 && re.test(got[0].message) === yes, got[0]?.message);

for (const [name, parts, re] of [
  ['a role that many have', { on: "signedIn, hasRole('member'), " }, /hasRole\('member'\) \(server\.js:\d+\), which can answer 403/],
  ['a helper that is not awaited', { inside: 'mayEdit(req.params.id, req.user);' }, /mayEdit\(\) \(server\.js:\d+\), which can answer 403/],
  ['a helper whose answer is caught and dropped', { inside: 'try { await mayEdit(req.params.id, req.user); } catch {}' }, /mayEdit\(\) \(server\.js:\d+\), which can answer 403/],
  ['a helper asked of another record', { inside: 'await mayEdit(req.body.other, req.user);' }, /mayEdit\(\) \(server\.js:\d+\), which can answer 403/],
]) { const got = berth(parts); stays(name, got); names(name, got, re); }
for (const [name, parts, re] of [
  ['a helper that is asked after the change', { later: 'await mayEdit(req.params.id, req.user);' }, /mayEdit/],
  ['a role mounted after the route', { after: "app.use(hasRole('admin'));" }, /hasRole/],
  ['a role mounted on another path', { front: "app.use('/quays', signedIn, hasRole('admin'));" }, /hasRole/],
]) { const got = berth(parts); stays(name, got); names(name, got, re, false); }

// Hono and Fastify, followed.
const hono = ({ front = '', on = '', after = '', inside = '' }) => ({
  'migrations/001.sql': 'create table users (id uuid primary key, email text, role text);\ncreate table berths (id uuid primary key, user_id uuid not null references users (id), name text);\n',
  'index.js': `import { Hono } from 'hono';
import { verify } from 'hono/jwt';
import { db } from './db.js';
const app = new Hono();
const signedIn = async (c, next) => { try { c.set('user', await verify(c.req.header('authorization') ?? '', process.env.JWT_SECRET, 'HS256')); } catch { return c.json({}, 401); } await next(); };
const hasRole = (role) => async (c, next) => { if (c.get('user')?.role !== role) return c.json({}, 403); await next(); };
const notOnPut = async (c, next) => { if (c.req.method === 'PUT') return next(); if (!c.req.header('x-key') || c.req.header('x-key') !== process.env.KEY) return c.json({}, 401); await next(); };
${front}
app.put('/berths/:id', ${on}async (c) => { ${inside} const { name } = await c.req.json(); const { rows } = await db.query('update berths set name = $1 where id = $2 returning *', [name, c.req.param('id')]); return c.json(rows[0]); });
${after}
export default app;
`,
});
const followed = (parts, check = 'unauthenticated-write') => reported({ hono: '4.9.0' }, hono(parts), check, '/berths/:id');
const open = followed({});
is('a change with nothing in front of it is reported, and the report says so', open.length === 1 && /nothing in the code that was read stands before it and asks who is calling/.test(open[0].message), open[0]?.message);
for (const [name, parts] of [['a sign-in mounted after the route', { after: 'app.use(signedIn);' }], ['a sign-in on another path', { front: "app.use('/quays/*', signedIn);" }]]) { const got = followed(parts); stays(name, got, open); names(name, got, /Before it stand/, false); }
const skipped = followed({ front: 'app.use(notOnPut);' });
stays('a check that lets this method by', skipped, open);
is('a check that lets this method by: nothing says that none stands there', skipped.length === 1 && !/nothing in the code that was read stands before it/.test(skipped[0].message), skipped[0]?.message);
const own = followed({ on: 'signedIn, ' }, 'object-ownership');
const role = followed({ on: "signedIn, hasRole('member'), " }, 'object-ownership');
is('a record of anybody is reported behind a sign-in', own.length === 1);
stays('a role that many have, followed', role, own);
names('a role that many have, followed', role, /index\.js:6\b[^.]*answers? 403/);

// A limit that is there, and one that is not.
const LOGIN = (front, inside = '') => ({
  'index.js': `import { Hono } from 'hono';
import { compare } from 'bcryptjs';
import { db } from './db.js';
const app = new Hono();
const tries = new Map();
const tooMany = (c) => (tries.get(c.req.header('cf-connecting-ip')) ?? 0) > 5;
${front}
app.post('/login', async (c) => { const { email, password } = await c.req.json(); ${inside} const { rows } = await db.query('select * from users where email = $1', [email]); if (!(await compare(password, rows[0].hash))) return c.json({}, 401); return c.json({ ok: true }); });
export default app;
`,
});
const login = (front, inside) => reported({ hono: '4.9.0' }, LOGIN(front, inside), 'auth-rate-limit', '/login');
const none = login('');
is('a sign-in with no limit says that none was found', none.length === 1 && /no rate limit was found/.test(none[0].message), none[0]?.message);
const unset = login('', 'if (tooMany(c)) return c.json({}, 429);');
is('a count that nothing adds to keeps the report, which no longer says that there is no limit', unset.length === 1 && !/no rate limit was found|holds no limit/.test(unset[0].message) && /429/.test(unset[0].message), unset[0]?.message);
const elsewhere = login("app.use('/quays/*', async (c, next) => { if (tooMany(c)) return c.json({}, 429); await next(); });");
is('a limit on another path is no limit here', elsewhere.length === 1 && /no rate limit was found/.test(elsewhere[0].message) && !/429:/.test(elsewhere[0].message), elsewhere[0]?.message);

if (failed) { console.error(`before-test: ${failed} failed`); process.exit(1); }
console.log('before-test: all passed');
