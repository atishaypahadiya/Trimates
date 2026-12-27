#!/usr/bin/env node
// Pairs of small apps that hold the same words: in one the code does what the
// words say, and the check is quiet; in its twins it doesn't, and the report
// has to be there. scripts/exits-test.js looks at the same rule in the code.
//
//   node scripts/quiet-test.js

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const TMP = join(ROOT, 'dist', 'quiet');
rmSync(TMP, { recursive: true, force: true });

const APP = `import express from 'express';
import { z } from 'zod';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { Ratelimit } from '@upstash/ratelimit';
import { Resend } from 'resend';
const prisma = new PrismaClient();
const invites = new Ratelimit({ redis: {}, limiter: Ratelimit.slidingWindow(5, '1 h') });
const mail = new Resend(process.env.RESEND);
const app = express();
app.use(express.json());
const auth = (req, res, next) => { try { req.user = jwt.verify(req.headers.authorization, process.env.S, { algorithms: ['HS256'] }); } catch { return res.status(401).end(); } next(); };
`;
const DEPS = { express: '4', zod: '3', '@prisma/client': '5', jsonwebtoken: '9', '@upstash/ratelimit': '2', resend: '4', bcrypt: '5', stripe: '17' };

const order = (body) => `app.get('/orders/:id', auth, async (req, res) => {\n  const o = await prisma.order.findUnique({ where: { id: Number(req.params.id) } });\n${body}\n});`;
const REFUSE = '  if (o.userId !== req.user.id) return res.status(403).end();';
const buy = (body) => `app.post('/buy', auth, async (req, res) => {\n  const { quantity } = req.body;\n${body}\n  await prisma.line.create({ data: { userId: req.user.id, quantity } });\n  res.json({ ok: true });\n});`;
const me = (body, data) => `app.post('/me', auth, async (req, res) => {\n${body}\n  await prisma.profile.create({ data: ${data} });\n  res.json({ ok: true });\n});`;
const SEND = "await mail.emails.send({ to: req.body.email, subject: 'Hi', text: 'Join' })";
const invite = (body) => `app.post('/invite', async (req, res) => {\n${body}\n  res.json({ ok: true });\n});`;
const draw = (value) => `export function draw(el, x) { el.innerHTML = ${value}; }`;
const price = (cond) => `app.post('/buy', auth, async (req, res) => {\n  if (${cond}) return res.status(403).end();\n  await prisma.order.create({ data: { userId: req.user.id, price: req.body.price } });\n  res.json({ ok: true });\n});`;
const patch = (body) => `app.patch('/items/:id', async (req, res) => {\n${body}\n  await prisma.item.update({ where: { id: req.params.id }, data: { name: 'x' } });\n  res.end();\n});`;
const signIn = (body) => `import bcrypt from 'bcrypt';\nconst issue = (u) => jwt.sign({ sub: u.id }, process.env.S);\napp.post('/session', async (req, res) => {\n  const { email, password } = req.body;\n  const user = await prisma.user.findUnique({ where: { email } });\n${body}\n  res.json({ token: issue(user) });\n});`;
const fetches = (body, to) => `app.post('/pull', async (req, res) => {\n${body}\n  const r = await fetch(${to}, { redirect: 'manual' });\n  res.json(await r.json());\n});`;
const layered = (body, name = 'requireAuth') => `function ${name}(req, res, next) { ${body} }\napp.post('/items', ${name}, async (req, res) => { await prisma.item.create({ data: { name: 'x' } }); res.end(); });`;
const ASKED = '(await invites.limit(req.ip)).success';

// [check, what the code does, code, whether the check may be quiet, file]: true
// asks for the proof in the ledger, and 'nothing to ask' is for code that the check has no question about.
const CASES = [
  ['object-ownership', 'the owner is compared before the row leaves', order(`${REFUSE}\n  res.json(o);`), true],
  ['object-ownership', 'not found first, then the owner', order(`  if (!o) return res.status(404).end();\n${REFUSE}\n  res.json(o);`), true],
  ['object-ownership', 'the owner is compared after the row has left', order(`  res.json(o);\n${REFUSE}`)],
  ['object-ownership', 'the row leaves in a copy, then the owner is compared', order(`  const out = { ...o, at: 1 };\n  res.status(200).send(out);\n${REFUSE}`)],
  ['object-ownership', 'the row is handed to what sends it, then the owner is compared', `function show(res, o) { res.json(o); }\n${order(`  show(res, o);\n${REFUSE}`)}`],
  ['input-bounds', 'refused below one end and above the other', buy('  if (quantity < 1 || quantity > 99) return res.status(400).end();'), true],
  ['input-bounds', 'refused unless it is between two', buy('  if (!(quantity >= 1 && quantity <= 99)) return res.status(400).end();'), true],
  ['input-bounds', 'compared twice, and only written to the log', buy("  if (quantity < 1 || quantity > 99) console.log('odd');")],
  ['input-bounds', 'refused only where it is below one end and above the other', buy('  if (quantity < 1 && quantity > 99) return res.status(400).end();')],
  ['input-bounds', 'compared twice with the same end', buy("  if (quantity > 99) return res.status(400).end();\n  if (quantity > 50) console.log('many');")],
  ['input-bounds', 'refused where it is between the two', buy('  if (quantity >= 1 && quantity <= 99) return res.status(400).end();')],
  ['mass-assignment', 'one field is named', me('', '{ name: req.body.name }'), 'nothing to ask'],
  ['mass-assignment', 'a schema keeps the fields it names', me('  const d = z.object({ name: z.string() }).parse(req.body);', 'd'), true],
  ['mass-assignment', 'a schema lets every field through', me('  const d = z.object({ name: z.string() }).passthrough().parse(req.body);', 'd')],
  ['mass-assignment', 'a schema is asked, and the body is written', me('  z.object({ name: z.string() }).parse(req.body);', 'req.body')],
  ['mass-assignment', 'a function called clean only trims a name', `const clean = (b) => { b.name = b.name.trim(); return b; };\n${me('  const d = clean(req.body);', 'd')}`],
  ['costly-unlimited', 'sent only while tries are left', invite(`  if (${ASKED}) ${SEND};`), true],
  ['costly-unlimited', 'sent only while tries are left, in a block', invite(`  const { success } = await invites.limit(req.ip);\n  if (success) { ${SEND}; }`), true],
  ['costly-unlimited', 'turned away once there are too many', invite(`  const { success } = await invites.limit(req.ip);\n  if (!success) return res.status(429).end();\n  ${SEND};`), true],
  ['costly-unlimited', 'the first answer of a ? :', invite(`  const x = ${ASKED} ? ${SEND} : null;`), true],
  ['costly-unlimited', 'sent once no tries are left', invite(`  if (${ASKED}) console.log(1); else ${SEND};`)],
  ['costly-unlimited', 'the other answer of a ? :', invite(`  const x = ${ASKED} ? null : ${SEND};`)],
  ['costly-unlimited', 'counted, and nobody looks at the answer', invite(`  await invites.limit(req.ip);\n  ${SEND};`)],
  ['costly-unlimited', 'sent where the caller asks for it as well', invite(`  if (${ASKED} || req.body.now) ${SEND};`)],
  ['costly-unlimited', 'the answer itself is asked, which always holds', invite(`  if (await invites.limit(req.ip)) ${SEND};`)],
  ['costly-unlimited', 'too many are only written to the log', invite(`  const { success } = await invites.limit(req.ip);\n  if (!success) console.log('many');\n  ${SEND};`)],
  ['html-sink', 'the markup is written in the code', draw("'<b>new</b>'"), true],
  ['html-sink', 'true or false of a pattern', draw('/a/.test(x)'), true],
  ['html-sink', 'fixed markup around a value that is handed in', draw('`<b>${x.html}</b>`')],
  ['html-sink', 'what the browser kept', draw("localStorage.getItem('draft')")],
  ['html-sink', 'what the page holds', draw("document.getElementById('t').innerHTML")],
  ['html-sink', 'what a method called test gives back', draw('x.test(1)')],
  ['html-sink', 'a page that is held as text', "export const page = `<script>const box = document.body; fetch('/x').then((r) => r.text()).then((t) => { box.innerHTML = t; });</script>`;"],
  ['html-sink', 'fixed markup in a Svelte page', '{@html `<b>new</b>`}', true, 'A.svelte'],
  ['html-sink', 'braces around a value in a Svelte page', '<script>export let data;</script>\n{@html `<b>${data.html}</b>`}', false, 'A.svelte'],
  ['unsafe-url-scheme', 'an address that starts in the code', '<script>export let id;</script>\n<a href={`/x/${id}`}>x</a>', true, 'A.svelte'],
  ['unsafe-url-scheme', 'an address that the page is handed', '<script>export let url;</script>\n<a href="{url}">x</a>', false, 'A.svelte'],
  ['unsafe-url-scheme', 'an address on a line of its own', "<script setup>const props = defineProps(['p']);</script>\n<template><a\n  :href=\"props.p.url\">x</a></template>", false, 'A.vue'],
  ['unsafe-url-scheme', 'an address handed to a filter', "<script setup>const props = defineProps(['p']);</script>\n<template><a :href=\"props.p.url | fix\">x</a></template>", false, 'A.vue'],
  ['dynamic-eval', 'eval() of a Redis client', "export const run = (redis, s) => redis.eval(s, 0);", true],
  ['dynamic-eval', 'eval() of the window', 'export const run = (s) => window.eval(s);'],
  ['nosniff', "Hono's headers, turned on by name", "import { Hono } from 'hono';\nimport { secureHeaders } from 'hono/secure-headers';\nconst site = new Hono();\nsite.use(secureHeaders({ xContentTypeOptions: true }));", true],
  ['nosniff', "Hono's headers, turned off by name", "import { Hono } from 'hono';\nimport { secureHeaders } from 'hono/secure-headers';\nconst site = new Hono();\nsite.use(secureHeaders({ xContentTypeOptions: false }));"],
  ['sql-concat', 'a file that does not parse', "export function login() {\n  return (req) => db.query(`SELECT * FROM users WHERE email = '${req.body.email}'`);\n", false, 'broken.js'],
  ['unsafe-url-scheme', 'a link in a folder called vendor', 'export const Pay = ({ url }) => <a href={url}>pay</a>;', false, 'vendor/Pay.jsx'],
  ['shell-exec', 'a command chosen among built ones', "import { exec } from 'node:child_process';\nexport const open = (url) => { const cmd = process.platform === 'darwin' ? `open ${url}` : `start ${url}`; exec(cmd); };"],
  ['client-derived-value', 'only an administrator sets the price', price("req.user.role !== 'admin'"), true],
  ['client-derived-value', 'whoever is no customer is refused', price("req.user.role !== 'customer'")],
  ['client-derived-value', 'the owner of a team sets the price', price("req.user.team.role !== 'owner'")],
  ['pii-in-url', 'a folder whose name only ends in e2e', "export const find = (email) => fetch(`https://api.example.com/users?email=${encodeURIComponent(email)}`);", false, 'web-e2e/db.ts'],
  ['csp-missing', "a policy of Hono's with nothing in it", "import { Hono } from 'hono';\nimport { secureHeaders } from 'hono/secure-headers';\nconst site = new Hono();\nsite.use(secureHeaders({ contentSecurityPolicy: {} }));\nsite.get('/', (c) => c.render('Hi'));"],
  ['sql-concat', "a command's argument in a query of a server", "const table = process.argv[2];\napp.get('/rows', async (req, res) => { const r = await db.query(`SELECT * FROM ${table}`); res.json(r.rows); });"],
  ['sql-concat', "a command's argument in a script that nothing names", "import pg from 'pg';\nconst db = new pg.Pool();\nconst name = process.argv[2];\nawait db.query(`DELETE FROM users WHERE name = '${name}'`);", true, 'ops/drop-user.mjs'],
  ['sql-concat', 'whether a flag was typed picks between two written tables', "import pg from 'pg';\nconst db = new pg.Pool();\nconst table = process.argv.includes('--old') ? 'users_old' : 'users';\nawait db.query(`SELECT * FROM ${table}`);", true, 'ops/count.mjs'],
  ['unauthenticated-write', 'a stranger is refused', patch('  if (!req.user) return res.status(401).end();'), true],
  ['unauthenticated-write', 'a stranger is refused only in a preview, without brackets', patch('  if (req.query.preview) if (!req.user) return res.status(401).end();')],
  ['unauthenticated-write', 'a stranger is refused only where something else is not so', patch('  if (req.query.preview) console.log(1);\n  else if (!req.user) return res.status(401).end();')],
  ['unauthenticated-write', 'the caller is read, and a function here writes', "const save = (data) => prisma.item.create({ data });\napp.post('/items', async (req, res) => {\n  const actor = req.user;\n  await save(req.body);\n  res.end();\n});"],
  ['unauthenticated-write', 'only a hash is made', "import { createHash } from 'node:crypto';\nconst idOf = (x) => createHash('sha256').update(`${x}:1`).digest('hex');\napp.post('/ids', async (req, res) => {\n  const id = idOf(req.body.name);\n  res.json({ id });\n});\n", 'nothing to ask'],
  ['unauthenticated-write', 'a hash is made, and then a row is written', "import { createHash } from 'node:crypto';\nconst idOf = (x) => createHash('sha256').update(`${x}:1`).digest('hex');\napp.post('/ids', async (req, res) => {\n  const id = idOf(req.body.name);\n  await prisma.item.update({ where: { id }, data: { name: 'x' } });\n  res.json({ id });\n});\n"],
  ['unauthenticated-write', 'only a token against other sites is checked', "import { createHash } from 'node:crypto';\nfunction parse(header) {\n  const out = {};\n  for (const part of (header ?? '').split(';')) { const i = part.indexOf('='); out[part.slice(0, i).trim()] = part.slice(i + 1); }\n  return out;\n}\nfunction verifyCsrf(cookie, sent) {\n  const raw = parse(cookie)['csrf-token'];\n  if (!raw) return false;\n  const [token, hash] = raw.split('|');\n  if (hash !== createHash('sha256').update(token + process.env.AUTH_SECRET).digest('hex')) return false;\n  return token === sent;\n}\napp.patch('/items/:id', async (req, res) => {\n  if (!verifyCsrf(req.headers.cookie, req.body.csrf)) return res.status(400).end();\n  await prisma.item.update({ where: { id: req.params.id }, data: { name: 'x' } });\n  res.end();\n});\n"],
  ['unauthenticated-write', 'a function here that is only called constructEvent', "function constructEvent(data) { return data; }\napp.post('/hook', async (req, res) => {\n  const event = constructEvent(req.body);\n  await prisma.item.create({ data: { id: event.id } });\n  res.end();\n});"],
  ['unauthenticated-write', "Stripe's own constructEvent", "import Stripe from 'stripe';\nconst stripe = new Stripe(process.env.STRIPE);\napp.post('/hook', async (req, res) => {\n  const event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.WH);\n  await prisma.item.create({ data: { id: event.id } });\n  res.end();\n});", true],
  ['unauthenticated-write', 'a route of Next.js in a folder called tests', "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport async function POST(request) {\n  const data = await request.json();\n  await prisma.item.create({ data });\n  return Response.json({ ok: true });\n}\n", false, 'app/api/tests/route.js'],
  ['sign-in-unproven', 'a wrong password is refused', signIn('  if (!(await bcrypt.compare(password, user.hash))) return res.status(401).end();'), true],
  ['sign-in-unproven', 'a right password is only written to the log', signIn("  if (await bcrypt.compare(password, user.hash)) console.log('matched');")],
  ['client-derived-value', 'refused unless the flag of an administrator is 1', price('req.user.isAdmin !== 1'), true],
  ['client-derived-value', 'refused unless the flag of an administrator is 0', price('req.user.isAdmin !== 0')],
  ['client-derived-value', 'refused where a flag turned round is false', price('!req.user.isAdmin === false')],
  ['object-ownership', "the caller's currency is compared, and not their id", order('  if (o.currency !== req.user.currency) return res.status(403).end();\n  res.json(o);')],
  ['ssrf', 'the host of the address itself is held', fetches("  const url = new URL(req.body.url);\n  if (url.hostname !== 'api.example.com') return res.status(400).end();", 'url'), true],
  ['ssrf', 'the host of another address is held', fetches("  if (config.hostname !== 'api.example.com') return res.status(400).end();", 'req.body.url')],
  ['ssrf', 'the host is held to one that the caller sends too', fetches('  const url = new URL(req.body.url);\n  if (url.hostname !== req.body.host) return res.status(400).end();', 'url')],
  ['costly-unlimited', 'tries are counted here, and too many turned away', invite(`  const attempts = await redis.incr(req.ip);\n  if (attempts > 5) return res.status(429).end();\n  ${SEND};`), true],
  ['costly-unlimited', 'the length of an address is held, and no tries', invite(`  if (req.body.email.length > 254) return res.status(400).end();\n  ${SEND};`)],
  ['costly-unlimited', 'the first tries are turned away, and the many let by', invite(`  const attempts = await redis.incr(req.ip);\n  if (5 > attempts) return res.status(429).end();\n  ${SEND};`)],
  ['auth-rate-limit', 'a password that is sent in a header', "import express from 'express';\nconst app = express();\napp.post('/login', async (req, res) => {\n  if (!(await checkPassword(req.headers['x-password']))) return res.status(401).end();\n  res.json({ ok: true });\n});\napp.listen(3000);", false, 'src/app.js'],
  ['input-bounds', 'held between two ends that the caller sends', buy('  if (quantity < req.body.min || quantity > req.body.max) return res.status(400).end();')],
  ['input-bounds', 'held between two ends that the caller sends, taken out first', buy('  const { min, max } = req.body;\n  if (quantity < min || quantity > max) return res.status(400).end();')],
  ['route-callers', 'a layer that turns strangers away', layered('if (!req.session?.user) return res.status(401).end(); next();'), 'nothing to ask'],
  ['route-callers', 'a layer named like a check that lets everyone by', layered('next();')],
  ['route-callers', 'a layer that reads the header and lets everyone by', layered("const code = 401; if (!req.headers.authorization) console.log(code); next();", 'remember')],
  ['shell-exec', 'spawn with no shell', "import { spawn } from 'node:child_process';\napp.post('/r', (req, res) => { spawn('ls', [req.body.d], { shell: false }); res.end(); });", true],
  ['shell-exec', 'spawn with a shell', "import { spawn } from 'node:child_process';\napp.post('/r', (req, res) => { spawn(`ls ${req.body.d}`, { shell: true }); res.end(); });"],
];

let failed = 0;
CASES.forEach(([check, name, code, quiet, page], i) => {
  const dir = join(TMP, String(i));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'quiet', private: true, type: 'module', dependencies: DEPS }));
  if (page) mkdirSync(join(dir, dirname(page)), { recursive: true });
  writeFileSync(join(dir, page ?? 'server.js'), page ? code : APP + code);
  const out = join(dir, '..', `${i}.json`);
  const p = spawnSync(process.execPath, [join(ROOT, 'bin', 'kerckhoffs.js'), dir, '--out', out], { encoding: 'utf8' });
  let got;
  try { got = JSON.parse(readFileSync(out, 'utf8')); } catch { got = { status: p.stderr.slice(0, 200), findings: [] }; }
  const said = got.findings.filter((f) => f.check === check).length;
  // What is reported must not stand in the ledger as settled too.
  const settled = (got.kerckhoffs?.proved ?? []).filter((x) => x.check === check);
  const good = got.status === 'complete' && !said === !!quiet && (quiet === true ? settled.length > 0 && settled.every((x) => x.says && x.at) : !settled.length);
  console.log(`${good ? 'PASS' : 'FAIL'}  ${check}: ${name} is ${quiet ? 'kept back' : 'reported'}${good ? '' : `  (${got.status}, ${said} findings${settled.length ? `, and a proof: ${settled[0].says}` : ', and no proof'})`}`);
  if (!good) failed++;
});
rmSync(TMP, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
