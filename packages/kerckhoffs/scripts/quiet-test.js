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
const DEPS = { express: '4', zod: '3', '@prisma/client': '5', jsonwebtoken: '9', '@upstash/ratelimit': '2', resend: '4' };

const order = (body) => `app.get('/orders/:id', auth, async (req, res) => {\n  const o = await prisma.order.findUnique({ where: { id: Number(req.params.id) } });\n${body}\n});`;
const REFUSE = '  if (o.userId !== req.user.id) return res.status(403).end();';
const buy = (body) => `app.post('/buy', auth, async (req, res) => {\n  const { quantity } = req.body;\n${body}\n  await prisma.line.create({ data: { userId: req.user.id, quantity } });\n  res.json({ ok: true });\n});`;
const me = (body, data) => `app.post('/me', auth, async (req, res) => {\n${body}\n  await prisma.profile.create({ data: ${data} });\n  res.json({ ok: true });\n});`;
const SEND = "await mail.emails.send({ to: req.body.email, subject: 'Hi', text: 'Join' })";
const invite = (body) => `app.post('/invite', async (req, res) => {\n${body}\n  res.json({ ok: true });\n});`;
const draw = (value) => `export function draw(el, x) { el.innerHTML = ${value}; }`;
const price = (cond) => `app.post('/buy', auth, async (req, res) => {\n  if (${cond}) return res.status(403).end();\n  await prisma.order.create({ data: { userId: req.user.id, price: req.body.price } });\n  res.json({ ok: true });\n});`;
const ASKED = '(await invites.limit(req.ip)).success';

// [check, what the code does, code, whether the check may be quiet]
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
  ['mass-assignment', 'one field is named', me('', '{ name: req.body.name }'), true],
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
  const settled = quiet ? [] : (got.kerckhoffs?.proved ?? []).filter((x) => x.check === check);
  const good = got.status === 'complete' && !said === !!quiet && !settled.length;
  console.log(`${good ? 'PASS' : 'FAIL'}  ${check}: ${name} is ${quiet ? 'kept back' : 'reported'}${good ? '' : `  (${got.status}, ${said} findings${settled.length ? `, and a proof: ${settled[0].says}` : ''})`}`);
  if (!good) failed++;
});
rmSync(TMP, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
