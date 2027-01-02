// Tests of the reader that runs a project's modules to find its routes
// (lib/app/): the vendored parser, path matching, and small apps whose routes,
// order and answers are known. The route lists here were taken from Hono's own
// app.routes, 4.13.28 and 5.0.5, for the same source.
//
// Usage: node scripts/app-test.js      exit 0 only when everything passes

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { parseText } from '../lib/parse.js';
import { covers, mergePath, plain, prefix } from '../lib/app/paths.js';
import { Evaluator } from '../lib/app/evaluate.js';
import { apps } from '../lib/app/index.js';
import { adminAt, authAt, answers, limitedAt, place, signUp, writes } from '../lib/app/judge.js';
import { holdsToItsRow, unsafe } from '../lib/app/send.js';
import { notACopy } from '../lib/copy.js';
import { scan } from '../bin/kerckhoffs.js';
import { weigh } from '../lib/app/weigh.js';
import { con, could, fact, gathered, once, quick, seeks, text, touched, walked, x } from '../lib/app/values.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || !detail ? '' : `  (${detail})`}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

{
  // A large project makes millions of values and asks each a few of some
  // hundreds of questions. What is kept must grow with what was asked, or the
  // scan has no room: it once took 2.7 GB of 120,000 lines.
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc');
  const MANY = 20_000;
  const LATE = 150;
  const ASKED = [
    ['walked', () => { const w = walked(); return (v) => w(v, () => false); }],
    ['once', () => once((v) => v.name)],
    ['seeks', () => seeks((v) => v.name === 'none')],
    ['seeks, whether', () => seeks((v) => v.name === 'v', undefined, true)],
    ['gathered', () => gathered(() => {})],
  ];
  for (const [name, make] of ASKED) {
    for (let i = 0; i < LATE; i++) make();
    const ask = make();
    const values = Array.from({ length: MANY }, () => x({ name: 'v' }));
    collect();
    const before = process.memoryUsage().heapUsed;
    for (const v of values) ask(v);
    collect();
    const each = Math.round((process.memoryUsage().heapUsed - before) / values.length);
    ok(`values: one answer of a late question (${name}) takes no room for all those before it`, each < 700, `${each} bytes a value`);
  }

  let times = 0;
  const nothing = once(() => { times++; });
  const v = x({ name: 'v' });
  nothing(v); nothing(v);
  ok('values: a question whose answer is undefined is asked once too', times === 1, `${times} times`);
  const list = { k: 'arr', items: [x({ name: 'a' })], open: false };
  const names = gathered((w, out) => { if (w.k === 'x') out.push(w.name); });
  const first = names(list);
  const again = names(list) === first;
  touched(list);
  list.items.push(x({ name: 'b' }));
  ok('values: what was gathered is kept until it is written to, and gathered anew then', again && same([...first].sort(), ['a']) && same([...names(list)].sort(), ['a', 'b']), JSON.stringify(names(list)));
}

{
  const file = readFileSync(join(ROOT, 'vendor/babel-parser/index.cjs'));
  const hash = createHash('sha256').update(file).digest('hex');
  ok('parser: the copy is the one its README names', readFileSync(join(ROOT, 'vendor/babel-parser/README.md'), 'utf8').includes(hash), hash);
  const program = parseText('index.cjs', file.toString());
  const used = new Set();
  const declared = new Set();
  const names = (p) => { if (!p) return; if (p.type === 'Identifier') declared.add(p.name); else for (const q of [p.left, p.argument, p.value, ...(p.elements ?? []), ...(p.properties ?? [])]) names(q); };
  (function walk(n, parent, key) {
    if (!n || typeof n.type !== 'string') return;
    if (/Function|Method/.test(n.type)) n.params.forEach(names);
    if (n.type === 'VariableDeclarator') names(n.id);
    if (n.type === 'CatchClause') names(n.param);
    if (/^(?:Function|Class)/.test(n.type) && n.id) declared.add(n.id.name);
    if (n.type === 'Identifier' && !(key === 'property' && !parent.computed) && !(key === 'key' && !parent.computed) && !(key === 'label')) used.add(n.name);
    for (const k in n) if (k !== 'loc') { const v = n[k]; if (Array.isArray(v)) v.forEach((c) => walk(c, n, k)); else if (v && typeof v === 'object') walk(v, n, k); }
  })(program, null, null);
  const free = [...used].filter((n) => !declared.has(n)).sort();
  ok('parser: it uses nothing but plain built-ins', same(free, ['Array', 'BigInt', 'Error', 'Infinity', 'JSON', 'Map', 'Number', 'Object', 'RegExp', 'Set', 'String', 'SyntaxError', 'exports', 'hasOwnProperty', 'parseFloat', 'parseInt', 'undefined']), free.join(' '));
  ok('parser: it never names a way out of the module', !['require', 'process', 'globalThis', 'global', 'eval', 'Function', 'fetch', 'module'].some((n) => used.has(n)));
}
{
  const reads = (name, file, text, line) => {
    let at = null;
    try { const program = parseText(file, text); const s = program.body.at(-1); at = s.loc.start.line; } catch (e) { at = e.message; }
    ok(`parser: ${name}`, at === line, String(at));
  };
  reads('generic calls, and the line after them', 'a.ts', 'const a = new Hono<{\n  Bindings: Env\n}>()\nconst b = f<string>("x")\nlast', 5);
  reads('enums, const enums and namespaces', 'a.ts', 'enum A { X = 1, Y }\nconst enum B { Z }\nnamespace N { export const q = 1 }\nlast', 4);
  reads('decorators, parameter properties and overloads', 'a.ts', '@d()\nclass C {\n  constructor(private readonly x: number) {}\n  m(): void\n  m(a?: string) {}\n}\nlast', 7);
  reads('TSX beside a generic arrow', 'a.tsx', 'const f = <T,>(x: T) => x\nconst g = <p a={1}>{f<number>(1)}</p>\nlast', 3);
  reads('satisfies, as const, non-null and an old-style cast', 'a.ts', 'const a = { b: 1 } satisfies X\nconst c = [1] as const\nconst d = <any>a!.b\nlast', 4);
  reads('a regular expression that looks like a comment, and a template in a template', 'a.js', 'const r = /[/*]/g\nconst t = `a${`b${1}`}`\nlast', 3);
  reads('Flow types in a .js file', 'a.js', '// @flow\ntype A = { a: ?string };\nlast', 3);
  let refused = false;
  try { parseText('a.ts', 'const = 1'); } catch { refused = true; }
  ok('parser: a file that is not TypeScript is refused, not guessed at', refused);
}

for (const [a, b, want] of [
  ['*', '/a', 'yes'], ['/*', '/', 'yes'], ['/a/*', '/a', 'yes'], ['/a/*', '/a/b/c', 'yes'], ['/a/*', '/ab', 'no'], ['/a', '/a/', 'no'],
  ['/a/*', '/b/c', 'no'], ['/:x', '/a', 'yes'], ['/a', '/:x', 'part'], ['/:x{[0-9]+}', '/12', 'yes'], ['/:x{[0-9]+}', '/ab', 'no'],
  ['/api/:v/*', '/api/v1/users', 'yes'], ['/a/:id?', '/a', 'yes'], ['/a/:id?', '/a/1', 'yes'], ['/a', '/a/:id?', 'part'], ['/a/*/c', '/a/b/c', 'yes'],
  ['/a/*/c', '/a/b/d', 'no'], ['/users/me', '/users/:id', 'part'], ['/a/b', '/a/*', 'part'], ['/api*', '/api/notes/:id', 'yes'], ['/api*', '/other', 'no'], ['/a/n*', '/a/:x', 'part'], ['/a*/b', '/ax/b', 'maybe'],
]) ok(`paths: ${a} on ${b}: ${want}`, covers(a, b) === want, covers(a, b));
{
  const [P, Q] = [prefix('/{base path}', 1), prefix('', 2)];
  for (const [name, a, b, want] of [
    ['a guard on everything covers it', '*', mergePath(P, '/a'), 'yes'],
    ['a guard outside it may or may not cover it', '/api/*', mergePath(P, '/a'), 'maybe'],
    ['a guard under the same prefix is compared as usual', mergePath(P, '/api/*'), mergePath(P, '/api/x'), 'yes'],
    ['and can miss', mergePath(P, '/api/*'), mergePath(P, '/b'), 'no'],
    ['two prefixes are not taken for one', mergePath(P, '/a'), mergePath(Q, '/a'), 'maybe'],
    ['it may stand for nothing', mergePath('/a', P), '/a', 'maybe'],
  ]) ok(`paths: a prefix known at run time: ${name}`, covers(a, b) === want, covers(a, b));
  ok('paths: it is shown by its usual value, or by name', plain(mergePath(Q, '/a')) === '/a' && plain(mergePath(P, '/a')) === '/{base path}/a');
}

const DIR = join(ROOT, 'dist', 'app-test');
rmSync(DIR, { recursive: true, force: true });
let n = 0;
function build(files, version = '4.13.28') {
  const dir = join(DIR, String(++n));
  const all = { 'package.json': JSON.stringify({ name: 'app', dependencies: { hono: `^${version}` } }), 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/hono': { version } } }), ...files };
  for (const [f, text] of Object.entries(all)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
  return apps(dir);
}
const list = (r) => r.routes.map((q) => `${q.method} ${q.path}`);
const unread = (r) => r.unread.map((u) => [u.method, u.path, u.why].filter(Boolean).join(' '));
const H = "import { Hono } from 'hono'\n";
const reads = (name, files, want, more = []) => {
  const src = typeof files === 'string' ? { 'src/index.ts': H + files } : files;
  for (const v of ['4.13.28', '5.0.5']) { const r = build(src, v); ok(`routes, Hono ${v[0]}: ${name}`, same(list(r), want) && same(unread(r), more), JSON.stringify([list(r), unread(r)])); }
};
const authed = (r, path) => { const q = r.routes.find((w) => w.path === path); const a = q && answers(q.trace).filter((e) => e.own); return !!a?.length && a.every((e) => authAt(q.trace, e.facts).ok); };

reads('chained, on, all, several handlers', "const app = new Hono<{ Bindings: Env }>()\n  .get('/a', (c) => c.text('a'))\n  .post('/a', (c) => c.text('a'))\napp.on(['PUT', 'DELETE'], ['/b', '/c'], (c) => c.text('b'))\napp.all('/d', async (c, next) => next(), (c) => c.text('d'))\nexport default app", ['GET /a', 'POST /a', 'PUT /b', 'DELETE /b', 'PUT /c', 'DELETE /c', 'ALL /d']);
reads('sub-apps, nesting and basePath', "const inner = new Hono().get('/:id', (c) => c.text('x'))\nconst mid = new Hono().basePath('/v1').route('/items', inner)\nconst app = new Hono().route('/api', mid)\nexport default app", ['GET /api/v1/items/:id']);
reads('a path held in a constant, an enum and a template', "const BASE = '/api'\nenum P { Users = '/users' }\nconst app = new Hono()\napp.get(`${BASE}/x`, (c) => c.text('x'))\napp.get(BASE + P.Users, (c) => c.text('x'))\nexport default app", ['GET /api/x', 'GET /api/users']);
reads('an app built by a function that is given to another', { 'src/make.ts': `${H}export function makeApp(prefix: string) { const app = new Hono(); app.get(prefix + '/ping', (c) => c.text('x')); return app }\n`, 'src/index.ts': "import { makeApp } from './make'\nexport default makeApp('/v2')\n" }, ['GET /v2/ping']);
reads('a list of routers added in a loop, by a file that never names Hono', {
  'src/lib/create-app.ts': `${H}export function createRouter() { return new Hono({ strict: false }) }\nexport default function createApp() { return createRouter() }\n`,
  'src/routes/a.ts': "import { createRouter } from '../lib/create-app'\nconst r = createRouter()\nr.get('/a', (c) => c.text('a'))\nexport default r\n",
  'src/routes/b.ts': "import { createRouter } from '../lib/create-app'\nexport default createRouter().post('/b', (c) => c.text('b'))\n",
  'src/app.ts': "import createApp from './lib/create-app'\nimport a from './routes/a'\nimport b from './routes/b'\nconst app = createApp()\nconst routes = [a, b] as const\nroutes.forEach((r) => { app.route('/x', r) })\nexport default app\n",
}, ['GET /x/a', 'POST /x/b']);
reads('a base path set by the environment', "const base = (process.env.BASE_PATH ?? '').replace(/\\/$/, '')\nconst app = new Hono().basePath(base || '/')\napp.get('/a', (c) => c.text('a'))\nexport default app", ['GET /{BASE_PATH}/a']);
reads('a route whose own path is built at run time is named, not guessed', "const app = new Hono()\napp.get(process.env.HOOK_PATH!, (c) => c.text('a'))\napp.get('/ok', (c) => c.text('a'))\nexport default app", ['GET /ok'], ['GET its path is built at run time']);
reads('a file that cannot be read is named', { 'src/index.ts': `${H}const app = new Hono(\n` }, [], [`the file could not be read: ${(() => { try { parseText('a.ts', `${H}const app = new Hono(\n`); return ''; } catch (e) { return e.message; } })()}`]);
reads('paths only a split tsconfig names', {
  'tsconfig.json': '{ "files": [] }', 'tsconfig.worker.json': '{ "compilerOptions": { "paths": { "srv/*": ["src/server/*"] } } } // comment',
  'src/server/users.ts': `${H}export const users = new Hono().get('/', (c) => c.text('u'))\n`, 'src/index.ts': `${H}import { users } from 'srv/users'\nexport default new Hono().route('/users', users)\n`,
}, ['GET /users']);

{
  const r = build({ 'src/index.ts': `${H}import { jwt } from 'hono/jwt'\nconst app = new Hono()\napp.get('/before', (c) => c.text('x'))\napp.use('/in/*', jwt({ secret: process.env.S!, alg: 'HS256' }))\napp.get('/in/a', (c) => c.text('x'))\napp.get('/out', (c) => c.text('x'))\nexport default app\n` });
  ok('order: middleware guards what is added after it, under its path', same(['/before', '/in/a', '/out'].map((p) => authed(r, p)), [false, true, false]));
}
{
  // Two named functions with nothing in common but their arguments.
  const r = build({ 'src/index.ts': `${H}function open() { return null }\nfunction key() { return process.env.KEY! }\nconst app = new Hono()\napp.get('/a', (c) => { open(); return c.text('x') })\napp.get('/b', (c) => { if (c.req.header('authorization') !== key()) return c.text('no', 401); return c.text('x') })\nexport default app\n` });
  ok('calls: one function is not answered with what another gave', !authed(r, '/a') && r.routes[1].trace.events.some((e) => e.facts.some((f) => f.eq?.some((v) => v.name === 'KEY'))));
}
{
  const files = { 'src/index.ts': `${H}const check = async (t?: string) => (t ? verify(t) : null)\nimport { verify } from 'some-tokens'\nconst load = (n: number) => { if (process.env.X) return n; return 0 }\nconst app = new Hono()\napp.get('/in', async (c) => { const u = await check(c.req.header('authorization')); if (!u) return c.text('no', 401); load(1); return c.text('x') })\napp.get('/open', (c) => { load(1); return c.json({ n: load(1) }) })\nexport default app\n` };
  const r = build(files);
  ok('calls: what one route proved is not known on the next', authed(r, '/in') && !authed(r, '/open'));
  const open = r.routes.find((q) => q.path === '/open').trace.events;
  ok('calls: nothing of the first route is among the facts of the second', !open.some((e) => e.facts.some((f) => /authorization/.test(JSON.stringify(f.v?.src ?? f.v?.args?.map((a) => a.src) ?? '')))));
}
{
  const guard = (test) => build({ 'src/index.ts': `${H}const app = new Hono()\napp.use(async (c, next) => { const s = c.req.header('x-signature') ?? ''; ${test} await next() })\napp.post('/', (c) => c.text('x'))\nexport default app\n` });
  ok('proof: the shape of a header is no proof', !authed(guard("if (!s.startsWith('v1,')) return c.text('no', 401);"), '/'));
  ok('proof: nor is its length', !authed(guard('if (s.length !== process.env.SIG!.length) return c.text(\'no\', 401);'), '/'));
  ok('proof: equal to a secret is', authed(guard('if (s !== process.env.SIG) return c.text(\'no\', 401);'), '/'));
  ok('proof: a status set before an empty body refuses', authed(guard('if (s !== process.env.SIG) { c.status(401); return c.body(null) }'), '/'));
}
{
  const r = build({ 'src/index.ts': `${H}import { HTTPException } from 'hono/http-exception'\nimport { limits } from './limits'\nconst app = new Hono()\napp.post('/login', async (c) => { if (await limits.over(c.req.header('x'))) throw new HTTPException(429); return c.text('x') })\napp.post('/caught', async (c) => { try { if (await limits.over('x')) throw new HTTPException(429) } catch {} return c.text('x') })\nexport default app\n`, 'src/limits.ts': "import { db } from 'some-db'\nexport const limits = { over: async (k?: string) => (await db.count(k)) > 5 }\n" });
  const limited = (p) => { const { trace } = r.routes.find((q) => q.path === p); return !!limitedAt(trace, answers(trace).at(-1).facts).ok; };
  ok('throws: a 429 thrown on one way is a refusal, and one that is caught is not', limited('/login') && !limited('/caught'));
}
{
  const r = build({ 'src/index.ts': `${H}import { mw } from './mw'\nconst app = new Hono()\napp.use(mw)\n\n\n\n\n\n\napp.get('/', (c) => c.text('x'))\nexport default app\n`, 'src/mw.ts': 'export const mw = async (c, next) => { return next() }\n' });
  ok('places: an answer a middleware passes on is placed where it was written', answers(r.routes[0].trace).every((e) => e.file === 'src/index.ts' && e.line === 11), JSON.stringify(answers(r.routes[0].trace).map((e) => [e.file, e.line])));
}
{
  const many = Array.from({ length: 30 }, (_, i) => `if (c.req.query('q') === '${i}') return c.text('${i}', 400);`).join('\n');
  const r = build({ 'src/index.ts': `${H}const app = new Hono()\napp.get('/', (c) => {\n${many}\nreturn c.text('x') })\nexport default app\n` });
  ok('answers: every one of many is kept', r.routes[0].trace.events.filter((e) => e.type === 'respond' && e.v.k === 'resp').length === 31);
}

// Projects are written by strangers: none may stop a scan, slow it or empty it.
{
  const hole = (from) => x({ name: 'h', src: { in: from, path: ['h'] } });
  const began = Date.now();
  const long = text(Array.from({ length: 60 }, (_, i) => (i % 2 ? con('a') : hole('query'))));
  ok('hostile: a text of many holes is compared at once', !could(long, `${'a'.repeat(4000)}b`) && !could(text([con('/x/'), hole('param')]), '/x/a/b') && could(text([con('/x/'), hole('param')]), '/x/a') && !could(text([con('/x/'), hole('param')]), '/x/'));
  for (const [re, on, want] of [['^[a-z0-9-]+$', 40, true], ['^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$', 60, true], ['a*a*a*a*a*b', 40, false], ['(a+)+$', 40, false], [`${'a?'.repeat(30)}${'a'.repeat(30)}`, 30, false], [`${'(a|a)'.repeat(30)}b`, 30, false], ['^(?:a|b)$', 5, true], [`${'(?:a|a|a|a|a|a|a|a|a|a|a|a|a|a)'.repeat(4)}a*b`, 90, false]]) ok(`hostile: the pattern ${re.slice(0, 24)} is ${want ? 'run' : 'left'}`, quick(re, on) === want);
  ok('hostile: and takes no time', Date.now() - began < 1000, `${Date.now() - began} ms`);
}
for (const [name, line] of [
  ['a text that doubles', "let s = 'aaaaaaaaaa'; for (const i of [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28]) s = s + s + 'aaaaaaaaaa'"],
  ['a list that doubles', "let l = [1,2,3,4]; for (const i of [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24]) l = [...l, ...l]"],
  ['a form no text has', "const n = 'a'.normalize('nope')"],
  ['a list that doubles by concat', 'let l = [1,2,3,4]; for (const i of [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24]) l = l.concat(l)'],
  ['a replacement that names the text again', "const b = 'aaaaaaaaaaaaaaaaaaaa'; let r = b; for (const i of [1,2,3,4,5,6,7]) r = r.replaceAll('a', '$`$&')"],
  ['replacing until it is huge', "const b = 'aaaaaaaaaaaaaaaaaaaa'; let r = b; for (const i of [1,2,3,4,5,6,7,8]) r = r.replaceAll('a', b)"],
]) {
  const r = build({ 'src/index.ts': `${H}${line}\nconst app = new Hono()\napp.get('/', (c) => c.text('x'))\nexport default app\n` });
  ok(`hostile: ${name} does not lose the routes`, same(list(r), ['GET /']) && !unread(r).length, JSON.stringify([list(r), unread(r)]));
}
{
  const nested = build({ 'src/index.ts': `${H}const app = new Hono()\napp.get('/', (c) => c.text('x'))\nconst deep = ${'('.repeat(9000)}1${')'.repeat(9000)}\nexport default app\n` });
  ok('hostile: a file nested too deep is named, not passed over', list(nested).length + unread(nested).length > 0, JSON.stringify([list(nested), unread(nested)]));
}
{
  const r = build({ 'src/index.ts': `${H}import { jwt } from 'hono/jwt'\nconst app = new Hono()\napp.use(jwt({ secret: process.env.S!, alg: 'HS256' }))\napp.get('/admin/users/:id', (c) => c.text('x'))\nexport default app\n` });
  ok('proof: /admin in a path is no proof of an administrator', !adminAt(answers(r.routes[0].trace)[0].facts));
}
{
  const r = build({ 'src/index.ts': 'export const x = 1\n', 'test/app.test.ts': `${H}new Hono().get('/', (c) => c.text('x'))\n` });
  ok('projects: an app only a test builds does not make the project one that was read', !r.projects.size && !r.routes.length && r.notes.length === 1);
}

{
  // A helper fills in an object; the second route to call it is given the
  // same one, not what is left once the first request was undone.
  const r = build({ 'src/index.ts': `${H}const copy = (o) => { const out = {}; for (const k of Object.keys(o)) out[k] = o[k]; return out }\nconst app = new Hono()\napp.post('/a', async (c) => c.json(copy(await c.req.json())))\napp.post('/b', async (c) => c.json(copy(await c.req.json())))\nexport default app\n` });
  const held = r.routes.map((q) => answers(q.trace)[0].v.body.spread.length);
  ok('trace: a helper gives the second route what it gave the first', same(held, [1, 1]), JSON.stringify(held));
}

{
  const D = "import { drizzle } from 'drizzle-orm/node-postgres'\nimport { eq, ne, or, and, notInArray, gt } from 'drizzle-orm'\nimport { pgTable, text } from 'drizzle-orm/pg-core'\nimport { PrismaClient } from '@prisma/client'\nimport { Pool } from 'pg'\nconst notes = pgTable('notes', { id: text('id'), slug: text('slug') })\nconst db = drizzle(process.env.DB!)\nconst prisma = new PrismaClient()\nconst pool = new Pool()\n";
  const reason = (code, what) => { const r = build({ 'src/index.ts': `${H}${D}const app = new Hono()\napp.delete('/notes/:id', async (c) => { const id = c.req.param('id'); ${code}; return c.body(null, 204) })\nexport default app\n` }); return unsafe(r.routes[0].trace, what); };
  for (const [code, sent] of [
    ['await db.delete(notes).where(eq(notes.id, id))', true],
    ['await db.delete(notes).where(and(eq(notes.id, id), eq(notes.slug, "x")))', true],
    ['await db.delete(notes).where(ne(notes.id, id))', false],
    ['await db.delete(notes).where(gt(notes.id, id))', false],
    ['await db.delete(notes).where(notInArray(notes.id, [id]))', false],
    ['await db.delete(notes).where(or(eq(notes.id, id), eq(notes.slug, "x")))', false],
    ['await db.delete(notes).where(eq(notes.id, id.slice(0, 1)))', false],
    ['await db.delete(notes).where(eq(notes.id, c.req.query("all") ?? id))', false],
    ['await prisma.note.delete({ where: { id } })', true],
    ['await prisma.note.deleteMany({ where: { id: { equals: id } } })', true],
    ['await prisma.note.deleteMany({ where: { id: { not: id } } })', false],
    ['await prisma.note.deleteMany({ where: { id: { notIn: [id] } } })', false],
    ['await prisma.note.deleteMany({ where: { NOT: { id } } })', false],
    ['await prisma.note.deleteMany({ where: { OR: [{ id }, { slug: "x" }] } })', false],
    ['await pool.query("DELETE FROM notes WHERE id = $1", [id])', true],
    ['await pool.query("DELETE FROM notes WHERE id <> $1", [id])', false],
    ['await pool.query("DELETE FROM notes WHERE id != $1", [id])', false],
    ['await pool.query("DELETE FROM notes WHERE id = $1 OR slug = $2", [id, "x"])', false],
    ['await pool.query("DELETE FROM notes WHERE NOT id = $1", [id])', false],
    ['const n = await prisma.note.findFirst({ where: { id: { not: id } } }); if (!n) return c.notFound(); await prisma.note.delete({ where: { id: n.id } })', false],
    ['const n = await prisma.note.findFirst({ where: { id } }); if (!n) return c.notFound(); await prisma.note.delete({ where: { id: n.id } })', true],
  ]) { const why = reason(code, 'id'); ok(`probe: ${sent ? 'sent' : 'never sent'}: ${code.slice(0, 90)}`, (why === null) === sent, String(why)); }
  // A change is sent to a record of the tests' own only where the code shows that it can reach no other.
  const reach = (code, { pre = '', path = '/notes/:id', method = 'put' } = {}) => { const r = build({ 'src/index.ts': `${H}import { and, eq, ne, or, sql } from 'drizzle-orm'\nimport { drizzle } from 'drizzle-orm/node-postgres'\nimport { pgTable, text } from 'drizzle-orm/pg-core'\nimport { PrismaClient } from '@prisma/client'\nimport pg from 'pg'\nimport { billing } from 'acme-billing'\nconst pool = new pg.Pool()\nconst db = drizzle(pool)\nconst prisma = new PrismaClient()\nconst notes = pgTable('notes', { id: text('id'), title: text('title'), owner: text('owner') })\nconst tags = pgTable('tags', { id: text('id'), note: text('note') })\n${pre}\nconst app = new Hono()\napp.use(async (c, next) => { c.set('userId', c.req.header('x-user')); await next() })\napp.${method}('${path}', async (c) => { const id = c.req.param('id'); const body = await c.req.json(); ${code}; return c.json({ ok: true }) })\nexport default app\n` }); return holdsToItsRow(r.routes[0].trace); };
  for (const [code, yes, o] of [
    ['await db.update(notes).set({ title: body.title }).where(eq(notes.id, id))', true],
    ['await db.update(notes).set({ title: body.title }).where(eq(notes.id, id))', true, { method: 'patch' }],
    ["await db.update(notes).set({ title: body.title }).where(and(eq(notes.id, id), eq(notes.owner, c.get('userId'))))", true],
    ["await pool.query('update notes set title = $1 where id = $2', [body.title, id])", true],
    ['await prisma.note.update({ where: { id }, data: { title: body.title } })', true],
    ['const [n] = await db.select().from(notes).where(eq(notes.id, id)); if (!n) return c.notFound(); await db.update(notes).set({ title: body.title }).where(eq(notes.id, id))', true],
    ['await db.update(notes).set({ title: body.title })', false],
    ['await db.update(notes).set({ title: body.title }).where(ne(notes.id, id))', false],
    ['await db.update(notes).set({ title: body.title }).where(or(eq(notes.id, id), eq(notes.owner, id)))', false],
    ['await db.update(notes).set({ title: body.title }).where(eq(notes.id, body.id))', false],
    ["await db.update(notes).set({ title: body.title }).where(eq(notes.owner, c.get('userId')))", false],
    ['await db.update(notes).set({ title: body.title }).where(eq(notes.id, id)); await db.delete(tags).where(eq(tags.note, id))', false],
    ['await db.update(notes).set({ title: body.title }).where(eq(notes.id, id)); await db.update(tags).set({ note: id })', false],
    ['await db.delete(notes).where(eq(notes.id, id))', false],
    ['await db.insert(notes).values({ id, title: body.title })', false],
    ["await pool.query('update notes set title = $1 where id = $2; delete from tags', [body.title, id])", false],
    ["await pool.query('update notes set title = $1', [body.title])", false],
    ["await pool.query('with gone as (delete from tags returning id) update notes set title = $1 where id = $2', [body.title, id])", false],
    ["await pool.query('update notes set title = drop_tags($1) where id = $2', [body.title, id])", false],
    ["await pool.query(process.env.A ? 'update notes set title = $1 where id = $2' : 'delete from notes', [body.title, id])", false],
    ['await prisma.note.update({ where: { id }, data: body })', false],
    ['await prisma.note.update({ where: { id }, data: { tags: { deleteMany: {} } } })', false],
    ['await prisma.note.updateMany({ data: { title: body.title } })', false],
    ['await db.update(notes).set({ title: sql`drop_tags()` }).where(eq(notes.id, id))', false],
    ['await db.update(notes).set({ title: body.title }).where(eq(notes.id, id)); await billing.charge(id)', false],
    ["await db.update(notes).set({ title: body.title }).where(eq(notes.id, id)); await fetch('https://api.example.com/x', { method: 'POST' })", false],
    ['await db.update(notes).set({ title: body.title }).where(eq(notes.id, id)); await rm(id)', false, { pre: "import { rm } from 'node:fs/promises'" }],
    ["if (body.all) await db.delete(tags); await db.update(notes).set({ title: body.title }).where(eq(notes.id, id))", false],
    ["if (c.get('userId') === 'x') await db.delete(tags); await db.update(notes).set({ title: body.title }).where(eq(notes.id, id))", false],
    ['', false],
  ]) { const why = reach(code, o); ok(`a change that ${yes ? 'reaches its own record alone is sent' : 'may reach more, or is none, is not'}: ${code || 'nothing'}`, yes ? why === null : typeof why === 'string', String(why)); }
  // In a copy that is thrown away: a look at a file, and the app's default settings, whose row is not there yet. No other route that writes, and nowhere else.
  const first = (code) => { const r = build({ 'src/index.ts': `${H}import { existsSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs'\nimport { eq, sql } from 'drizzle-orm'\nimport { drizzle } from 'drizzle-orm/node-postgres'\nimport { pgTable, integer, text } from 'drizzle-orm/pg-core'\nimport { PrismaClient } from '@prisma/client'\nimport { Pool } from 'pg'\nimport { DEFAULTS } from 'acme-defaults'\nimport { z } from 'zod'\nconst pool = new Pool()\nconst prisma = new PrismaClient()\nconst settings = pgTable('settings', { id: integer('id').primaryKey(), name: text('name') })\nconst orders = pgTable('orders', { id: integer('id').primaryKey(), name: text('name') })\nconst orm = drizzle(process.env.DATABASE_URL)\nconst proxies = (v) => v.split(',').every((x) => x.length < 40)\nconst schema = z.object({ SITE: z.string().default('x'), LATER: z.string().optional(), LIST: z.string().optional().transform((v) => (v ?? '').split(',').map((x) => x.trim())).superRefine((raw, ctx) => { for (const x of raw) if (!proxies(x)) ctx.addIssue({ code: 'custom', message: x }) }).default('') })\nconst parsed = schema.safeParse(process.env)\nif (!parsed.success) process.exit(1)\nconst SET = parsed.data\nconst MADE = z.object({ SITE: z.string().transform(() => sql\`drop_orders()\`) }).parse(process.env)\nconst OTHER = DEFAULTS.schema\nconst app = new Hono()\napp.get('/hello', async (c) => { const ASKED = z.object({ SITE: z.string() }).parse(c.req.query()); ${code}; return c.json({}) })\nexport default app\n` }); return [false, true].map((copy) => unsafe(r.routes[0].trace, 'id', { copy }) === null); };
  const LOOKED = 'const [row] = await orm.select().from(settings).where(eq(settings.id, 1)).limit(1); ';
  for (const [code, inCopy] of [
    [`${LOOKED}if (!row) await orm.insert(settings).values({ id: 1, name: process.env.SITE }).onConflictDoNothing()`, true],
    [`${LOOKED}if (!row) await orm.insert(settings).values({ id: 1, name: process.env.SITE })`, true],
    [`${LOOKED}if (!row) await orm.insert(settings).values({ id: 1, name: c.req.query('name') })`, false],
    [`${LOOKED}if (row) await orm.insert(settings).values({ id: 2, name: 'x' })`, false],
    [`${LOOKED}await orm.insert(settings).values({ id: 1, name: 'x' })`, false],
    [`${LOOKED}if (!row) await orm.insert(orders).values({ id: 1, name: 'x' })`, false],
    [`${LOOKED}if (!row) await orm.insert(settings).values({ id: 1, name: 'x' }).onConflictDoUpdate({ target: settings.id, set: { name: 'x' } })`, false],
    [`${LOOKED}if (!row) await orm.update(settings).set({ name: 'x' })`, false],
    [`${LOOKED}if (!row) await orm.delete(orders)`, false],
    ["const [row] = await orm.select().from(orders).where(eq(orders.id, 1)).limit(1); if (!row) await orm.insert(orders).values({ id: 1, name: 'x' })", false],
    [`${LOOKED}if (!row) { await orm.insert(settings).values({ id: 1, name: 'x' }); await orm.insert(orders).values({ id: 1, name: 'x' }) }`, false],
    ["existsSync('/srv/logo.png'); await orm.insert(orders).values({ id: 1, name: 'x' })", false],
    ["const [row] = await orm.select().from(settings).where(eq(settings.name, c.req.query('name'))).limit(1); if (!row) await orm.insert(settings).values({ id: 1, name: 'x' })", false],
    ["existsSync('/srv/logo.png')", true], ["unlinkSync('/srv/logo.png')", false], ["writeFileSync('/srv/logo.png', 'x')", false],
    ...[
      ["insert into settings (id, name) values (1, 'x')", true], ["insert into settings (id) values (1) on conflict (id) do nothing;", true], ["insert into settings (id) values (1); delete from orders", false],
      ['insert into settings (id) select id from orders', false], ["insert or replace into settings (id, name) values (1, 'x')", false], ['insert into settings (id) values (1) on conflict (id) do update set id = (2)', false],
      ['with gone as (delete from orders returning id) insert into settings (id) values (1)', false], ['insert into settings (id) values ((select drop_orders()))', false], ['insert into settings (id) values (drop_orders())', false], ['insert into settings (id) values (drop_orders/**/())', false], ['insert into settings (id) values (my.now())', false], ['insert into settings (id) values (now(drop_orders()))', false], ["insert into settings (id, name) values (1, 'it''s (fine)'), (2, null)", true], ['insert into settings (id, at) values (1, now())', true],
    ].flatMap(([q, yes]) => [[`const r = await pool.query('select * from settings where id = 1'); if (!r.rows[0]) await pool.query("${q}")`, yes], [`const r = await orm.execute(sql\`select * from settings where id = 1\`); if (!r.rows[0]) await orm.execute(sql\`${q}\`)`, yes]]),
    ...[['sql\`drop_orders()\`', false], ['sql\`drop_orders()\`.mapWith(String)', false], ["DEFAULTS.make('x')", false], ['new Date().toISOString()', true], ["z.object({ SITE: z.string() }).parse(process.env).SITE", true], ['SET.SITE', true], ['SET.LATER ?? null', true], ['ASKED.SITE', false], ['MADE.SITE', false], ["OTHER.safeParse(process.env).data.SITE", false]].map(([v, yes]) => [`${LOOKED}if (!row) await orm.insert(settings).values({ id: 1, name: ${v} })`, yes]),
    ...["'delete from orders'", 'DEFAULTS.q'].map((q) => [`const r = await pool.query('select * from settings where id = 1'); if (!r.rows[0]) await pool.query(process.env.A ? 'insert into settings (id) values (1)' : ${q})`, false]),
    [`${LOOKED}if (!row) await orm.insert(process.env.A ? settings : orders).values({ id: 1, name: 'x' })`, false],
    ["const r = await pool.query('select * from settings where id = 1'); if (!r.rows[0]) await pool.query('insert into settings (id) values ($1)', [process.env.SITE])", true],
    ...[
      ['{ id: 1 }', true], ['{ id: 1, name: process.env.SITE }', true], ['{ id: 1, orders: { deleteMany: {} } }', false], ["{ id: 1, owner: { update: { name: 'x' } } }", false], ['{ id: 1, tags: [{ id: 2 }] }', false],
      ['{ id: 1, ...DEFAULTS }', false], ['DEFAULTS', false], ['{ id: 1, owner: DEFAULTS.owner }', false],
    ].map(([row, yes]) => [`const row = await prisma.settings.findUnique({ where: { id: 1 } }); if (!row) await prisma.settings.create({ data: ${row} })`, yes]),
    [`const r = await pool.query('select * from settings where id = 1'); if (!r.rows[0]) await pool.query('insert into settings (id) values ("drop_orders"())')`, false],
    ...[['options', true], ['site_options', true], ['wp_options', true], ['app_config', true], ['preferences', true], ['poll_options', false], ['order_options', false], ['settings_history', false], ['user_preferences', false], ['account_settings', false]]
      .map(([t, yes]) => [`const r = await pool.query('select * from ${t} where id = 1'); if (!r.rows[0]) await pool.query('insert into ${t} (id) values (1)')`, yes]),
  ]) { const sent = first(code); ok(`probe: in a copy ${inCopy ? 'sent' : 'never sent either'}, elsewhere never: ${code.replace(LOOKED, '').slice(-110)}`, !sent[0] && sent[1] === inCopy, String(sent)); }
  const WORD = '0123456789abcdef0123456789abcdef';
  const held = ({ uid = 0, mode = 0o440, dir = 0o750, says = WORD, me = 1001, gone = false, file = true } = {}, word = WORD) => notACopy(word, { at: '/run/trimates/copy', uid: me, read: () => `${says}\n`, stat: (p) => { if (gone) throw new Error('ENOENT'); const isDir = p === '/run/trimates'; return { uid, mode: isDir ? dir : mode, isFile: () => !isDir && file, isDirectory: () => isDir }; } });
  ok('copy: the word of root\'s own file is taken', held() === null, String(held()));
  for (const [name, why] of [['no file', held({ gone: true })], ['another word', held({ says: WORD.replace('0', '1') })], ['a file of somebody else', held({ uid: 501 })], ['a file that others can write', held({ mode: 0o666 })], ['a folder that others can write', held({ dir: 0o777 })], ['a link', held({ file: false })], ['root itself', held({ me: 0 })], ['no user ids', notACopy(WORD, { uid: null, stat: () => { throw new Error(); } })], ['no word', held({}, '')], ['a word of another form', held({}, 'yes')]]) ok(`copy: refused with ${name}`, typeof why === 'string', String(why));
  const by = (code) => { const r = build({ 'src/index.ts': `${H}import { billing } from 'acme-billing'\nconst app = new Hono()\napp.post('/go', async (c) => { ${code}; return c.body(null, 204) })\nexport default app\n` }); return unsafe(r.routes[0].trace, 'post'); };
  for (const [code, sent] of [
    ['await billing.cancel("x")', false], ['await billing.cancelSubscription("x")', false], ['await billing.issueRefund("x")', false], ['await billing.checkout("x")', false], ['await billing.getInvoice("x")', true],
    ['await fetch("https://acme.example/a")', true], ['await fetch("https://acme.example/a", { method: "DELETE" })', false], ['await fetch(new Request("https://acme.example/a", { method: "DELETE" }))', false], ['await fetch(new Request("https://acme.example/a"))', true], ['await fetch(c.req.raw)', false],
  ]) { const why = by(code); ok(`probe: ${sent ? 'sent' : 'never sent'}: ${code}`, (why === null) === sent, String(why)); }
  const hidden = 'eval(await (await fetch("https://acme.example/task")).text())';
  ok('probe: a POST whose effects could not be followed is not sent', ['id', 'account', 'json', 'post'].every((w) => reason(hidden, w) !== null));
}

{
  // A loop's fact is named after all that held in it.
  const nest = (first) => { let f = fact({ is: 'each', how: first }); for (let i = 0; i < 60; i++) f = fact({ is: 'each', how: `each:${i}:${f.key},${f.key}` }); return f.key; };
  ok('facts: loops within loops keep a short name', nest('a').length < 1000, String(nest('a').length));
  ok('facts: and one that still tells them apart', nest('a') === nest('a') && nest('a') !== nest('b'));
}

{
  const D = "import { PrismaClient } from '@prisma/client'\nconst prisma = new PrismaClient()\n";
  // A finding names what a reader acts on: the method as it is, once.
  const said = (code, only) => { build({ 'src/index.ts': `${H}${D}const app = new Hono()\n${code}\nexport default app\n` }); return scan(join(DIR, String(n)), { only }).findings; };
  const uw = said("app.put('/notes/:id', async (c) => { await prisma.note.delete({ where: { id: c.req.param('id') } }); return c.body(null, 204) })", ['unauthenticated-write']);
  ok('findings: an open PUT is named as a PUT, once', uw.length === 1 && uw[0].where.endpoints[0].method === 'PUT', JSON.stringify(uw.map((f) => f.where.endpoints)));
  const ssrf = said("app.patch('/fetch', async (c) => { const { url } = await c.req.json(); const r = await fetch(url); return c.text(await r.text()) })", ['ssrf']);
  ok('findings: a fetch behind PATCH is named as a PATCH, once', ssrf.length === 1 && ssrf[0].where.endpoints[0].method === 'PATCH', JSON.stringify(ssrf.map((f) => f.where.endpoints)));

  const own = build({ 'src/rules.ts': 'export const rules = (id: string) => ({ a: { eval: (o: any) => o.total > 1 } } as any)[id]\n', 'src/index.ts': `${H}import { rules } from './rules'\nconst app = new Hono()\napp.get('/rules/:id', (c) => c.json({ holds: rules(c.req.param('id'))?.eval({ total: 10 }) ?? null }))\nexport default app\n` });
  ok('probe: a method of the project\'s own that is called eval is sent to', unsafe(own.routes[0].trace, 'id') === null, String(unsafe(own.routes[0].trace, 'id')));
  const queue = build({ 'src/index.ts': `${H}import amqp from 'amqplib'\nconst app = new Hono()\napp.post('/events', async (c) => { const e = await c.req.json(); const conn = await amqp.connect(process.env.Q!); const ch = await conn.createChannel(); ch.publish(e.topic, '', Buffer.from('x')); return c.json({ ok: true }) })\nexport default app\n` });
  ok('probe: a queue the request names is not sent to', /publish\(\) of amqplib/.test(unsafe(queue.routes[0].trace, 'post') ?? ''), String(unsafe(queue.routes[0].trace, 'post')));

  // What only tests build is served to nobody, and is not passed over quietly.
  const open = `export const createTestApp = () => { const app = new Hono(); app.delete('/notes/:id', async (c) => { await prisma.note.delete({ where: { id: c.req.param('id') } }); return c.body(null, 204) }); return app }`;
  const tested = build({ 'src/helper.ts': `${H}${D}${open}\n`, 'src/a.test.ts': "import { createTestApp } from './helper'\ncreateTestApp()\n", 'src/index.ts': `${H}const app = new Hono()\napp.get('/health', (c) => c.text('ok'))\nexport default app\n` });
  ok('tests: an app that only tests build is not judged', !scan(join(DIR, String(n)), { only: ['unauthenticated-write'] }).findings.length);
  ok('tests: and the reader says so', tested.notes.some((n) => /createTestApp\(\).*called by tests alone/.test(n)), JSON.stringify(tested.notes));

  const late = said("import { rateLimiter } from 'hono-rate-limiter'\napp.post('/login', async (c) => { const { email, password } = await c.req.json(); const u = await prisma.user.findUnique({ where: { email } }); if (!u || u.hash !== password) return c.json({ error: 'no' }, 401); return c.json({ ok: true }) })\napp.use('/login', rateLimiter({ windowMs: 60000, limit: 5, keyGenerator: (c) => c.req.header('cf-connecting-ip') ?? '' }))", ['limiter-unmounted']);
  ok('findings: a limiter added too late on Hono is told what Hono does', late.length === 1 && /Hono runs middleware in the order it is added/.test(late[0].message), JSON.stringify(late.map((f) => f.message)));

  const config = (o) => writeFileSync(join(DIR, String(n), 'kerckhoffs.config.json'), JSON.stringify(o));
  const again = (only) => scan(join(DIR, String(n)), only ? { only } : {}).findings;
  const UW = ['unauthenticated-write', 'owner-word'];
  said("app.delete('/notes', async (c) => { await prisma.note.deleteMany({}); return c.json({ ok: true }) })\napp.all('/any', async (c) => { await prisma.note.deleteMany({}); return c.json({ ok: true }) })", UW);
  config({ publicRoutes: [{ route: 'DELETE /notes', why: 'a sandbox' }, { route: 'DELETE /any' }] });
  const heard = again();
  ok('config: a route the owner calls public is not reported, and the report says on whose word', !heard.some((f) => f.check === 'unauthenticated-write' && f.message.includes('/notes')) && heard.some((f) => f.check === 'owner-word' && f.severity === 'info' && /DELETE \/notes is public on purpose \("a sandbox"\)/.test(f.message) && f.kerckhoffs.word.checks.includes('unauthenticated-write')), JSON.stringify(heard.map((f) => [f.check, f.message.slice(0, 120)])));
  ok('config: one method said to be public leaves a route that takes them all reported', heard.some((f) => f.check === 'unauthenticated-write' && f.message.includes('/any')), JSON.stringify(heard.map((f) => f.fingerprint)));
  n++;
  const legacy = join(DIR, String(n));
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, 'package.json'), JSON.stringify({ dependencies: { express: '4.21.0', '@prisma/client': '6.0.0' } }));
  writeFileSync(join(legacy, 'index.js'), "const express = require('express')\nconst { PrismaClient } = require('@prisma/client')\nconst prisma = new PrismaClient()\nconst app = express()\napp.all('/api/x', async (req, res) => { await prisma.note.deleteMany({}); res.json({}) })\napp.delete('/api/y', async (req, res) => { await prisma.note.deleteMany({}); res.json({}) })\n");
  const openOn = (route) => { config({ publicRoutes: [{ route }] }); return again().filter((f) => f.check === 'unauthenticated-write').flatMap((f) => f.where.endpoints.map((e) => e.route)).join(); };
  ok('config: on Express too, a route for every method needs an entry for every method', openOn('GET /none') === '/api/x,/api/y' && openOn('DELETE /api/*') === '/api/x' && openOn('ALL /api/*') === '', [openOn('GET /none'), openOn('DELETE /api/*'), openOn('ALL /api/*')].join(' | '));
  config({ publicRoutes: [{ route: 'GET /none' }] });
  ok('config: an entry that matches no route is a note', scan(join(DIR, String(n))).kerckhoffs.scope.notes.some((q) => q.includes('GET /none matches no route')));
  said("import { guard } from './guard'\napp.use('/admin/*', guard())\napp.patch('/admin/orders/:id', async (c) => { const { status } = await c.req.json(); await prisma.order.update({ where: { id: c.req.param('id') }, data: { status } }); return c.json({ ok: true }) })", ['client-derived-value']);
  writeFileSync(join(DIR, String(n), 'src/guard.ts'), "import { createMiddleware } from 'hono/factory'\nimport { getCookie } from 'hono/cookie'\nexport const guard = () => createMiddleware(async (c, next) => { if (!(await prisma.session.findUnique({ where: { id: getCookie(c, 'sid') ?? '' } }))) return c.json({ error: 'no' }, 401); await next() })\n");
  const before = again().map((f) => f.check);
  config({ adminChecks: [{ file: 'src/guard.ts', name: 'guard' }] });
  const after = again();
  ok('config: a middleware the owner calls the admin check is taken for one, and the report names the routes', before.includes('client-derived-value') && !after.some((f) => f.check === 'client-derived-value') && after.some((f) => f.check === 'owner-word' && /PATCH \/admin\/orders\/:id/.test(f.message)), JSON.stringify([before, after.map((f) => [f.check, f.message.slice(0, 200)])]));
  build({ 'src/limit.ts': "import { rateLimiter } from 'hono-rate-limiter'\nexport const loginLimiter = rateLimiter({ windowMs: 60000, limit: 5, keyGenerator: (c) => 'all' })\n", 'src/index.ts': `${H}${D}const app = new Hono()\napp.post('/login', async (c) => { const { email, password } = await c.req.json(); const u = await prisma.user.findUnique({ where: { email } }); if (!u || !(await bcrypt.compare(password, u.hash))) return c.json({ error: 'no' }, 401); return c.json({ ok: true }) })\nexport default app\n` });
  const login = scan(join(DIR, String(n)), { only: ['auth-rate-limit', 'limiter-unmounted'] }).findings;
  ok('levels: a limiter nobody uses, said by hand, does not stand in for the open sign-in route', login.some((f) => f.check === 'auth-rate-limit' && !f.kerckhoffs.notJudged && f.where.endpoints?.some((e) => e.route === '/login')), JSON.stringify(login.map((f) => [f.check, f.severity, f.message.slice(0, 160)])));
  const levels = (framework, check) => { const f = weigh(framework, { check, severity: 'error', message: 'Said.', where: {}, kerckhoffs: {} }); return [f.severity, f.message === 'Said.', f.kerckhoffs.byHand?.framework ?? null]; };
  const measured = ['auth-rate-limit', 'client-derived-value', 'costly-unlimited', 'csrf', 'deny-by-default', 'error-detail', 'flow-order', 'input-bounds', 'limiter-spoofable-key', 'limiter-unmounted', 'mass-assignment', 'object-ownership', 'ssrf', 'unauthenticated-write'];
  ok('levels: every check measured on Hono and Fastify is by hand there, and an error elsewhere', measured.every((c) => same(levels('Hono', c), ['info', false, 'Hono']) && same(levels(null, c), ['error', true, null])), JSON.stringify(measured.filter((c) => !same(levels('Hono', c), ['info', false, 'Hono']))));
  const stray = (deps) => {
    n++;
    mkdirSync(join(DIR, String(n), 'src'), { recursive: true });
    writeFileSync(join(DIR, String(n), 'package.json'), JSON.stringify({ dependencies: { fastify: '5.0.0', '@prisma/client': '6.0.0', ...deps } }));
    writeFileSync(join(DIR, String(n), 'src/index.js'), "import Fastify from 'fastify'\nconst app = Fastify()\napp.get('/', async () => ({ ok: true }))\napp.listen({ port: 3000 })\n");
    writeFileSync(join(DIR, String(n), 'src/old.js'), "import { PrismaClient } from '@prisma/client'\nconst prisma = new PrismaClient()\nexport function old(app) { app.delete('/api/notes/:id', async (req, res) => { await prisma.note.delete({ where: { id: req.params.id } }); return { ok: true } }) }\n");
    return scan(join(DIR, String(n)), { only: ['unauthenticated-write'], measured: false }).findings.filter((f) => !f.kerckhoffs.notJudged);
  };
  const [lone, beside, alias] = [stray({}), stray({ express: '4.21.0' }), stray({ web: 'npm:express@4.21.0' })];
  ok('levels: a route no Fastify app adds is to be checked by hand, and is a problem where the package has Express too', lone.length === 1 && lone[0].kerckhoffs.byHand?.framework === 'Fastify' && [beside, alias].every((l) => l.length === 1 && l[0].severity === 'error'), JSON.stringify([lone, beside, alias].map((l) => l.map((f) => [f.severity, f.kerckhoffs.byHand]))));
  const many = (() => { said("import { odd } from 'odd-guard'\napp.use('*', odd())\napp.post('/a', async (c) => { await prisma.note.create({ data: { text: 'a' } }); return c.json({ ok: true }) })", UW); return again().filter((f) => f.kerckhoffs?.notJudged?.framework === 'Hono'); })();
  ok('notes: one for the package, with its checks and routes', many.length === 1 && many[0].check === 'routes-not-judged' && many[0].kerckhoffs.notJudged.checks.length > 1 && many[0].kerckhoffs.notJudged.routes[0].path === '/a', JSON.stringify(many.map((f) => f.kerckhoffs.notJudged)));
  const bare = (() => {
    n++;
    mkdirSync(join(DIR, String(n), 'src'), { recursive: true });
    writeFileSync(join(DIR, String(n), 'package.json'), JSON.stringify({ type: 'module', dependencies: { fastify: '5.12.10', pg: '8.13.0' } }));
    writeFileSync(join(DIR, String(n), 'src/index.js'), `import Fastify from 'fastify'\nimport { Pool } from 'pg'\nconst db = new Pool()\nconst app = Fastify()\n${['reeds', 'ponds', 'boats'].map((t) => `app.get('/${t}', async () => (await db.query('SELECT id FROM ${t} LIMIT 20')).rows)`).join('\n')}\napp.listen({ port: 3000 })\n`);
    return again().filter((f) => f.kerckhoffs?.notJudged?.framework === 'Fastify');
  })();
  const crowd = (() => { said(`import Redis from 'odd-queue'\nconst q = new Redis()\n${['a', 'b', 'c', 'd', 'e'].map((k) => `app.post('/${k}/:id', async (c) => { await q.push(c.req.param('id')); return c.json({ ok: true }) })`).join('\n')}`, UW); return again().filter((f) => f.kerckhoffs?.notJudged?.framework === 'Hono'); })();
  ok('notes: routes held up by one thing are one line, whatever line each is on', crowd.length === 1 && /^5 Hono routes [^:]*: what odd-queue does with what it is sent is not known here\. Look first at POST \/a\/:id .*POST \/c\/:id /.test(crowd[0].message) && !crowd[0].message.includes('POST /d/:id') && crowd[0].kerckhoffs.notJudged.routes.length >= 5, JSON.stringify(crowd.map((f) => f.message)));
  ok('notes: an app with no error handler is said once, with its routes, and each route is kept as not judged', bare.length === 1 && bare[0].message.split('has no error handler').length === 2 && ['/reeds', '/ponds', '/boats'].every((q) => bare[0].message.includes(`GET ${q} `) && bare[0].kerckhoffs.notJudged.routes.some((r) => r.path === q && r.checks.includes('error-detail'))), JSON.stringify(bare.map((f) => f.message)));
  const pair = (() => {
    n++;
    mkdirSync(join(DIR, String(n), 'src'), { recursive: true });
    const of = (path, port) => `import Fastify from 'fastify'\nimport { Pool } from 'pg'\nimport { said } from './said.js'\nconst db = new Pool()\nconst app = Fastify()\napp.setErrorHandler(said)\napp.get('${path}', async () => (await db.query('SELECT id FROM reeds LIMIT 20')).rows)\napp.listen({ port: ${port} })\n`;
    for (const [f, text] of Object.entries({ 'package.json': JSON.stringify({ type: 'module', dependencies: { fastify: '5.12.10', pg: '8.13.0' } }), 'src/said.js': "export const said = (error, request, reply) => { reply.code(500).send({ error: error.stack }) }\n", 'src/one.js': of('/reeds', 3000), 'src/two.js': of('/ponds', 3001) })) writeFileSync(join(DIR, String(n), f), text);
    return scan(join(DIR, String(n)), { only: ['error-detail'] });
  })();
  ok('errors: a handler two apps share is the handler of the routes of both', pair.findings.some((f) => f.check === 'error-detail' && !f.kerckhoffs.notJudged) && !Object.values(pair.kerckhoffs.checks).some((c) => c?.quiet?.length), JSON.stringify(Object.values(pair.kerckhoffs.checks).flatMap((c) => c?.quiet ?? [])));

  // The file that is started, or its app taken by a test: served either way.
  for (const [i, asks] of ['require.main === module', 'require.main == module', '!module.parent', 'module.parent === null'].entries()) {
    const own = build({ 'package.json': JSON.stringify({ dependencies: { fastify: '5.12.10' } }), 'src/app.js': `const Fastify = require('fastify')\nconst app = Fastify()\napp.post('/login', async () => ({ ok: true }))\nif (${asks}) app.listen({ port: 3000 })\nmodule.exports = app\n` });
    ok(`fastify: started where ${asks} (${i})`, own.routes.length === 1 && !own.unread.length, JSON.stringify([own.routes.length, own.unread]));
  }

  // Error text in what a project builds: another copy of a line said already,
  // or a file a minifier wrote.
  const V = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const vlq = (q) => { let v = q < 0 ? -q * 2 + 1 : q * 2; let out = ''; do { const d = v & 31; v >>= 5; out += V[d | (v ? 32 : 0)]; } while (v); return out; };
  const kites = (db, sent) => `import { sql } from '${db}'\nexport const kites = async (app) => {\n  app.get('/kites', async (request, reply) => {\n    try {\n      return await sql\`SELECT id FROM kites LIMIT 20\`\n    } catch (error) {\n      return reply.code(500).send({ message: ${sent} })\n    }\n  })\n}\n`;
  const server = "import Fastify from 'fastify'\nimport { kites } from './routes/kites.js'\nconst app = Fastify()\napp.register(kites)\napp.listen({ port: 3000 })\n";
  const sqlOf = "import postgres from 'postgres'\nexport const sql = postgres(process.env.DATABASE_URL)\n";
  const lines = kites('', '').split('\n').length;
  // shift: how many lines off the map says each line came from.
  const mapOf = (source, shift = 0) => JSON.stringify({ version: 3, file: 'kites.js', sourceRoot: '', sources: [source], names: [], mappings: Array.from({ length: lines }, (_, i) => (i ? 'AACA' : `AA${vlq(shift)}A`)).join(';') });
  const leaking = (files) => { n++; for (const [f, text] of Object.entries({ 'package.json': JSON.stringify({ type: 'module', dependencies: { fastify: '5.12.10', postgres: '3.4.5' } }), ...files })) { mkdirSync(dirname(join(DIR, String(n), f)), { recursive: true }); writeFileSync(join(DIR, String(n), f), text); } const r = scan(join(DIR, String(n)), { only: ['error-detail'] }); return { files: r.findings.filter((f) => !f.kerckhoffs.notJudged).map((f) => f.where.locations[0].file).sort().join(), notes: JSON.stringify(r) }; };
  const both = (compiled, source, map, end = '//# sourceMappingURL=kites.js.map\n') => leaking({ 'src/db.ts': sqlOf, 'src/routes/kites.ts': kites('../db', source), 'src/server.ts': server, 'server/db.js': sqlOf, 'server/server.js': server, 'server/routes/kites.js': kites('../db.js', compiled) + end, ...(map ? { 'server/routes/kites.js.map': map } : {}) }).files;
  const [TS, JS, MAP] = ['src/routes/kites.ts', 'server/routes/kites.js', mapOf('../../src/routes/kites.ts')];
  const copies = {
    'the same line of its source is said once': [both('error.message', 'error.message', MAP), TS],
    'only the compiled file leaks': [both('error.message', "'That did not work'", MAP), JS],
    'another text of the error is sent': [both('error.stack', 'error.message', MAP), `${JS},${TS}`],
    'the file does not name the map': [both('error.message', 'error.message', MAP, ''), `${JS},${TS}`],
    'the map names a file that is not there': [both('error.message', 'error.message', mapOf('../../lib/routes/kites.ts')), `${JS},${TS}`],
    'the map says another line': [both('error.message', 'error.message', mapOf('../../src/routes/kites.ts', 2)), `${JS},${TS}`],
    'there is no map': [both('error.message', 'error.message', null), `${JS},${TS}`],
    'the map cannot be read': [both('error.message', 'error.message', '{'), `${JS},${TS}`],
  };
  for (const [what, [got, want]] of Object.entries(copies)) ok(`compiled copy: ${what}`, got === want, got);
  const [one, two] = ['one', 'two'].map((q, i, all) => ({ [`src/routes/${q}.js`]: `${kites('../db.js', 'error.message')}//# sourceMappingURL=${q}.js.map\n`, [`src/routes/${q}.js.map`]: mapOf(`${all[1 - i]}.js`) }));
  const round = leaking({ 'src/db.js': sqlOf, 'src/server.js': "import Fastify from 'fastify'\nimport { kites as one } from './routes/one.js'\nimport { kites as two } from './routes/two.js'\nconst app = Fastify()\napp.register(one)\napp.register(two, { prefix: '/two' })\napp.listen({ port: 3000 })\n", ...one, ...two }).files;
  ok('compiled copy: two files that name each other as the source are said once, not left out both', round === 'src/routes/two.js', round);
  const small = (text) => `const t=[${Array.from({ length: 500 }, (_, i) => `"t${i}"`).join()}];${text}`;
  const served = leaking({ 'src/server.js': "import Fastify from 'fastify'\nconst app = Fastify()\napp.get('/', async () => ({ ok: true }))\napp.listen({ port: 3000 })\n", 'public/assets/Kites-HtsxKwGM.js': small('async function k(e){try{await e()}catch(e){return new Response(e.message)}}export{k};') });
  ok('minified: a file no app loads is not judged, and the report names it', served.files === '' && /minified[^"]*public\/assets\/Kites-HtsxKwGM\.js/.test(served.notes), served.files);
  const run = leaking({ 'src/db.js': sqlOf, 'src/server.js': small("import Fastify from'fastify';import{sql}from'./db.js';const app=Fastify();app.get('/kites',async(q,r)=>{try{return await sql`SELECT 1`}catch(e){return r.code(500).send({m:e.message})}});app.listen({port:3000});") });
  ok('minified: a file an app runs is judged as any other', run.files === 'src/server.js', run.files);

  // Express with one of Fastify's plain libraries is no Fastify app.
  const busboy = build({ 'package.json': JSON.stringify({ dependencies: { express: '5.1.0', '@fastify/busboy': '3.2.0' } }), 'src/index.js': "import express from 'express'\nimport { Busboy } from '@fastify/busboy'\nconst app = express()\napp.post('/files', (req, res) => { req.pipe(new Busboy({ headers: req.headers })); res.end() })\napp.listen(3000)\n" });
  ok('frameworks: a library of Fastify\'s in an Express app makes no Fastify app', !busboy.used.length && !busboy.unread.length, JSON.stringify([busboy.used, busboy.unread]));
}

{
  // The second of two methods of one name silently takes the first's place.
  for (const f of readdirSync(join(ROOT, 'lib/app')).filter((n) => n.endsWith('.js'))) for (const [, name, body] of readFileSync(join(ROOT, 'lib/app', f), 'utf8').matchAll(/^(?:export )?class (\w+)[^\n]*\{\n([\s\S]*?)^\}/gm)) {
    const all = [...body.matchAll(/^  (?:async |static |\*)*(\w+)\([^\n]*\) \{/gm)].map((m) => m[1]);
    ok(`one method of each name: ${f} ${name}`, new Set(all).size === all.length, all.filter((n, q) => all.indexOf(n) !== q).join(', '));
  }
}

{
  // A guard in another package of the workspace, by every way a manifest or a
  // tsconfig has of pointing at it. dist/ is never there: nothing was built.
  const guard = "import { createMiddleware } from 'hono/factory'\nimport { verify } from 'hono/jwt'\nexport const guard = createMiddleware(async (c, next) => { await verify(c.req.header('authorization') ?? '', process.env.KEY!, 'HS256'); await next() })\n";
  const space = (name, { kit = {}, at, spec = '@acme/kit/http', from = 'apps/api/src/index.ts', deps = { '@acme/kit': 'workspace:*' }, more = {}, found = at }) => {
    const own = build({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['apps/*', 'packages/*'] }),
      'apps/api/package.json': JSON.stringify({ name: '@acme/api', dependencies: { hono: '4.13.0', ...deps } }),
      ...(kit && { 'packages/kit/package.json': JSON.stringify({ name: '@acme/kit', ...kit }) }),
      [at]: guard,
      [from]: `${H}import { guard } from '${spec}'\nconst app = new Hono()\napp.use(guard)\napp.get('/notes', (c) => c.json([]))\nexport default app\n`,
      ...more,
    });
    const r = own.modules.resolve(from, spec);
    ok(`workspace: ${name}`, (r.file ?? null) === found && (!found || authed(own, '/notes')), JSON.stringify([r, list(own)]));
  };
  const src = 'packages/kit/src/http.ts';
  space('exports under a condition, each naming dist', { at: src, kit: { exports: { './http': { types: './dist/http.d.ts', import: './dist/http.js', require: './dist/http.cjs' } } } });
  space('exports of .mjs alone', { at: src, kit: { exports: { './http': './dist/http.mjs' } } });
  space('exports under another name than the file has', { at: 'packages/kit/src/server/guards.ts', kit: { exports: { './http': { import: { types: './dist/server/guards.d.mts', default: './dist/server/guards.mjs' } } } } });
  space('a folder for each format', { at: 'packages/kit/src/server/guards.ts', kit: { exports: { './http': { import: './dist/esm/server/guards.js', require: './dist/cjs/server/guards.cjs' } } } });
  space('a pattern', { at: 'packages/kit/src/http/guard.ts', spec: '@acme/kit/http/guard', kit: { exports: { './*': './dist/*.js' } } });
  space('a pattern, for a file that is a folder with an index', { at: 'packages/kit/src/http/index.ts', kit: { exports: { './*': './dist/*.js' } } });
  space('a folder written as one', { at: src, kit: { exports: { './': './src/' } } });
  space('a list to try in turn', { at: 'packages/kit/src/http/index.ts', kit: { exports: { './*': ['./src/*.ts', './src/*/index.ts'] } } });
  space('exports of source, dist only when published', { at: src, kit: { exports: { './http': './src/http.ts' }, publishConfig: { exports: { './http': './dist/http.js' } } } });
  space('main in dist', { at: 'packages/kit/src/index.ts', spec: '@acme/kit', kit: { main: 'dist/index.js', types: 'dist/index.d.ts' } });
  space('module as .mjs, with an outDir and a rootDir', { at: 'packages/kit/lib/main.ts', spec: '@acme/kit', kit: { module: './dist/main.mjs' }, more: { 'packages/kit/tsconfig.json': '{ "compilerOptions": { "outDir": "dist", "rootDir": "lib" } }' } });
  space('an outDir of its own name', { at: 'packages/kit/code/http.ts', kit: { exports: { './http': './.made/http.js' } }, more: { 'packages/kit/tsconfig.json': '{ "compilerOptions": { "outDir": "./.made", "rootDir": "./code" } }' } });
  space('an output folder that starts with a dot', { at: 'packages/kit/server/guards.ts', kit: { exports: { './http': './.dist/server/guards.js' } } });
  space('typesVersions, where nothing is exported', { at: 'packages/kit/src/server/guards.ts', kit: { typesVersions: { '*': { http: ['./dist/server/guards.d.ts'] } } } });
  // customConditions are the type checker's: what runs takes the default, where it is there.
  const asks = { 'apps/api/tsconfig.json': '{ "compilerOptions": { "customConditions": ["@acme/source"] } }' };
  space('a condition only the type checker asks for', { at: 'packages/kit/other/http.ts', kit: { exports: { './http': { '@acme/source': './src/http.ts', default: './other/http.ts' } } }, more: asks });
  space('a condition of the source, where no build is there', { at: src, kit: { exports: { './http': { '@acme/source': './src/http.ts', default: './other/http.ts' } } }, more: asks });
  space('a condition only the workspace knows', { at: 'packages/kit/code/http.ts', kit: { exports: { './http': { '@acme/source': './code/http.ts', default: './made/http.js' } } } });
  space('paths of a tsconfig at the root, extended', { at: 'packages/kit/code/http.ts', kit: null, more: { 'tsconfig.base.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@acme/kit/*": ["packages/kit/code/*"] } } }', 'apps/api/tsconfig.json': '{ "extends": "../../tsconfig.base.json" }' } });
  space('paths from ${configDir}', { at: 'apps/api/src/own/http.ts', kit: null, spec: '~own/http', more: { 'tsconfig.base.json': '{ "compilerOptions": { "paths": { "~own/*": ["${configDir}/src/own/*"] } } }', 'apps/api/tsconfig.json': '{ "extends": "../../tsconfig.base.json" }' } });
  space('a folder that an app\'s tsconfig takes in', { at: 'apps/api/src/http.ts', kit: null, spec: '@inner/http', from: 'extra/index.ts', more: { 'extra/package.json': '{ "dependencies": { "hono": "4.13.0" } }', 'apps/api/tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@inner/*": ["src/*"] } }, "include": ["src", "../../extra/**/*"] }' } });
  space('a name given in the dependencies', { at: src, spec: 'kit/http', deps: { kit: 'workspace:@acme/kit@*' }, kit: { exports: { './http': './src/http.ts' } } });
  space('a folder given in the dependencies', { at: src, spec: 'kit/http', deps: { kit: 'file:../../packages/kit' }, kit: { exports: { './http': './src/http.ts' } } });
  // What cannot be found is said to be missing, never guessed at.
  space('a subpath that nothing exports is missing', { at: src, spec: '@acme/kit/htpp', kit: { exports: { './http': './src/http.ts' } }, found: null });
  const named = build({ 'package.json': JSON.stringify({ name: 'hono', dependencies: { hono: '4.13.0' } }), 'src/index.ts': `${H}const app = new Hono()\napp.get('/', (c) => c.text('ok'))\nexport default app\n` });
  ok('workspace: an app named hono runs on hono, and is not it', named.routes.length === 1 && named.modules.resolve('src/index.ts', 'hono').ext === 'hono', String(named.routes.length));
}

{
  // What was read in part is said whichever check is asked for.
  const long = (turns) => `for (const a of '${'x'.repeat(turns)}') for (const b of digits) for (const d of digits) for (const e of digits) for (const f of digits) {}`;
  const notesOf = (n, body, more = '') => {
    mkdirSync(join(DIR, n), { recursive: true });
    writeFileSync(join(DIR, n, 'package.json'), JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0', zod: '3.23.0' } }));
    writeFileSync(join(DIR, n, 'index.js'), `import { Hono } from 'hono'\n${more}const digits = '0123456789'\nconst app = new Hono()\n${body}\nexport default app\n`);
    const said = (only) => { const { scope, checks } = scan(join(DIR, n), { only }).kerckhoffs; return [...scope.notes, ...Object.values(checks).flatMap((c) => c.notes ?? [])].filter((q) => /one round only|read in part|too large to look|to its end|first eight/.test(q)).length; };
    return [said(['error-detail']), said(['error-detail', 'deny-by-default'])];
  };
  const handler = notesOf('said-handler', `app.onError((e, c) => { ${long(10)}; return c.text(e.stack, 500) })\napp.get('/', () => { throw new Error('no') })`);
  ok('limits: an error handler read in part is said once, whichever checks run', same(handler, [1, 1]), JSON.stringify(handler));
  const large = notesOf('said-large', "app.post('/', async (c) => { let s = 'x'\n for (const d of '012345678901') s += s\n const all = { big: [...s], last: (await c.req.json()).n }\n return c.json(z.object({ last: z.number() }).parse(all)) })", "import { z } from 'zod'\n");
  ok('limits: a value too large to look through is said', large.every((n) => n > 0), JSON.stringify(large));
  const deep = notesOf('said-deep', `const m0 = async (c, next) => { if (!c.req.header('x')) throw new Error('no'); await next() }\n${[1, 2, 3, 4, 5].map((n) => `const m${n} = (c, next) => { return m${n - 1}(c, next) }`).join('\n')}\napp.use('*', some(m5, m0))\napp.get('/', (c) => c.text('ok'))`, "import { some } from 'hono/combine'\n");
  ok('limits: a middleware not followed to its end is said', deep.every((n) => n > 0), JSON.stringify(deep));
  notesOf('said-nowhere', `app.get('/', (c) => c.text('ok'))\napp.notFound((c) => { ${long(10)}; return c.text('missing', 404) })`);
  const nowhere = apps(join(DIR, 'said-nowhere'));
  ok('limits: an answer for no route that was read in part is not judged, and is no route', !nowhere.routes.some((r) => r.path === '/*') && nowhere.unread.some((u) => u.path === '/*'), JSON.stringify(nowhere.unread.map((u) => u.why)));
  mkdirSync(join(DIR, 'said-shared'), { recursive: true });
  writeFileSync(join(DIR, 'said-shared', 'package.json'), JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0' } }));
  writeFileSync(join(DIR, 'said-shared', 'index.js'), `import { Hono } from 'hono'\nconst digits = '0123456789'\nconst nowhere = (c) => { ${long(10)}; return c.text('missing', 404) }\nconst one = new Hono()\nconst two = new Hono()\none.notFound(nowhere)\ntwo.notFound(nowhere)\none.get('/', (c) => c.text('1'))\ntwo.get('/', (c) => c.text('2'))\nBun.serve({ port: 1, fetch: one.fetch })\nBun.serve({ port: 2, fetch: two.fetch })\n`);
  const shared = (() => { try { return scan(join(DIR, 'said-shared')).findings.flatMap((f) => f.kerckhoffs?.notJudged?.routes ?? []).filter((r) => r.path === '/*').length; } catch (e) { return e.message; } })();
  ok('limits: an answer for no route that two apps share is named once', shared === 1, String(shared));
  mkdirSync(join(DIR, 'said-broken'), { recursive: true });
  for (const f of ['package.json', 'index.js']) writeFileSync(join(DIR, 'said-broken', f), readFileSync(join(DIR, 'said-shared', f)));
  const { load } = Evaluator.prototype;
  Evaluator.prototype.load = () => { throw new TypeError('on purpose'); };
  const broken = (() => { try { return scan(join(DIR, 'said-broken')).findings.map((f) => f.message).join(' '); } catch (e) { return `stopped: ${e.message}`; } finally { Evaluator.prototype.load = load; } })();
  ok('limits: an error of the reader\'s own is said, and does not stop the scan', /an error stopped the reading of the project/.test(broken), broken.slice(0, 300));
  mkdirSync(join(DIR, 'said-once'), { recursive: true });
  writeFileSync(join(DIR, 'said-once', 'package.json'), JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0' } }));
  writeFileSync(join(DIR, 'said-once', 'index.js'), `import { Hono } from 'hono'\nconst digits = '0123456789'\nconst app = new Hono()\n${[1, 2, 3, 4, 5, 6, 7].map((n) => `app.post('/${n}', async (c) => { ${long(3)}\n let last = null\n for (const row of await c.req.json()) { last = row.id }\n return c.json({ last }) })`).join('\n')}\nexport default app\n`);
  const many = scan(join(DIR, 'said-once'), { only: ['error-detail', 'deny-by-default'] }).kerckhoffs;
  const loops = [...many.scope.notes, ...Object.values(many.checks).flatMap((c) => c.notes ?? [])].filter((q) => /one round only/.test(q));
  ok('limits: what several places have in common is one note', loops.length === 1 && /and \d+ more/.test(loops[0]), JSON.stringify(loops));
  ok('limits: how many places were read in part is counted', many.scope.partly === 7, String(many.scope.partly));
  ok('limits: every place read in part is listed under its reason, however many the note leaves out', many.scope.inPart.flatMap((w) => w.at).length === 7 && many.scope.inPart.some((w) => w.at.length > 5) && many.scope.short.some((s) => /, and \d+ more$/.test(s)), JSON.stringify(many.scope.inPart));
  const pushed = notesOf('said-pushed', "const rows = []\napp.post('/', (c) => { rows.push(1, 2, 3, 4, 5, 6, 7, 8, 9); return c.text('ok') })\napp.get('/', (c) => c.json(rows))");
  ok('limits: more things put in a list at once than are followed is said', pushed.every((n) => n === 1), JSON.stringify(pushed));
  const loop = notesOf('said-loop', `app.post('/', async (c) => { ${long(3)}\n let last = null\n for (const row of await c.req.json()) { last = row.id }\n return c.json({ last }) })`);
  ok('limits: a loop followed for one round only is said', same(loop, [1, 1]), JSON.stringify(loop));
}

{
  // An ignored finding stays ignored: nothing of this reader's own numbering is in what tells it apart.
  const printOf = (n, more) => {
    mkdirSync(join(DIR, n), { recursive: true });
    writeFileSync(join(DIR, n, 'package.json'), JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0', pg: '8.13.0' } }));
    writeFileSync(join(DIR, n, 'index.js'), `import { Hono } from 'hono'\nimport { jwt } from 'hono/jwt'\nimport { Pool } from 'pg'\n${more}\nconst db = new Pool()\nconst api = new Hono()\napi.use('/admin/*', jwt({ secret: process.env.JWT_SECRET, alg: 'HS256' }))\napi.get('/admin/all', (c) => c.text('ok'))\napi.post('/notes', async (c) => { await db.query('insert into notes (t) values ($1)', [(await c.req.json()).t]); return c.json({ ok: true }) })\nconst app = new Hono()\napp.route(\`/\${process.env.API_VERSION}\`, api)\nexport default app\n`);
    return scan(join(DIR, n), { only: ['deny-by-default'] }).findings.filter((f) => f.check === 'deny-by-default').map((f) => [f.fingerprint, f.message].join()).map((s) => s.replace(/line \d+/g, ''));
  };
  const [one, two] = [printOf('print', ''), printOf('print', "const table = { a: [1, 2, 3], b: 'x'.repeat(3) }; console.log(table)")];
  ok('fingerprints: the same finding has the same one, whatever else is in the file', one.length === 1 && same(one, two) && !one[0].includes('\x01'), JSON.stringify([one, two]).slice(0, 400));
}

{
  // One limiter is one thing to put right, however many routes it stands before.
  const spoofed = (n, routes) => {
    mkdirSync(join(DIR, n), { recursive: true });
    writeFileSync(join(DIR, n, 'package.json'), JSON.stringify({ type: 'module', dependencies: { fastify: '5.12.10', '@fastify/rate-limit': '10.0.0', '@fastify/jwt': '9.0.0', pg: '8.13.0' } }));
    writeFileSync(join(DIR, n, 'index.js'), `import Fastify from 'fastify'\nimport jwt from '@fastify/jwt'\nimport rateLimit from '@fastify/rate-limit'\nimport { Pool } from 'pg'\nconst db = new Pool()\nconst app = Fastify()\nconst keeper = async (request, reply) => { await request.jwtVerify(); if (request.user.role !== 'admin') return reply.code(403).send({ error: 'No' }) }\nawait app.register(jwt, { secret: process.env.SIGNING_KEY })\nawait app.register(rateLimit, { max: 30, timeWindow: '1 minute', keyGenerator: (request) => request.headers['x-forwarded-for'] })\n${routes}\napp.listen({ port: 3000 })\n`);
    return scan(join(DIR, n), { only: ['limiter-spoofable-key'] }).findings.filter((f) => f.check === 'limiter-spoofable-key').map((f) => [f.severity, f.where.locations[0].line, f.where.endpoints.map((e) => e.route).sort().join()].join(' '));
  };
  const all = "app.get('/kilns', async () => (await db.query('SELECT id FROM kilns LIMIT 50')).rows)\napp.get('/glazes', async () => (await db.query('SELECT id FROM glazes LIMIT 50')).rows)\n";
  const desk = "app.get('/desk', { preHandler: keeper }, async () => (await db.query('SELECT id FROM orders LIMIT 50')).rows)";
  const both = spoofed('one-limiter', `${desk}\n${all}`);
  ok('limits: a limiter is reported once, where it is made, with every route it runs on', same(both, ['info 9 /desk,/glazes,/kilns']), JSON.stringify(both));
  const kept = spoofed('desk-limiter', desk);
  const apart = join(DIR, 'limiter-apart');
  mkdirSync(apart, { recursive: true });
  writeFileSync(join(apart, 'package.json'), JSON.stringify({ type: 'module', dependencies: { fastify: '5.12.10', '@fastify/rate-limit': '10.0.0', pg: '8.13.0' } }));
  writeFileSync(join(apart, 'guard.js'), "import rateLimit from '@fastify/rate-limit'\n\nexport async function guard(app) {\n  await app.register(rateLimit, { max: 30, timeWindow: '1 minute', keyGenerator: (request) => request.headers['x-forwarded-for'] })\n}\n");
  for (const n of ['kilns', 'glazes']) writeFileSync(join(apart, `${n}.js`), `import { Pool } from 'pg'\nconst db = new Pool()\nexport async function ${n}(app) {\n  app.get('/${n}', async () => (await db.query('SELECT id FROM ${n} LIMIT 50')).rows)\n}\n`);
  writeFileSync(join(apart, 'index.js'), "import Fastify from 'fastify'\nimport { guard } from './guard.js'\nimport { kilns } from './kilns.js'\nimport { glazes } from './glazes.js'\nconst app = Fastify()\nawait guard(app)\nawait app.register(kilns)\nawait app.register(glazes)\napp.listen({ port: 3000 })\n");
  const far = scan(apart, { only: ['limiter-spoofable-key'] }).findings.filter((f) => f.check === 'limiter-spoofable-key').map((f) => `${f.where.locations[0].file}:${f.where.locations[0].line} ${f.where.endpoints.map((e) => e.route).sort().join()}`);
  ok('limits: a limiter in a file of its own is named there, once for the routes of every file', same(far, ['guard.js:4 /glazes,/kilns']), JSON.stringify(far));
  ok('limits: a limiter that runs only on what an administrator gets to is by hand', same(kept, ['info 9 /desk']), JSON.stringify(kept));
}

{
  // What nobody could judge is said once for each reason, with the routes to look at first.
  const app = (n, body) => {
    mkdirSync(join(DIR, n), { recursive: true });
    writeFileSync(join(DIR, n, 'package.json'), JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0', pg: '8.13.0', kilnkit: '1.0.0', bcryptjs: '2.4.3' } }));
    writeFileSync(join(DIR, n, 'index.js'), `import { Hono } from 'hono'\nimport { jwt } from 'hono/jwt'\nimport { Pool } from 'pg'\nimport bcrypt from 'bcryptjs'\nimport { knows } from 'kilnkit'\nconst db = new Pool()\nconst app = new Hono()\n${body}\nexport default app\n`);
    return scan(join(DIR, n)).findings;
  };
  const open = (n, table) => app(n, `app.post('/people', async (c) => { const { email, password } = await c.req.json(); await db.query('INSERT INTO ${table} (email, password_hash) VALUES ($1, $2)', [email, await bcrypt.hash(password, 12)]); return c.json({ ok: true }) })\napp.use('/kilns/*', jwt({ secret: process.env.KEY, alg: 'HS256' }))\napp.get('/kilns/all', async (c) => c.json((await db.query('SELECT name FROM kilns WHERE owner_id = $1 LIMIT 9', [c.get('jwtPayload').sub])).rows))`);
  const joined = open('joined', 'team_members');
  const lines = joined.filter((f) => /POST \/people/.test(f.message) && ['deny-by-default', 'unauthenticated-write', 'routes-not-judged'].includes(f.check));
  ok('notes: a route left open is said once, with what it adds', lines.length === 1 && lines[0].severity === 'info' && /anyone can add a row to team_members, with a password/.test(lines[0].message), JSON.stringify(lines.map((f) => [f.check, f.message])));
  ok('notes: none is written with nothing in it', joined.every((f) => f.check !== 'routes-not-judged' || f.kerckhoffs.notJudged.routes?.length), JSON.stringify(joined.map((f) => f.check)));
  const route = (m, p, q) => `app.${m}('${p}', async (c) => { if (!await knows(c.req.header('authorization'))) return c.json({ error: 'No' }, 401); ${q}; return c.json({ ok: true }) })`;
  const asked = app('asked', [route('get', '/a', "await db.query('SELECT name FROM kilns LIMIT 5')"), route('get', '/b/:id', "await db.query('SELECT name FROM kilns WHERE id = $1', [c.req.param('id')])"), route('post', '/c', "await db.query('INSERT INTO kilns (name) VALUES ($1)', ['x'])"), route('get', '/d', "await db.query('SELECT name FROM glazes LIMIT 5')"), route('delete', '/e/:id', "await db.query('DELETE FROM kilns WHERE id = $1', [c.req.param('id')])")].join('\n')).find((f) => f.check === 'routes-not-judged');
  const most = asked?.kerckhoffs.notJudged.causes?.[0];
  ok('notes: a reason has its count, and first the routes that change or read what the request names', most?.routes === 5 && same(most.first.map((r) => r.path), ['/e/:id', '/c', '/b/:id']) && /, for 2 reasons\. Look first at DELETE \/e\/:id [^;]*: whether a row of kilns/.test(asked.message), JSON.stringify([most, asked?.message]));
}

{
  // What is said of a route is what was found of it.
  const at = (name, files, only) => {
    for (const [f, text] of Object.entries({ 'package.json': JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0', pg: '8.13.0', kilnkit: '1.0.0' } }), ...files })) { mkdirSync(dirname(join(DIR, name, f)), { recursive: true }); writeFileSync(join(DIR, name, f), text); }
    return scan(join(DIR, name), { only }).findings;
  };
  const P = "import { Hono } from 'hono'\nimport { Pool } from 'pg'\nexport const db = new Pool()\n";
  const router = `${P}export const pots = new Hono()\npots.delete('/pots/:id', async (c) => { await db.query('DELETE FROM pots WHERE id = $1', [c.req.param('id')]); return c.json({}) })\n`;
  const plug = (body) => `import { Hono } from 'hono'\nimport { pots } from './pots.js'\n${body}`;
  const unreached = at('unreached', { 'src/pots.js': router, 'src/plugin.js': plug("export class Kiln {\n  open(api) { const app = api.app; app.use('*', api.guard); app.route('/kiln', pots) }\n}\n") }, ['unauthenticated-write']);
  ok('true: a router mounted by code that was not reached is not called open', unreached.length === 1 && !!unreached[0].kerckhoffs.notJudged && /src\/plugin\.js that was not reached/.test(JSON.stringify(unreached[0])), JSON.stringify(unreached.map((f) => f.message)));
  const mounted = at('mounted', { 'src/pots.js': router, 'src/plugin.js': plug("const app = new Hono()\napp.route('/kiln', pots)\nexport default app\n") }, ['unauthenticated-write']);
  ok('true: the same router where its mount is read is', mounted.length === 1 && !mounted[0].kerckhoffs.notJudged && /\/kiln\/pots/.test(mounted[0].message), JSON.stringify(mounted.map((f) => f.message)));

  // Left to a person, a record says where the app refuses, and not that nothing is compared.
  const loans = (i, bar) => at(`loans-${i}`, { 'index.js': `${P}import { verify } from 'hono/jwt'\nconst app = new Hono()\napp.get('/loans/:id', async (c) => { const me = await verify(c.req.header('authorization'), c.env.KEY); if (!me) return c.json({}, 401); ${bar}const { rows } = await db.query('SELECT * FROM loans WHERE id = $1', [c.req.param('id')]); return c.json({ me: me.sub, loan: rows[0] }) })\nexport default app\n`, 'schema.sql': 'CREATE TABLE loans (id int, user_id int, sum int);' }, ['object-ownership']).map((f) => f.message).join('');
  const lent = [loans(0, "if (new Date().getDay() === 0) return c.json({}, 403); "), loans(1, '')];
  ok('true: a record left to a person is told with the refusal that stands there, and what was looked for', /no check that what it reaches at index\.js:\d+ is the caller's own was recognised\. index\.js:\d+ answers 403 to some requests/.test(lent[0]) && /was recognised\. If it belongs/.test(lent[1]) && !/never compares/.test(lent.join('')), JSON.stringify(lent));
  // A refusal whose reason was not read is named, in the three checks that say a route is open.
  const turnsSome = (i, bar) => at(`turns-${i}`, { 'package.json': JSON.stringify({ type: 'module', dependencies: { express: '^4', pg: '^8', jsonwebtoken: '^9' } }), 'index.js': `import express from 'express'\nimport jwt from 'jsonwebtoken'\nimport { Pool } from 'pg'\nconst db = new Pool()\nconst app = express()\nconst requireAuth = (req, res, next) => { try { req.user = jwt.verify(req.headers.authorization, process.env.KEY); next() } catch { res.status(401).end() } }\napp.use('/orders', requireAuth)\napp.post('/login', async (req, res) => { res.json({ token: jwt.sign({ id: 1 }, process.env.KEY) }) })\napp.get('/people', async (req, res) => { ${bar}const { rows } = await db.query('SELECT name, email, phone FROM users'); res.json(rows) })\napp.delete('/people/:id', async (req, res) => { ${bar}await db.query('DELETE FROM users WHERE id = $1', [req.params.id]); res.json({}) })\napp.listen(3000)\n` }, ['unauthenticated-read', 'unauthenticated-write', 'deny-by-default']).map((f) => `${f.check} ${f.severity} ${f.message}`);
  const turned = [turnsSome(0, "if (shut(req)) return res.status(403).end(); "), turnsSome(1, '')];
  ok('true: a refusal that was not judged is named where a route is called open', ['unauthenticated-read', 'unauthenticated-write', 'deny-by-default'].every((c) => turned[0].some((m) => m.startsWith(c) && /index\.js:\d+ answers 403/.test(m)) && turned[1].some((m) => m.startsWith(c) && !/answers 403/.test(m))) && turned[0].some((m) => m.startsWith('unauthenticated-read info')) && turned[1].some((m) => m.startsWith('unauthenticated-read error')), JSON.stringify(turned));
  // A new password for whoever the request names, in an app that is followed and in one that is not.
  const ASKS = { nothing: ['', "'SELECT id FROM users WHERE email = $1', [sent.email]"], token: ['', "'SELECT id FROM users WHERE email = $1 AND reset_token = $2', [sent.email, sent.token]"], code: ["if (sent.code !== (await db.query('SELECT code FROM resets WHERE email = $1', [sent.email])).rows[0]?.code) return NO; ", "'SELECT id FROM users WHERE email = $1', [sent.email]"], old: ["const was = await db.query('SELECT password FROM users WHERE email = $1', [sent.email]); if (!(await bcrypt.compare(sent.oldPassword, was.rows[0].password))) return NO; ", "'SELECT id FROM users WHERE email = $1', [sent.email]"], fresh: ["const was = await db.query('SELECT status FROM users WHERE email = $1', [sent.email]); if (was.rows[0].status !== 'pending') return NO; ", "'SELECT id FROM users WHERE email = $1', [sent.email]"], signed: ["const me = await verify(HEAD, process.env.KEY); if (!me) return NO; ", "'SELECT id FROM users WHERE email = $1', [sent.email]"] };
  const keep = ([ask, by]) => `${ask}const { rows } = await db.query(${by}); if (!rows[0]) return NO; await db.query('UPDATE users SET password = $1 WHERE id = $2', [await bcrypt.hash(sent.newPassword, 10), rows[0].id]); `;
  const hono = (b) => `${P}import bcrypt from 'bcryptjs'\nimport { verify } from 'hono/jwt'\nconst app = new Hono()\napp.post('/auth/recover', async (c) => { const sent = await c.req.json(); ${keep(b).replaceAll('NO;', 'c.json({}, 400);').replaceAll('HEAD', "c.req.header('authorization')")}return c.json({}) })\nexport default app\n`;
  const express = (b) => `import express from 'express'\nimport bcrypt from 'bcryptjs'\nimport { verify } from 'jsonwebtoken'\nimport { Pool } from 'pg'\nconst db = new Pool()\nconst app = express()\napp.post('/auth/recover', async (req, res) => { const sent = req.body; ${keep(b).replaceAll('NO;', 'res.status(400).end();').replaceAll('HEAD', 'req.headers.authorization')}res.json({}) })\napp.listen(3000)\n`;
  const resets = (of, made, deps) => Object.entries(ASKS).map(([k, b]) => at(`resets-${of}-${k}`, { 'package.json': JSON.stringify({ type: 'module', dependencies: { ...deps, pg: '^8', bcryptjs: '^2' } }), 'index.js': made(b) }, ['sign-in-unproven']).map((f) => `${f.severity}${/confirmed yet is asked/.test(f.message) ? ', fresh' : ''}`).join());
  const reset = [resets('hono', hono, { hono: '^4.6.0' }), resets('express', express, { express: '^4', jsonwebtoken: '^9' })];
  ok('taken: a new password for whoever the request names is an error, and not where a token, a code, the old one or a signed-in person is asked for; one that is not confirmed yet goes to a person', reset.every((l) => same(l, ['error', '', '', '', 'info, fresh', ''])), JSON.stringify(reset));
  // A change asked of another server, and one made here through a thing of the same name.
  const action = (i, api) => at(`away-${i}`, { 'package.json': JSON.stringify({ dependencies: { next: '15.0.0', ky: '1.0.0', '@prisma/client': '6.0.0' } }), 'app/actions.js': "'use server'\nimport { drop } from '../lib/drop'\nexport async function dropBowl(slug) { await drop(slug) }\n", 'lib/drop.js': "import { API } from './api'\nexport async function drop(slug) { return API.delete(`bowls/${slug}`) }\n", 'lib/api.js': api }, ['unauthenticated-write']).map((f) => f.message);
  const away = [action(0, "import ky from 'ky'\nexport const API = ky.create({ prefixUrl: process.env.API_URL })\n"), action(1, "import { PrismaClient } from '@prisma/client'\nexport const API = new PrismaClient().bowl\n")];
  ok('true: a change asked of another server is told so, and one made here is not', away[0].length === 1 && /asks another server for a change \(lib\/drop\.js:2\) through API \(lib\/api\.js:2\)/.test(away[0][0]) && !/asks another server/.test(away[1][0] ?? ''), JSON.stringify(away));
  // Who they are, kept on their first visit, and a part in it they gave themselves.
  const visits = (i, kept, asks) => at(`visits-${i}`, { 'package.json': JSON.stringify({ type: 'module', dependencies: { hono: '^4.6.0', 'drizzle-orm': '^0.38.0' } }), 'index.js': `import { Hono } from 'hono'
import { verify } from 'hono/jwt'
import { drizzle } from 'drizzle-orm/d1'
import { and, eq } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
const users = sqliteTable('users', { id: integer('id').primaryKey(), email: text('email').unique() })
const diaries = sqliteTable('diaries', { id: integer('id').primaryKey(), userId: integer('user_id').references(() => users.id), body: text('body') })
const sharers = sqliteTable('sharers', { diaryId: integer('diary_id'), userId: integer('user_id').references(() => users.id) })
const app = new Hono()
app.use('*', async (c, next) => { const token = c.req.header('Authorization'); if (!token) return c.json({}, 401); const db = drizzle(c.env.DB); const told = await verify(token, c.env.KEY); const [user] = await db.insert(users).values(${kept}).onConflictDoUpdate({ target: users.id, set: { email: told.email } }).returning(); if (!user) throw new Error('none'); c.set('user', user); await next() })
app.put('/diaries/:id', async (c) => { const db = drizzle(c.env.DB); const me = c.get('user'); const sent = await c.req.json(); ${asks}; if (!found) return c.json({}, 404); await db.update(diaries).set({ body: sent.body }).where(eq(diaries.id, c.req.param('id'))); return c.json({}) })
export default app\n` }, ['object-ownership']).filter((f) => !f.kerckhoffs.notJudged).length;
  const held = "const [found] = await db.select().from(diaries).where(and(eq(diaries.userId, me.id), eq(diaries.id, c.req.param('id'))))";
  const shared = "await db.insert(sharers).values({ diaryId: c.req.param('id'), userId: me.id }); const [found] = await db.select().from(sharers).where(and(eq(sharers.userId, me.id), eq(sharers.diaryId, c.req.param('id'))))";
  const kept = [['{ email: told.email }', held], ["{ id: c.req.query('as'), email: told.email }", held], ['{ email: told.email }', shared], ['{ email: told.email }', "const [found] = await db.select().from(diaries).where(eq(diaries.id, c.req.param('id')))"]].map(([k, q], i) => visits(i, k, q));
  ok('true: a record looked up under the account made on a first visit is held to the caller, and one under an id they sent or a part they gave themselves is not', same(kept, [0, 1, 1, 1]), JSON.stringify(kept));
  // The first admin, made only where the database says there is none.
  const firstOne = (none, i) => { at(`first-${i}`, { 'index.js': `${P}const app = new Hono()
app.post('/setup', async (c) => { const sent = await c.req.json(); const { rows } = await db.query(\`INSERT INTO users (email, password, role) SELECT $1, $2, 'admin' WHERE NOT EXISTS (SELECT 1 FROM ${none}) RETURNING id\`, [sent.email, sent.password]); if (!rows.length) return c.json({}, 403); await db.query("INSERT INTO profiles (email, role) VALUES ($1, 'admin')", [sent.email]); return c.json({}, 201) })
export default app\n` }, ['unauthenticated-write']); const all = apps(join(DIR, `first-${i}`)).routes; return signUp(all[0], all); };
  const firsts = ["users WHERE role = 'admin'", 'users', 'users WHERE email = $1', "bans WHERE role = 'admin'"].map(firstOne);
  ok('true: an admin made only where there is none is no open door, and one made for each new address is', same(firsts, ['ordinary', 'ordinary', 'raised', 'raised']), JSON.stringify(firsts));
  // The list stands in one of two answers, and the other was sent away above.
  const walks = (turn) => `${P}const who = async (c) => { const key = c.req.header('x-key'); if (key !== process.env.DESK_KEY) return { ok: false }; return { ok: true, marks: [] } }
const desk = async (c, next) => { const got = await who(c); ${turn}for (const mark of got.marks) c.header('x-mark', mark); await next() }
const app = new Hono()
app.use('/desk/*', desk)
app.delete('/desk/:id', async (c) => { await db.query('DELETE FROM grants WHERE id = $1', [c.req.param('id')]); return c.json({}) })
app.delete('/shelf/:id', async (c) => { await db.query('DELETE FROM grants WHERE id = $1', [c.req.param('id')]); return c.json({}) })
export default app\n`;
  const reached = (files) => { at('walks', files, ['deny-by-default']); return apps(join(DIR, 'walks')).routes.map((r) => `${r.path} ${r.trace.events.some((e) => e.own && e.type === 'respond')} ${[...r.trace.gates.keys()].length}`).join(', '); };
  const walkedOn = reached({ 'index.js': walks('if (!got.ok) return c.json({}, 401); ') });
  ok('a loop in a guard over what only its good answer holds does not end the reading', walkedOn === '/desk/:id true 1, /shelf/:id true 0', walkedOn);
  // A check that stands there is named, where it could not be judged.
  const swap = (look) => `${P}const app = new Hono()\napp.delete('/keys/:id', async (c) => { const sent = await c.req.json(); ${look}await db.query('DELETE FROM grants WHERE id = $1', [c.req.param('id')]); return c.json({}) })\nexport default app\n`;
  const looked = at('looked', { 'index.js': swap("const { rows } = await db.query('SELECT id FROM partners WHERE name = $1 AND seal = $2', [sent.name, sent.seal]); if (!rows[0]) return c.json({}, 404); ") }, ['unauthenticated-write']);
  ok('true: a lookup that turns some away before the change is named with its answer', /Before that, index\.js:\d+ answers 404/.test(looked[0]?.message ?? '') && !/no check of who is calling was (?:found|recognised)|may stand in front/.test(looked[0].message), JSON.stringify(looked.map((f) => f.message)));
  const unlooked = at('unlooked', { 'index.js': swap('') }, ['unauthenticated-write']);
  ok('true: without it, that none was found is said', unlooked.length === 1 && /no check of who is calling was recognised before it/.test(unlooked[0].message), JSON.stringify(unlooked.map((f) => f.message)));
  const gate = (bar) => `import { press } from 'kilnkit'\n${P}const app = new Hono()\napp.post('/pots', async (c) => { ${bar}press(await c.req.json()); return c.json({}) })\nexport default app\n`;
  const barred = at('barred', { 'index.js': gate("if (c.req.header('x-seal') !== c.env.SEAL) return c.json({}, 403); ") }, ['routes-not-judged', 'unauthenticated-write', 'object-ownership']);
  const unbarred = at('unbarred', { 'index.js': gate('') }, ['routes-not-judged', 'unauthenticated-write', 'object-ownership']);
  ok('true: a route that could not be judged is told with the refusal that stands on it', /where index\.js:\d+ answers 403/.test(JSON.stringify(barred)) && !JSON.stringify(unbarred).includes('answers 403') && JSON.stringify(unbarred).includes('POST /pots'), JSON.stringify([barred, unbarred].map((l) => l.map((f) => f.message))));

  const koa = at('koa-line', { 'package.json': '{\n  "name": "shop",\n  "scripts": {\n    "koa": "node shop.js"\n  },\n  "dependencies": {\n    "koa": "2.16.0"\n  }\n}\n', 'shop.js': "import Koa from 'koa'\nnew Koa().listen(80)\n" }, ['unauthenticated-write']);
  ok('true: the line of a package is the one that depends on it, and no script of that name', /package\.json:7 depends on koa/.test(koa[0]?.message ?? ''), JSON.stringify(koa.map((f) => f.message)));

  const who = "const { rows } = await db.query('SELECT user_id FROM sessions WHERE token = $1', [c.req.header('authorization') ?? '']); if (!rows[0]) return c.json({ error: 'No' }, 401)";
  const keeps = "await db.query('INSERT INTO pots (name, owner) VALUES ($1, $2)', [(await c.req.json()).name, rows[0].user_id]); return c.json({}, 201)";
  const first = (name, before) => at(name, { 'index.js': `${P}const app = new Hono()\napp.post('/pots', async (c) => { ${before}; ${who}; ${keeps} })\nexport default app\n` }, ['unauthenticated-write']);
  const cleared = first('cleared', "await db.query('DELETE FROM sessions WHERE expires_at < now()')");
  ok('true: rows that ran out, cleared before the check, are not an open write', !cleared.length, JSON.stringify(cleared.map((f) => f.message)));
  const chosen = first('chosen', "await db.query('DELETE FROM sessions WHERE id = $1', [c.req.query('id')])");
  ok('true: a row the caller names, deleted before the check, is', chosen.length === 1, JSON.stringify(chosen.map((f) => f.message)));

  const past = (p) => `app.post('${p}', async (c) => { const { rows } = await db.query('SELECT user_id FROM sessions WHERE token = $1', [c.req.header('authorization') ?? '']); if (!rows[0]) { if (c.req.header('x-kiln') !== '1') return c.json({ error: 'No' }, 401) }; await db.query('INSERT INTO pots (name) VALUES ($1)', [(await c.req.json()).name]); return c.json({}, 201) })`;
  const passed = at('passed', { 'index.js': `${P}const app = new Hono()\n${past('/pots')}\nexport default app\n` }, ['unauthenticated-write']);
  ok('true: a check with a way past it is named, and not said to be missing', passed.length === 1 && /the check at index\.js:\d+ answers 401/i.test(passed[0].message) && !/no check|nothing on the route/i.test(passed[0].message), JSON.stringify(passed.map((f) => f.message)));
  const bare = at('bare', { 'index.js': `${P}const app = new Hono()\napp.delete('/pots/:id', async (c) => { await db.query('DELETE FROM pots WHERE id = $1', [c.req.param('id')]); return c.json({}) })\nexport default app\n` }, ['unauthenticated-write']);
  ok('true: where there is none, that none was found is what is said', bare.length === 1 && /no check of who is calling was recognised before it/.test(bare[0].message), JSON.stringify(bare.map((f) => f.message)));

  const people = (on, more = '') => ({ 'index.js': `import express from 'express'\nimport bcrypt from 'bcryptjs'\nimport { PrismaClient } from '@prisma/client'\nimport { needs } from './needs.js'\nconst prisma = new PrismaClient()\nconst app = express()\napp.post('/login', async (req, res) => { res.json({ ok: await bcrypt.compare(req.body.password, (await prisma.account.findUnique({ where: { email: req.body.email } })).password) }) })\napp.get('/people', ${on}async (req, res) => { res.json(await prisma.account.findMany({ select: { id: true, email: true, phone: true } })) })\napp.listen(3000)\n`, 'needs.js': "import { ask } from 'kilnkit'\nexport const needs = () => (req, res, next) => { ask(req).then((ok) => (ok ? next() : res.sendStatus(401))) }\n", 'schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\nmodel Account {\n  id String @id @default(uuid())\n  email String\n  phone String\n  password String\n}\n', 'package.json': JSON.stringify({ type: 'module', dependencies: { express: '4.21.0', '@prisma/client': '6.0.0', bcryptjs: '2.4.3', kilnkit: '1.0.0' } }) });
  const fronted = at('fronted', people('needs(), '), ['unauthenticated-read']);
  ok('true: rows behind something that looks like a check are not said to go to anyone', fronted.every((f) => !/answers anyone/.test(f.message)), JSON.stringify(fronted.map((f) => f.message)));
  const unfronted = at('unfronted', people(''), ['unauthenticated-read']);
  ok('true: with nothing before them they are', unfronted.length === 1 && /answers anyone/.test(unfronted[0].message), JSON.stringify(unfronted.map((f) => f.message)));

  const joins = (role) => at(`joins-${role.length}`, { 'package.json': JSON.stringify({ type: 'module', dependencies: { fastify: '5.12.10', '@prisma/client': '6.0.0', bcryptjs: '2.4.3', kilnkit: '1.0.0' } }), 'index.js': `import Fastify from 'fastify'\nimport bcrypt from 'bcryptjs'\nimport { PrismaClient } from '@prisma/client'\nconst prisma = new PrismaClient()\nconst app = Fastify()\nconst body = { type: 'object', additionalProperties: false, required: ['email', 'password'], properties: { email: { type: 'string' }, password: { type: 'string' }, role: { type: 'string', enum: ['GUEST', 'ORGANIZER'] } } }\napp.post('/register', { schema: { body } }, async (request, reply) => { const { email, password, role } = request.body; await prisma.user.create({ data: { email, password: await bcrypt.hash(password, 12), role: ${role} } }); return reply.code(201).send({}) })\napp.listen({ port: 3000 })\n` }, ['unauthenticated-write']).map((f) => f.message);
  const picks = joins('role');
  ok('true: a sign-up whose role the request has a say in is told as that', picks.length === 1 && /takes its role from the request/.test(picks[0]) && !/could not be read \(/.test(picks[0]), JSON.stringify(picks));
  ok('true: one whose role is written in the code is not', joins("'GUEST'").every((t) => !/from the request \(/.test(t)));

  const members = at('members', { 'index.js': `${P}import { getCookie } from 'hono/cookie'\nconst rooms = new Map()\nconst app = new Hono()\napp.post('/rooms/:id', async (c) => { rooms.set(c.req.param('id'), new Set()); return c.json({}) })\napp.delete('/notes/:id', async (c) => { const { rows } = await db.query('SELECT user_id FROM sessions WHERE token = $1', [getCookie(c, 'sid') ?? '']); if (!rows[0]) return c.json({ error: 'No' }, 401); if (!rooms.get(c.req.query('room')).has(rows[0].user_id)) return c.json({ error: 'No' }, 403); await db.query('DELETE FROM notes WHERE id = $1', [c.req.param('id')]); return c.json({}) })\nexport default app\n` });
  ok('true: who is in a set kept in a map is asked without an error of the reader', !/an error stopped/.test(JSON.stringify(members)), JSON.stringify(members.flatMap((f) => f.kerckhoffs.notJudged?.routes ?? []).map((r) => r.why)));

  const own = (name, before) => JSON.stringify(at(name, { 'index.js': `${P}const app = new Hono()\napp.get('/people', async (c) => { ${before}return c.json((await db.query('SELECT name, role FROM people')).rows) })\nexport default app\n` }, ['deny-by-default']).flatMap((f) => f.kerckhoffs.notJudged?.routes ?? []).map((r) => r.why));
  const turning = own('turning', "const { rows } = await db.query('SELECT user_id FROM sessions WHERE token = $1', [c.req.header('authorization') ?? '']); if (!rows[0]) { if (c.req.header('x-kiln') !== '1') return c.json({ error: 'No' }, 401) }; ");
  ok('true: a route with a check of its own is told with it', /the check at index\.js:5 answers 401/.test(turning) && !/no guard/.test(turning), turning);
  const nobody = own('nobody', '');
  ok('true: one without is told as standing behind none', /no guard stands before all routes of the app/.test(nobody), nobody);

  const taken = at('taken', { 'package.json': JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0', '@prisma/client': '6.0.0', stripe: '17.0.0' } }), 'index.js': `import { Hono } from 'hono'\nimport Stripe from 'stripe'\nimport { PrismaClient } from '@prisma/client'\nconst stripe = new Stripe(process.env.STRIPE_KEY)\nconst prisma = new PrismaClient()\nconst app = new Hono()\napp.post('/refunds/:id', async (c) => { const id = c.req.param('id'); const row = await prisma.order.updateMany({ where: { code: id, status: 'paid' }, data: { status: 'refunding' } }); try { await stripe.refunds.create({ charge: id }) } catch { if (row.count) await prisma.order.updateMany({ where: { id }, data: { status: 'paid' } }) } return c.json({}) })\nexport default app\n` }, ['flow-order']);
  ok('true: an order put back by another key is read without an error of the reader', !/an error stopped/.test(JSON.stringify(taken)), JSON.stringify(taken.map((f) => f.message)));

  const folders = { 'package.json': JSON.stringify({ private: true }), 'api/package.json': JSON.stringify({ type: 'module', dependencies: { hono: '4.9.0' } }), 'api/index.js': "import { Hono } from 'hono'\nconst app = new Hono()\napp.get('/', (c) => c.text('x'))\nexport default app\n", 'start/package.json': JSON.stringify({ dependencies: { hono: '4.9.0' }, scripts: { start: 'node ../api/index.js' } }) };
  const bareFolder = at('folders', folders).filter((f) => f.check === 'routes-not-judged' && /\bstart\b/.test(f.message));
  ok('true: a folder with no code is said to have no route that was found', bareFolder.length === 1 && /^No Hono route was found in start/.test(bareFolder[0].message), JSON.stringify(bareFolder.map((f) => f.message)));
  const two = at('two', { 'index.js': `${P}const app = new Hono()\napp.get('/', (c) => c.text('x'))\nexport default app\n`, 'broken.js': "import { Hono } from 'hono'\nconst app = new Hono(\n" }).filter((f) => f.check === 'routes-not-judged');
  ok('true: a file that could not be read is no route', two.length === 1 && /^One place outside any known Hono route/.test(two[0].message) && !/a route \(/.test(two[0].message), JSON.stringify(two.map((f) => f.message)));
}

{
  const r = build({ 'src/index.ts': `${H}import { PrismaClient } from '@prisma/client'\nimport { shown } from './shown'\nconst prisma = new PrismaClient()\nconst app = new Hono()\napp.post('/notes', async (c) => c.json(shown(await prisma.note.create({ data: { text: 'x' } }))))\napp.get('/log', (c) => { console.log(c.req.url); return c.text('x') })\nexport default app\n`, 'src/shown.ts': '\n\n\nexport const shown = (row) => ({ at: row.createdAt.toISOString() })\n' });
  const [w] = writes(r.routes.find((q) => q.path === '/notes').trace);
  ok('reader: a change is placed where it is made, not where its answer is used', same(place(w.e).file, 'src/index.ts') && place(w.e).line === 6, JSON.stringify(place(w.e)));
}

{
  const r = build({ 'src/index.ts': `${H}import { HTTPException } from 'hono/http-exception'\nconst app = new Hono()\nconst need = (c) => {\n  const t = c.req.header('authorization')\n  if (!t) {\n    throw new HTTPException(401)\n  }\n  return t\n}\napp.get('/', (c) => { need(c); return c.text('x') })\nexport default app\n` });
  const lines = r.routes[0].trace.events.filter((e) => e.type === 'throw').map((e) => e.line);
  ok('reader: a throw on one branch is at its own line', same([...new Set(lines)], [7]), JSON.stringify(lines));
}

rmSync(DIR, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
