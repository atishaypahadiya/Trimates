// A guard on the way to a route is named in a report, and a report never goes
// away or gets milder for it: each kind of guard has twins in which it stands
// there and does not hold.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from '../bin/kerckhoffs.js';
import { errorFrom, errorTaken } from '../lib/error-from.js';
import { sayWhichErrors } from '../lib/gets-here.js';
import { read } from '../lib/lets-through.js';
import { OwnThrows, settledError } from '../lib/own-throws.js';
import { aside } from '../lib/said.js';
import { addedUnseen, fieldUnseen, HARMS, sendsLeak, statusUnseen } from '../lib/sentences.js';
import { tellThere } from '../lib/stands-there.js';

let failed = 0;
const is = (name, ok, saw = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `: ${saw}`}`); if (!ok) failed++; };
function reported(deps, files, check, route) {
  const dir = mkdtempSync(join(tmpdir(), 'before-'));
  try {
    const all = { 'package.json': JSON.stringify({ name: 'mooring', type: 'module', dependencies: { pg: '8.11.0', jsonwebtoken: '9.0.2', bcryptjs: '2.4.3', ...deps } }), 'db.js': "import pg from 'pg';\nexport const db = new pg.Pool();\n", ...files };
    for (const [name, text] of Object.entries(all)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
    const { findings, reason = '' } = scan(dir);
    if (/an error stopped/.test(reason)) is('every file is read', false, reason);
    if (!route) return findings.filter((f) => f.check === check);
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
const made = followed({ front: "app.use('*', signedIn);\napp.use('*', hasRole('member'));" }, 'object-ownership');
stays('a role put on by a call, for every path', made, own);
const either = login("const slow = () => (process.env.STRICT ? async (c, next) => { if (tooMany(c)) return c.json({}, 429); await next(); } : async (c, next) => { if (tries.size > 9) return c.json({}, 429); await next(); });\napp.use('*', slow());");
is('a limit made by a call is told by the name of the call', either.length === 1 && /slow\(\) \(index\.js:\d+\), which can answer 429/.test(either[0].message), either[0]?.message);
const sent = reported({ express: '4.21.0' }, { 'server.js': express({ front: "const ensureSession = (req, res, next) => (req.headers['x-known'] ? next() : res.redirect('/auth'));\nconst checkOwner = (req, res, next) => next();", on: 'signedIn, ensureSession, checkOwner, ' })['server.js'], 'guards.js': ROLES }, 'object-ownership', '/berths/:id');
is('a guard that sends people to the sign-in page is told as that', sent.length === 1 && /ensureSession\(\) \(server\.js:\d+\), which can send a caller on to another page/.test(sent[0].message), sent[0]?.message);
is('a guard that was not seen to refuse gets its name and line and no more', sent.length === 1 && /checkOwner\(\) \(server\.js:\d+\)(?:;|:| )(?!which)/.test(sent[0].message) && !/was not followed;|which was not followed: see/.test(sent[0].message), sent[0]?.message);
const excused = reported({ express: '4.21.0', 'express-jwt': '8.4.1' }, { ...express({ front: 'app.use(tokens());', on: '' }), 'tokens.js': "import { expressjwt } from 'express-jwt';\nexport function tokens() {\n  return expressjwt({ secret: process.env.JWT_SECRET, algorithms: ['HS256'] }).unless({ path: [{ url: /berths/, methods: ['PUT'] }] });\n}\n", 'server.js': express({ front: 'app.use(tokens());', on: '' })['server.js'].replace("import { db }", "import { tokens } from './tokens.js';\nimport { db }") }, 'unauthenticated-write', '/berths/:id');
is('a sign-in that leaves paths out keeps the report, and is told as that', excused.length === 1 && /tokens\(\) \(server\.js:\d+\), which can answer 401\. It leaves out PUT \/berths\/ \(tokens\.js:3\), and asks every other request for a sign-in: see whether this route is among them/.test(excused[0].message), excused[0]?.message);
const held = (list, more = '') => reported({ express: '4.21.0', 'express-jwt': '8.4.1' }, { ...express({ front: 'app.use(tokens());', on: '' }), 'tokens.js': `import { expressjwt } from 'express-jwt';\nimport { open } from './open.js';\nexport function tokens() {\n  return expressjwt({ secret: process.env.JWT_SECRET, algorithms: ['HS256'] }).unless({ path: ${list}${more} });\n}\n`, 'server.js': express({ front: 'app.use(tokens());', on: '' })['server.js'].replace("import { db }", "import { tokens } from './tokens.js';\nimport { db }") }, 'unauthenticated-write', '/berths/:id')[0]?.message ?? '(nothing)';
const loose = reported({ express: '4.21.0', 'express-jwt': '8.4.1' }, { ...express({ front: 'app.use(tokens());', on: '' }), 'tokens.js': "import { expressjwt } from 'express-jwt';\nexport function tokens() {\n  return expressjwt({ secret: process.env.JWT_SECRET, algorithms: ['HS256'], credentialsRequired: false }).unless({ path: ['/quays'] });\n}\n", 'server.js': express({ front: 'app.use(tokens());', on: '' })['server.js'].replace("import { db }", "import { tokens } from './tokens.js';\nimport { db }") }, 'unauthenticated-write', '/berths/:id')[0]?.message ?? '(nothing)';
is('a sign-in that lets a request without a token by is never said to ask all the others', loose !== '(nothing)' && !/asks every other request/.test(loose), loose);
const byHandOn = reported({ express: '4.21.0', 'express-unless': '2.1.3' }, { ...express({ front: 'app.use(tokens());', on: '' }), 'tokens.js': "import { unless } from 'express-unless';\nexport function tokens() {\n  const gate = (req, res, next) => (req.headers.authorization ? next() : res.status(401).end());\n  gate.unless = unless;\n  return gate.unless({ path: ['/quays'] });\n}\n", 'server.js': express({ front: 'app.use(tokens());', on: '' })['server.js'].replace("import { db }", "import { tokens } from './tokens.js';\nimport { db }") }, 'unauthenticated-write', '/berths/:id')[0]?.message ?? '(nothing)';
is('a guard of the project that hands on by itself is never said to ask all the others', byHandOn !== '(nothing)' && !/asks every other request/.test(byHandOn), byHandOn);
for (const [what, text] of [['is kept elsewhere', held('open')], ['takes in a name from elsewhere', held("['/quays', open]")], ['spreads another', held("['/quays', ...open]")], ['stands beside a rule of its own', held("['/quays']", ', custom: (req) => !!req.query.free')]]) is(`a list of what is left out that ${what} is not told as whole`, /leaves some requests out/.test(text) && !/asks every other request/.test(text), text);

const none = login('');
is('a sign-in with no limit says that none was found', none.length === 1 && /no rate limit was found/.test(none[0].message), none[0]?.message);
const unset = login('', 'if (tooMany(c)) return c.json({}, 429);');
is('a count that nothing adds to keeps the report, which no longer says that there is no limit', unset.length === 1 && !/no rate limit was found|holds no limit/.test(unset[0].message) && /429/.test(unset[0].message), unset[0]?.message);
const KEEPER = "class Keeper { constructor(o) { this.o = o; this.failures = []; this.until = 0; } locked() { return Math.max(0, Math.ceil((this.until - Date.now()) / 1000)); } fail() { const t = Date.now(); this.failures = [...this.failures.filter((f) => t - f < this.o.windowMs), t]; if (this.failures.length >= this.o.maxFailures) { this.until = t + this.o.lockMs; this.failures = []; } } }\nconst gate = new Keeper({ maxFailures: 5, windowMs: 10 * 60_000, lockMs: 60_000 });";
const limitedBy = (inside) => login(KEEPER, inside)[0];
const numbers = limitedBy('const locked = gate.locked(email); if (locked > 0) return c.json({}, 429); if (c.req.query("again")) gate.fail(email);');
is('the numbers of a limit are read out, with what it is asked with, and the question is whether they are meant', /and a limit stands before it\..* It answers 429 where `locked > 0` \(index\.js:\d+\)\. It goes by maxFailures 5, windowMs 10 minutes, lockMs 1 minute \(line \d+\), and is asked with `email`\./.test(numbers?.message) && /whether these numbers are meant is not said in the code/.test(numbers.message) && !/Limit attempts per|see how many/.test(numbers.message) && /^Where its numbers are meant, change nothing/.test(numbers.kerckhoffs.fix.note), numbers?.message);
const everybody = limitedBy('const locked = gate.locked(); if (locked > 0) return c.json({}, 429); if (c.req.query("again")) gate.fail();');
is('a limit that is asked with nothing says that it tells no callers apart', /asked with nothing that tells callers apart/.test(everybody?.message), everybody?.message);
const sender = limitedBy('const ip = c.req.header("x-forwarded-for"); const locked = gate.locked(ip); if (locked > 0) return c.json({}, 429); if (c.req.query("again")) gate.fail(ip);');
is('a limit counted by a header that the caller writes shows that header', /asked with `ip`, which is `c\.req\.header\("x-forwarded-for"\)` \(line \d+\).*A client can write x-forwarded-for itself/.test(sender?.message) && !/whether these numbers are meant/.test(sender.message), sender?.message);
const idle = limitedBy('const locked = gate.locked(email); if (locked > 0) return c.json({}, 429);');
is('a limit that nothing adds to is never told as one whose numbers are only to be meant', idle && !/whether these numbers are meant/.test(idle.message), idle?.message);
const falls = limitedBy('const locked = gate.locked(email); if (locked > 0) { c.json({}, 429); } if (c.req.query("again")) gate.fail(email);');
is('a limit that answers and goes on is never told as one whose numbers are only to be meant', falls && !/whether these numbers are meant/.test(falls.message), falls?.message);
const header = (cookie) => reported({ hono: '4.9.0' }, { 'index.js': `import { Hono } from 'hono';\nconst app = new Hono();\napp.get('/in', (c) => { c.header('Set-Cookie', \`${cookie}\`, { append: true }); return c.text('ok'); });\nexport default app;\n` }, 'cookie-flags')[0];
const passing = header('oauth_state=${crypto.randomUUID()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600');
is('a header that is written by hand is mended in the header, and a sign-in that is under way starts again', /without Secure/.test(passing?.message) && /^(?:Change nothing .*? does not: )?Add Secure to the header/.test(passing.kerckhoffs.fix.note) && /under way/.test(passing.kerckhoffs.fix.note) && !/Signed-in users/.test(passing.kerckhoffs.fix.note), passing?.kerckhoffs.fix.note);
const lasting = header('session_state=${crypto.randomUUID()}; Path=/; HttpOnly; SameSite=Lax');
is('the cookie of a session that is only named like a state signs its users in again', /Signed-in users sign in again once/.test(lasting?.kerckhoffs.fix.note), lasting?.kerckhoffs.fix.note);
const inValue = header('oauth_state=Secure; Path=/; HttpOnly; SameSite=Lax');
is('Secure in the value of a cookie is not the attribute', /without Secure/.test(inValue?.message), inValue?.message);
const elsewhere = login("app.use('/quays/*', async (c, next) => { if (tooMany(c)) return c.json({}, 429); await next(); });");
is('a limit on another path is no limit here', elsewhere.length === 1 && /no rate limit was found/.test(elsewhere[0].message) && !/429:/.test(elsewhere[0].message), elsewhere[0]?.message);

// A password that is compared inside the branch that signs in, and one that is read and never looked at.
const shop = (test) => reported({ express: '4.21.0' }, { 'migrations/001.sql': 'create table users (id uuid primary key, email text, hash text);\n', 'server.js': `import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User } from './user.js';
const app = express();
app.use(express.json());
app.post('/login', async (req, res) => {
  const user = await User.findOne({ email: req.body.email });
  if (${test}) { const token = jwt.sign({ id: user.id }, process.env.JWT_SECRET); return res.json({ token }); }
  res.status(400).end();
});
app.listen(3000);
`, 'user.js': "import mongoose from 'mongoose';\nexport const User = mongoose.model('User', new mongoose.Schema({ email: String, hash: String }));\n" }, 'sign-in-unproven', '/login');
const unasked = shop('user');
is('a sign-in that asks for nothing says so', unasked.length === 1 && /asks for no password/.test(unasked[0].message), unasked[0]?.message);
const unused = shop('user && bcrypt.compareSync(req.body.password, req.body.hash)');
is('a password compared with what the caller sends is still reported, and the call is named', unused.length === 1 && /compareSync\(\) is given it at line 9/.test(unused[0].message) && !/asks for no password/.test(unused[0].message), unused[0]?.message);
const dialed = reported({ hono: '4.9.0' }, { 'index.js': `import { Hono } from 'hono';
import https from 'node:https';
import dns from 'node:dns';
const app = new Hono();
function look(host, options, done) { dns.lookup(host, options, done); }
app.get('/icon', async (c) => { const body = await new Promise((ok) => https.request(new URL(c.req.query('url')), { lookup: look }, ok).end()); return c.body(body); });
export default app;
` }, 'ssrf', '/icon');
is('a look-up of its own that refuses nothing is still reported, with its line', dialed.length === 1 && /\(lookup, index\.js:5\)/.test(dialed[0].message), dialed[0]?.message);

// Where a check refuses and where it lets a request on are the lines that settle whether it holds.
const wharf = (guard) => ({ 'guard.ts': `import { createMiddleware } from 'hono/factory';\nimport { same } from './gone';\nexport const keeper = createMiddleware(async (c, next) => {\n${guard}\n});\n`, 'a.ts': "import { Hono } from 'hono';\nimport { keeper } from './guard';\nimport { db } from './db.js';\nconst app = new Hono();\napp.use('/quays/*', keeper);\napp.delete('/quays/:id', async (c) => { await db.query('delete from quays where id = $1', [c.req.param('id')]); return c.json({}); });\nexport default app;\n" });
const turns = (guard) => reported({ hono: '4.6.0' }, wharf(guard), 'unauthenticated-write', '/quays/:id')[0]?.message ?? '(nothing)';
const LOCAL = "  if (!c.env.KEY) {\n    if (new URL(c.req.url).hostname === 'localhost') return await next();\n    return c.json({}, 503);\n  }\n";
const whole = turns(`${LOCAL}  const given = c.req.header('X-Key');\n  if (!given || !(await same(given, c.env.KEY))) {\n    return c.json({}, 401);\n  }\n  await next();`);
is('a check is told with what it turns on and every line that lets a request on', /At guard\.ts:10 a request is refused where `!given \|\| !\(await same\(given, c\.env\.KEY\)\)`, and what goes on at line 12 comes after that\. It also lets a request on at line 5, where `!c\.env\.KEY` and `new URL\(c\.req\.url\)\.hostname === 'localhost'`, without that question: see that no stranger gets there\./.test(whole) && !/was not settled/.test(whole), whole);
const advised = reported({ hono: '4.6.0' }, wharf(`${LOCAL}  if (!(await same(c.req.header('X-Key'), c.env.KEY))) return c.json({}, 401);\n  await next();`), 'unauthenticated-write', '/quays/:id')[0]?.kerckhoffs.fix.note ?? '(nothing)';
is('where a check stands, the advice is to look at it and not to add one', /^Look at guard\.ts:8 and at line 5 and line 9\./.test(advised) && !/put the auth middleware/.test(advised), advised);
const holed = turns("  if (c.req.header('X-Preview')) return await next();\n  if (!(await same(c.req.header('X-Key'), c.env.KEY))) return c.json({}, 401);\n  await next();");
is('a check with a way round it is reported still, and the line of that way is named', /changes data/.test(holed) && /comes after that\. It also lets a request on at line 4, where `c\.req\.header\('X-Preview'\)`, without that question/.test(holed), holed);
const only = turns("  const userId = given(c.env.PROPS);\n  if (!userId) return c.json({}, 401);\n  await next();");
is('where the only way on comes after the refusal, what is left is where its name is filled', /where `!userId`, and the only way on \(line 6\) comes after that\. `userId` is `given\(c\.env\.PROPS\)` \(line 4\): see that a stranger cannot fill it\./.test(only) && /whether a stranger can fill `userId` was not judged/.test(only) && !/was not settled/.test(only), only);
for (const [what, guard] of [
  ['answers and does not leave', "  const userId = given(c.env.PROPS);\n  if (!userId) { c.json({}, 401); }\n  await next();"],
  ['asks a promise that nobody waits for', "  const userId = given(c.env.PROPS);\n  const check = async (id) => id === c.env.KEY;\n  if (!check(userId)) return c.json({}, 401);\n  await next();"],
  ['stands in a block of its own', "  const userId = given(c.env.PROPS);\n  if (c.env.STRICT) {\n    if (!userId) return c.json({}, 401);\n  }\n  await next();"],
  ['comes after the way on', "  const userId = given(c.env.PROPS);\n  await next();\n  if (!userId) return c.json({}, 401);"],
]) { const told = turns(guard); is(`a refusal that ${what} is never said to hold the way on`, /changes data|writes/.test(told) && !/comes? after that/.test(told), told); }
const keyed = turns("  if (c.env.STRICT && !(await same(c.req.header('X-Key'), 'mooring-7741-lantern'))) return c.json({}, 401);\n  await next();");
is('a key written in the condition is never quoted', !/7741/.test(keyed) && /lets a request on at line 5/.test(keyed), keyed);

const asksFirst = shop('user && bcrypt.compareSync(req.body.password, user.hash)');
is('a session made only inside the right password is said to be that, with its line, and asks for nothing', asksFirst.length === 1 && /hands back a session for it only where `bcrypt\.compareSync\(req\.body\.password, user\.hash\)` holds \(line 9\)\./.test(asksFirst[0].message) && !/anyone who knows|not settled/i.test(asksFirst[0].message) && asksFirst[0].severity === 'info', asksFirst[0]?.message);
// An owner set beside whoever is calling, in one condition with more.
const dock = (guard, after = '') => reported({ express: '4.21.0' }, { 'migrations/001.sql': 'create table berths (id uuid primary key, user_id uuid, name text);\n', 'server.js': express({ front: '', on: 'signedIn, ' })['server.js'].replace(/async \(req, res\) => \{/, (m) => `${m}\n  const at = await db.query('select user_id from docks where id = $1', [req.params.id]);\n${guard}\n`), 'guards.js': ROLES }, 'object-ownership', '/berths/:id')[0]?.message ?? '(nothing)';
const besides = dock("  if (req.user && !isHarbour(req.user) && at[0].user_id != req.user.id) { res.status(403).json({}); return; }");
is('an owner set beside the caller is told with its line, and the question is whose it is', /is turned away where `at\[0\]\.user_id` is not `req\.user\.id`, with more asked in the same condition\. See that this is the owner of what is reached/.test(besides) && !/was recognised|never compares/.test(besides), besides);
const tooLate = reported({ express: '4.21.0' }, { 'migrations/001.sql': 'create table berths (id uuid primary key, user_id uuid, name text);\n', 'server.js': express({ front: '', on: 'signedIn, ', later: 'if (!isHarbour(req.user) && rows[0].user_id != req.user.id) { res.status(403).json({}); return; }' })['server.js'], 'guards.js': ROLES }, 'object-ownership', '/berths/:id')[0]?.message ?? '(nothing)';
is('a change that runs before the owner is compared is told with it', /query\(\) at line 9 runs before that: see that it changes nothing/.test(tooLate) || /never compares/.test(tooLate), tooLate);
for (const [what, guard] of [['only written down', "  if (!isHarbour(req.user) && at[0].user_id != req.user.id) console.log('other');"], ['set beside an id that was sent', "  if (!isHarbour(req.user) && at[0].user_id != req.body.id) { res.status(403).json({}); return; }"], ['the caller again', "  if (!isHarbour(req.user) && req.user.id != req.user.id) { res.status(403).json({}); return; }"]]) { const told = dock(guard); is(`an owner that is ${what} is not told as a comparison with the caller`, told !== '(nothing)' && !/is turned away where/.test(told), told); }

// One router, two apps, and a check in front of one of them alone.
const twin = (second) => ({ 'quays.ts': "import { Hono } from 'hono';\nimport { db } from './db.js';\nexport const quays = new Hono();\nquays.delete('/quays/:id', async (c) => { await db.query('delete from quays where id = $1', [c.req.param('id')]); return c.json({}); });\n", 'main.ts': "import { Hono } from 'hono';\nimport { quays } from './quays';\nimport { same } from './gone';\nexport const main = new Hono();\nmain.use('*', async (c, next) => {\n  if (!(await same(c.req.header('X-Key')))) return c.json({}, 401);\n  await next();\n});\nmain.route('/', quays);\nexport default main;\n", 'side.ts': `import { Hono } from 'hono';\nimport { same } from './gone';\nimport { quays } from './quays';\nconst side = new Hono();\n${second}side.route('/', quays);\nexport const ask = (req) => side.fetch(req);\n` });
const both = (second) => reported({ hono: '4.6.0' }, twin(second), 'unauthenticated-write', '/quays/:id')[0];
const lone = both('');
is('of two apps with the same route, the one with no check is named', /in the one at main\.ts:4 main\.ts:6 answers 401, and in the one at side\.ts:4 nothing was seen to refuse/.test(lone?.message) && /the app at side\.ts:4/.test(lone?.kerckhoffs.fix.note), `${lone?.message} ${lone?.kerckhoffs.fix.note}`);
const kept = both("side.use('*', async (c, next) => { if (!(await same(c.req.header('X-Key')))) return c.json({}, 401); await next(); });\n");
is('where both have a check, nothing is said of two apps', !/more than one app/.test(kept?.message ?? ''), kept?.message);

// Nothing to do, only where the code shows it for every error that can get to the answer.
const leftRight = (over = {}) => ({ 'src/either.ts': "export class Left<L, R> { readonly value: L; constructor(value: L) { this.value = value; } isLeft(): this is Left<L, R> { return true; } isRight(): this is Right<L, R> { return false; } }\nexport class Right<L, R> { readonly value: R; constructor(value: R) { this.value = value; } isLeft(): this is Left<L, R> { return false; } isRight(): this is Right<L, R> { return true; } }\nexport const left = <L, R>(l: L) => new Left<L, R>(l);\nexport const right = <L, R>(r: R) => new Right<L, R>(r);\n", 'src/list.ts': "import pg from 'pg';\nimport { left, right } from './either.js';\nconst pool = new pg.Pool();\nexport class ListBoats {\n  async execute(id: string) {\n    try {\n      const got = await pool.query('select name from boats where owner = $1', [id]);\n      return right(got.rows);\n    } catch (error) {\n      if (error instanceof Error) {\n        return left(error);\n      }\n      throw error;\n    }\n  }\n}\n", 'src/app.ts': "import Fastify from 'fastify';\nimport { ListBoats } from './list.js';\nconst app = Fastify();\napp.get('/boats/:id', async (request, reply) => {\n  const list = new ListBoats();\n  const result = await list.execute(request.params.id);\n  if (result.isLeft()) {\n    return reply.status(400).send({ error: 'No boats' });\n  }\n  return reply.status(200).send(result.value);\n});\napp.listen({ port: 3000 });\n", ...over });
const settledIs = (label, files, yes) => { const text = reported({ fastify: '5.2.0', pg: '8.0.0' }, files, 'error-detail').find((f) => f.where.locations[0].line === 10)?.message ?? 'nothing'; is(`settled: ${label}`, yes ? /^Nothing to do here: src\/app\.ts:7 leaves first where result\.isLeft\(\) holds, .*\(src\/either\.ts:1\)\. Why it was looked at: src\/app\.ts:10 /.test(text) : /^Check by hand: /.test(text), text); };
const turned = (file, from, to) => { const all = leftRight(); if (!all[file].includes(from)) throw new Error(from); return leftRight({ [file]: all[file].replace(from, to) }); };
settledIs('an answer after every caught error was turned back', leftRight(), true);
settledIs('not where the other kind is turned back', turned('src/app.ts', 'result.isLeft()', 'result.isRight()'), false);
settledIs('not where the refusal does not leave', turned('src/app.ts', "return reply.status(400).send({ error: 'No boats' });", "request.log.warn('No boats');"), false);
settledIs('not where a class says otherwise', turned('src/either.ts', 'return true;', 'return !this.value;'), false);
settledIs('not where the error goes out as the good kind', turned('src/list.ts', 'return left(error);', 'return right(error);'), false);
settledIs('not where it goes out in both', turned('src/list.ts', 'return left(error);', 'if (id) return left(error); return right({ rows: [], error });'), false);
settledIs('not where the name is given another value after', turned('src/app.ts', '  return reply.status(200)', '  result = await list.execute(request.query.id);  return reply.status(200)'), false);

// A container hands out the project's own objects, and a list is cut from what a call gave.
const boxed = (first) => { const at = reported({ fastify: '5.2.0', awilix: '12.0.0', axios: '1.7.0' }, { 'src/box.ts': "import { createContainer, asClass } from 'awilix';\nimport { Boats } from './boats.js';\nexport const container = createContainer();\ncontainer.register({ boats: asClass(Boats) });\n", 'src/boats.ts': "import fs from 'node:fs/promises';\nexport class Boats {\n  async moor(boat: { name: string }) { await fs.writeFile('/srv/boats.json', JSON.stringify(boat)); }\n  async all() { return JSON.parse(await fs.readFile('/srv/boats.json', 'utf8')); }\n}\n", 'src/app.ts': "import Fastify from 'fastify';\nimport axios from 'axios';\nimport { container } from './box.js';\nimport { Boats } from './boats.js';\nconst app = Fastify();\napp.post('/boats', async (request, reply) => {\n  const boats = container.resolve<Boats>('boats');\n  await boats.moor({ name: request.body.name });\n  return reply.send({ ok: true });\n});\napp.get('/boats', async (request, reply) => {\n  const boats = container.resolve<Boats>('boats');\n  const list = await boats.all();\n  return reply.send({ list: list.slice(request.query.skip, 10) });\n});\napp.post('/cradle', async (request, reply) => {\n  await container.cradle.boats.moor({ name: request.body.name });\n  return reply.send({ ok: true });\n});\napp.post('/named', async (request, reply) => {\n  const boats = container.resolve('boats');\n  await boats.launch({ name: request.body.name });\n  return reply.send({ ok: true });\n});\napp.get('/far', async (request, reply) => {\n  const far = await axios.post('https://far.example/boats', { a: 1 });\n  return reply.send(far.data.slice(request.query.skip, 10));\n});\napp.listen({ port: 3000 });\n" }, 'routes-not-judged')[0]; return { text: at?.message ?? '', whys: (at?.kerckhoffs.notJudged.routes ?? []).map((r) => r.why) }; };
const box = boxed();
is('no function of the project is laid to the container that hands it out', !box.whys.some((w) => / of awilix /.test(w)) && box.whys.some((w) => /^what moor\(\) does with what it is sent .* was not followed: awilix hands out/.test(w)), box.whys.join(' | '));
is('the one function of that name is told with its place', /one function of this project has that name, at src\/boats\.ts:3/.test(box.text), box.text);
is('slice() is laid to what gave the list', box.whys.some((w) => /^what post\(\) of axios gives back was not followed, and slice\(\)/.test(w)) && box.whys.some((w) => /^what all\(\) gives back was not followed \(awilix/.test(w)) && !box.whys.some((w) => /what slice\(\) of/.test(w)), box.whys.join(' | '));

// bits.push(asked): what stands beside it in the list is as before, and boxes[0].text = asked changes what is held.
const slots = (reported({ react: '19.0.0' }, { 'src/names.ts': "export const NAMES: Record<string, string> = { sloop: 'Sloop', ketch: 'Ketch' };\nexport const BOXES: Record<string, { text: string }> = { sloop: { text: 'Sloop' } };\nexport const nameOf = (slug: string) => NAMES[slug] ?? 'Boat';\n", 'src/Form.tsx': "import { useSearchParams } from 'react-router-dom';\nimport { NAMES, BOXES } from './names';\nfunction label(slug: string) { return NAMES[slug] ?? 'Boat'; }\nexport function Form() {\n  const asked = useSearchParams();\n  const bits: string[] = [];\n  bits.push(label('sloop'));\n  bits.push(asked.get('city'));\n  const boxes = [];\n  boxes.push(BOXES.sloop);\n  boxes[0].text = asked.get('text');\n  return <p>{bits.join(' ')}</p>;\n}\n", 'src/Data.tsx': "import { NAMES, BOXES } from './names';\nexport function Data({ slug, post }: { slug: string; post: { title: string } }) {\n  return <script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: JSON.stringify({ name: NAMES[slug], title: post.title }) }} />;\n}\nexport function Box({ slug }: { slug: string }) {\n  return <script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: JSON.stringify(BOXES[slug].text) }} />;\n}\n", 'src/page.astro': '---\nimport { Data } from "./Data";\n---\n<Data slug="sloop" />\n' }, 'html-sink'));
const slot = (line) => slots.find((f) => f.where.locations[0].line === line)?.message ?? '';
is('what is put beside a value in a list is no source of it', !!slot(3) && !/Form\.tsx/.test(slot(3)), slot(3));
is('what is put in the value itself is', /src\/Form\.tsx:5/.test(slot(6)), slot(6));
is('a page that names it is told, where nothing that was read calls it', /who calls Data was not followed, and its name stands at src\/page\.astro:4/.test(slot(3)), slot(3));

// What the function that may throw catches itself is told, and what still gets out of it beside.
const filled = (body) => ({ 'package.json': '{"name":"a","type":"module","dependencies":{"hono":"4.6.0"}}', 'src/a.ts': "import { Hono } from 'hono';\nimport { store } from './store';\nconst app = new Hono();\napp.post('/reeds', async (c) => {\n  try {\n    return c.json(await store.fill(await c.req.json()));\n  } catch (error) {\n    return c.json({ error: error.message }, 500);\n  }\n});\nexport default app;\n", 'src/store.ts': `import { db } from './db';\nexport const filled = {\n  async fill(list) {\n${body}\n  },\n};\n` });
const fails = (label, files, re, not = null) => { const text = reported({ hono: '4.6.0' }, files, 'error-detail')[0]?.message ?? 'nothing'; is(`error-detail: says ${label}`, re.test(text) && !not?.test(text), text); };
fails('what the function catches itself, and what still throws out of it', filled('    try {\n      await db.insert(list);\n    } catch (e) { console.error(e); }\n    return await db.all();'), /fill\(\) is at src\/store\.ts:3, and catches what goes wrong in lines 4 to 6 itself; outside of that it waits for all\(\) at line 7\)/);
fails('that a catch throws on', filled('    try { await db.insert(list); } catch (e) { await db.note(e); throw e; }'), /itself; outside of that it waits for note\(\) at line 4, throws at line 4\)/);
fails('a promise that is handed back out of the try, which its catch never sees', filled('    try { return db.insert(list); } catch (e) { console.error(e); }'), /outside of that it hands back insert\(\) without waiting for it at line 4/, /no wait and no throw/);
fails('a promise handed back by a condition', filled('    try { return list ? db.insert(list) : null; } catch (e) { console.error(e); }'), /hands back insert\(\) without waiting/, /no wait and no throw/);
fails('a call outside of the try that nobody waits for', filled('    const rows = parse(list);\n    try { await db.insert(rows); } catch (e) { console.error(e); }'), /outside of that it calls parse\(\) at line 4/, /no wait and no throw/);
fails('a loop that waits outside of the try', filled('    for await (const x of list) {\n      try { await db.insert(x); } catch (e) { console.error(e); }\n    }'), /waits for something at line 4/, /no wait and no throw/);
fails('only the place of a function that catches nothing', filled('    return db.insert(list);'), /\(fill\(\) is at src\/store\.ts:3\)/, /itself/);

// What an error in an answer can say is settled only where everything on the way was followed to its end.
const SETTLED = /Nothing is to be changed for it\./;
const inAnswer = (deps, files) => reported(deps, files, 'error-detail');
// gets here: which errors a line can send, where the code around it says so
const hearing = (body, { top = '', more = {} } = {}) => inAnswer({ fastify: '5.0.0', 'berth-scan': '1.0.0' }, {
  'src/app.ts': `import Fastify from 'fastify';\nimport { scan } from 'berth-scan';\n${top}const app = Fastify();\napp.post('/berths', async (request) => scan(request.body));\napp.setErrorHandler((error, request, reply) => {\n${body}\n});\napp.listen({ port: 3000 });\n`, ...more });
const textOf = (got) => `${got.map((f) => `${f.severity} ${f.message} FIX ${f.kerckhoffs.fix?.note}`).join(' | ') || 'gone'}`;
const UNDER = /only an error with a status under 500 gets to this line \(src\/app\.ts:\d+\).*FIX Keep the status as it is/;
const LAST = "  return reply.code(500).send({ error: 'down' });";
const under = (name, body, yes = true, ONE = UNDER) => { const t = textOf(hearing(body)); is(`${name}: ${yes ? 'the report says which errors get there' : 'the old words stay'}`, ONE.test(t) === yes && /sends? /.test(t), t); };
under('a status asked to be under 500', `  if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) return reply.code(error.statusCode).send({ error: error.message });\n${LAST}`);
under('a status taken out of the error first', `  const { statusCode } = error as { statusCode?: number };\n  if (statusCode && statusCode < 500) return reply.code(statusCode).send({ error: (error as Error).message });\n${LAST}`);
under('an error under another name', `  const known = error as { statusCode?: number; message: string };\n  if (known.statusCode && 499 >= known.statusCode) return reply.code(known.statusCode).send({ error: known.message });\n${LAST}`);
under('the others turned away before, with 500 for none', `  const code = error.statusCode || 500;\n  if (code >= 500) { return reply.code(500).send({ error: 'down' }); }\n  return reply.code(code).send({ error: error.message });`);
under('one text or the other', `  const code = error.statusCode ?? 500;\n  return reply.code(code).send({ error: code >= 500 ? 'down' : error.message });`, true, /what an error says is sent only where its status is under 500 \(src\/app\.ts:7\), and whether berth-scan/);
const PICKED = (ask) => `  const code = ${ask} ? error.statusCode : 500;\n  return reply.code(code).send({ error: code >= 500 ? 'down' : error.message });`;
under('a status that is picked with a question', PICKED('error.statusCode && error.statusCode >= 400'), true, /its status is under 500 \(src\/app\.ts:7\)/);
under('a status that is picked by something else', PICKED("request.url === '/berths'"), false);
under('the others turned away, and no status let through', `  if (error.statusCode >= 500) return reply.code(500).send({ error: 'down' });\n  return reply.code(400).send({ error: error.message });`, false);
under('a status under 500 for an error that has none', `  const code = error.statusCode ?? 400;\n  if (code < 500) return reply.code(code).send({ error: error.message });\n${LAST}`, false);
under('a status of something else', `  const last = request.body as { statusCode: number };\n  if (last.statusCode < 500) return reply.code(400).send({ error: error.message });\n${LAST}`, false);
under('another way in beside the status', `  if (error.statusCode < 500 || request.url === '/berths') return reply.code(400).send({ error: error.message });\n${LAST}`, false);
under('a status that is given another value', `  let code = error.statusCode ?? 500;\n  if (request.url === '/berths') code = 400;\n  if (code < 500) return reply.code(code).send({ error: error.message });\n${LAST}`, false);
const OWN = { 'src/full.ts': 'export class BerthFull extends Error {\n  constructor(message: string, readonly marks: string) { super(message); }\n}\n' };
const ONLY = /only a BerthFull \(src\/full\.ts:1\) gets to this line \(src\/shape\.ts:\d+\), and what error\.marks of it says was not seen.*FIX Look at what a BerthFull is given as marks/;
const onlyOf = (name, body, yes = true, ONE = ONLY) => {
  // A wrapper that no route is seen to use is read by its words, and its report is handed over as it stands there.
  const dir = mkdtempSync(join(tmpdir(), 'before-'));
  let t;
  try {
    const files = { ...OWN, 'src/shape.ts': `import { z } from 'zod';\nimport { BerthFull } from './full.js';\nexport const shaped = (step: any) => async (c: any, next: any) => {\n  try { return await step(c, next); }\n  catch (error) {\n${body}\n  }\n};\n` };
    mkdirSync(join(dir, 'src'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const read = /error\.(marks|errors)/.exec(body)[0];
    const line = files['src/shape.ts'].split('\n').findIndex((l) => l.includes('c.json(')) + 1;
    const f = { severity: 'info', message: `Check by hand: src/shape.ts:${line} ${sendsLeak('sends', read)}.${aside(fieldUnseen(read))} ${HARMS.field}`, where: { locations: [{ file: 'src/shape.ts', line }] }, kerckhoffs: { fix: { note: 'As before.' } } };
    sayWhichErrors(dir, Object.keys(files), f);
    t = textOf([f]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  is(`${name}: ${yes ? 'the report names the class' : 'the old words stay'}`, ONE.test(t) === yes && /src\/shape\.ts/.test(t) && (yes || !/gets to this line/.test(t)), t);
};
onlyOf('every other class thrown on', "    if (!(error instanceof BerthFull)) throw error;\n    return c.json({ error: 'full', marks: error.marks }, 409);");
onlyOf('the answer inside the question', "    if (error instanceof BerthFull) { return c.json({ error: 'full', marks: error.marks }, 409); }\n    throw error;");
onlyOf('the value picked by its class before', "    const marks = error instanceof BerthFull ? error.marks : 'none';\n    return c.json({ marks }, 409);", true, /error\.marks is sent only where the error is a BerthFull \(src\/full\.ts:1\), asked at src\/shape\.ts:6, and what it says there was not seen/);
onlyOf('a class of a package', "    if (error instanceof z.ZodError) return c.json({ error: error.errors }, 400);\n    throw error;", true, /only a ZodError of zod gets to this line \(src\/shape\.ts:6\), and what error\.errors of it says was not seen/);
onlyOf('a class asked for beside another question', "    if (error instanceof BerthFull || c.req.path === '/berths') return c.json({ error: 'full', marks: error.marks }, 409);\n    throw error;", false);
onlyOf('another thing asked for its class', "    if (c.req instanceof BerthFull) return c.json({ error: 'full', marks: error.marks }, 409);\n    throw error;", false);
onlyOf('the others only written down', "    if (!(error instanceof BerthFull)) console.error(error);\n    return c.json({ error: 'full', marks: error.marks }, 409);", false);
const tagged = reported({ react: '19.0.0' }, { 'src/Notice.tsx': 'export function Notice({ text }: { text: string }) {\n  return <p dangerouslySetInnerHTML={{ __html: text }} />;\n}\n', 'src/page.astro': "---\nimport { Notice } from './Notice';\n---\n<Notice\n  client:load\n  text=\"\"\n/>\n" }, 'html-sink')[0]?.message ?? 'nothing';
is('a page whose tag ends its line is told as well', /who calls Notice was not followed, and its name stands at src\/page\.astro:4/.test(tagged), tagged);
// The same, in a function that is handed the error beside other things.
const saidOf = (body, says) => {
  const dir = mkdtempSync(join(tmpdir(), 'before-'));
  try {
    const text = body.join('\n'); writeFileSync(join(dir, 'told.js'), text);
    const line = body.findIndex((l) => l.includes('res.json(')) + 1;
    const f = { severity: 'info', message: `Check by hand: told.js:${line} ${sendsLeak('sends', 'err.message')}. This is not counted as a problem: ${says}`, where: { locations: [{ file: 'told.js', line }] }, kerckhoffs: { fix: { note: 'As before.' } } };
    sayWhichErrors(dir, ['told.js'], f);
    return f.message;
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
const CAN = `${statusUnseen('berth-scan')}. ${HARMS.any}`;
const SAYS = `${fieldUnseen('err.message')}. ${HARMS.field}`;
const toldOf = (name, yes, body, says = CAN) => { const t = saidOf(body, says); is(`${name}: ${yes ? 'the report says which errors get there' : 'the old words stay'}`, /gets to this line \(told\.js:\d+\)/.test(t) === yes, t); };
toldOf('the status of the answer', false, ['function tell(res, err) {', '  if (res.statusCode < 500) {', '    res.json({ error: err.message });', '  }', '}']);
toldOf('the class of the answer', false, ['function tell(res, err) {', '  if (res instanceof Response) {', '    res.json({ error: err.message });', '  }', '}'], SAYS);
toldOf('the status of the error, handed second', true, ['function tell(res, err) {', '  if (err.statusCode < 500) {', '    res.json({ error: err.message });', '  }', '}']);
toldOf('the status of the error, handed first', true, ['function tell(err, res) {', '  if (err.statusCode < 500) {', '    res.json({ error: err.message });', '  }', '}']);
toldOf('the status of another error that was caught', false, ['function tell(res, err) {', '  try { note(err); } catch (e) {', '    if (e.statusCode < 500) res.json({ error: err.message });', '  }', '}']);
toldOf('a status put on it before', false, ['function tell(err, res) {', '  Object.assign(err, { statusCode: 400 });', '  if (err.statusCode < 500) res.json({ error: err.message });', '}']);
toldOf('a status put on it under another name', false, ['function tell(err, res) {', '  const e = err;', '  e.statusCode = 400;', '  if (err.statusCode < 500) res.json({ error: err.message });', '}']);
// gets here: end
const settles = (name, got, re) => is(`${name}: the report says what it can say, and asks nothing`, got.length === 1 && re.test(got[0].message) && SETTLED.test(got[0].message) && /^Change nothing here/.test(got[0].kerckhoffs.fix.note), got[0]?.message ?? 'gone');
const asks = (name, got, re = /was not followed/) => is(`${name}: the question stays`, got.length === 1 && !SETTLED.test(got[0].message) && re.test(got[0].message), got[0]?.message ?? 'gone');
const store = ({ top = '', fields = 'slips = new Map();', first = '', made = 'new SlipStore()', call = 'slips.add(request.body)', more = {}, thrown = "throw new Error(`${field} is missing`);" } = {}) => inAnswer({ fastify: '5.0.0' }, {
  'src/app.ts': `import Fastify from 'fastify';\nimport { SlipStore } from './slips.js';\n${top}const app = Fastify();\nconst slips = ${made};\napp.post('/slips', async (request, reply) => {\n  try { return reply.status(201).send({ slip: ${call} }); }\n  catch (error) { return reply.status(400).send({ error: error instanceof Error ? error.message : 'Not a slip' }); }\n});\napp.listen({ port: 3000 });\n`,
  'src/slips.ts': `${more.imports ?? ''}const text = (value: unknown, field: string) => { if (typeof value !== 'string') ${thrown} return value.trim(); };\nexport class SlipStore {\n  ${fields}\n  add(input: any) { ${first} const slip = { name: text(input.name, 'name') }; this.slips.set(slip.name, slip); return slip; }\n}\n${more.after ?? ''}`,
  ...more.files,
});
settles('a store in memory with texts of its own', store(), /add\(\) \(src\/slips\.ts:4\) uses no database and no library, as far down as it calls, and what is thrown there is written out \(src\/slips\.ts:1\)/);
settles('a clock it is given by default', store({ fields: 'slips = new Map();\n  constructor(private now: () => Date = () => new Date()) {}', first: 'const at = this.now();' }), /uses no database/);
asks('a clock that is handed in', store({ fields: 'slips = new Map();\n  constructor(private now: () => Date = () => new Date()) {}', first: 'const at = this.now();', top: "import { tide } from './tide.js';\n", made: 'new SlipStore(tide)', more: { files: { 'src/tide.ts': "import pg from 'pg';\nexport const tide = () => pg.now();\n" } } }));
asks('a database that answers at once', store({ more: { imports: "import Database from 'better-sqlite3';\nconst db = new Database('a.db');\n" }, first: "db.prepare('insert into slips values (?)').run(input.name);" }));
asks('a field that is no Map', store({ more: { imports: "import { Cache } from 'berth-cache';\n" }, fields: 'slips = new Cache();' }));
asks('another error in its text', store({ thrown: "{ try { JSON.parse(String(value)); } catch (err) { throw new Error(`${err}`); } }" }));
asks('a store under it that does it another way', store({ more: { after: "import pg from 'pg';\nexport class Kept extends SlipStore { add(input: any) { return pg.add(input); } }\n" } }));
asks('a function that is handed to it', store({ call: 'slips.add(request.body, request.server.save)', first: 'save(input);', fields: 'slips = new Map();' }));
const named = store({ top: "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\n", call: 'await prisma.slip.add(request.body)' });
asks('a call of the same name on a database', named);
is('a call of the same name on a database: no function of the project is named for it', named.length === 1 && !/add\(\) is at/.test(named[0].message), named[0]?.message);

// Where the route can be followed, such a class is quiet already; this is the report of one that could not be.
function classed(cls, { extra = {}, sent = 'err.message' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'before-'));
  try {
    const files = { 'told.ts': `import { BusyError } from './busy.js';\nexport function told(reply, err) {\n  if (err instanceof BusyError) return reply.tooManyRequests(${sent});\n}\n`, 'busy.ts': cls, ...extra };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return settledError(new OwnThrows(dir, Object.keys(files)), { message: `told.ts:3 ${sendsLeak('sends', sent)}.${aside(errorFrom(read(dir, 'told.ts').program, files['told.ts'], files['told.ts'].indexOf('reply.too')))}`, where: { locations: [{ file: 'told.ts', line: 3 }] } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const fixed = "export class BusyError extends Error { constructor(readonly wait: number) { super(wait > 9 ? 'Busy' : 'Busy for a while'); this.name = 'BusyError'; } }\n";
const openStill = (name, got) => is(`${name}: the question stays`, got === null, got);
is('a class whose texts are written out in it says only those', /that class of the project's own \(busy\.ts:1\) says only one of 2 texts that are written out in it$/.test(classed(fixed)), String(classed(fixed)));
is('a class whose every maker writes its text out says only those', /says only what is written out at each place that makes one$/.test(classed('export class BusyError extends Error {}\n', { extra: { 'use.ts': "import { BusyError } from './busy.js';\nthrow new BusyError('Busy');\n" } })));
openStill('a class that one maker hands a text', classed('export class BusyError extends Error {}\n', { extra: { 'use.ts': "import { BusyError } from './busy.js';\nexport const no = (e) => { if (e) throw new BusyError(e.message); throw new BusyError('Busy'); };\n" } }));
openStill('a class that repeats what it is given', classed('export class BusyError extends Error { constructor(text: string) { super(text); } }\n'));
openStill('a class with a value in its text', classed('export class BusyError extends Error { constructor(row) { super(`Busy: ${row}`); } }\n'));
openStill('a class whose text is changed afterwards', classed("export class BusyError extends Error { constructor(text: string) { super('Busy'); this.message = text; } }\n"));
openStill('a class with one under it', classed(`${fixed}export class Worse extends BusyError { get message() { return 'x'; } }\n`));
openStill('two classes of that name', classed(fixed, { extra: { 'more.ts': 'export class BusyError extends Error { constructor(text) { super(text); } }\n' } }));
openStill('a class that is made under another name', classed('export class BusyError extends Error {}\n', { extra: { 'use.ts': "import { BusyError as Busy, BusyError } from './busy.js';\nexport const no = (e) => { throw new Busy(e.message); };\nthrow new BusyError('Busy');\n" } }));
openStill('its stack and not its text', classed(fixed, { sent: 'err.stack' }));
// The try around the answer runs nothing that fails; the error that is sent was caught in another file.
const TRY = 'function ping() { return 1; }\nexport function told(reply, err) {\n  try { ping(); } catch (e) { return reply.send(e.message); }\n}\n';
function caughtIn(elsewhere) {
  const dir = mkdtempSync(join(tmpdir(), 'before-'));
  try {
    const files = { 'told.ts': TRY, 'load.ts': "import { rows } from 'berth-db';\nexport async function load(tell) {\n  try { await rows(); } catch (err) { tell(err); }\n}\n" };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const why = elsewhere ? errorTaken(read(dir, 'load.ts').program, files['load.ts'].indexOf('tell(err)'), 'load.ts:3') : errorFrom(read(dir, 'told.ts').program, TRY, TRY.indexOf('reply.send'));
    return settledError(new OwnThrows(dir, Object.keys(files)), { message: `told.ts:3 ${sendsLeak('sends', 'e.message')}.${aside(why)}`, where: { locations: [{ file: 'told.ts', line: 3 }] } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
is('an error of the try around the answer is settled by what that runs', /^ping\(\) \(told\.ts:1\) uses no database/.test(caughtIn(false)), String(caughtIn(false)));
openStill('an error that was caught in another file, beside such a try', caughtIn(true));

const checked = ({ schema = 'z.object({ name: z.string() })', from = 'const body = await c.req.json();', on = 'await next();' } = {}) => inAnswer({ hono: '4.6.0', zod: '3.23.0' }, {
  'src/app.ts': `import { Hono } from 'hono';\nimport { z } from 'zod';\nimport { load } from './load.js';\nconst app = new Hono();\nconst slip = ${schema};\napp.use('/slips', async (c, next) => {\n  try {\n    ${from}\n    slip.parse(body);\n    ${on}\n  } catch (err) {\n    return c.json({ err }, 400);\n  }\n});\napp.post('/slips', async (c) => c.json(await load()));\nexport default app;\n`,
  'src/load.ts': "import pg from 'pg';\nconst db = new pg.Pool();\nexport async function load() { return (await db.query('select 1')).rows; }\n",
});
settles('a check of the body in front of a Hono route', checked(), /slip\.parse\(\) \(line 9\) says what a schema refuses in the request; what goes wrong behind next\(\) \(line 10\) goes to the app's error handler in Hono/);
asks('a schema that runs code of its own', checked({ schema: 'z.object({ name: z.string() }).superRefine((v) => load(v))' }));
asks('a schema that is laid to what a database gave', checked({ from: 'const body = await load();' }));
is('in Hono, next() is not named as what the error may come from', checked({ from: 'const body = await load();' }).every((f) => !/come from next\(\)/.test(f.message)));

// What mends one app can stop another: a fix says what to look at before it is put on.
const noteOf = (deps, files, check) => reported(deps, files, check)[0]?.kerckhoffs.fix.note ?? 'nothing';
const pageOf = { 'apps/web/package.json': '{"name":"web","dependencies":{"next":"15.0.0","react":"19.0.0"}}', 'apps/web/next.config.ts': "export default { async rewrites() { return [{ source: '/map', destination: '/quays' }]; } };\n", 'apps/web/src/app/page.tsx': 'export default function Page() { return <main>Berths</main>; }\n', 'apps/web/src/app/layout.tsx': 'export default function Layout({ children }) { return <html><body>{children}</body></html>; }\n' };
const policy = noteOf({}, pageOf, 'csp-missing');
is('a first policy is tried without blocking, and says what would stop the app', /Report-Only, which blocks nothing/.test(policy) && /Next\.js starts its pages with such scripts/.test(policy) && !/starting from: default-src 'self'/.test(policy), policy);
const besideIt = noteOf({ hono: '4.6.0' }, { 'public/_headers': '/*\n  X-Frame-Options: DENY\n', 'public/index.html': '<html><body>Berths</body></html>\n', 'src/app.ts': "import { Hono } from 'hono';\nconst app = new Hono();\napp.use('*', async (c, next) => { await next(); c.header('Referrer-Policy', 'strict-origin-when-cross-origin'); });\napp.get('/', (c) => c.html('<p>Berths</p>'));\nexport default app;\n" }, 'referrer-policy');
is('a header that another line sets is looked at before it is added', /^Look at src\/app\.ts:3 first: .*change nothing\. Where one does not: add Referrer-Policy/.test(besideIt), besideIt);
const reach = noteOf({ express: '4.21.0' }, { 'server.js': "import express from 'express';\nconst app = express();\napp.get('/card', async (req, res) => { const r = await fetch(req.query.url); res.send(await r.text()); });\napp.listen(3000);\n" }, 'ssrf');
is('an address of the app itself is not shut out by the fix for strangers', /^Where the address is meant to be a server of your own, take it from a setting and never from the request/.test(reach) && /refuse anything but https:/.test(reach), reach);

// What stands at a call that no check follows is told as it is written.
const unjudged = (body, more = {}) => reported({ hono: '4.6.0', mssql: '11.0.0' }, { 'src/app.ts': `import { Hono } from 'hono';\nimport { keep } from './keep.js';\nconst app = new Hono();\napp.post('/quays/:id', async (c) => { const b = await c.req.json(); await keep(c.req.param('id'), b); return c.json({}); });\nexport default app;\n`, 'src/keep.ts': body, ...more }, 'routes-not-judged')[0]?.message ?? 'nothing';
const sentHere = unjudged("import sql from 'mssql';\nconst pool = new sql.ConnectionPool('x');\nexport async function keep(id, b) { await pool.request().input('id', id).input('name', b.name).query('update quays set name = @name where id = @id'); }\n");
is('a query that is written out is shown, and not called unknown', /request\(\) of mssql \(src\/keep\.ts:3\) sends `update quays set name = @name where id = @id`, and whether that holds the row to the caller is to be read there/.test(sentHere) && !/is not known here/.test(sentHere), sentHere);
const joined = unjudged("import sql from 'mssql';\nconst pool = new sql.ConnectionPool('x');\nexport async function keep(id, b) { await pool.request().input('id', id).query(`update ${b.table} set name = 1 where id = @id`); }\n");
is('a query that is put together is not shown as whole', !/sends `/.test(joined), joined);
const wiped = (more = '', body = 'if (!plain(name)) { return; }\n  await wipe(name);') => unjudged(`import { unlink } from 'node:fs/promises';\nexport const plain = (n) => /^[a-z]+$/.test(n);\nasync function wipe(path) { await unlink(path); }\nexport async function keep(id, b) {\n  const name = String(id);\n  ${body}\n}\n${more}`);
const one = wiped();
is('a file that is deleted is told, with what stands before the one place that does it', /unlink\(\) \(src\/keep\.ts:3\) deletes the file that `path` names.*wipe\(\) is called at src\/keep\.ts:7 alone, and not where `!plain\(name\)` holds \(line 6\)/.test(one), one);
const two = wiped('export const later = (f) => f(wipe);\n');
is('a function that is handed on is not said to run at one place alone', /unlink\(\) \(src\/keep\.ts:3\) deletes the file/.test(two) && !/alone/.test(two), two);

// An amount: the end that is held, and the column it goes into.
const amount = ({ put = "const { payload, error } = taken(b); if (error) return c.json({ error }, 400);", sql = 'create table dues (\n  id uuid primary key,\n  amount numeric(10,2) not null\n);\n', gate = 'body.amount !== undefined', later = '' } = {}) => reported({ hono: '4.6.0', postgres: '3.4.0' }, { 'db/001.sql': sql, 'db/002.sql': later, 'src/app.ts': `import { Hono } from 'hono';\nimport postgres from 'postgres';\nconst sql = postgres();\nconst app = new Hono();\nfunction taken(body) {\n  const payload = {};\n  if (${gate}) {\n    const amount = Number(body.amount);\n    if (Number.isNaN(amount) || amount < 0) return { error: 'not an amount' };\n    payload.amount = amount;\n  }\n  return { payload };\n}\napp.put('/dues/:id', async (c) => {\n  const b = await c.req.json();\n  ${put}\n  await sql\`\n    update dues set amount = \${payload.amount}\n    where id = \${c.req.param('id')}\n  \`;\n  return c.json({});\n});\nexport default app;\n` }, 'input-bounds')[0]?.message ?? 'nothing';
const heldHere = amount();
is('the end that is held is said, and the size of the column the number goes into', /taken\(\), which the route calls at line 16, refuses it where `Number\.isNaN\(amount\) \|\| amount < 0` \(src\/app\.ts:9\), but no check of a highest/.test(heldHere) && /the column amount of dues is NUMERIC\(10, 2\) \(db\/001\.sql:3\), so the database refuses 100000000 and more/.test(heldHere), heldHere);
is('no whole number up to 99 is asked of money', !/99/.test(heldHere), heldHere);
const beside = amount({ gate: 'body.partly' });
is('a check that is asked only sometimes is not said to refuse', /uses amount/.test(beside) && !/refuses it where/.test(beside), beside);
const wider = amount({ later: 'alter table dues alter column amount type numeric(20,2);\n' });
is('the size of a column that is changed later is not told', /uses amount/.test(wider) && !/NUMERIC/.test(wider), wider);

// Of a GET that writes, what it writes is named.
const opened = (write) => reported({ fastify: '5.0.0', '@fastify/cookie': '11.0.0', '@prisma/client': '5.0.0' }, { 'src/server.ts': `import Fastify from 'fastify';\nimport cookie from '@fastify/cookie';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nconst app = Fastify();\napp.register(cookie);\napp.get('/renew', async (req, rep) => {\n  const was = await prisma.pass.findUnique({ where: { token: req.cookies.pass } });\n  if (!was) return rep.code(401).send({});\n  ${write}\n  rep.setCookie('pass', was.next, { path: '/' });\n  return {};\n});\napp.listen({ port: 3000 });\n` }, 'csrf');
const renewed = opened('await prisma.pass.update({ where: { id: was.id }, data: { used: true } });')[0]?.message ?? 'nothing';
is('a GET that writes says what it writes, and the cookie it sets', /What it writes there: prisma\.pass\.update\(\) \(line 10\)\. It sets the cookie pass as well\./.test(renewed), renewed);
const gone = opened('await prisma.pass.update({ where: { id: was.id }, data: { used: true } });\n  await prisma.crate.deleteMany({ where: { owner: was.owner } });')[0]?.message ?? 'nothing';
is('a second write beside the first is never left out', /prisma\.pass\.update\(\) \(line 10\) and prisma\.crate\.deleteMany\(\) \(line 11\)/.test(gone), gone);

// A header that one handler sets for every path, beside a _headers file of a folder without pages.
const referrer = ({ path = "'*', ", page = {}, wrap = (t) => t } = {}) => reported({ hono: '4.6.0' }, { 'wrangler.toml': 'name = "quay"\nmain = "src/app.ts"\n[assets]\ndirectory = "./public"\n', 'public/_headers': '/styles/*\n  Cache-Control: public\n', 'public/styles/a.css': 'a{}', ...page, 'src/app.ts': `import { Hono } from 'hono';\nconst app = new Hono();\n${wrap(`app.use(${path}async (c, next) => {\n  await next();\n  c.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');\n});`)}\napp.get('/', (c) => c.html('<p>hi</p>'));\nexport default app;\n` }, 'referrer-policy')[0]?.message ?? 'nothing';
const every = referrer();
is('a handler for every path is told, and what is left to see', /src\/app\.ts:5 sets one in what src\/app\.ts:3 runs for every path, and no page stands in the folder of public\/_headers/.test(every), every);
for (const [name, more] of [['one part of the paths', { path: "'/admin/*', " }], ['a page in the folder', { page: { 'public/about.html': '<p>x</p>' } }], ['a handler that is put in only sometimes', { wrap: (t) => `if (process.env.STRICT) {\n${t}\n}` }]]) { const said = referrer(more); is(`not said of ${name}`, said !== 'nothing' && !/runs for every path/.test(said), said); }

// A route whose router is made by a function: where that is named, and never an example or a mount first.
const unreached = reported({ hono: '4.6.0' }, {
  'examples/small/app.ts': "import { Hono } from 'hono';\nimport { boot } from '../../src/boot.js';\nconst tides = () => {\n  const seen = boot.inject('seen');\n  return new Hono().get('/tides', (c) => c.json({ n: seen.n }));\n};\nexport const options = { mount: [{ path: 'x', router: tides }] };\n",
  'src/boot.ts': "import { Hono } from 'hono';\nexport const boot = { inject: (k) => globalThis[k] };\nexport function start(o) {\n  const app = new Hono();\n  for (const m of o.mount) app.route(m.path, m.router());\n  return app;\n}\n",
  'src/hang.ts': "import { Hono } from 'hono';\nexport const hang = (o) => ({\n  path: o.path,\n  router: () => {\n    const router = new Hono();\n    router.route('/', o.inner);\n    return router;\n  },\n});\n",
  'src/own.ts': "import { Hono } from 'hono';\nimport { boot } from './boot.js';\nconst reeds = () => {\n  const seen = boot.inject('seen');\n  return new Hono().get('/reeds', (c) => c.json({ n: seen.n }));\n};\nexport const options = { mount: [{ path: 'y', router: reeds }] };\n",
}, 'routes-not-judged')[0]?.message ?? 'nothing';
is('an example is never the first place to look at', /GET \/reeds/.test(unreached) && !/GET \/tides/.test(unreached), unreached);
const handed = (after) => { const root = mkdtempSync(join(tmpdir(), 'before-')); mkdirSync(join(root, 'src')); writeFileSync(join(root, 'src/own.ts'), `import { Hono } from 'hono';\nconst reeds = () => {\n  return new Hono().get('/reeds', (c) => c.json({}));\n};\n${after}`); try { return tellThere(root, [], [{ check: 'routes-not-judged', message: `Look first at GET /reeds ${addedUnseen('src/own.ts', 3)}; x` }])[0].message; } finally { rmSync(root, { recursive: true, force: true }); } };
is('a router that is made by a function: the line that hands it on is named', /not reached: it stands in reeds, which line 5 of that file names/.test(handed('export const options = { mount: [{ path: "y", router: reeds }] };\n')), handed('export const options = { mount: [{ path: "y", router: reeds }] };\n'));
for (const [name, after] of [['one that nothing names', ''], ['one that is named at two lines', 'use(reeds);\nalso(reeds);\n'], ['a field of the same name', 'use({ reeds: 1 }, x.reeds);\n']]) is(`no line is named for ${name}`, !/it stands in/.test(handed(after)), handed(after));

// Where the host of a request that the server sends comes from.
const asksOn = (url, before = '') => reported({ fastify: '5.0.0' }, { 'src/server.ts': `import Fastify from 'fastify';\nconst app = Fastify();\napp.post('/ask', async (req) => {\n  ${before}\n  const r = await fetch(${url});\n  return r.json();\n});\napp.listen({ port: 3000 });\n` }, 'ssrf')[0]?.message ?? 'nothing';
const byHost = asksOn('`http://${host}/mcp`', "const host = req.headers.host ?? '127.0.0.1:4000';");
is('a host from the Host header is said to come from there', /It takes the host from the host header, which whoever asks can send as they like\./.test(byHost), byHost);
const byBody = asksOn('req.body.link');
is('a host from a field is said to come from that field', /It takes the host from `link` of the body\./.test(byBody), byBody);
const byTwo = asksOn('`https://${req.query.a}.${req.headers.host}/x`');
is('of two places none is named alone', byTwo !== 'nothing' && !/It takes the host from/.test(byTwo), byTwo);

if (failed) { console.error(`before-test: ${failed} failed`); process.exit(1); }
console.log('before-test: all passed');
