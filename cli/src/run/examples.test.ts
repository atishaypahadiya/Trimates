import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { codeExamples, examplesFor } from './examples.js';

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

// A repository of the given files, committed, with links made before the commit.
function repo(files: Record<string, string>, links: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-examples-')));
  made.push(root);
  const write = (path: string, text: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    symlinkSync(target, join(root, path));
  }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'app');
  return root;
}

const outside = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-outside-')));
  made.push(dir);
  return dir;
};

const GROSHER_TEST = `import { describe, expect, it } from "vitest";
import app from "../src/index";

describe("resolver", () => {
  it("resolves items into categories", async () => {
    const bad = await app.request("/resolve", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    const res = await app.request("/resolve", { method: "POST", body: JSON.stringify({ items: ["oat milk", "ghee"], categories: [{ id: "dairy", name: "Dairy" }, { id: "dry", name: "Dry goods" }] }), headers: { "content-type": "application/json" } });
    expect(bad.status).toBe(400);
    expect(res.status).toBe(200);
  });

  it("rejects too large a list", async () => {
    const res = await app.request("/resolve", { method: "POST", body: JSON.stringify({ items: ["a"] }), headers: { "content-type": "application/json" } });
    expect(res.status).toBe(413);
  });
});
`;

describe('codeExamples from tests', () => {
  it("takes a Hono test's positive request, not its empty or refused ones", () => {
    const root = repo({ 'apps/resolver/test/resolver.test.ts': GROSHER_TEST, 'apps/resolver/src/index.ts': 'export default {};\n' });
    expect(codeExamples(root, ['POST /resolve'])).toEqual(
      new Map([['POST /resolve', { body: { items: ['oat milk', 'ghee'], categories: [{ id: 'dairy', name: 'Dairy' }, { id: 'dry', name: 'Dry goods' }] }, from: 'apps/resolver/test/resolver.test.ts:7' }]]),
    );
  });

  it('falls back to a refused example only when there is nothing better, and says so', () => {
    const root = repo({ 'test/a.test.ts': 'it("needs items", async () => {\n  const res = await app.request("/resolve", { method: "POST", body: JSON.stringify({ items: [] }) });\n  expect(res.status).toBe(400);\n});\n' });
    expect(codeExamples(root, ['POST /resolve']).get('POST /resolve')).toEqual({ body: { items: [] }, from: 'test/a.test.ts:2, a test that expects it refused' });
  });

  it('reads supertest chains and the body a const holds', () => {
    const root = repo({
      'src/users.spec.js': [
        "const request = require('supertest');",
        "it('rejects a missing name', async () => {",
        "  await request(app).post('/users').send({ email: 'a@b.c' }).expect(400);",
        '});',
        "it('creates a user', async () => {",
        "  const user = { name: 'Ada', email: 'ada@example.com', admin: false, age: 36, nick: null };",
        "  await request(app).post('/users').set('accept', 'application/json').send(user).expect(201);",
        '});',
        "it('updates the profile', () => request(app).put('/profile').send({ bio: `plain` }));",
        "it('sends a computed body', () => request(app).patch('/profile').send({ bio: makeBio() }));",
      ].join('\n'),
    });
    expect(codeExamples(root, ['POST /users', 'PUT /profile', 'PATCH /profile'])).toEqual(
      new Map([
        ['POST /users', { body: { name: 'Ada', email: 'ada@example.com', admin: false, age: 36, nick: null }, from: 'src/users.spec.js:7' }],
        ['PUT /profile', { body: { bio: 'plain' }, from: 'src/users.spec.js:9' }],
      ]),
    );
  });

  it('reads Fastify inject, and fetch to a base URL', () => {
    const root = repo({
      'tests/items.ts': [
        'test("adds an item", async () => {',
        "  const res = await app.inject({ method: 'POST', url: '/items', payload: { title: 'Milk', qty: 2, 'tag-list': ['x',], } });",
        '  expect(res.statusCode).toBe(201);',
        '});',
        'test("renames", async () => {',
        '  await fetch(`${base}/items/rename`, { method: "PATCH", body: JSON.stringify({ from: "a", to: "b" }) });',
        '  await fetch(`http://localhost:${port}/items/clear`, { method: "PUT", body: JSON.stringify({ all: true }) });',
        '});',
      ].join('\n'),
    });
    expect(codeExamples(root, ['POST /items', 'PATCH /items/rename', 'PUT /items/clear'])).toEqual(
      new Map([
        ['POST /items', { body: { title: 'Milk', qty: 2, 'tag-list': ['x'] }, from: 'tests/items.ts:2' }],
        ['PATCH /items/rename', { body: { from: 'a', to: 'b' }, from: 'tests/items.ts:6' }],
        ['PUT /items/clear', { body: { all: true }, from: 'tests/items.ts:7' }],
      ]),
    );
  });

  it('reads nothing through a link, nor from a folder swapped for one', () => {
    const away = outside();
    writeFileSync(join(away, 'evil.test.ts'), GROSHER_TEST);
    const root = repo({ 'sub/inside.test.ts': GROSHER_TEST }, { 'test/evil.test.ts': join(away, 'evil.test.ts') });
    rmSync(join(root, 'sub'), { recursive: true });
    mkdirSync(join(away, 'sub'));
    writeFileSync(join(away, 'sub', 'inside.test.ts'), GROSHER_TEST);
    symlinkSync(join(away, 'sub'), join(root, 'sub'));
    expect(codeExamples(root, ['POST /resolve'])).toEqual(new Map());
  });

  it('gives nothing to a route with a path parameter, a GET route, or a route it was not asked for', () => {
    const root = repo({ 'test/a.test.ts': GROSHER_TEST.replace(/\/resolve/g, '/users/:id') + GROSHER_TEST, 'src/app.ts': "app.post('/users/:id', zValidator('json', z.object({ name: z.string() })), h);\n" });
    expect(codeExamples(root, ['POST /users/:id', 'GET /resolve'])).toEqual(new Map());
  });
});

describe('codeExamples from schemas', () => {
  it('fills a zod schema a Hono route validates with zValidator, through an import', () => {
    const root = repo({
      'src/schemas.ts': [
        "import { z } from 'zod';",
        'export const Category = z.object({ id: z.string().uuid(), name: z.string().max(4) });',
        "export const Todo = z.object({ title: z.string().min(1), done: z.boolean().optional(), tags: z.array(z.string()).nonempty(), owner: z.string().email(), priority: z.enum(['low', 'high']), count: z.number().int().min(3), category: Category, kind: z.literal('todo'), note: z.string().regex(/x/).optional() });",
      ].join('\n'),
      'src/index.ts': [
        "import { Hono } from 'hono';",
        "import { zValidator } from '@hono/zod-validator';",
        "import { Todo } from './schemas.js';",
        'const app = new Hono();',
        "app.post('/todos', zValidator('json', Todo), (c) => c.json(c.req.valid('json')));",
        "app.put('/todos', async (c) => { const q = Query.parse(c.req.query()); const t = Todo.parse(await c.req.json()); return c.json(t); });",
        'const Query = z.object({ page: z.string().regex(/\\d+/) });',
      ].join('\n'),
    });
    const body = { title: 'trimates-example', tags: ['trimates-example'], owner: 'trimates@example.invalid', priority: 'low', count: 3, category: { id: '00000000-0000-4000-8000-000000000000', name: 'trim' }, kind: 'todo' };
    expect(codeExamples(root, ['POST /todos', 'PUT /todos'])).toEqual(
      new Map([
        ['POST /todos', { body, from: 'the zod schema in src/schemas.ts' }],
        ['PUT /todos', { body, from: 'the zod schema in src/schemas.ts' }],
      ]),
    );
  });

  it("fills a Fastify route's JSON schema body", () => {
    const root = repo({
      'server.js': [
        "const orderBody = { type: 'object', required: ['sku', 'qty', 'lines'], properties: { sku: { type: 'string', minLength: 20 }, qty: { type: 'integer', exclusiveMinimum: 1, maximum: 9 }, lines: { type: 'array', minItems: 2, items: { type: 'object', required: ['n'], properties: { n: { type: ['number', 'null'] } } } }, note: { type: 'string' } } } as const;",
        "fastify.post('/orders', { schema: { body: orderBody } }, async (req) => req.body);",
        "fastify.route({ method: ['POST', 'PUT'], url: '/carts', schema: { body: { type: 'object', required: ['when'], properties: { when: { type: 'string', format: 'date-time' } } } }, handler });",
      ].join('\n'),
    });
    expect(codeExamples(root, ['POST /orders', 'PUT /carts'])).toEqual(
      new Map([
        ['POST /orders', { body: { sku: 'trimates-exampletrim', qty: 2, lines: [{ n: 1 }, { n: 1 }] }, from: 'the JSON schema in server.js' }],
        ['PUT /carts', { body: { when: '2024-01-01T00:00:00Z' }, from: 'the JSON schema in server.js' }],
      ]),
    );
  });

  it('fills express-validator checks', () => {
    const root = repo({
      'routes.js': [
        "const { body } = require('express-validator');",
        "router.post('/signup', [body('email').isEmail().normalizeEmail(), body('age').isInt({ min: 18 }), body('nick').optional().isString(), body('plan').isIn(['free', 'pro']), body('address.city').notEmpty()], signup);",
      ].join('\n'),
    });
    expect(codeExamples(root, ['POST /signup']).get('POST /signup')).toEqual({ body: { address: { city: 'trimates-example' }, age: 18, email: 'trimates@example.invalid', plan: 'free' }, from: 'the express-validator checks in routes.js' });
  });

  it('gives no example when a required field cannot be filled with confidence', () => {
    const root = repo({
      'src/app.ts': [
        "app.post('/codes', zValidator('json', z.object({ code: z.string().regex(/^[A-Z]{6}$/), label: z.string() })), h);",
        "app.post('/refs', zValidator('json', z.object({ when: z.date() })), h);",
        "fastify.post('/slugs', { schema: { body: { type: 'object', required: ['slug'], properties: { slug: { type: 'string', pattern: '^[a-z]+$' } } } } }, h);",
        "fastify.post('/ghosts', { schema: { body: { type: 'object', required: ['id'], properties: {} } } }, h);",
        "app.post('/spread', zValidator('json', z.object({ ...base, name: z.string() })), h);",
      ].join('\n'),
    });
    expect(codeExamples(root, ['POST /codes', 'POST /refs', 'POST /slugs', 'POST /ghosts', 'POST /spread'])).toEqual(new Map());
  });

  it('prefers a passing test over a schema', () => {
    const root = repo({ 'test/resolver.test.ts': GROSHER_TEST, 'src/index.ts': "app.post('/resolve', zValidator('json', z.object({ items: z.array(z.string()) })), h);\n" });
    expect(codeExamples(root, ['POST /resolve']).get('POST /resolve')?.from).toBe('test/resolver.test.ts:7');
  });
});

describe('examplesFor', () => {
  it("puts a person's brief before the code", () => {
    const root = repo({
      'kerckhoffs.brief.json': JSON.stringify({ live: { examples: { 'POST /resolve': { body: { items: ['from the brief'] } } } } }),
      'test/resolver.test.ts': GROSHER_TEST,
      'src/index.ts': "app.post('/notes', zValidator('json', z.object({ text: z.string() })), h);\n",
    });
    expect(examplesFor(root, ['POST /resolve', 'POST /notes', 'GET /'])).toEqual(
      new Map<string, Record<string, unknown>>([
        ['POST /resolve', { items: ['from the brief'] }],
        ['POST /notes', { text: 'trimates-example' }],
      ]),
    );
  });

  it('returns only the brief for a folder git does not know', () => {
    const dir = outside();
    writeFileSync(join(dir, 'a.test.ts'), GROSHER_TEST);
    expect(examplesFor(dir, ['POST /resolve'])).toEqual(new Map());
  });
});

// The repository is untrusted: a schema or file shaped to take all memory or time must cost neither.
describe('schemas and files shaped to stall the reading', () => {
  const route = (schema: string, extra = '') => repo({ 'src/app.ts': `import { z } from 'zod';\n${extra}app.post('/p', zValidator('json', ${schema}), h);\n` });

  it('builds no example from an array that must hold a billion items, without making it', () => {
    const t = performance.now();
    expect(codeExamples(route('z.object({ a: z.array(z.string()).min(1000000000) })'), ['POST /p']).get('POST /p')).toBeUndefined();
    expect(performance.now() - t).toBeLessThan(2000);
  });

  it('builds no example from arrays nested so the body would hold more values than any request', () => {
    const t = performance.now();
    const nested = Array.from({ length: 11 }).reduce<string>((s) => `z.array(${s}).min(10)`, 'z.string()');
    expect(codeExamples(route(`z.object({ a: ${nested} })`), ['POST /p']).get('POST /p')).toBeUndefined();
    expect(performance.now() - t).toBeLessThan(2000);
  });

  it('resolves schemas that refer to each other many times over in time', () => {
    const defs = Array.from({ length: 40 }, (_, i) => `const S${i} = z.object({ ${'abcdefghij'.split('').map((k) => `${k}: S${i + 1}`).join(', ')} });\n`).join('') + 'const S40 = z.string();\n';
    const t = performance.now();
    codeExamples(route('S0', defs), ['POST /p']);
    expect(performance.now() - t).toBeLessThan(2000);
  });

  it('skips a file whose template strings nest past any sane depth, and reads the rest', () => {
    const root = repo({ 'src/deep.ts': `const x = \`${'${`'.repeat(170_000)}`, 'test/a.test.ts': 'it("adds", async () => {\n  await app.request("/p", { method: "POST", body: JSON.stringify({ a: 1 }) });\n});\n' });
    expect(codeExamples(root, ['POST /p']).get('POST /p')).toEqual({ body: { a: 1 }, from: 'test/a.test.ts:2' });
  });
});
