import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { makeRepo } from '../test/corpus.js';
import { recipeOf } from '../tools/on-copy.js';
import { findApps, followingDocker } from './apps.js';
import { fromSaved } from './recipe-saved.js';

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const json = (x: unknown) => JSON.stringify(x);
const ROOT = { 'package.json': json({ name: 'shop', private: true, workspaces: ['api', 'web'] }), 'package-lock.json': '{}' };
const API = { 'api/package.json': json({ name: '@shop/api', scripts: { build: 'tsc', start: 'node dist/index.js' }, dependencies: { express: '^5' } }) };
const WEB = { 'web/package.json': json({ name: '@shop/web', scripts: { dev: 'vite', build: 'vite build' }, devDependencies: { vite: '^7' } }), 'web/index.html': '<div id="root"></div>', 'web/src/main.ts': 'document.title = "shop";' };
const serving = (folder: string) => `import express from 'express';\nimport path from 'node:path';\nconst app = express();\napp.use(express.static(${folder}));\napp.listen(3000);\n`;
const find = (files: Record<string, string>, saved: Record<string, string> = {}, alone: string[] = []) => {
  const r = makeRepo('shop', files);
  made.push(r.root);
  return findApps(r.project, '', saved, 'HEAD', alone);
};
const shape = (files: Record<string, string>, saved?: Record<string, string>, alone?: string[]) => find(files, saved, alone).apps.map((a) => [a.dir, a.holds?.map((h) => h.dir) ?? []]);
const ONE = [['api', ['web']]];
const TWO = [['api', []], ['web', []]];
const SERVED = "path.join(import.meta.dirname, '../../web/dist')";

describe('an app whose built files another app serves belongs to it', () => {
  it('reads the folder the server serves, and builds what it holds first', () => {
    const [app, ...more] = find({ ...ROOT, ...API, ...WEB, 'api/src/index.ts': serving(SERVED) }).apps;
    expect(more).toEqual([]);
    expect(app).toMatchObject({ dir: 'api', start: 'npm start', build: 'npm run build', holds: [{ dir: 'web', out: 'web/dist' }], siblings: [{ dir: 'web', makes: 'dist', run: 'npm run build', held: true }] });
  });

  it.each([
    ['through names, and the first of several places that is there', { 'api/src/http/server.ts': "import fastifyStatic from '@fastify/static';\nconst places = [\n  path.resolve(process.cwd(), '../web/dist'),\n  path.resolve(process.cwd(), 'web/dist'),\n];\nconst root = places.find((p) => fs.existsSync(p));\nif (root) {\n  await server.register(fastifyStatic, {\n    root,\n    prefix: '/',\n  });\n}\nserver.listen({ port: 3000 });\n" }],
    ['a base named apart', { 'api/src/index.js': "const express = require('express');\nconst top = path.join(__dirname, '..', '..');\nconst app = express();\napp.use('/', express.static(path.join(top, 'web', 'dist')));\napp.listen(3000);\n" }],
    ['an address beside the file', { 'api/src/index.ts': serving("fileURLToPath(new URL('../../web/dist', import.meta.url))") }],
    ['a folder the config of the build names', { 'web/vite.config.ts': "export default { build: { outDir: '../api/public', emptyOutDir: true } };\n", 'api/src/index.ts': serving("'public'") }],
    ['a build script that copies what it built', { 'web/package.json': json({ name: '@shop/web', scripts: { dev: 'vite', build: 'vite build && cp -r dist ../api/public' }, devDependencies: { vite: '^7' } }), 'api/src/index.ts': serving("'public'") }],
  ])('reads %s', (_what, files) => expect(shape({ ...ROOT, ...API, ...WEB, ...files })).toEqual(ONE));

  it("takes what the server's own Dockerfile copies into the place it serves, and puts it there", () => {
    const docker = 'FROM node:22 AS web\nWORKDIR /app\nCOPY . .\nRUN npm ci\nRUN npm run build -w web\nFROM node:22\nWORKDIR /app\nCOPY . .\nRUN npm ci\nRUN npm run build -w api\nCOPY --from=web /app/web/dist ./api/public\nWORKDIR /app/api\nCMD ["node", "dist/index.js"]\n';
    const files = { ...ROOT, ...API, ...WEB, Dockerfile: docker, 'api/src/index.ts': serving("'public'") };
    const [app, ...more] = find(files).apps;
    expect(more).toEqual([]);
    expect(app!.holds).toEqual([{ dir: 'web', out: 'web/dist' }]);
    expect(app!.siblings).toEqual([{ dir: 'web', makes: 'dist', run: 'npm run build && mkdir -p ../api/public && cp -R dist/. ../api/public', held: true }]);
    expect(shape({ ...files, Dockerfile: docker.replace('COPY --from=web /app/web/dist ./api/public\n', '') })).toEqual(TWO);
  });

  it('installs what it holds first when that has an install of its own', () => {
    const { 'package.json': _root, 'package-lock.json': _lock, ...rest } = { ...ROOT, ...API, ...WEB };
    const [app] = find({ ...rest, 'web/package-lock.json': '{}', 'api/src/index.ts': serving(SERVED) }).apps;
    expect(app!.siblings).toEqual([{ dir: 'web', makes: 'dist', run: 'unset NODE_ENV && npm ci && npm run build', held: true }]);
  });

  it('keeps building it when the app starts by its Dockerfile or a saved recipe that leaves it out', () => {
    const [app] = find({ ...ROOT, ...API, ...WEB, 'api/src/index.ts': serving(SERVED), 'api/Dockerfile': 'FROM node:22\nWORKDIR /app\nCOPY . .\nRUN npm ci\nWORKDIR /app/api\nRUN npm run build\nCMD ["node", "dist/index.js"]\n' }).apps;
    const web = [expect.objectContaining({ dir: 'web', held: true })];
    expect(followingDocker(recipeOf(app!), app!)!.siblings).toEqual(web);
    const saved = { folder: 'api', steps: [{ folder: 'api', run: 'npm run build' }], start: 'npm start', migrate: [], seed: [], services: [], settings: {}, without: [] };
    expect(fromSaved(saved, recipeOf(app!)).siblings).toEqual(web);
    expect(fromSaved({ ...saved, steps: [{ folder: 'web', run: 'npm run build' }, ...saved.steps] }, recipeOf(app!)).siblings).toBeUndefined();
  });
});

describe('two apps stay two', () => {
  const both = { ...ROOT, ...API, ...WEB };
  it.each([
    ['each with a start of its own, neither serving the other', { 'api/src/index.ts': "import express from 'express';\nexpress().listen(3000);\n" }],
    ['a server that only sends requests on to the other', { 'api/src/index.ts': "import express from 'express';\nimport { createProxyMiddleware } from 'http-proxy-middleware';\nconst app = express();\napp.use(createProxyMiddleware({ target: 'http://localhost:5173' }));\napp.listen(3000);\n" }],
    ['a server that lists the other for CORS, and serves a folder of its own', { 'api/src/index.ts': serving("'public'").replace('app.use(', "app.use(cors({ origin: 'http://localhost:5173' }));\napp.use(") }],
    ['a folder served that no build writes', { 'api/src/index.ts': serving("path.join(import.meta.dirname, '../../web/uploads')") }],
    ['the line that serves it is commented out', { 'api/src/index.ts': "import express from 'express';\nconst app = express();\n// app.use(express.static('../web/dist'));\napp.listen(3000);\n" }],
    ['the folder is named, but not as one that is served', { 'api/src/index.ts': "import express from 'express';\nconst app = express();\nconst dist = '../web/dist';\nconsole.log(dist);\napp.use(express.static('public'));\napp.listen(3000);\n" }],
    ['the built folder is in the repository, so what is served is not what its build writes here', { 'web/dist/index.html': '<p>kept</p>', 'api/src/index.ts': serving(SERVED) }],
    ['the folder of the build cannot be read', { 'web/vite.config.ts': 'export default { build: { outDir: process.env.OUT } };\n', 'api/src/index.ts': serving(SERVED) }],
    ['it is served in production alone, and the app is not started so', { 'api/src/index.ts': `${serving(SERVED).replace('app.use(', "if (process.env.NODE_ENV === 'production') app.use(")}` }],
    ['the other has a server of its own', { 'web/server.js': "import http from 'node:http';\nhttp.createServer(() => {}).listen(4000);\n", 'api/src/index.ts': serving(SERVED) }],
  ])('%s', (_what, files) => expect(shape({ ...both, ...files })).toEqual(TWO));

  it('a docs site beside an app that serves its own page', () => {
    const files = { ...both, 'package.json': json({ private: true, workspaces: ['api', 'web', 'docs'] }), 'docs/package.json': json({ name: 'docs', scripts: { dev: 'vite', build: 'vite build' }, devDependencies: { vite: '^7' } }), 'docs/index.html': '<p>docs</p>', 'api/src/index.ts': serving(SERVED) };
    expect(shape(files)).toEqual([['api', ['web']], ['docs', []]]);
  });

  it('the person gave the other a start of its own', () => {
    const files = { ...both, 'api/src/index.ts': serving(SERVED) };
    expect(shape(files, { web: 'npx vite --host' })).toEqual(TWO);
    expect(shape(files, { web: 'npm run dev' }, ['web'])).toEqual(TWO);
    // Saved by an earlier run, which started it alone by what it read itself.
    expect(shape(files, { web: 'npm run dev' })).toEqual(ONE);
  });

  it('two servers serve it', () => {
    const admin = { 'package.json': json({ private: true, workspaces: ['api', 'web', 'admin'] }), 'admin/package.json': json({ name: 'admin', scripts: { start: 'node index.js' }, dependencies: { express: '^5' } }), 'admin/index.js': serving("'../web/dist'") };
    expect(shape({ ...both, ...admin, 'api/src/index.ts': serving(SERVED) }).every(([, h]) => h!.length === 0)).toBe(true);
  });
});
