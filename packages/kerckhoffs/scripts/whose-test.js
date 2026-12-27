// Whose row an id from the request names, for each place that can tie it to
// the caller, and beside it the same route without that place.
// Usage: node scripts/whose-test.js

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { run } from '../checks/route-callers.js';

const base = mkdtempSync(join(tmpdir(), 'whose-'));
let count = 0;
let failed = 0;
function is(name, files, want, at = null) {
  const root = join(base, String(++count));
  for (const [f, text] of Object.entries({ 'package.json': '{"name":"t","dependencies":{"next":"15.0.0","express":"4.21.0"}}', ...files })) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  const got = run(root).run;
  const place = got.whose.tied[0]?.by ?? null;
  const said = Object.entries(got.whose).filter(([, l]) => l.length).map(([k, l]) => `${k}${l.length > 1 ? ` ${l.length}` : ''}`).join(', ') || 'nothing';
  const good = [want].flat().includes(said) && (at === null || place === at);
  if (!good) failed++;
  console.log(`${good ? 'PASS' : 'FAIL'}  whose: ${name}${good ? '' : `  (${said} ${place ?? ''} ${got.whose.unsure.map((x) => x.why).join('; ')})`}`);
}

const PRISMA = `model User { id String @id
  email String
  teams Member[]
}
model Team {
  id String @id
  name String
  members Member[]
}
model Member {
  id String @id
  userId String
  teamId String
  role String
}
model Note {
  id String @id
  text String
  userId String
  teamId String
  lines Line[]
}
model Line {
  id String @id
  text String
  noteId String
  note Note @relation(fields: [noteId], references: [id])
}
model Product {
  id String @id
  name String
  price Int
}
`;
const LIB = {
  'prisma/schema.prisma': PRISMA.replace('model User { id', 'model User {\n  id'),
  'lib/db.ts': "import { PrismaClient } from '@prisma/client';\nexport const db = new PrismaClient();\n",
  'lib/session.ts': "import NextAuth from 'next-auth';\nexport const { auth } = NextAuth({});\n",
};
const TOP = "import { db } from '../../../../lib/db';\nimport { auth } from '../../../../lib/session';\n";
const route = (method, body, more = {}, top = '') => ({ ...LIB, 'app/api/notes/[id]/route.ts': `${TOP}${top}export async function ${method}(request: Request, { params }: { params: Promise<{ id: string }> }) {\n  const session = await auth();\n  if (!session?.user) return new Response(null, { status: 401 });\n  const { id } = await params;\n${body}\n}\n`, ...more });

is('the caller stands in the query', route('DELETE', '  await db.note.deleteMany({ where: { id, userId: session.user.id } });\n  return Response.json({});'), 'tied', 'app/api/notes/[id]/route.ts:7');
is('nothing stands beside the id', route('DELETE', '  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('the caller is only written into the row', route('PATCH', '  await db.note.update({ where: { id }, data: { text: "x", userId: session.user.id } });\n  return Response.json({});'), 'loose');
is('either the id or the caller', route('DELETE', '  await db.note.deleteMany({ where: { OR: [{ id }, { userId: session.user.id }] } });\n  return Response.json({});'), 'loose');
is('compared after the read', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (!note || note.userId !== session.user.id) return new Response(null, { status: 404 });\n  return Response.json(note);'), 'tied', 'app/api/notes/[id]/route.ts:8');
is('read, and only asked whether it is there', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (!note) return new Response(null, { status: 404 });\n  return Response.json(note);'), 'loose');
is('compared under a name', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  const mine = note?.userId === session.user.id;\n  if (!mine) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'tied', 'app/api/notes/[id]/route.ts:8');
is('compared, and only said in the answer', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  const mine = note?.userId === session.user.id;\n  return Response.json({ note, mine });'), 'loose');
is('compared after the change', route('DELETE', '  const note = await db.note.delete({ where: { id } });\n  if (note.userId !== session.user.id) return new Response(null, { status: 403 });\n  return Response.json({});'), 'loose');
is('compared in one branch, changed in another', route('POST', '  const note = await db.note.findUnique({ where: { id } });\n  if (request.headers.get("x-mode") === "a") {\n    if (note.userId !== session.user.id) return new Response(null, { status: 403 });\n  }\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('changed only where they are the same', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  if (note?.userId === session.user.id) {\n    await db.note.delete({ where: { id } });\n  }\n  return Response.json({});'), 'tied');
is('a row that ties the caller to it is looked for first', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  const member = await db.member.findFirst({ where: { teamId: note.teamId, userId: session.user.id } });\n  if (!member) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'tied');
is('and its answer is never looked at', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  const member = await db.member.findFirst({ where: { teamId: note.teamId, userId: session.user.id } });\n  console.log(member);\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('the id is among those of the caller', route('DELETE', '  const mine = await db.note.findMany({ where: { userId: session.user.id } });\n  if (!mine.some((n) => n.id === id)) return new Response(null, { status: 404 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'tied');

const GUARD = "import { db } from './db';\nimport { auth } from './session';\nexport async function assertCanWrite(noteId) {\n  const session = await auth();\n  const note = await db.note.findUnique({ where: { id: noteId } });\n  if (note.userId !== session.user.id) throw new Error('no');\n}\nexport async function mayWrite(userId, noteId) {\n  const note = await db.note.findUnique({ where: { id: noteId } });\n  return note?.userId === userId;\n}\nexport async function exists(userId, noteId) {\n  const note = await db.note.findUnique({ where: { id: noteId } });\n  return note !== null;\n}\n";
const guards = { 'lib/guard.ts': GUARD };
const USE = "import { assertCanWrite, mayWrite, exists } from '../../../../lib/guard';\n";
is('a helper that throws', route('DELETE', '  await assertCanWrite(id);\n  await db.note.delete({ where: { id } });\n  return Response.json({});', guards, USE), 'tied', 'lib/guard.ts:6');
is('a helper that answers yes or no', route('DELETE', '  if (!(await mayWrite(session.user.id, id))) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});', guards, USE), 'tied', 'lib/guard.ts:10');
is('the same, whose answer is never looked at', route('DELETE', '  await mayWrite(session.user.id, id);\n  await db.note.delete({ where: { id } });\n  return Response.json({});', guards, USE), 'loose');
is('a helper that is handed both and asks only if it is there', route('DELETE', '  if (!(await exists(session.user.id, id))) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});', guards, USE), 'loose');
is('a helper that is handed another id', route('DELETE', '  const other = new URL(request.url).searchParams.get("otherId");\n  await assertCanWrite(other);\n  await db.note.delete({ where: { id } });\n  return Response.json({});', guards, USE), 'loose');
is('a helper that is handed what was read with the id', route('PATCH', '  const line = await db.line.findUnique({ where: { id } });\n  await assertCanWrite(line.noteId);\n  await db.line.update({ where: { id }, data: { text: "x" } });\n  return Response.json({});', guards, USE), 'tied', 'lib/guard.ts:6');
is('a helper whose code is not here', route('DELETE', '  if (!(await canWrite(session.user.id, id))) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});', {}, "import { canWrite } from '@acme/access';\n"), 'unsure');
is('the work is done in another file', route('DELETE', '  await remove(id, session.user.id);\n  return Response.json({});', { 'lib/notes.ts': "import { db } from './db';\nexport const remove = (id, userId) => db.note.deleteMany({ where: { id, userId } });\n" }, "import { remove } from '../../../../lib/notes';\n"), 'tied', 'lib/notes.ts:2');
is('there, and handed the caller for nothing', route('DELETE', '  await remove(id, session.user.id);\n  return Response.json({});', { 'lib/notes.ts': "import { db } from './db';\nexport const remove = (id, userId) => db.note.delete({ where: { id } });\n" }, "import { remove } from '../../../../lib/notes';\n"), 'loose');
is('both handed over in one object', route('GET', '  const note = await load({ id, userId: session.user.id });\n  return Response.json(note);', { 'lib/notes.ts': "import { db } from './db';\nexport async function load({ id, userId }) { return db.note.findFirst({ where: { id, userId } }); }\n" }, "import { load } from '../../../../lib/notes';\n"), 'tied');

is('rows of nobody', route('GET', '  return Response.json(await db.product.findUnique({ where: { id } }));'), 'nobody');
is('rows whose parent is somebody\'s', route('DELETE', '  await db.line.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('a person\'s own row by an id that was sent', route('GET', '  return Response.json(await db.user.findUnique({ where: { id } }));'), 'loose');
is('a table nobody declares', route('DELETE', '  await db.secretNote.delete({ where: { id } });\n  return Response.json({});'), 'unsure');
is('a row under a parent that was sent', route('POST', '  await db.line.create({ data: { noteId: id, text: "x" } });\n  return Response.json({});'), 'loose');
is('a row under a parent shown to be the caller\'s', route('POST', '  const note = await db.note.findFirst({ where: { id, userId: session.user.id } });\n  if (!note) return new Response(null, { status: 404 });\n  await db.line.create({ data: { noteId: id, text: "x" } });\n  return Response.json({});'), 'tied');
is('an administrator\'s route', route('DELETE', '  if (session.user.role !== "admin") return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'nothing');
is('no id at all', route('GET', '  return Response.json(await db.note.findMany({ where: { userId: session.user.id } }));'), 'nothing');
is('read to see whether it is there, then changed as the caller\'s', route('DELETE', '  const there = await db.note.findUnique({ where: { id } });\n  if (!there) return new Response(null, { status: 404 });\n  await db.note.deleteMany({ where: { id, userId: session.user.id } });\n  return Response.json({});'), 'tied');

const SERVER = "import express from 'express';\nimport { requireAuth } from './auth.js';\nimport { pool } from './db.js';\nconst app = express();\napp.use(express.json());\n";
const JWT = "import jwt from 'jsonwebtoken';\nexport function requireAuth(req, res, next) {\n  try { req.userId = jwt.verify(req.headers.authorization, process.env.JWT_SECRET).sub; next(); } catch { res.status(401).end(); }\n}\n";
const SQL = 'create table notes (id uuid primary key, user_id uuid not null, body text);\ncreate table lines (id uuid primary key, note_id uuid references notes(id), body text);\ncreate table countries (id int primary key, name text);\n';
const app = (code, more = {}) => ({ 'package.json': '{"dependencies":{"express":"4.21.0"}}', 'src/app.js': `${SERVER}${code}\napp.listen(3000);\n`, 'src/auth.js': JWT, 'src/db.js': "import pg from 'pg';\nexport const pool = new pg.Pool();\n", 'schema.sql': SQL, ...more });
is('SQL that asks for both', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1 and user_id = $2', [req.params.id, req.userId]);\n  res.end();\n});"), 'tied', 'src/app.js:7');
is('SQL that asks for the id', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});"), 'loose');
is('SQL that writes the caller and asks for the id', app("app.put('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('update notes set user_id = $2 where id = $1', [req.params.id, req.userId]);\n  res.end();\n});"), 'loose');
is('SQL read and compared', app("app.get('/notes/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from notes where id = $1', [req.params.id]);\n  if (rows[0].user_id !== req.userId) return res.status(403).end();\n  res.json(rows[0]);\n});"), 'tied', 'src/app.js:8');
is('SQL of a table of nobody', app("app.get('/countries/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from countries where id = $1', [req.params.id]);\n  res.json(rows[0]);\n});"), 'nobody');
is('SQL with a foreign key to a table with an owner', app("app.get('/lines/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from lines where id = $1', [req.params.id]);\n  res.json(rows[0]);\n});"), 'loose');
const OWNS = "async function ownNote(req, res, next) {\n  const { rows } = await pool.query('select * from notes where id = $1', [req.params.id]);\n  if (rows[0]?.user_id !== req.userId) return res.status(403).end();\n  next();\n}\n";
is('a middleware that looks first', app(`${OWNS}app.delete('/notes/:id', requireAuth, ownNote, async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});`), 'tied', 'src/app.js:8');
is('a middleware that looks at another id', app(`${OWNS.replace('params.id', 'params.other')}app.delete('/notes/:id', requireAuth, ownNote, async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});`), 'loose');

const MONGO = { 'src/note.js': "import mongoose from 'mongoose';\nconst schema = new mongoose.Schema({ text: String, owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } });\nexport const Note = mongoose.model('Note', schema);\n" };
const note = (code) => app(`import { Note } from './note.js';\n${code}`, MONGO);
is('Mongoose, compared with equals', note("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  const n = await Note.findById(req.params.id);\n  if (!n.owner.equals(req.userId)) return res.status(403).end();\n  await Note.deleteOne({ _id: req.params.id });\n  res.end();\n});"), 'tied');
is('Mongoose, by the id alone', note("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await Note.findByIdAndDelete(req.params.id);\n  res.end();\n});"), 'loose');

const DRIZZLE = { 'lib/schema.ts': "import { pgTable, uuid, text } from 'drizzle-orm/pg-core';\nexport const users = pgTable('users', { id: uuid('id').primaryKey(), email: text('email') });\nexport const notes = pgTable('notes', { id: uuid('id').primaryKey(), userId: uuid('user_id').references(() => users.id), text: text('text') });\n", 'lib/db.ts': "import { drizzle } from 'drizzle-orm/node-postgres';\nexport const db = drizzle(process.env.DATABASE_URL);\n", 'prisma/schema.prisma': '' };
const D = "import { and, eq, or } from 'drizzle-orm';\nimport { notes } from '../../../../lib/schema';\n";
is('Drizzle, with and()', route('DELETE', '  await db.delete(notes).where(and(eq(notes.id, id), eq(notes.userId, session.user.id)));\n  return Response.json({});', DRIZZLE, D), 'tied');
is('Drizzle, with or()', route('DELETE', '  await db.delete(notes).where(or(eq(notes.id, id), eq(notes.userId, session.user.id)));\n  return Response.json({});', DRIZZLE, D), 'loose');
is('Drizzle, by the id alone', route('PATCH', '  await db.update(notes).set({ userId: session.user.id }).where(eq(notes.id, id));\n  return Response.json({});', DRIZZLE, D), 'loose');

const POLICY = "create table public.notes (id uuid primary key, user_id uuid not null, body text);\nalter table public.notes enable row level security;\ncreate policy own on public.notes for all to authenticated using (auth.uid() = user_id);\n";
const SUPA = (sql) => ({ 'prisma/schema.prisma': '', ...(sql ? { 'supabase/migrations/20250101000000_notes.sql': sql } : {}), 'lib/server.ts': "import { createServerClient } from '@supabase/ssr';\nimport { cookies } from 'next/headers';\nexport async function createClient() { return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { cookies: await cookies() }); }\n", 'lib/admin.ts': "import { createClient } from '@supabase/supabase-js';\nexport const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);\n" });
const asCaller = '  const supabase = await createClient();\n  await supabase.from("notes").delete().eq("id", id);\n  return Response.json({});';
const S1 = "import { createClient } from '../../../../lib/server';\nimport { admin } from '../../../../lib/admin';\n";
is('row security, asked as the caller', route('DELETE', asCaller, SUPA(POLICY), S1), 'tied', 'supabase/migrations/20250101000000_notes.sql:3');
is('row security, asked as the service', route('DELETE', '  await admin.from("notes").delete().eq("id", id);\n  return Response.json({});', SUPA(POLICY), S1), 'loose');
is('a policy that lets everyone', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'true')), S1), 'unsure');
is('row security that is off', route('DELETE', asCaller, SUPA(POLICY.split('\n')[0]), S1), 'loose');
is('policies that are not in the repository', route('DELETE', asCaller, SUPA(''), S1), 'unsure');
is('the service, held to the caller by hand', route('DELETE', '  await admin.from("notes").delete().eq("id", id).eq("user_id", session.user.id);\n  return Response.json({});', SUPA(POLICY), S1), 'tied');

const action = (body) => ({ ...LIB, 'app/page.tsx': "import { remove } from './actions';\nexport default () => <form action={remove} />;\n", 'app/actions.ts': `'use server';\nimport { db } from '../lib/db';\nimport { auth } from '../lib/session';\nexport async function remove(id: string, userId: string) {\n  const session = await auth();\n  if (!session?.user) throw new Error('no');\n${body}\n}\n` });
is('a server action, tied', action('  await db.note.deleteMany({ where: { id, userId: session.user.id } });'), 'tied');
is('a server action that believes the user id it is sent', action('  await db.note.deleteMany({ where: { id, userId } });'), 'loose');
is('a server action that compares the user id it is sent', action('  if (userId !== session.user.id) throw new Error("no");\n  await db.note.deleteMany({ where: { id, userId } });'), 'tied');

// Shapes that a reader could take for a tie, or miss one in.
is('compared, and the refusal is swallowed', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  try {\n    if (note.userId !== session.user.id) throw new Error("no");\n  } catch (e) { console.error(e); }\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('compared the wrong way round', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId === session.user.id) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('compared, or something the request says', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  const { force } = await request.json();\n  if (note.userId !== session.user.id && !force) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('compared, or an administrator', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && session.user.role !== "admin") return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'tied');
is('missing or not theirs', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  if (!note || note.userId !== session.user.id) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'tied');
is('two ids, and one is tied', route('POST', '  const { otherId } = await request.json();\n  await db.note.deleteMany({ where: { id, userId: session.user.id } });\n  await db.note.delete({ where: { id: otherId } });\n  return Response.json({});'), 'loose');
is('only some are asked', route('DELETE', '  const where = { id };\n  if (session.user.role !== "admin") where.userId = session.user.id;\n  await db.note.deleteMany({ where });\n  return Response.json({});'), 'tied');
is('only a mode the request asks for is held', route('DELETE', '  const where = { id };\n  if (request.headers.get("x-mode")) where.userId = session.user.id;\n  await db.note.deleteMany({ where });\n  return Response.json({});'), 'loose');
is('compared with a header', route('DELETE', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== request.headers.get("x-user-id")) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('the caller\'s own row by a sent id', route('PATCH', '  if (id !== session.user.id) return new Response(null, { status: 403 });\n  await db.user.update({ where: { id }, data: { email: "x" } });\n  return Response.json({});'), 'tied');
is('everything in one transaction', route('DELETE', '  await db.$transaction(async (tx) => {\n    const note = await tx.note.findUnique({ where: { id } });\n    if (note.userId !== session.user.id) throw new Error("no");\n    await tx.note.delete({ where: { id } });\n  });\n  return Response.json({});'), 'tied');
is('the parent of the row is held to the caller', route('DELETE', '  await db.line.deleteMany({ where: { id, note: { userId: session.user.id } } });\n  return Response.json({});'), 'tied');
is('a list of ids', route('POST', '  const { ids } = await request.json();\n  await db.note.deleteMany({ where: { id: { in: ids } } });\n  return Response.json({});'), 'loose');
is('a loop over what was sent', route('POST', '  const { items } = await request.json();\n  for (const item of items) await db.note.update({ where: { id: item.id }, data: { text: item.text } });\n  return Response.json({});'), 'loose');
is('a loop over what was sent, each compared', route('POST', '  const { items } = await request.json();\n  for (const item of items) {\n    const note = await db.note.findUnique({ where: { id: item.id } });\n    if (note?.userId !== session.user.id) continue;\n    await db.note.update({ where: { id: item.id }, data: { text: item.text } });\n  }\n  return Response.json({});'), 'tied');
is('team rows held to the caller\'s own team', route('GET', '  const member = await db.member.findFirst({ where: { userId: session.user.id } });\n  return Response.json(await db.note.findFirst({ where: { id, teamId: member.teamId } }));'), 'tied');
is('team rows held to a team that was sent', route('GET', '  const teamId = new URL(request.url).searchParams.get("teamId");\n  return Response.json(await db.note.findFirst({ where: { id, teamId } }));'), 'loose');

// Helpers that answer in their own way.
const helper = (body) => ({ 'lib/gate.ts': `import { db } from './db';\nimport { auth } from './session';\nexport async function gate(noteId) {\n  const session = await auth();\n  const note = await db.note.findUnique({ where: { id: noteId } });\n${body}\n}\n` });
const GATE = "import { gate } from '../../../../lib/gate';\n";
const gone = '  await db.note.delete({ where: { id } });\n  return Response.json({});';
const OBJECT = helper('  if (!note || note.userId !== session.user.id) return { ok: false, error: "no" };\n  return { ok: true, note };');
is('a helper that answers with ok', route('DELETE', `  const got = await gate(id);\n  if (!got.ok) return new Response(null, { status: 403 });\n${gone}`, OBJECT, GATE), 'tied', 'lib/gate.ts:6');
is('the same, taken apart', route('DELETE', `  const { ok } = await gate(id);\n  if (!ok) return new Response(null, { status: 403 });\n${gone}`, OBJECT, GATE), 'tied');
is('the same, asked for its error', route('DELETE', `  const got = await gate(id);\n  if (got.error) return new Response(null, { status: 403 });\n${gone}`, OBJECT, GATE), 'tied');
is('the same, asked with in', route('DELETE', `  const got = await gate(id);\n  if ("error" in got) return new Response(null, { status: 403 });\n${gone}`, OBJECT, GATE), 'tied');
is('the same, asked only whether it answered', route('DELETE', `  const got = await gate(id);\n  if (!got) return new Response(null, { status: 403 });\n${gone}`, OBJECT, GATE), 'loose');
is('the same, asked the wrong way round', route('DELETE', `  const got = await gate(id);\n  if (got.ok) return new Response(null, { status: 403 });\n${gone}`, OBJECT, GATE), 'loose');
const REFUSAL = helper('  if (note.userId !== session.user.id) return Response.json({}, { status: 403 });\n  return null;');
is('a helper that hands back a refusal or null', route('DELETE', `  const denied = await gate(id);\n  if (denied) return denied;\n${gone}`, REFUSAL, GATE), 'tied');
is('a refusal that nobody hands on', route('DELETE', `  await gate(id);\n${gone}`, REFUSAL, GATE), 'loose');
const EITHER = helper('  if (note.userId !== session.user.id) return new Response(null, { status: 403 });\n  return { note };');
is('a helper that hands back a Response or the row', route('DELETE', `  const got = await gate(id);\n  if (got instanceof Response) return got;\n${gone}`, EITHER, GATE), 'tied');
const ROW = helper('  if (note.userId !== session.user.id) return null;\n  return note;');
is('a helper that hands back the row or null', route('DELETE', `  const note = await gate(id);\n  if (!note) return new Response(null, { status: 404 });\n${gone}`, ROW, GATE), 'tied');
is('and its row is the answer', route('GET', '  return Response.json(await gate(id));', ROW, GATE), 'tied');
is('a helper with a way round its check', route('DELETE', `  if (!(await gate(id))) return new Response(null, { status: 404 });\n${gone}`, helper('  if (note.text === "x") return true;\n  if (note.userId !== session.user.id) return false;\n  return true;'), GATE), 'loose');
is('a helper that throws, or comes back early', route('DELETE', `  await gate(id);\n${gone}`, helper('  if (!note) return;\n  if (note.text === "x") return;\n  if (note.userId !== session.user.id) throw new Error("no");'), GATE), 'loose');
is('a flag set where they are the same', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  let mine = false;\n  if (note.userId === session.user.id) mine = true;\n  if (!mine) return new Response(null, { status: 403 });\n${gone}`), 'tied');
is('a flag that starts as yes', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  let mine = true;\n  if (note.userId === session.user.id) mine = true;\n  if (!mine) return new Response(null, { status: 403 });\n${gone}`), 'loose');
is('a middleware with a second way through', app(`async function ownNote(req, res, next) {\n  if (req.query.fast) return next();\n  const { rows } = await pool.query('select * from notes where id = $1', [req.params.id]);\n  if (rows[0]?.user_id !== req.userId) return res.status(403).end();\n  next();\n}\napp.delete('/notes/:id', requireAuth, ownNote, async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});`), 'loose');
is('a middleware that keeps what it found on the request', app(`async function loadNote(req, res, next) {\n  const { rows } = await pool.query('select * from notes where id = $1', [req.params.id]);\n  req.note = rows[0];\n  next();\n}\napp.delete('/notes/:id', requireAuth, loadNote, async (req, res) => {\n  if (req.note.user_id !== req.userId) return res.status(403).end();\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});`), 'tied');
is('a service class', route('DELETE', '  await notes.remove(session.user.id, id);\n  return Response.json({});', { 'lib/notes.ts': "import { db } from './db';\nclass Notes {\n  async own(userId, id) {\n    const note = await db.note.findUnique({ where: { id } });\n    if (note.userId !== userId) throw new Error('no');\n    return note;\n  }\n  async remove(userId, id) {\n    await this.own(userId, id);\n    await db.note.delete({ where: { id } });\n  }\n}\nexport const notes = new Notes();\n" }, "import { notes } from '../../../../lib/notes';\n"), 'tied');
is('SQL in a template', { ...route('DELETE', '  await sql`delete from notes where id = ${id} and user_id = ${session.user.id}`;\n  return Response.json({});', { 'prisma/schema.prisma': '', 'schema.sql': SQL }, "import { sql } from '@vercel/postgres';\n") }, 'tied');
is('SQL in a template, by the id alone', { ...route('DELETE', '  await sql`delete from notes where id = ${id}`;\n  return Response.json({});', { 'prisma/schema.prisma': '', 'schema.sql': SQL }, "import { sql } from '@vercel/postgres';\n") }, 'loose');
is('SQL with or between the id and the caller', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1 or user_id = $2', [req.params.id, req.userId]);\n  res.end();\n});"), 'loose');

is('a helper that has nothing to do where there is no row', route('DELETE', `  await gate(id);\n${gone}`, helper('  if (!note) return;\n  if (note.userId !== session.user.id) throw new Error("no");'), GATE), 'tied', 'lib/gate.ts:7');
is('a row that is not there, and nothing else asked', route('DELETE', `  if (!(await db.note.findUnique({ where: { id } }))) return new Response(null, { status: 404 });\n${gone}`), 'loose');

const ORDER = { 'src/order.js': "import { pool } from './db.js';\nconst set = (table, id, values) => pool.save(table, id, values);\nexport class Order { static update(id, values) { return set('orders', id, values); } static async take(id, by) { await pool.query('delete from notes where id = $1 and user_id = $2', [id, by]); } }\n", 'schema.sql': `${SQL}create table orders (id uuid primary key, user_id uuid not null);\n` };
const order = (code) => app(`import { Order } from './order.js';\n${code}`, ORDER);
is('a model of its own, by an id', order("app.post('/orders/:id/cancel', requireAuth, async (req, res) => { await Order.update(req.params.id, { status: 'x' }); res.end(); });"), 'loose');
is('a model of its own, whose code holds the row', order("app.post('/notes/:id/take', requireAuth, async (req, res) => { await Order.take(req.params.id, req.userId); res.end(); });"), 'tied');
is('a word that was sent goes to code that is not here', route('POST', '  const { text } = await request.json();\n  await summarize(text);\n  return Response.json({});', {}, "import { summarize } from '@acme/words';\n"), 'nothing');
is('an id goes to code that is not here', route('POST', '  await archive(id);\n  return Response.json({});', {}, "import { archive } from '../../../../lib/missing';\n"), 'unsure');
is('a route after one like that says nothing of it', app("import { archive } from './missing.js';\napp.post('/a/:id', requireAuth, async (req, res) => { await pool.query('select 1 from notes'); archive(req.params.id); res.end(); });\napp.post('/b', requireAuth, async (req, res) => { await pool.query('delete from notes where user_id = $1', [req.userId]); res.end(); });"), 'unsure');

// Ties that look real and are not, and one that looks like none and is.
is('the owner is what the body says', route('DELETE', `  const { userId } = await request.json();\n  await db.note.deleteMany({ where: { id, userId } });\n  return Response.json({});`), 'loose');
is('the owner is what the body says, compared', route('DELETE', `  const { userId } = await request.json();\n  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== userId) return new Response(null, { status: 403 });\n${gone}`), 'loose');
is('the body, before the session', route('DELETE', '  const { userId } = await request.json();\n  const owner = userId ?? session.user.id;\n  await db.note.deleteMany({ where: { id, userId: owner } });\n  return Response.json({});'), 'loose');
is('compared with a column the table does not have', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from notes where id = $1', [req.params.id]);\n  if (rows[0].ownerId != req.userId) return res.status(403).end();\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});"), 'unsure');
is('compared only where the row has an owner', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId && note.userId != session.user.id) return new Response(null, { status: 403 });\n${gone}`), 'unsure');
is('compared with undefined', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId == undefined) return new Response(null, { status: 403 });\n${gone}`), 'loose');
is('two rows compared with each other', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  const owner = await db.user.findUnique({ where: { id: note.userId } });\n  if (note.userId !== owner.id) return new Response(null, { status: 403 });\n${gone}`), 'loose');
is('the check stands after the write', route('PATCH', '  const { text } = await request.json();\n  await db.note.update({ where: { id }, data: { text } });\n  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id) return new Response(null, { status: 403 });\n  return Response.json(note);'), 'loose');
is('a helper that is asked after the write', route('DELETE', '  await db.note.delete({ where: { id } });\n  await assertCanWrite(id);\n  return Response.json({});', guards, USE), 'loose');
is('SQL with the caller in an or', app("app.get('/notes/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from notes where id = $1 and (user_id = $2 or body is not null)', [req.params.id, req.userId]);\n  res.json(rows[0]);\n});"), 'loose');
is('SQL with the caller in one half of an or', app("app.get('/notes/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from notes where id = $1 or (id = $1 and user_id = $2)', [req.params.id, req.userId]);\n  res.json(rows[0]);\n});"), 'loose');
is('the caller in an or beside the id', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, OR: [{ userId: session.user.id }, { text: { not: "" } }] } }));'), 'loose');
is('an update whose count nobody looks at', app("app.put('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('update notes set body = $1 where id = $2 and user_id = $3', [req.body.text, req.params.id, req.userId]);\n  res.json({ ok: true });\n});"), 'tied', 'src/app.js:7');

// Found by reading the code for wrong answers.
const LIKES = { 'prisma/schema.prisma': `${LIB['prisma/schema.prisma']}model Like {\n  id String @id\n  noteId String\n  userId String\n}\n` };
is('two reads at once, and only the second is the caller\'s', route('GET', '  const [note, like] = await Promise.all([\n    db.note.findUnique({ where: { id } }),\n    db.like.findFirst({ where: { noteId: id, userId: session.user.id } }),\n  ]);\n  if (!note) return new Response(null, { status: 404 });\n  return Response.json({ note, liked: !!like });', LIKES), 'loose');
is('two reads at once, and the first is compared', route('GET', '  const [note, like] = await Promise.all([\n    db.note.findUnique({ where: { id } }),\n    db.like.findFirst({ where: { noteId: id, userId: session.user.id } }),\n  ]);\n  if (note?.userId !== session.user.id) return new Response(null, { status: 404 });\n  return Response.json({ note, liked: !!like });', LIKES), 'tied');
const get = (sql) => app(`app.get('/notes/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('${sql}', [req.params.id, req.userId]);\n  res.json(rows[0]);\n});`);
is('the caller in a left join', get('select n.*, l.id as liked from notes n left join likes l on l.note_id = n.id and l.user_id = $2 where n.id = $1'), 'loose');
is('the caller in a join that has to match', get('select n.* from notes n join members m on m.team_id = n.team_id and m.user_id = $2 where n.id = $1'), 'tied');
is('the caller in a query among the columns', get('select n.*, (select count(*) from likes l where l.note_id = n.id and l.user_id = $2) as liked from notes n where n.id = $1'), 'loose');
is('Drizzle, the caller in a left join', route('GET', '  return Response.json(await db.select().from(notes).leftJoin(likes, and(eq(likes.noteId, notes.id), eq(likes.userId, session.user.id))).where(eq(notes.id, id)));', { ...DRIZZLE, 'lib/schema.ts': `${DRIZZLE['lib/schema.ts']}export const likes = pgTable('likes', { id: uuid('id').primaryKey(), noteId: uuid('note_id'), userId: uuid('user_id') });\n` }, D.replace('{ notes }', '{ notes, likes }')), 'loose');
is('a policy that asks only for a session', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'auth.uid() is not null')), S1), 'unsure');
is('a policy with a way round', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'auth.uid() = user_id or true')), S1), 'unsure');
is('a policy that holds only what is written', route('DELETE', asCaller, SUPA(POLICY.replace('using (auth.uid() = user_id)', 'using (true) with check (auth.uid() = user_id)')), S1), 'unsure');
is('a policy through a table of members', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'exists (select 1 from members m where m.note_id = notes.id and m.user_id = auth.uid())')), S1), 'tied');
is('a list that is there even when it is empty', route('DELETE', '  const { data } = await admin.from("notes").select().eq("id", id).eq("user_id", session.user.id);\n  if (!data) return new Response(null, { status: 404 });\n  await admin.from("notes").delete().eq("id", id);\n  return Response.json({});', SUPA(POLICY), S1), 'loose');
is('one row of it, asked for with single', route('DELETE', '  const { data } = await admin.from("notes").select().eq("id", id).eq("user_id", session.user.id).single();\n  if (!data) return new Response(null, { status: 404 });\n  await admin.from("notes").delete().eq("id", id);\n  return Response.json({});', SUPA(POLICY), S1), 'tied');
const all = '  await db.note.deleteMany({ where: { id: { in: ids } } });\n  return Response.json({});';
is('one of many is enough', route('POST', `  const { ids } = await request.json();\n  const mine = await db.note.findMany({ where: { id: { in: ids }, userId: session.user.id } });\n  if (!mine.length) return new Response(null, { status: 404 });\n${all}`), 'loose');
is('as many as were asked for', route('POST', `  const { ids } = await request.json();\n  const mine = await db.note.findMany({ where: { id: { in: ids }, userId: session.user.id } });\n  if (mine.length !== ids.length) return new Response(null, { status: 404 });\n${all}`), 'tied');
is('two ids changed, one of them shown', route('POST', '  const { sourceId, targetId } = await request.json();\n  const note = await db.note.findUnique({ where: { id: sourceId } });\n  if (note?.userId !== session.user.id) return new Response(null, { status: 403 });\n  await db.note.deleteMany({ where: { id: { in: [sourceId, targetId] } } });\n  return Response.json({});'), 'loose');
is('any that is somebody else\'s refuses all', route('POST', `  const { ids } = await request.json();\n  const notes = await db.note.findMany({ where: { id: { in: ids } } });\n  if (notes.some((n) => n.userId !== session.user.id)) return new Response(null, { status: 403 });\n${all}`), 'tied');
is('every one has to be the caller\'s', route('POST', `  const { ids } = await request.json();\n  const notes = await db.note.findMany({ where: { id: { in: ids } } });\n  if (!notes.every((n) => n.userId === session.user.id)) return new Response(null, { status: 403 });\n${all}`), 'tied');
is('one that is the caller\'s lets all through', route('POST', `  const { ids } = await request.json();\n  const notes = await db.note.findMany({ where: { id: { in: ids } } });\n  if (!notes.some((n) => n.userId === session.user.id)) return new Response(null, { status: 403 });\n${all}`), 'loose');
is('a loop that refuses at the first', route('POST', `  const { ids } = await request.json();\n  const notes = await db.note.findMany({ where: { id: { in: ids } } });\n  for (const n of notes) {\n    if (n.userId !== session.user.id) return new Response(null, { status: 403 });\n  }\n${all}`), 'tied');
is('a loop that only passes over', route('POST', `  const { ids } = await request.json();\n  const notes = await db.note.findMany({ where: { id: { in: ids } } });\n  for (const n of notes) {\n    if (n.userId !== session.user.id) continue;\n  }\n${all}`), 'loose');
is('a guard nobody waits for', route('DELETE', `  if (!mayWrite(session.user.id, id)) return new Response(null, { status: 403 });\n${gone}`, guards, USE), 'loose');
is('a guard that throws after nobody waited', route('DELETE', `  assertCanWrite(id);\n${gone}`, guards, USE), 'loose');
is('a guard whose refusal is caught', route('DELETE', `  await assertCanWrite(id).catch(() => null);\n${gone}`, guards, USE), 'loose');
const PUBLIC = { 'prisma/schema.prisma': LIB['prisma/schema.prisma'].replace('  text String\n  userId', '  text String\n  isPublic Boolean\n  userId') };
is('theirs or public, and then deleted', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && !note.isPublic) return new Response(null, { status: 403 });\n${gone}`, PUBLIC), 'loose');
is('theirs or public, and then shown', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && !note.isPublic) return new Response(null, { status: 404 });\n  return Response.json(note);', PUBLIC), 'tied');
is('theirs or public in the query of a change', route('DELETE', '  await db.note.deleteMany({ where: { id, OR: [{ userId: session.user.id }, { isPublic: true }] } });\n  return Response.json({});', PUBLIC), 'loose');
is('theirs or public in the query of a read', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, OR: [{ userId: session.user.id }, { isPublic: true }] } }));', PUBLIC), 'tied');
is('Drizzle, a table whose parent has an owner', route('DELETE', '  await db.delete(lines).where(eq(lines.id, id));\n  return Response.json({});', { ...DRIZZLE, 'lib/schema.ts': `${DRIZZLE['lib/schema.ts']}export const lines = pgTable('lines', { id: uuid('id').primaryKey(), noteId: uuid('note_id').references(() => notes.id), text: text('text') });\n` }, D.replace('{ notes }', '{ notes, lines }')), 'loose');
is('a team, by an id that was sent', route('DELETE', '  await db.team.delete({ where: { id } });\n  return Response.json({});'), 'loose');
const MESSAGE = { 'prisma/schema.prisma': 'model User {\n  id String @id\n  sent Message[]\n}\nmodel Message {\n  id String @id\n  text String\n  senderId String\n  sender User @relation(fields: [senderId], references: [id])\n}\n' };
is('an owner under another name', route('DELETE', '  await db.message.delete({ where: { id } });\n  return Response.json({});', MESSAGE), 'loose');
is('and compared with it', route('DELETE', '  const m = await db.message.findUnique({ where: { id } });\n  if (m.senderId !== session.user.id) return new Response(null, { status: 403 });\n  await db.message.delete({ where: { id } });\n  return Response.json({});', MESSAGE), 'tied');
is('SQL, an owner that only its reference tells', app("app.delete('/m/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from messages where id = $1', [req.params.id]);\n  res.end();\n});", { 'schema.sql': 'create table messages (id uuid primary key, sender_id uuid references auth.users(id), body text);\n' }), 'loose');
is('the answer stands in then()', note("app.get('/notes/:id', requireAuth, (req, res) => {\n  Note.findById(req.params.id).then((n) => res.json(n));\n});"), 'loose');
is('and is compared there', note("app.get('/notes/:id', requireAuth, (req, res) => {\n  Note.findById(req.params.id).then((n) => {\n    if (String(n.owner) !== req.userId) return res.status(403).end();\n    res.json(n);\n  });\n});"), 'tied');
is('the answer stands in a callback', app("app.get('/notes/:id', requireAuth, (req, res) => {\n  pool.query('select * from notes where id = $1', [req.params.id], (err, result) => res.json(result.rows[0]));\n});"), 'loose');
is('the change stands in then()', note("app.delete('/notes/:id', requireAuth, (req, res) => {\n  Note.findById(req.params.id).then(() => Note.deleteOne({ _id: req.params.id })).then(() => res.end());\n});"), 'loose');
is('only one field is for administrators', route('PATCH', '  const body = await request.json();\n  if (body.status === "approved" && session.user.role !== "admin") return new Response(null, { status: 403 });\n  await db.note.update({ where: { id }, data: { text: body.text } });\n  return Response.json({});'), 'loose');
is('administrators are the ones turned away', route('PATCH', '  if (session.user.role === "admin") return new Response(null, { status: 403 });\n  await db.note.update({ where: { id }, data: { text: "x" } });\n  return Response.json({});'), 'loose');
is('a document changed and saved', note("app.put('/notes/:id', requireAuth, async (req, res) => {\n  const n = await Note.findById(req.params.id);\n  n.text = req.body.text;\n  await n.save();\n  res.json({ ok: true });\n});"), 'loose');
is('compared before it is saved', note("app.put('/notes/:id', requireAuth, async (req, res) => {\n  const n = await Note.findById(req.params.id);\n  if (n.owner.toString() !== req.userId) return res.status(403).end();\n  n.text = req.body.text;\n  await n.save();\n  res.json({ ok: true });\n});"), 'tied');
is('a document that deletes itself', note("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  const n = await Note.findById(req.params.id);\n  await n.deleteOne();\n  res.json({ ok: true });\n});"), 'loose');
is('the id is cut out of the address', route('DELETE', '  const noteId = new URL(request.url).pathname.split("/").pop();\n  await db.note.delete({ where: { id: noteId } });\n  return Response.json({});'), 'loose');
is('a team that a header names', route('GET', '  return Response.json(await db.note.findMany({ where: { teamId: request.headers.get("x-team-id") } }));'), 'loose');
is('Supabase, an upsert with a sent id', route('PUT', '  const { text } = await request.json();\n  await admin.from("notes").upsert({ id, text, user_id: session.user.id });\n  return Response.json({});', SUPA(POLICY), S1), 'loose');
is('Drizzle, an insert that writes over', route('PUT', '  await db.insert(notes).values({ id, userId: session.user.id, text: "x" }).onConflictDoUpdate({ target: notes.id, set: { text: "x" } });\n  return Response.json({});', DRIZZLE, D), 'loose');
is('a read that throws where it is not theirs', route('DELETE', `  await db.note.findFirstOrThrow({ where: { id, userId: session.user.id } });\n${gone}`), 'tied');

// Whoever runs the place gets to every row, and only they may be let by.
is('an administrator, asked by a function', route('DELETE', `  if (!isAdmin(session.user)) return new Response(null, { status: 403 });\n${gone}`, {}, "import { isAdmin } from '@acme/roles';\n"), 'nothing');
is('an administrator, or the owner', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (!isAdmin(session.user) && note.userId !== session.user.id) return new Response(null, { status: 403 });\n${gone}`, {}, "import { isAdmin } from '@acme/roles';\n"), 'tied');
is('a helper that throws unless an administrator asks', route('DELETE', `  await requireAdmin();\n${gone}`, {}, "import { requireAdmin } from '@acme/roles';\n"), 'nothing');
is('one of a list of roles', route('DELETE', `  if (!['admin', 'support'].includes(session.user.role)) return new Response(null, { status: 403 });\n${gone}`), 'nothing');
is('a role read from the database', route('DELETE', `  const me = await db.user.findUnique({ where: { id: session.user.id } });\n  if (me.role !== 'admin') return new Response(null, { status: 403 });\n${gone}`), 'nothing');
is('a role that the request says', route('DELETE', `  const { role } = await request.json();\n  if (role !== 'admin') return new Response(null, { status: 403 });\n${gone}`), 'loose');
is('an administrator asked for too late', route('DELETE', '  await db.note.delete({ where: { id } });\n  if (session.user.role !== "admin") return new Response(null, { status: 403 });\n  return Response.json({});'), 'loose');
is('a guard for each of many', route('POST', `  const { ids } = await request.json();\n  for (const one of ids) await assertCanWrite(one);\n${all}`, guards, USE), 'tied');
is('a guard for the first of many', route('POST', `  const { ids } = await request.json();\n  await assertCanWrite(ids[0]);\n${all}`, guards, USE), 'loose');
is('several guards at once', route('DELETE', `  await Promise.all([assertCanWrite(id), assertCanWrite(id)]);\n${gone}`, guards, USE), 'tied');
is('members of a team, and the caller among them', route('DELETE', '  const members = await db.member.findMany({ where: { teamId: id } });\n  if (!members.some((m) => m.userId === session.user.id)) return new Response(null, { status: 403 });\n  await db.team.delete({ where: { id } });\n  return Response.json({});'), 'tied');
is('an answer that hides what is not theirs', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  return note.userId === session.user.id ? Response.json(note) : new Response(null, { status: 404 });'), 'tied');
is('an answer that hides it the wrong way round', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  return note.userId === session.user.id ? new Response(null, { status: 404 }) : Response.json(note);'), 'loose');

is('compared where there is a caller, who has to be there', route('DELETE', `  const user = session.user;\n  if (user) {\n    const note = await db.note.findUnique({ where: { id } });\n    if (note.userId !== user.id) return new Response(null, { status: 403 });\n  }\n${gone}`), 'tied');
is('compared where there is a row', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note) {\n    if (note.userId !== session.user.id) return new Response(null, { status: 403 });\n  }\n${gone}`), 'tied');
is('compared only for some callers', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (session.user.plan === 'free') {\n    if (note.userId !== session.user.id) return new Response(null, { status: 403 });\n  }\n${gone}`), 'loose');
is('compared only for callers with a mark', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (session.user.trial) {\n    if (note.userId !== session.user.id) return new Response(null, { status: 403 });\n  }\n${gone}`), 'loose');

// Found by a second reading.
const SERVICE = { ...SUPA(POLICY), 'lib/service.ts': "import { createClient } from '@supabase/supabase-js';\nexport function getSupabaseAdmin() { return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY); }\n" };
is('a client called admin is no administrator', route('DELETE', '  const supabase = getSupabaseAdmin();\n  if (!supabase) return new Response(null, { status: 500 });\n  await supabase.from("notes").delete().eq("id", id);\n  return Response.json({});', SERVICE, "import { getSupabaseAdmin } from '../../../../lib/service';\n"), 'loose');
const ROLES = { 'lib/roles.ts': "import { db } from './db';\nexport async function checkAdmin(userId) {\n  const user = await db.user.findUnique({ where: { id: userId } });\n  return user?.role === 'admin';\n}\nexport async function requireAdmin(userId) {\n  if (!(await checkAdmin(userId))) throw new Error('no');\n}\n" };
const USEROLES = "import { checkAdmin, requireAdmin } from '../../../../lib/roles';\n";
is('an administrator asked for and not refused', route('PATCH', '  const isAdmin = await checkAdmin(session.user.id);\n  await db.note.update({ where: { id }, data: { text: "x", pinned: isAdmin } });\n  return Response.json({});', ROLES, USEROLES), 'loose');
is('an administrator asked for and refused', route('DELETE', `  if (!(await checkAdmin(session.user.id))) return new Response(null, { status: 403 });\n${gone}`, ROLES, USEROLES), 'nothing');
is('an administrator that a helper insists on', route('DELETE', `  await requireAdmin(session.user.id);\n${gone}`, ROLES, USEROLES), 'nothing');
is('a list of roles with everybody in it', route('DELETE', `  if (!['admin', 'member'].includes(session.user.role)) return new Response(null, { status: 403 });\n${gone}`), 'loose');
is('a middleware for a list of roles with everybody in it', app("app.delete('/notes/:id', requireAuth, authorize('admin', 'user'), async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});", { 'src/roles.js': 'export const x = 1;\n' }), 'loose');
is('an administrator of some team', route('DELETE', '  const me = await db.member.findFirst({ where: { userId: session.user.id } });\n  if (me?.role !== "admin") return new Response(null, { status: 403 });\n  await db.member.delete({ where: { id } });\n  return Response.json({});'), 'loose');
is('somebody looked up by a sent id is not the caller', route('GET', '  const user = await clerkClient.users.getUser(id);\n  return Response.json(await db.note.findMany({ where: { userId: user.id } }));', {}, "import { clerkClient } from '@clerk/nextjs/server';\n"), 'loose');
is('or something many callers have', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && session.user.plan !== "pro") return new Response(null, { status: 403 });\n${gone}`), 'unsure');
is('held only for viewers, in the query', route('DELETE', '  await db.note.deleteMany({ where: { id, ...(session.user.role === "viewer" ? { userId: session.user.id } : {}) } });\n  return Response.json({});'), 'loose');
const LOCK = { 'prisma/schema.prisma': `${LIB['prisma/schema.prisma']}model Lock {\n  id String @id\n  noteId String\n  userId String\n}\n` };
const write = '  await db.note.update({ where: { id }, data: { text: "x" } });\n  return Response.json({});';
is('a row of another table, compared where there is one', route('PATCH', `  const lock = await db.lock.findFirst({ where: { noteId: id } });\n  if (lock && lock.userId !== session.user.id) return new Response(null, { status: 423 });\n${write}`, LOCK), 'loose');
is('the same, one inside the other', route('PATCH', `  const lock = await db.lock.findFirst({ where: { noteId: id } });\n  if (lock) {\n    if (lock.userId !== session.user.id) return new Response(null, { status: 423 });\n  }\n${write}`, LOCK), 'loose');
is('all rows of another table, of which there may be none', route('PATCH', `  const locks = await db.lock.findMany({ where: { noteId: id } });\n  for (const s of locks) {\n    if (s.userId !== session.user.id) return new Response(null, { status: 423 });\n  }\n${write}`, LOCK), 'loose');
is('the same, with some', route('PATCH', `  const locks = await db.lock.findMany({ where: { noteId: id } });\n  if (locks.some((s) => s.userId !== session.user.id)) return new Response(null, { status: 423 });\n${write}`, LOCK), 'loose');
is('a row of another table that has to be there', route('PATCH', `  const lock = await db.lock.findFirst({ where: { noteId: id } });\n  if (lock?.userId !== session.user.id) return new Response(null, { status: 423 });\n${write}`, LOCK), 'tied');
is('compared only for callers with a team', route('DELETE', `  const { teamId } = session.user;\n  if (teamId) {\n    const note = await db.note.findUnique({ where: { id } });\n    if (note.teamId !== teamId) return new Response(null, { status: 403 });\n  }\n${gone}`), 'loose');
is('the same in one line', route('DELETE', `  const { teamId } = session.user;\n  const note = await db.note.findUnique({ where: { id } });\n  if (teamId && note.teamId !== teamId) return new Response(null, { status: 403 });\n${gone}`), 'unsure');
is('found as theirs or public, changed by the row\'s id', route('PATCH', '  const note = await db.note.findFirst({ where: { id, OR: [{ userId: session.user.id }, { isPublic: true }] } });\n  if (!note) return new Response(null, { status: 404 });\n  await db.note.update({ where: { id: note.id }, data: { text: "x" } });\n  return Response.json({});', PUBLIC), 'loose');
is('found as theirs, changed by the row\'s id', route('PATCH', '  const note = await db.note.findFirst({ where: { id, userId: session.user.id } });\n  if (!note) return new Response(null, { status: 404 });\n  await db.note.update({ where: { id: note.id }, data: { text: "x" } });\n  return Response.json({});'), 'tied');
const lines = '  await db.line.deleteMany({ where: { noteId: id } });\n  return Response.json({});';
is('a count that is there even at nought', route('DELETE', `  const deleted = await db.note.deleteMany({ where: { id, userId: session.user.id } });\n  if (!deleted) return new Response(null, { status: 404 });\n${lines}`), 'loose');
is('the count itself', route('DELETE', `  const deleted = await db.note.deleteMany({ where: { id, userId: session.user.id } });\n  if (deleted.count === 0) return new Response(null, { status: 404 });\n${lines}`), 'tied');
is('a change that throws where it is not theirs', route('DELETE', `  await db.note.delete({ where: { id, userId: session.user.id } });\n${lines}`), 'tied');
is('a query nobody waits for', route('DELETE', `  const note = db.note.findFirst({ where: { id, userId: session.user.id } });\n  if (!note) return new Response(null, { status: 404 });\n${gone}`), 'loose');
is('SQL, one of many is enough', app("app.post('/notes/delete', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select id from notes where id = any($1) and user_id = $2', [req.body.ids, req.userId]);\n  if (!rows.length) return res.status(404).end();\n  await pool.query('delete from notes where id = any($1)', [req.body.ids]);\n  res.end();\n});"), 'loose');
is('SQL, no row and so no change', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select id from notes where id = $1 and user_id = $2', [req.params.id, req.userId]);\n  if (!rows.length) return res.status(404).end();\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});"), 'tied');
is('a policy that asks for a profile and not whose the row is', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'exists (select 1 from profiles p where p.id = auth.uid())')), S1), 'unsure');
is('a policy that asks for a member of anything', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'auth.uid() in (select user_id from team_members)')), S1), 'unsure');
is('a policy that asks for a member of the row\'s team', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'team_id in (select team_id from team_members where user_id = (select auth.uid()))')), S1), 'tied');
is('a query inside new Promise', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await new Promise((resolve, reject) => pool.query('delete from notes where id = $1', [req.params.id], (err) => (err ? reject(err) : resolve())));\n  res.end();\n});"), 'loose');
is('Prisma, people on both sides with no table between', route('DELETE', '  await db.chat.delete({ where: { id } });\n  return Response.json({});', { 'prisma/schema.prisma': 'model User {\n  id String @id\n  chats Chat[]\n}\nmodel Chat {\n  id String @id\n  title String\n  users User[]\n}\n' }), 'loose');
is('a guard for each, all at once', route('POST', `  const { ids } = await request.json();\n  await Promise.all(ids.map((one) => assertCanWrite(one)));\n${all}`, guards, USE), 'tied');
is('a guard for each, and nobody waits', route('POST', `  const { ids } = await request.json();\n  ids.map((one) => assertCanWrite(one));\n${all}`, guards, USE), 'loose');
is('a guard for some, all at once', route('POST', `  const { ids } = await request.json();\n  await Promise.all(ids.map(async (one) => { if (one === 'x') return; await assertCanWrite(one); }));\n${all}`, guards, USE), 'loose');
is('better-sqlite3, one row or none', app("app.delete('/notes/:id', requireAuth, (req, res) => {\n  const note = pool.prepare('select * from notes where id = ? and user_id = ?').get(req.params.id, req.userId);\n  if (!note) return res.status(404).end();\n  pool.prepare('delete from notes where id = ?').run(req.params.id);\n  res.end();\n});", { 'src/db.js': "import Database from 'better-sqlite3';\nexport const pool = new Database('app.db');\n" }), 'tied');
is('better-sqlite3, a list that is always there', app("app.delete('/notes/:id', requireAuth, (req, res) => {\n  const note = pool.prepare('select * from notes where id = ? and user_id = ?').all(req.params.id, req.userId);\n  if (!note) return res.status(404).end();\n  pool.prepare('delete from notes where id = ?').run(req.params.id);\n  res.end();\n});", { 'src/db.js': "import Database from 'better-sqlite3';\nexport const pool = new Database('app.db');\n" }), 'loose');

// "Nobody's" needs proof that no column names an owner, "not tied" that one does.
const book = (columns, more = '') => app("app.delete('/books/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from books where id = $1', [req.params.id]);\n  res.end();\n});", { 'schema.sql': `create table books (id uuid primary key, title text, ${columns});\n${more}` });
is('nothing that could name an owner', book('pages int'), 'nobody');
is('an author who may be a name on a cover', book('author text'), 'unsure');
is('an address of somebody', book('contact_email text'), 'unsure');
is('an id of a table that nobody declares', book('vendor_id uuid'), 'unsure');
is('an id of a table that is nobody\'s', book('genre_id uuid references genres(id)', 'create table genres (id uuid primary key, name text);\n'), 'nobody');
is('an id of a table of which it is not clear', book('shelf_id uuid references shelves(id)', 'create table shelves (id uuid primary key, holder text);\n'), 'unsure');
is('a shop, which may be the seller or a place', book('shop_id uuid references shops(id)', 'create table shops (id uuid primary key, name text);\n'), 'unsure');
is('a shop that somebody owns', book('shop_id uuid references shops(id)', 'create table shops (id uuid primary key, name text, owner_id uuid);\n'), 'loose');
is('an owner by its id', book('owner_id uuid'), 'loose');
is('an owner by what it leads to', book('author uuid references users(id)', 'create table users (id uuid primary key, email text);\n'), 'loose');
is('an id at a payment service', book('stripe_price_id text'), 'nobody');
is('unclear, and compared with the caller', app("app.delete('/books/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from books where id = $1 and author = $2', [req.params.id, req.userId]);\n  res.end();\n});", { 'schema.sql': 'create table books (id uuid primary key, title text, author text);\n' }), 'tied');

// A word that no list has costs a "couldn't tell", never a wrong "nobody's".
is('a word nobody thought of', book('keeper text'), 'unsure');
is('the same as a number', book('keeper integer'), 'unsure');
is('a word nobody thought of that is a flag', book('zonked boolean'), 'nobody');
is('or a time, or a price', book('zonked_at timestamptz not null, zonk numeric(10, 2)'), 'nobody');
is('words that say what a thing is', book('short_description text, cover_image_url text, sort_order integer, currency char(3), status text'), 'nobody');
is('a first name', book('first_name text'), 'unsure');
is('an id at a sign-in service', book('google_id text'), 'unsure');
is('an id of its own kind', book('parent_id uuid references books(id)'), 'nobody');
is('a kind that the project declares', book('made_for reader_kind'), 'unsure');
is('Mongoose, a word nobody thought of', app("import { Tale } from './tale.js';\napp.delete('/tales/:id', requireAuth, async (req, res) => {\n  await Tale.findByIdAndDelete(req.params.id);\n  res.end();\n});", { 'src/tale.js': "import mongoose from 'mongoose';\nexport const Tale = mongoose.model('Tale', new mongoose.Schema({ title: String, keeper: String }));\n" }), 'unsure');
is('Mongoose, only words that say what it is', app("import { Movie } from './movie.js';\napp.delete('/movies/:id', requireAuth, async (req, res) => {\n  await Movie.findByIdAndDelete(req.params.id);\n  res.end();\n});", { 'src/movie.js': "import mongoose from 'mongoose';\nexport const Movie = mongoose.model('Movie', new mongoose.Schema({ title: String, zonked: Boolean, seen: { type: Date } }));\n" }), 'nobody');
is('Prisma, a word nobody thought of', route('DELETE', '  await db.tale.delete({ where: { id } });\n  return Response.json({});', { 'prisma/schema.prisma': 'model Tale {\n  id String @id\n  title String\n  keeper String\n}\n' }), 'unsure');
is('Drizzle, a word nobody thought of', route('DELETE', '  await db.delete(tales).where(eq(tales.id, id));\n  return Response.json({});', { ...DRIZZLE, 'lib/schema.ts': "import { pgTable, uuid, text, boolean } from 'drizzle-orm/pg-core';\nexport const tales = pgTable('tales', { id: uuid('id').primaryKey(), title: text('title'), zonked: boolean('zonked'), keeper: text('keeper') });\n" }, D.replace('{ notes }', '{ tales }')), 'unsure');

// Shapes that look like a tie and let a stranger through.
const NOTIED = ['loose', 'unsure'];
const model = (more) => ({ 'prisma/schema.prisma': LIB['prisma/schema.prisma'].replace('  text String\n  userId', `  text String\n${more}\n  userId`) });
is('the caller only in a not exists', get('select n.* from notes n where n.id = $1 and not exists (select 1 from blocks b where b.user_id = n.user_id and b.blocked_id = $2)'), NOTIED);
is('not in brackets', get('select * from notes where id = $1 and not (user_id = $2)'), NOTIED);
is('is distinct from', get('select * from notes where id = $1 and user_id is distinct from $2'), NOTIED);
is('is not distinct from', get('select * from notes where id = $1 and user_id is not distinct from $2'), 'tied');
is('Supabase, filter with neq', route('GET', '  const { data } = await admin.from("notes").select("*").eq("id", id).filter("user_id", "neq", session.user.id).single();\n  return Response.json(data);', SUPA(POLICY), S1), NOTIED);
is('Supabase, filter with eq', route('GET', '  const { data } = await admin.from("notes").select("*").eq("id", id).filter("user_id", "eq", session.user.id).single();\n  return Response.json(data);', SUPA(POLICY), S1), 'tied');
is('Knex, a where with !=', app("import knex from 'knex';\nconst db = knex({});\napp.delete('/notes/:id', requireAuth, async (req, res) => {\n  await db('notes').where({ id: req.params.id }).where('user_id', '!=', req.userId).del();\n  res.end();\n});"), NOTIED);
is('Knex, a where with =', app("import knex from 'knex';\nconst db = knex({});\napp.delete('/notes/:id', requireAuth, async (req, res) => {\n  await db('notes').where({ id: req.params.id }).where('user_id', '=', req.userId).del();\n  res.end();\n});"), 'tied');
is('Drizzle, sql with <>', route('DELETE', '  await db.delete(notes).where(and(eq(notes.id, id), sql`${notes.userId} <> ${session.user.id}`));\n  return Response.json({});', DRIZZLE, D.replace('or }', 'or, sql }')), NOTIED);
is('Drizzle, sql with =', route('DELETE', '  await db.delete(notes).where(and(eq(notes.id, id), sql`${notes.userId} = ${session.user.id}`));\n  return Response.json({});', DRIZZLE, D.replace('or }', 'or, sql }')), 'tied');
is('a policy with not exists', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'not exists (select 1 from blocks b where b.owner_id = notes.user_id and b.blocked_id = auth.uid())')), S1), NOTIED);
is('a policy with !=', route('DELETE', asCaller, SUPA(POLICY.replace('auth.uid() = user_id', 'user_id != auth.uid()')), S1), NOTIED);
is('Supabase, a filter on what is embedded', route('GET', '  const { data } = await admin.from("notes").select("*, likes(*)").eq("id", id).eq("likes.user_id", session.user.id).single();\n  return Response.json(data);', SUPA(POLICY), S1), NOTIED);
is('the same with !inner', route('GET', '  const { data } = await admin.from("notes").select("*, teams!inner(*)").eq("id", id).eq("teams.owner_id", session.user.id).single();\n  return Response.json(data);', SUPA(POLICY), S1), 'tied');
is('the plan of the caller in the query', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, plan: session.user.plan } }));', model('  plan String')), NOTIED);
is('the plan of the caller compared', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.plan !== session.user.plan) return new Response(null, { status: 403 });\n  return Response.json(note);', model('  plan String')), NOTIED);
is('the role of the caller in the query', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, audience: session.user.role } }));', model('  audience String')), NOTIED);
is('the email of the caller in the query', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, ownerEmail: session.user.email } }));', model('  ownerEmail String')), 'tied');
is('the team of the caller in the query', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, teamId: session.user.teamId } }));'), 'tied');
is('two parts of the address', route('DELETE', "  const [, , , teamId, , noteId] = new URL(request.url).pathname.split('/');\n  const m = await db.member.findFirst({ where: { teamId, userId: session.user.id } });\n  if (!m) return new Response(null, { status: 403 });\n  await db.note.delete({ where: { id: noteId } });\n  return Response.json({});"), NOTIED);
is('one part of the address, asked for with the caller', route('DELETE', "  const noteId = new URL(request.url).pathname.split('/').pop();\n  await db.note.deleteMany({ where: { id: noteId, userId: session.user.id } });\n  return Response.json({});"), 'tied');
is('two ids of each item', route('POST', '  const { items } = await request.json();\n  await Promise.all(items.map(async (item) => {\n    const m = await db.member.findFirst({ where: { teamId: item.teamId, userId: session.user.id } });\n    if (!m) throw new Error("no");\n    await db.note.update({ where: { id: item.id }, data: { text: "x" } });\n  }));\n  return Response.json({});'), NOTIED);
is('what is sent spread over the caller', route('PATCH', '  const { id: _, ...filters } = await request.json();\n  await db.note.updateMany({ where: { id, userId: session.user.id, ...filters }, data: { text: "x" } });\n  return Response.json({});'), NOTIED);
is('the caller over what is sent', route('PATCH', '  const { id: _, ...filters } = await request.json();\n  await db.note.updateMany({ where: { ...filters, id, userId: session.user.id }, data: { text: "x" } });\n  return Response.json({});'), 'tied');
is('the caller taken out of the condition', route('GET', '  const where = { id, userId: session.user.id };\n  if (new URL(request.url).searchParams.get("all")) delete where.userId;\n  return Response.json(await db.note.findFirst({ where }));'), NOTIED);
is('the caller overwritten in the condition', route('GET', '  const where = { id, userId: session.user.id };\n  if (new URL(request.url).searchParams.get("all")) where.userId = undefined;\n  return Response.json(await db.note.findFirst({ where }));'), NOTIED);
is('SQL written anew', app("app.get('/notes/:id', requireAuth, async (req, res) => {\n  let q = 'select * from notes where id = $1 and user_id = $2';\n  if (req.query.all) q = 'select * from notes where id = $1';\n  const { rows } = await pool.query(q, [req.params.id, req.userId]);\n  res.json(rows[0]);\n});"), NOTIED);
is('a team out of a cookie', route('GET', "  const teamId = (await cookies()).get('teamId')?.value ?? session.user.teamId;\n  return Response.json(await db.note.findFirst({ where: { id, teamId } }));", {}, "import { cookies } from 'next/headers';\n"), NOTIED);
is('a header that lets by', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && request.headers.get("x-admin") !== "1") return new Response(null, { status: 403 });\n${gone}`), NOTIED);
is('one read held, or one that is not', route('DELETE', `  const note = (await db.note.findFirst({ where: { id, userId: session.user.id } })) ?? (await db.note.findUnique({ where: { id } }));\n  if (!note) return new Response(null, { status: 404 });\n${gone}`), NOTIED);
is('mine and the others in one list', route('DELETE', `  const mine = await db.note.findMany({ where: { id, userId: session.user.id } });\n  const others = await db.note.findMany({ where: { id } });\n  const list = [...mine, ...others];\n  if (!list.length) return new Response(null, { status: 404 });\n${gone}`), NOTIED);
is('the like is the caller\'s, the note is not', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  const like = await db.like.findFirst({ where: { noteId: id, userId: session.user.id } });\n  return Response.json(Object.assign(note, { like }));', LIKES), NOTIED);
is('acknowledged says nothing', app("import { Note, Line } from './note.js';\napp.delete('/notes/:id', requireAuth, async (req, res) => {\n  const r = await Note.deleteOne({ _id: req.params.id, owner: req.userId });\n  if (!r.acknowledged) return res.status(404).end();\n  await Line.deleteMany({ note: req.params.id });\n  res.end();\n});", { 'src/note.js': `${MONGO['src/note.js']}export const Line = mongoose.model('Line', new mongoose.Schema({ text: String, note: { type: mongoose.Schema.Types.ObjectId, ref: 'Note' } }));\n` }), NOTIED);
const MY = { 'package.json': '{"dependencies":{"express":"4.21.0","mysql2":"3.11.0"}}' };
is('the first of two is a list, and always there', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  const [rows] = await pool.query('select * from notes where id = $1 and user_id = $2', [req.params.id, req.userId]);\n  if (!rows) return res.status(404).end();\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});", MY), NOTIED);
is('the first of a list, and its length', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  const [rows] = await pool.query('select * from notes where id = $1 and user_id = $2', [req.params.id, req.userId]);\n  if (!rows.length) return res.status(404).end();\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});", MY), 'tied');
is('every one of none', route('PATCH', `  const locks = await db.lock.findMany({ where: { noteId: id } });\n  if (!locks.every((s) => s.userId === session.user.id)) return new Response(null, { status: 423 });\n${write}`, LOCK), NOTIED);
is('Express goes on after a redirect', app("app.post('/notes/:id/delete', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from notes where id = $1', [req.params.id]);\n  if (rows[0].user_id !== req.userId) res.redirect('/notes');\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n});"), NOTIED);
is('a profile by the id in the address', app("app.param('userId', async (req, res, next, id) => { req.profile = (await pool.query('select * from users where id = $1', [id])).rows[0]; next(); });\napp.delete('/users/:userId/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1 and user_id = $2', [req.params.id, req.profile.id]);\n  res.end();\n});"), NOTIED);
is('a tenant that a header names', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1 and tenant_id = $2', [req.params.id, req.tenantId]);\n  res.end();\n});", { 'src/server.js': "import { app } from './app.js';\napp.use((req, res, next) => { req.tenantId = req.get('x-tenant-id'); next(); });\n", 'schema.sql': 'create table notes (id uuid primary key, tenant_id uuid not null);\n' }), NOTIED);
is('a user that a package looks up by what was sent', route('DELETE', '  const { uid } = await request.json();\n  const owner = await getAuth().getUser(uid);\n  await db.note.deleteMany({ where: { id, userId: owner.uid } });\n  return Response.json({});', {}, "import { getAuth } from 'firebase-admin/auth';\n"), NOTIED);
is('seen by the team, and not by everyone', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && note.visibility !== "TEAM") return new Response(null, { status: 404 });\n  return Response.json(note);', model('  visibility String')), NOTIED);
is('seen by everyone', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && note.visibility !== "PUBLIC") return new Response(null, { status: 404 });\n  return Response.json(note);', model('  visibility String')), 'tied');
is('the caller\'s, or what a team may see', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, OR: [{ userId: session.user.id }, { visibility: "TEAM" }] } }));', model('  visibility String')), NOTIED);
is('the caller\'s, or what everyone may see', route('GET', '  return Response.json(await db.note.findFirst({ where: { id, OR: [{ userId: session.user.id }, { visibility: "public" }] } }));', model('  visibility String')), 'tied');
is('somebody else\'s line put into a note of mine', route('PATCH', '  const { lineId } = await request.json();\n  await db.note.update({ where: { id, userId: session.user.id }, data: { lines: { connect: { id: lineId } } } });\n  return Response.json({});'), NOTIED);
is('one change held, and one that was not read', route('POST', '  const { lineId } = await request.json();\n  await db.note.updateMany({ where: { id, userId: session.user.id }, data: { text: "x" } });\n  await dropLine(lineId);\n  return Response.json({});', {}, "import { dropLine } from '../../../../lib/missing';\n"), 'unsure');
is('one change held, and a function of the database', route('POST', '  const { lineId } = await request.json();\n  await admin.from("notes").update({ body: "x" }).eq("id", id).eq("user_id", session.user.id);\n  await admin.rpc("delete_line", { id: lineId });\n  return Response.json({});', SUPA(POLICY), S1), 'unsure');
is('Knex, whereIn alone', app("import knex from 'knex';\nconst db = knex({});\napp.post('/notes', requireAuth, async (req, res) => {\n  await db('notes').where({ id: req.body.id, user_id: req.userId }).update({ body: 'x' });\n  await db('lines').whereIn('id', req.body.ids).del();\n  res.end();\n});"), NOTIED);
is('a policy that asks a function about the caller alone', route('DELETE', asCaller, SUPA(`create function is_active() returns boolean language sql security definer as $$ select exists (select 1 from profiles where id = auth.uid() and active) $$;\n${POLICY.replace('auth.uid() = user_id', 'is_active()')}`), S1), NOTIED);
is('a policy that hands a function the row', route('DELETE', asCaller, SUPA(`create function is_mine(o uuid) returns boolean language sql security definer as $$ select auth.uid() = o $$;\n${POLICY.replace('auth.uid() = user_id', 'is_mine(user_id)')}`), S1), 'tied');
is('a policy on a column that both have', route('DELETE', asCaller, SUPA(POLICY.replace('body text', 'body text, status text').replace('auth.uid() = user_id', "exists (select 1 from profiles where id = auth.uid() and status = 'active')")), S1), NOTIED);
is('a strict policy about two factors beside an open one', route('DELETE', asCaller, SUPA(`${POLICY.replace('auth.uid() = user_id', 'true')}create policy mfa on public.notes as restrictive for all to authenticated using (exists (select 1 from auth.mfa_factors where (select auth.uid()) = user_id and status = 'verified'));\n`), S1), NOTIED);
is('the service key under a name', route('DELETE', asCaller, { ...SUPA(POLICY), 'lib/server.ts': "import { createServerClient } from '@supabase/ssr';\nimport { cookies } from 'next/headers';\nconst url = process.env.NEXT_PUBLIC_SUPABASE_URL;\nconst key = process.env.SUPABASE_SERVICE_ROLE_KEY;\nexport async function createClient() { return createServerClient(url, key, { cookies: await cookies() }); }\n" }, S1), NOTIED);
is('the half after a union', get('select * from notes where id = $1 and user_id = $2 union select * from notes where id = $1 and body is not null'), NOTIED);
is('Knex, orWhere after it', app("import knex from 'knex';\nconst db = knex({});\napp.delete('/notes/:id', requireAuth, async (req, res) => {\n  await db('notes').where({ id: req.params.id, user_id: req.userId }).orWhere({ id: req.params.id }).del();\n  res.end();\n});"), NOTIED);
is('an account that may not be there', route('DELETE', `  const account = await db.account.findFirst({ where: { userId: session.user.id } });\n  const note = await db.note.findUnique({ where: { id } });\n  if (account && note.accountId !== account.id) return new Response(null, { status: 403 });\n${gone}`, { 'prisma/schema.prisma': `${LIB['prisma/schema.prisma'].replace('  text String\n  userId', '  text String\n  accountId String\n  userId')}model Account {\n  id String @id\n  userId String\n}\n` }), NOTIED);

// Rows that somebody owns, though the table's own columns don't say so.
is('orders of a product, handed out with it', route('GET', '  return Response.json(await db.product.findUnique({ where: { id }, include: { orders: true } }));', { 'prisma/schema.prisma': `${LIB['prisma/schema.prisma'].replace('  price Int\n', '  price Int\n  orders Order[]\n')}model Order {\n  id String @id\n  userId String\n  productId String\n  product Product @relation(fields: [productId], references: [id])\n}\n` }), NOTIED);
is('a product that has orders, alone', route('GET', '  return Response.json(await db.product.findUnique({ where: { id } }));', { 'prisma/schema.prisma': `${LIB['prisma/schema.prisma'].replace('  price Int\n', '  price Int\n  orders Order[]\n')}model Order {\n  id String @id\n  userId String\n  productId String\n  product Product @relation(fields: [productId], references: [id])\n}\n` }), ['nobody', 'unsure']);
is('a thread, whose messages have authors', app("app.delete('/threads/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from threads where id = $1', [req.params.id]);\n  res.end();\n});", { 'schema.sql': 'create table threads (id uuid primary key, title text);\ncreate table messages (id uuid primary key, thread_id uuid references threads(id), author_id uuid, body text);\n' }), NOTIED);
is('a cart that a user points to', app("app.delete('/carts/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from carts where id = $1', [req.params.id]);\n  res.end();\n});", { 'schema.sql': 'create table carts (id uuid primary key, total numeric);\ncreate table users (id uuid primary key, cart_id uuid references carts(id));\n' }), NOTIED);
is('comments in the schema', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});", { 'schema.sql': 'create table notes (\n  id uuid primary key, -- the key, and no more\n  user_id uuid not null, -- whose it is\n  body text /* long, (maybe) */\n);\n' }), 'loose');
is('Sequelize, an owner by association', app("import { Sequelize, DataTypes } from 'sequelize';\nconst sequelize = new Sequelize('x');\nconst User = sequelize.define('User', { email: DataTypes.STRING });\nconst Note = sequelize.define('Note', { title: DataTypes.STRING });\nNote.belongsTo(User);\napp.delete('/notes/:id', requireAuth, async (req, res) => {\n  await Note.destroy({ where: { id: req.params.id } });\n  res.end();\n});", { 'schema.sql': '' }), NOTIED);
is('Drizzle, columns that are spread in', route('DELETE', '  await db.delete(notes).where(eq(notes.id, id));\n  return Response.json({});', { ...DRIZZLE, 'lib/schema.ts': "import { pgTable, uuid, text } from 'drizzle-orm/pg-core';\nimport { owned } from './owned';\nexport const notes = pgTable('notes', { id: uuid('id').primaryKey(), title: text('title'), ...owned });\n", 'lib/owned.ts': "import { uuid } from 'drizzle-orm/pg-core';\nexport const owned = { userId: uuid('user_id') };\n" }, D), NOTIED);
is('Mongoose, a schema that a plugin adds to', app("import { Tale } from './tale.js';\napp.delete('/tales/:id', requireAuth, async (req, res) => {\n  await Tale.findByIdAndDelete(req.params.id);\n  res.end();\n});", { 'src/tale.js': "import mongoose from 'mongoose';\nimport { owned } from './owned.js';\nconst schema = new mongoose.Schema({ title: String });\nschema.plugin(owned);\nexport const Tale = mongoose.model('Tale', schema);\n", 'src/owned.js': "export function owned(schema) { schema.add({ owner: String }); }\n" }), NOTIED);
is('several columns added at once', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});", { 'schema.sql': 'create table notes (id uuid primary key, title text);\nalter table notes add column archived boolean, add column user_id uuid;\n' }), 'loose');
is('the sub of a token', book('sub text not null'), NOTIED);

// A filter that may be missing, a parent that was sent, and who is asked.
const TEAMLESS = { 'prisma/schema.prisma': LIB['prisma/schema.prisma'].replace('  teamId String\n  lines', '  teamId String?\n  lines') };
is('Clerk, no active organisation', route('DELETE', '  const { userId, orgId } = await auth();\n  if (!userId) return new Response(null, { status: 401 });\n  await db.note.deleteMany({ where: { id, orgId } });\n  return Response.json({});', model('  orgId String?')), NOTIED);
is('Clerk, and asked for one', route('DELETE', '  const { userId, orgId } = await auth();\n  if (!userId || !orgId) return new Response(null, { status: 401 });\n  await db.note.deleteMany({ where: { id, orgId } });\n  return Response.json({});', model('  orgId String?')), 'tied');
is('own or my team, and neither has a team', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && note.teamId !== session.user.teamId) return new Response(null, { status: 403 });\n${gone}`, TEAMLESS), NOTIED);
is('own or my team, and every note has one', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && note.teamId !== session.user.teamId) return new Response(null, { status: 403 });\n${gone}`), 'tied');
const LINES = (check) => `${POLICY}create table public.lines (id uuid primary key, note_id uuid references public.notes(id), user_id uuid not null, body text);\nalter table public.lines enable row level security;\ncreate policy own on public.lines for all to authenticated using (auth.uid() = user_id) with check (${check});\n`;
const under = '  const supabase = await createClient();\n  await supabase.from("lines").insert({ note_id: id, user_id: session.user.id, body: "x" });\n  return Response.json({});';
is('Supabase, a line under a note that was sent', route('POST', under, SUPA(LINES('auth.uid() = user_id')), S1), NOTIED);
is('Supabase, and the policy asks whose note', route('POST', under, SUPA(LINES('exists (select 1 from notes n where n.id = lines.note_id and n.user_id = auth.uid())')), S1), 'tied');
is('joining any team with an upsert', route('POST', '  await db.member.upsert({ where: { userId_teamId: { userId: session.user.id, teamId: id } }, create: { userId: session.user.id, teamId: id, role: "member" }, update: {} });\n  return Response.json({});'), NOTIED);
is('my line moved into a note that was sent', route('PATCH', '  const { noteId } = await request.json();\n  await db.line.update({ where: { id, note: { userId: session.user.id } }, data: { noteId } });\n  return Response.json({});'), NOTIED);
is('the same with connect', route('PATCH', '  const { noteId } = await request.json();\n  await db.line.update({ where: { id, note: { userId: session.user.id } }, data: { note: { connect: { id: noteId } } } });\n  return Response.json({});'), NOTIED);
is('my line moved into a note of mine', route('PATCH', '  const { noteId } = await request.json();\n  const note = await db.note.findFirst({ where: { id: noteId, userId: session.user.id } });\n  if (!note) return new Response(null, { status: 404 });\n  await db.line.updateMany({ where: { id, note: { userId: session.user.id } }, data: { noteId } });\n  return Response.json({});'), 'tied');
const TEAMS = POLICY.replace('body text', 'body text, team_id uuid');
is('a team out of user_metadata', route('DELETE', '  const supabase = await createClient();\n  const { data: { user } } = await supabase.auth.getUser();\n  if (!user) return new Response(null, { status: 401 });\n  await admin.from("notes").delete().eq("id", id).eq("team_id", user.user_metadata.team_id);\n  return Response.json({});', SUPA(TEAMS), S1), NOTIED);
is('a team out of app_metadata', route('DELETE', '  const supabase = await createClient();\n  const { data: { user } } = await supabase.auth.getUser();\n  if (!user) return new Response(null, { status: 401 });\n  await admin.from("notes").delete().eq("id", id).eq("team_id", user.app_metadata.team_id);\n  return Response.json({});', SUPA(TEAMS), S1), 'tied');
is('a policy on user_metadata', route('DELETE', asCaller, SUPA(TEAMS.replace('auth.uid() = user_id', "team_id = (auth.jwt() -> 'user_metadata' ->> 'team_id')::uuid")), S1), NOTIED);
is('a role out of user_metadata', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && session.user.user_metadata.role !== "admin") return new Response(null, { status: 403 });\n${gone}`), NOTIED);
const ME = (body) => ({ 'lib/me.ts': `import { cookies, headers } from 'next/headers';\nimport { db } from './db';\nexport async function getCurrentUser() {\n${body}\n}\n` });
const useMe = '  const user = await getCurrentUser();\n  if (!user) return new Response(null, { status: 401 });\n  await db.note.deleteMany({ where: { id, userId: user.id } });\n  return Response.json({});';
const M = "import { getCurrentUser } from '../../../../lib/me';\n";
is('the current user, by a cookie with an id in it', route('DELETE', useMe, ME("  const userId = (await cookies()).get('userId')?.value;\n  if (!userId) return null;\n  return db.user.findUnique({ where: { id: userId } });"), M), NOTIED);
is('the current user, by the token of a session', route('DELETE', useMe, { ...ME("  const token = (await cookies()).get('session')?.value;\n  if (!token) return null;\n  const s = await db.session.findUnique({ where: { token }, include: { user: true } });\n  return s?.user ?? null;"), 'prisma/schema.prisma': `${LIB['prisma/schema.prisma']}model Session {\n  id String @id\n  token String @unique\n  userId String\n  user User @relation(fields: [userId], references: [id])\n}\n` }, M), 'tied');
is('the admin of some organisation', route('DELETE', `  const { userId, orgRole } = await auth();\n  if (!userId) return new Response(null, { status: 401 });\n  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== userId && orgRole !== "org:admin") return new Response(null, { status: 403 });\n${gone}`), NOTIED);
is('an admin, where a user belongs to a company', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && session.user.role !== "ADMIN") return new Response(null, { status: 403 });\n${gone}`, { 'prisma/schema.prisma': LIB['prisma/schema.prisma'].replace('  email String\n', '  email String\n  role String\n  organizationId String\n') }), NOTIED);
is('held only for viewers, under a name', route('DELETE', '  const mine = session.user.role === "viewer" ? { userId: session.user.id } : {};\n  await db.note.deleteMany({ where: { id, ...mine } });\n  return Response.json({});'), NOTIED);
is('held but for admins, under a name', route('DELETE', '  const mine = session.user.role === "admin" ? {} : { userId: session.user.id };\n  await db.note.deleteMany({ where: { id, ...mine } });\n  return Response.json({});'), 'tied');
is('no owner when all are asked for', route('GET', '  const all = new URL(request.url).searchParams.get("all");\n  const userId = all ? undefined : session.user.id;\n  return Response.json(await db.note.findFirst({ where: { id, userId } }));'), NOTIED);
is('the owner taken away later', route('GET', '  let userId = session.user.id;\n  if (new URL(request.url).searchParams.get("all")) userId = undefined;\n  return Response.json(await db.note.findFirst({ where: { id, userId } }));'), NOTIED);
is('a helper that may ask for nothing', route('DELETE', '  await db.note.deleteMany({ where: { id, ...scopeFor(session) } });\n  return Response.json({});', { 'lib/scope.ts': "export function scopeFor(session) {\n  if (session.user.plan === 'pro') return {};\n  return { userId: session.user.id };\n}\n" }, "import { scopeFor } from '../../../../lib/scope';\n"), NOTIED);
const member = (guard) => `  const { noteId, teamId } = await request.json();\n${guard}  const member = await db.member.findFirst({ where: { teamId, userId: session.user.id } });\n  if (!member) return new Response(null, { status: 403 });\n  await db.note.deleteMany({ where: { id: noteId, teamId } });\n  return Response.json({});`;
is('the team id left out of the body', route('POST', member('')), NOTIED);
is('the team id, asked for', route('POST', member('  if (!teamId) return new Response(null, { status: 400 });\n')), 'tied');
is('orders without a customer', app("app.get('/orders/:id', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from orders where id = $1', [req.params.id]);\n  res.json(rows[0]);\n});", { 'schema.sql': 'create table orders (id uuid primary key, total numeric, status text, created_at timestamptz);\n' }), NOTIED);
is('the wrong way round, whether it is there', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (!note && note.userId !== session.user.id) return new Response(null, { status: 403 });\n${gone}`), NOTIED);
is('the wrong way round, who is an admin', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && session.user.role === "admin") return new Response(null, { status: 403 });\n${gone}`), NOTIED);
is('the wrong way round, what is public', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && note.isPublic) return new Response(null, { status: 403 });\n  return Response.json(note);', PUBLIC), NOTIED);
is('no row, or mine', route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  const ok = !note || note.userId === session.user.id;\n  if (!ok) return new Response(null, { status: 403 });\n${gone}`), 'tied');
is('a cache before the check', route('GET', '  const c = await redis.get(`note:${id}`);\n  if (c) return Response.json(JSON.parse(c));\n  return Response.json(await db.note.findFirst({ where: { id, userId: session.user.id } }));', {}, "import { redis } from '../../../../lib/redis-client';\n"), NOTIED);
is('answered before it is compared', route('GET', '  const note = await db.note.findUnique({ where: { id } });\n  if (request.headers.get("accept") === "text/plain") return Response.json(note);\n  if (note.userId !== session.user.id) return new Response(null, { status: 404 });\n  return Response.json(note);'), NOTIED);
is('mysql2 in a package of its own', app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  const [rows] = await pool.query('select * from notes where id = $1 and user_id = $2', [req.params.id, req.userId]);\n  if (!rows) return res.status(404).end();\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});", { 'src/db.js': "import mysql from 'mysql2/promise';\nexport const pool = mysql.createPool({});\n" }), NOTIED);
is('mine or public, and then deleted', route('DELETE', `  const list = await db.note.findMany({ where: { OR: [{ userId: session.user.id }, { isPublic: true }] } });\n  if (!list.some((n) => n.id === id)) return new Response(null, { status: 404 });\n${gone}`, PUBLIC), NOTIED);
is('one of all the users', route('DELETE', '  const u = (await getUsers()).find((x) => x.id === id);\n  if (!u) return new Response(null, { status: 404 });\n  await db.user.delete({ where: { id } });\n  return Response.json({});', { 'lib/users.ts': "import { db } from './db';\nexport const getUsers = () => db.user.findMany();\n" }, "import { getUsers } from '../../../../lib/users';\n"), NOTIED);
is('a token that nobody verified', { ...app("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from notes where id = $1 and user_id = $2', [req.params.id, req.userId]);\n  res.end();\n});"), 'src/auth.js': JWT.replace('jwt.verify(req.headers.authorization, process.env.JWT_SECRET)', 'jwt.decode(req.headers.authorization)') }, ['nothing', ...NOTIED]);

// An administrator under a name, and a session that nothing verified.
is('user_metadata role, under a name', route('DELETE', '  const supabase = await createClient();\n  const { data: { user } } = await supabase.auth.getUser();\n  if (!user) return new Response(null, { status: 401 });\n  const isAdmin = user.user_metadata?.role === "admin";\n  const { data: note } = await admin.from("notes").select("user_id").eq("id", id).single();\n  if (note.user_id !== user.id && !isAdmin) return new Response(null, { status: 403 });\n  await admin.from("notes").delete().eq("id", id);\n  return Response.json({});', SUPA(POLICY), S1), NOTIED);
is('the admin of some organisation, under a name', route('DELETE', `  const { userId, orgRole } = await auth();\n  if (!userId) return new Response(null, { status: 401 });\n  const isAdmin = orgRole === "org:admin";\n  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== userId && !isAdmin) return new Response(null, { status: 403 });\n${gone}`), NOTIED);
is('the admin of whichever team comes first', route('DELETE', `  const member = await db.member.findFirst({ where: { userId: session.user.id } });\n  const isAdmin = member?.role === "ADMIN";\n  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && !isAdmin) return new Response(null, { status: 403 });\n${gone}`), NOTIED);
is('the same in the query', route('DELETE', '  const member = await db.member.findFirst({ where: { userId: session.user.id } });\n  const isAdmin = member?.role === "ADMIN";\n  await db.note.deleteMany({ where: isAdmin ? { id } : { id, userId: session.user.id } });\n  return Response.json({});'), NOTIED);
const isAdminOf = (role) => [route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && !isAdmin(session.user)) return new Response(null, { status: 403 });\n${gone}`, { 'lib/roles.ts': `export function isAdmin(user) { return user.${role} === 'admin'; }\n` }, "import { isAdmin } from '../../../../lib/roles';\n")];
is('user_metadata role, in a function', ...isAdminOf('user_metadata?.role'), NOTIED);
is('a role of the user\'s own row, in a function', ...isAdminOf('role'), 'tied');
is('a role of the user, under a name', route('DELETE', `  const isAdmin = session.user.role === "admin";\n  const note = await db.note.findUnique({ where: { id } });\n  if (note.userId !== session.user.id && !isAdmin) return new Response(null, { status: 403 });\n${gone}`), 'tied');
is('a session cookie that is plain JSON', route('DELETE', useMe, ME("  const raw = (await cookies()).get('session')?.value;\n  if (!raw) return null;\n  return JSON.parse(raw);"), M), NOTIED);
is('a session cookie whose signature is checked', route('DELETE', useMe, ME("  const raw = (await cookies()).get('session')?.value;\n  if (!raw) return null;\n  const [body, mac] = raw.split('.');\n  if (createHmac('sha256', process.env.SECRET).update(body).digest('hex') !== mac) return null;\n  return JSON.parse(body);"), M), 'tied');
is('a session cookie that is the bare user id', route('DELETE', '  const userId = await getUserId();\n  if (!userId) return new Response(null, { status: 401 });\n  await db.note.deleteMany({ where: { id, userId } });\n  return Response.json({});', { 'lib/me.ts': "import { cookies } from 'next/headers';\nexport async function getUserId() {\n  return (await cookies()).get('session')?.value ?? null;\n}\n" }, "import { getUserId } from '../../../../lib/me';\n"), NOTIED);
is('a token read with jwtDecode', route('DELETE', useMe, { 'lib/me.ts': "import { cookies } from 'next/headers';\nimport { jwtDecode } from 'jwt-decode';\nexport async function getCurrentUser() {\n  const token = (await cookies()).get('token')?.value;\n  if (!token) return null;\n  return jwtDecode(token);\n}\n" }, M), NOTIED);
is('a token read with jwtVerify', route('DELETE', useMe, { 'lib/me.ts': "import { cookies } from 'next/headers';\nimport { jwtVerify } from 'jose';\nexport async function getCurrentUser() {\n  const token = (await cookies()).get('token')?.value;\n  if (!token) return null;\n  const { payload } = await jwtVerify(token, key);\n  return payload;\n}\n" }, M), 'tied');
is('findByIdAndDelete with a filter', note("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await Note.findByIdAndDelete({ _id: req.params.id, owner: req.userId });\n  res.end();\n});"), NOTIED);
is('findOneAndDelete with a filter', note("app.delete('/notes/:id', requireAuth, async (req, res) => {\n  await Note.findOneAndDelete({ _id: req.params.id, owner: req.userId });\n  res.end();\n});"), 'tied');
const acts = (guard) => ({ ...LIB, 'app/page.tsx': "import { removeNote } from './actions';\nexport default () => <form action={removeNote} />;\n", 'app/actions.ts': `'use server';\nimport { db } from '../lib/db';\nimport { auth } from '../lib/session';\nexport async function removeNote(noteId: string, teamId: string) {\n  const session = await auth();\n  if (!session?.user) throw new Error('no');\n${guard}  const member = await db.member.findFirst({ where: { teamId, userId: session.user.id } });\n  if (!member) throw new Error('no');\n  await db.note.deleteMany({ where: { id: noteId, teamId } });\n}\n` });
is('a server action, the team id left out', acts(''), NOTIED);
is('a server action, the team id asked for', acts("  if (!teamId) throw new Error('no');\n"), 'tied');
const CLERK = { 'prisma/schema.prisma': LIB['prisma/schema.prisma'].replace('  email String\n', '  email String\n  clerkId String @unique\n') };
const byRow = (guard, dot) => route('DELETE', `  const { userId } = await auth();\n  if (!userId) return new Response(null, { status: 401 });\n  const user = await db.user.findUnique({ where: { clerkId: userId } });\n${guard}  await db.note.deleteMany({ where: { id, userId: user${dot}id } });\n  return Response.json({});`, CLERK);
is('the caller\'s row may be missing', byRow('', '?.'), NOTIED);
is('the caller\'s row, asked for', byRow('  if (!user) return new Response(null, { status: 404 });\n', '?.'), 'tied');
is('the caller\'s row, or an error', byRow('', '.'), 'tied');
is('a call to a bare has()', route('DELETE', `  const { userId, has } = await auth();\n  if (!has({ role: "org:admin" })) return new Response(null, { status: 403 });\n${gone}`), NOTIED);

// The first blind reading of the tuning half. Beside each case stands one with
// the same words whose code does not do what they say.
const RUNS = ['nothing', 'tied'];
const LIB_ROLE = (body, more = '') => ({ 'lib/authz.ts': `import { redirect } from 'next/navigation';\nimport { db } from './db';\nimport { auth } from './session';\n${more}export async function requireRole(role) {\n  const session = await auth();\n  if (!session?.user) redirect('/login');\n  const user = await db.user.findUnique({ where: { id: session.user.id } });\n${body}\n  return user;\n}\n` });
const R = "import { requireRole } from '../../../../lib/authz';\n";
const roleRoute = (ask, body, more) => route('DELETE', `  await requireRole(${ask});\n${gone}`, LIB_ROLE(body, more), R);
is('a role handed in, the administrator', roleRoute("'admin'", "  if (user.role !== role) redirect('/');"), RUNS);
is('a role handed in, an ordinary one', roleRoute("'member'", "  if (user.role !== role) redirect('/');"), 'loose');
is('a role handed in, and only written down', roleRoute("'admin'", "  if (user.role !== role) console.warn('no', role);"), 'loose');
is('a role handed in, and never asked about', roleRoute("'admin'", ''), 'loose');
is('a list of roles, the administrator alone', roleRoute("['admin']", "  if (!role.includes(user.role)) throw new Error('no');"), RUNS);
is('a list of roles, an ordinary one in it', roleRoute("['admin', 'member']", "  if (!role.includes(user.role)) throw new Error('no');"), 'loose');
const RANK = "const RANK = { user: 0, admin: 1 };\nfunction hasRole(actual, required) { return RANK[actual] >= RANK[required]; }\n";
is('a rank of roles, the administrator', roleRoute("'admin'", "  if (!hasRole(user.role, role)) redirect('/');", RANK), RUNS);
is('a rank of roles, the lowest', roleRoute("'user'", "  if (!hasRole(user.role, role)) redirect('/');", RANK), 'loose');
is('a rank of roles, the wrong way round', roleRoute("'admin'", "  if (!hasRole(user.role, role)) redirect('/');", RANK.replace('>=', '<=')), 'loose');
const tried = (body, end, top = USE, more = guards) => route('DELETE', `  try {\n    ${body}\n  } catch (e) {\n    ${end}\n  }\n${gone}`, more, top);
is('a refusal in a try whose catch leaves', tried('await assertCanWrite(id);', 'return new Response(null, { status: 403 });'), 'tied');
is('a refusal in a try whose catch leaves by one way or another', tried('await assertCanWrite(id);', "if (e.name === 'A') return new Response(null, { status: 403 });\n    throw e;"), 'tied');
is('a refusal in a try whose catch goes on', tried('await assertCanWrite(id);', 'console.error(e);'), 'loose');
is('a refusal in a try whose catch leaves for one error only', tried('await assertCanWrite(id);', "if (e.name === 'A') return new Response(null, { status: 403 });"), 'loose');
const WRAP = (middle) => app(`import { wrap } from './wrap.js';\nimport { requireAdmin } from './admin.js';\nconst router = express.Router();\nrouter.use(requireAuth);\nrouter.use(wrap(requireAdmin));\nrouter.delete('/notes/:id', wrap(async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n}));\napp.use('/admin', router);`, { 'src/wrap.js': 'export const wrap = (handler) => (req, res, next) => { handler(req, res, next).catch(next); };\n', 'src/admin.js': `import { pool } from './db.js';\nexport async function requireAdmin(req, res, next) {\n  const { rows } = await pool.query('select is_admin from users where id = $1', [req.userId]);\n${middle}  next();\n}\n` });
is('requireAdmin in a wrapper', WRAP("  if (!rows[0]?.is_admin) throw new Error('no');\n"), RUNS);
is('a requireAdmin that lets everyone by, in a wrapper', WRAP("  if (!rows[0]?.is_admin) console.warn('not an admin');\n"), 'loose');
const bareAdmin = (body) => app(`app.delete('/notes/:id', requireAuth, requireAdmin, async (req, res) => {\n  await pool.query('delete from notes where id = $1', [req.params.id]);\n  res.end();\n});\nfunction requireAdmin(req, res, next) {\n${body}  next();\n}`);
is('requireAdmin that asks', bareAdmin("  if (req.user.role !== 'admin') return res.status(403).end();\n"), RUNS);
is('requireAdmin that asks nothing', bareAdmin(''), 'loose');
const FILTER = (body) => ({ 'lib/filter.ts': `export function noteFilter(userId, query) {\n${body}\n}\n` });
const F = "import { noteFilter } from '../../../../lib/filter';\n";
const filtered = (body) => route('GET', '  const query = { noteId: id, text: new URL(request.url).searchParams.get("text") };\n  const rows = await db.note.findMany({ where: noteFilter(session.user.id, query) });\n  return Response.json(rows);', FILTER(body), F);
is('a filter made by a function, the caller in it', filtered('  return { userId, ...(query.noteId ? { id: query.noteId } : {}), ...(query.text ? { text: query.text } : {}) };'), 'tied');
is('a filter made by a function, the caller handed in and left out', filtered('  return { ...(query.noteId ? { id: query.noteId } : {}) };'), 'loose');
is('a filter made by a function, the caller only sometimes', filtered('  return { id: query.noteId, ...(query.text ? { userId } : {}) };'), NOTIED);
const scoped = (body) => route('DELETE', `  const note = await db.note.findFirst({ where: { id, ...scope(session.user) } });\n  if (!note) return new Response(null, { status: 404 });\n${gone}`, { 'lib/scope.ts': `export function scope(user) {\n${body}\n}\n` }, "import { scope } from '../../../../lib/scope';\n");
is('a scope spread in', scoped('  return { userId: user.id };'), 'tied');
is('a scope that is empty for a manager', scoped("  if (user.role === 'manager') return {};\n  return { userId: user.id };"), 'unsure');
is('a scope that is always empty', scoped('  return {};'), 'loose');
const reorder = (guard, look) => route('PUT', `  const { orderedIds } = await request.json();\n  const note = await db.note.findUnique({ where: { id } });\n${guard}  const existing = await db.line.findMany({ where: { noteId: id }, select: { id: true } });\n  const known = new Set(existing.map((l) => l.id));\n${look}  for (const lineId of orderedIds) await db.line.update({ where: { id: lineId }, data: { text: "x" } });\n  return Response.json({});`);
const NOTE_IS = '  if (!note || note.userId !== session.user.id) return new Response(null, { status: 404 });\n';
const ALL_KNOWN = '  if (!orderedIds.every((x) => known.has(x))) return new Response(null, { status: 400 });\n';
is('ids looked for among the rows of a parent that is theirs', reorder(NOTE_IS, ALL_KNOWN), 'tied');
is('the parent is theirs, and the ids are not looked for', reorder(NOTE_IS, ''), 'loose');
is('the ids are looked for, and nobody asks whose the parent is', reorder('', ALL_KNOWN), 'loose');
is('the parent is theirs, and one id is enough', reorder(NOTE_IS, ALL_KNOWN.replace('every', 'some')), 'loose');
const raw = (test) => route('POST', `  const out = await db.$transaction(async (tx) => {\n    const [row] = await tx.$queryRaw<Array<{ id: string; userId: string }>>\`SELECT id, "userId" FROM "Note" WHERE id = \${id} FOR UPDATE\`;\n    if (!row) return { kind: 'gone' as const };\n${test}    await tx.note.update({ where: { id: row.id }, data: { text: 'x' } });\n    return { kind: 'ok' as const };\n  });\n  return Response.json(out);`);
is('a row of raw SQL, compared', raw("    if (row.userId !== session.user.id) return { kind: 'no' as const };\n"), 'tied');
is('a row of raw SQL, not compared', raw(''), 'loose');
is('a row that is read and locked, and given out', get('select * from notes where id = $1 for update'), 'loose');
is('a row that is read and locked, the caller beside the id', get('select * from notes where id = $1 and user_id = $2 for update'), 'tied');
const MOD = (ways) => ({ 'lib/mod.ts': `import { live } from './live';\nexport async function moderator(note, user, token) {\n${ways}  return null;\n}\n`, 'lib/live.ts': 'export const live = { find: async (noteId) => [] };\n' });
const modRoute = (ways) => route('DELETE', `  const note = await db.note.findUnique({ where: { id } });\n  const who = await moderator(note, session.user, request.headers.get('x-room'));\n  if (!who) return new Response(null, { status: 403 });\n${gone}`, MOD(ways), "import { moderator } from '../../../../lib/mod';\n");
const MINE = '  if (note.userId === user.id) return { userId: user.id };\n';
is('a helper that holds it on its one way', modRoute(MINE), 'tied');
is('a helper that holds it on one way of two', modRoute(`${MINE}  const there = (await live.find(note.id)).find((p) => p.token === token);\n  if (there) return { userId: there.id };\n`), NOTIED);
is('a helper that asks nothing of the row', modRoute('  if (user) return { userId: user.id };\n'), 'loose');
const MADE = { 'schema.sql': `${SQL}create table users (id uuid primary key, email text);\ncreate table orders (id uuid primary key, supplier text, created_by uuid not null references users(id));\n` };
const made = (more = '') => app(`app.delete('/orders/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from orders where id = $1', [req.params.id]);\n  res.end();\n});\n${more}`, MADE);
is('who made a row, which nothing asks by', made(), 'unsure');
is('who made a row, and a list that asks by it', made("app.get('/orders', requireAuth, async (req, res) => {\n  const { rows } = await pool.query('select * from orders where created_by = $1', [req.userId]);\n  res.json(rows);\n});"), 'loose');
const CUSTOMERS = (more) => ({ 'schema.sql': `create table users (id uuid primary key, email text, password_hash text);\ncreate table customers (id uuid primary key, name text, email text${more});\ncreate table payments (id uuid primary key, amount int, customer_id uuid references customers(id));\n` });
const pay = (more) => app("app.delete('/payments/:id', requireAuth, async (req, res) => {\n  await pool.query('delete from payments where id = $1', [req.params.id]);\n  res.end();\n});", CUSTOMERS(more));
is('customers that nobody signs in as', pay(''), 'unsure');
is('customers with a password', pay(', password_hash text'), 'loose');
is('customers that belong to a user', pay(', user_id uuid references users(id)'), 'loose');

{
  const root = join(base, 'note');
  const files = { ...LIB, 'package.json': '{"name":"t","dependencies":{"next":"15.0.0"}}' };
  const at = (table, body) => { files[`app/api/${table}/[id]/route.ts`] = `${TOP}export async function DELETE(request: Request, { params }) {\n  const session = await auth();\n  if (!session?.user) return new Response(null, { status: 401 });\n  const { id } = await params;\n${body}\n  return Response.json({});\n}\n`; };
  at('notes', '  await db.note.delete({ where: { id } });');
  at('lines', '  await db.line.delete({ where: { id } });');
  at('secrets', '  await db.secretNote.delete({ where: { id } });');
  at('products', '  await db.product.delete({ where: { id } });');
  at('mine', '  await db.note.deleteMany({ where: { id, userId: session.user.id } });');
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  const { findings, run: said } = run(root);
  const m = findings[0]?.message ?? '';
  const good = findings.length === 1 && findings[0].severity === 'info' && /2 routes ask who is calling, and not whose row it is:\n {2}app\/api\/lines\/\[id\]\/route\.ts: DELETE [^\n]+ \(line 3\)\n {2}app\/api\/notes/.test(m)
    && /For 1 route that asks who is calling it could not be told whose row it is:\n {2}app\/api\/secrets/.test(m) && !/products|mine/.test(m) && findings[0].where.locations.length === 3 && said.whose.nobody[0]?.table === 'Product' && said.whose.tied.length === 1;
  count++;
  if (!good) failed++;
  console.log(`${good ? 'PASS' : 'FAIL'}  whose: one note, a line for each file, and nothing of rows that are tied or nobody's${good ? '' : `\n${m}\n${JSON.stringify(said.whose)}`}`);
}

rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed} of ${count} failed` : `all ${count} passed`);
process.exit(failed ? 1 : 0);
