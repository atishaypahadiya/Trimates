// A fix is worded for the framework that serves the route, and names no
// package of another.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from '../bin/kerckhoffs.js';

let failed = 0;
const is = (name, ok, saw = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `: ${saw}`}`); if (!ok) failed++; };

const BODY = {
  express: ["import express from 'express';\nconst app = express();\napp.use(express.json());",
    (m, p, b) => `app.${m}('${p}', async (req, res) => { ${b} });`, 'req.query.to', (t) => `res.redirect(${t});`, 'req.body', 'res.status(500).json({ error: e.message });', 'res.json({ ok });', 'app.listen(3000);'],
  hono: ["import { Hono } from 'hono';\nconst app = new Hono();",
    (m, p, b) => `app.${m}('${p}', async (c) => { ${b} });`, "c.req.query('to')", (t) => `return c.redirect(${t});`, 'await c.req.json()', 'return c.json({ error: e.message }, 500);', 'return c.json({ ok });', 'export default app;'],
  fastify: ["import Fastify from 'fastify';\nconst app = Fastify();",
    (m, p, b) => `app.${m}('${p}', async (request, reply) => { ${b} });`, 'request.query.to', (t) => `return reply.redirect(${t});`, 'request.body', 'return reply.code(500).send({ error: e.message });', 'return { ok };', 'app.listen({ port: 3000 });'],
};
const app = (fw, redirect = null) => {
  const [open, route, to, go, body, leak, done, close] = BODY[fw];
  return [open, "import { db } from './db.js';\nimport { compare } from 'bcryptjs';\nimport OpenAI from 'openai';\nconst openai = new OpenAI();",
    route('post', '/login', `const { email, password } = ${body}; const user = await db.query('select * from users where email = $1', [email]); const ok = await compare(password, user.hash); ${done}`),
    route('get', '/berths', `try { const ok = await db.query('select * from berths'); ${done} } catch (e) { ${leak} }`),
    route('post', '/summary', `const { text } = ${body}; const ok = await openai.chat.completions.create({ model: 'gpt-4o', messages: [{ role: 'user', content: text }] }); ${done}`),
    route('get', '/go', redirect ? redirect(to, go) : go(to)), close].join('\n');
};
const fixes = (deps, text, more = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'served-'));
  try {
    const files = { 'package.json': JSON.stringify({ name: 'quay', type: 'module', dependencies: { bcryptjs: '2.4.3', pg: '8.11.0', openai: '4.70.0', ...deps } }), 'src/index.js': text, 'src/db.js': "import pg from 'pg';\nexport const db = new pg.Pool();\n", ...more };
    for (const [name, body] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), body); }
    const { reason = '', findings } = scan(dir);
    if (/an error stopped it|stopped by an error/.test(reason)) is('every file is read', false, reason);
    return new Map(findings.filter((f) => f.kerckhoffs.fix?.note).map((f) => [f.check, f.kerckhoffs.fix.note]));
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

const WORDS = {
  express: [/express-rate-limit|trust proxy|\breq\.|app\.use\(requireUser\)/, /\bres\.(?:status|redirect|json)\(/],
  hono: [/hono-rate-limiter|app\.use\('\*'/, /\bc\.(?:json|redirect)\(/],
  fastify: [/@fastify\/rate-limit|trustProxy|addHook/, /\breply\.(?:code|redirect|send)\(/],
};
const CHECKS = ['auth-rate-limit', 'costly-unlimited', 'error-detail', 'unsafe-url-scheme'];
const foreign = (fw, text) => Object.entries(WORDS).filter(([k]) => k !== fw).flatMap(([, res]) => res).find((re) => re.test(text));
const deps = { express: { express: '4.21.0' }, hono: { hono: '4.9.0' }, fastify: { fastify: '5.2.0' } };
for (const fw of Object.keys(BODY)) {
  const notes = fixes(deps[fw], app(fw));
  for (const c of CHECKS) {
    const note = notes.get(c) ?? '';
    is(`${fw}: ${c} is mended in its own words`, WORDS[fw].some((re) => re.test(note)), note || `not reported: ${[...notes.keys()]}`);
  }
  for (const [c, note] of notes) is(`${fw}: ${c} names nothing of another framework`, !foreign(fw, note), note);
}
const both = fixes({ ...deps.express, koa: '2.15.0' }, app('express'));
for (const c of CHECKS) is(`with two frameworks in the package, ${c} names none`, both.has(c) && !foreign(null, both.get(c)), both.get(c));

// What the advice says to write is taken for a mend.
const SAFE = (to, go) => `const next = ${to}; const origin = 'https://quay.example'; const to = typeof next === 'string' && URL.canParse(next, origin) ? new URL(next, origin) : null; ${go("to?.origin === origin ? to.href : '/'")}`;
for (const fw of Object.keys(BODY)) is(`${fw}: a redirect written as the fix says is not reported`, !['unsafe-url-scheme', 'redirect-filter'].some((c) => fixes(deps[fw], app(fw, SAFE)).has(c)));

if (failed) { console.error(`served-test: ${failed} failed`); process.exit(1); }
console.log('served-test: all passed');
