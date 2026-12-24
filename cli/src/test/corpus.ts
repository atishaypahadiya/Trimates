import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FoundApp, madeUpValue } from '../run/apps.js';

// Twelve small repositories shaped like real ones, each with what findApps should say of it. The servers are
// tiny and real, so a VM test can install and start them and count how many answer: starts is whether one should.
export type ExpectedApp = Pick<FoundApp, 'dir' | 'name' | 'runtime' | 'framework' | 'installDir' | 'install' | 'build' | 'start' | 'confidence' | 'from' | 'port' | 'env' | 'devVars' | 'services' | 'unsupported' | 'migrate' | 'seed' | 'talksTo'> & { starts: boolean };
export type CorpusExpect = { apps: ExpectedApp[]; skipped: string[]; question?: string };
export type Corpus = { root: string; project: string; expect: CorpusExpect };

type Files = Record<string, string>;

// A git repository of these files, committed the way two-apps.ts makes one.
export function makeRepo(name: string, files: Files): { root: string; project: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-corpus-')));
  const project = join(root, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(project, path, '..'), { recursive: true });
    writeFileSync(join(project, path), text);
  }
  mkdirSync(project, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', name);
  return { root, project };
}

const json = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;
const lines = (...l: string[]) => `${l.join('\n')}\n`;
const base = { framework: undefined, install: 'npm install', build: undefined, port: undefined, env: [], devVars: [], services: [], unsupported: [], migrate: [], seed: [], talksTo: [] };
const listen = 'app.listen(Number(process.env.PORT), process.env.HOSTNAME);';

const health = ["app.get('/health', (req, res) => res.json({ ok: true }));"];

export function expressApi(): Corpus {
  return {
    ...makeRepo('express-api', {
      'package.json': json({ name: 'express-api', private: true, scripts: { start: 'node server.js' }, dependencies: { express: '^4.21.2' } }),
      'server.js': lines("const express = require('express');", '', 'const app = express();', ...health, listen),
    }),
    expect: { apps: [{ ...base, dir: '', name: 'express-api', runtime: 'node', framework: 'express', installDir: '', start: 'npm start', confidence: 'read', from: "package.json's start script", starts: true }], skipped: [] },
  };
}

export function fastifyApi(): Corpus {
  return {
    ...makeRepo('fastify-api', {
      'package.json': json({ name: 'fastify-api', private: true, scripts: { start: 'node server.js' }, dependencies: { fastify: '^5.2.0' } }),
      'server.js': lines("const app = require('fastify')();", '', "app.get('/health', async () => ({ ok: true }));", "app.listen({ port: 4000, host: '127.0.0.1' });"),
    }),
    expect: { apps: [{ ...base, dir: '', name: 'fastify-api', runtime: 'node', framework: 'fastify', installDir: '', start: 'npm start', confidence: 'read', from: "package.json's start script", port: 4000, starts: true }], skipped: [] },
  };
}

export function honoNode(): Corpus {
  return {
    ...makeRepo('hono-node', {
      'package.json': json({ name: 'hono-node', private: true, type: 'module', scripts: { dev: 'tsx watch src/index.ts' }, dependencies: { hono: '^4.6.14', '@hono/node-server': '^1.13.7' }, devDependencies: { tsx: '^4.19.2' } }),
      'src/index.ts': lines(
        "import { serve } from '@hono/node-server';",
        "import { Hono } from 'hono';",
        '',
        'const app = new Hono();',
        "app.get('/', (c) => c.text('hello'));",
        "app.get('/health', (c) => c.json({ ok: true }));",
        'serve({ fetch: app.fetch, port: Number(process.env.PORT), hostname: process.env.HOSTNAME });',
      ),
    }),
    expect: { apps: [{ ...base, dir: '', name: 'hono-node', runtime: 'node', framework: 'hono', installDir: '', start: 'npm run dev', confidence: 'read', from: "package.json's dev script", starts: true }], skipped: [] },
  };
}

const viteIndex = lines('<!doctype html>', '<html>', '  <body>', '    <div id="root"></div>', '    <script type="module" src="/src/main.jsx"></script>', '  </body>', '</html>');

export function viteReact(): Corpus {
  return {
    ...makeRepo('vite-react', {
      'package.json': json({ name: 'vite-react', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' }, dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' }, devDependencies: { vite: '^6.0.5', '@vitejs/plugin-react': '^4.3.4' } }),
      'index.html': viteIndex,
      'vite.config.js': lines("import { defineConfig } from 'vite';", "import react from '@vitejs/plugin-react';", '', 'export default defineConfig({ plugins: [react()] });'),
      'src/main.jsx': lines("import { createRoot } from 'react-dom/client';", '', "createRoot(document.getElementById('root')).render(<h1>Shop, talking to {import.meta.env.VITE_API_URL}</h1>);"),
      '.env.example': lines('VITE_API_URL=http://localhost:3000'),
    }),
    expect: {
      apps: [{ ...base, dir: '', name: 'vite-react', runtime: 'node', framework: 'vite', installDir: '', start: 'npm run dev', confidence: 'read', from: "package.json's dev script", port: 5173, env: [{ name: 'VITE_API_URL', value: 'http://localhost:3000', from: '.env.example' }], starts: true }],
      skipped: [],
    },
  };
}

const nextFiles = (at: string, name: string): Files => ({
  [`${at}package.json`]: json({ name, private: true, scripts: { dev: 'next dev', build: 'next build', start: 'next start' }, dependencies: { next: '^15.1.3', react: '^19.0.0', 'react-dom': '^19.0.0' } }),
  [`${at}next.config.mjs`]: lines('export default {};'),
  [`${at}app/layout.js`]: lines('export default function Layout({ children }) {', '  return <html><body>{children}</body></html>;', '}'),
  [`${at}app/page.js`]: lines('export default function Page() {', `  return <h1>${name}</h1>;`, '}'),
});

export function nextApp(): Corpus {
  return {
    ...makeRepo('next-app', nextFiles('', 'next-app')),
    expect: { apps: [{ ...base, dir: '', name: 'next-app', runtime: 'node', framework: 'next', installDir: '', build: 'npm run build', start: 'npm start', confidence: 'read', from: "package.json's start script", starts: true }], skipped: [] },
  };
}

const workerFiles = (at: string, name: string): Files => ({
  [`${at}package.json`]: json({ name, private: true, scripts: { dev: 'wrangler dev --port 8787', deploy: 'wrangler deploy' }, dependencies: { hono: '^4.6.14' }, devDependencies: { wrangler: '^3.99.0' } }),
  [`${at}wrangler.toml`]: lines(
    'name = "waitlist"',
    'main = "src/index.ts"',
    'compatibility_date = "2024-11-01"',
    '',
    '[vars]',
    'SITE_NAME = "Waitlist" # shown on the home page',
    '',
    '[[d1_databases]]',
    'binding = "DB"',
    'database_name = "waitlist-db"',
    'database_id = "00000000-0000-0000-0000-000000000000"',
  ),
  [`${at}.dev.vars.example`]: lines('TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA'),
  [`${at}migrations/0001.sql`]: lines('CREATE TABLE waitlist (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE);'),
  [`${at}src/index.ts`]: lines(
    "import { Hono } from 'hono';",
    '',
    'type Bindings = { DB: D1Database; SITE_NAME: string; TURNSTILE_SECRET_KEY: string; ADMIN_TOKEN: string };',
    'const app = new Hono<{ Bindings: Bindings }>();',
    '',
    "app.get('/', (c) => c.text(c.env.SITE_NAME));",
    "app.get('/health', (c) => c.json({ ok: true }));",
    "app.post('/api/join', async (c) => {",
    "  if (!c.env.TURNSTILE_SECRET_KEY) return c.json({ error: 'not configured' }, 500);",
    '  const { email } = await c.req.json<{ email?: string }>();',
    "  if (!email) return c.json({ error: 'email required' }, 400);",
    "  await c.env.DB.prepare('INSERT INTO waitlist (email) VALUES (?)').bind(email).run();",
    '  return c.json({ ok: true });',
    '});',
    "app.get('/api/count', async (c) => {",
    "  if (c.req.header('authorization') !== `Bearer ${c.env.ADMIN_TOKEN}`) return c.json({ error: 'unauthorized' }, 401);",
    "  return c.json(await c.env.DB.prepare('SELECT COUNT(*) AS n FROM waitlist').first());",
    '});',
    '',
    'export default app;',
  ),
});

const workerExpect = (dir: string, name: string, installDir: string): ExpectedApp => {
  const at = dir ? `${dir}/` : '';
  return {
    ...base,
    dir,
    name,
    runtime: 'worker',
    framework: 'hono',
    installDir,
    start: 'npm run dev',
    confidence: 'read',
    from: "package.json's dev script",
    port: 8787,
    devVars: [
      { name: 'ADMIN_TOKEN', value: madeUpValue('ADMIN_TOKEN', []), from: `${at}src/index.ts` },
      { name: 'TURNSTILE_SECRET_KEY', value: madeUpValue('TURNSTILE_SECRET_KEY', []), from: `${at}.dev.vars.example` },
    ],
    migrate: ['npx wrangler d1 migrations apply waitlist-db --local'],
    starts: true,
  };
};

export function workerHono(): Corpus {
  return { ...makeRepo('worker-hono', workerFiles('', 'worker-hono')), expect: { apps: [workerExpect('', 'worker-hono', '')], skipped: [] } };
}

export function npmMonorepo(): Corpus {
  return {
    ...makeRepo('grosher', {
      'package.json': json({ name: 'grosher', private: true, workspaces: ['apps/*', 'packages/*'], scripts: { dev: 'npm run dev -w @x/web' } }),
      ...workerFiles('apps/api/', '@x/api'),
      'apps/web/package.json': json({ name: '@x/web', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build' }, dependencies: { '@x/core': '*' }, devDependencies: { vite: '^6.0.5' } }),
      'apps/web/index.html': lines('<!doctype html>', '<h1>Grosher</h1>', '<script type="module" src="/src/main.js"></script>'),
      'apps/web/vite.config.js': lines("import { defineConfig } from 'vite';", '', "export default defineConfig({ server: { proxy: { '/api': 'http://localhost:8787' } } });"),
      'apps/web/src/main.js': lines("import { greet } from '@x/core';", '', "document.querySelector('h1').textContent = greet('Grosher');"),
      'packages/core/package.json': json({ name: '@x/core', private: true, main: 'index.js' }),
      'packages/core/index.js': lines('exports.greet = (name) => `Hello, ${name}`;'),
    }),
    expect: {
      apps: [workerExpect('apps/api', '@x/api', ''), { ...base, dir: 'apps/web', name: '@x/web', runtime: 'node', framework: 'vite', installDir: '', start: 'npm run dev', confidence: 'read', from: "package.json's dev script", port: 5173, talksTo: ['apps/api'], starts: true }],
      skipped: ['', 'packages/core'],
    },
  };
}

export function expressPostgres(): Corpus {
  const pg = "const { Client } = require('pg');";
  const once = (sql: string) => lines(pg, '', '(async () => {', '  const db = new Client({ connectionString: process.env.DATABASE_URL });', '  await db.connect();', `  await db.query(${JSON.stringify(sql)});`, '  await db.end();', '})();');
  return {
    ...makeRepo('express-pg', {
      'package.json': json({ name: 'express-pg', private: true, scripts: { start: 'node server.js', 'db:migrate': 'node db/migrate.js', 'db:seed': 'node db/seed.js' }, dependencies: { express: '^4.21.2', pg: '^8.13.1' } }),
      '.env.example': lines('DATABASE_URL=postgresql://postgres:postgres@localhost:5432/shop'),
      'server.js': lines(
        "const express = require('express');",
        "const { Pool } = require('pg');",
        '',
        'const pool = new Pool({ connectionString: process.env.DATABASE_URL });',
        'const app = express();',
        ...health,
        "app.get('/items', async (req, res) => res.json((await pool.query('SELECT id, name FROM items ORDER BY id')).rows));",
        listen,
      ),
      'db/migrate.js': once('CREATE TABLE IF NOT EXISTS items (id serial PRIMARY KEY, name text NOT NULL)'),
      'db/seed.js': once("INSERT INTO items (name) VALUES ('apples'), ('pears')"),
    }),
    expect: {
      apps: [
        {
          ...base,
          dir: '',
          name: 'express-pg',
          runtime: 'node',
          framework: 'express',
          installDir: '',
          start: 'npm start',
          confidence: 'read',
          from: "package.json's start script",
          env: [{ name: 'DATABASE_URL', value: 'postgresql://app:app@127.0.0.1:5432/app', from: '.env.example' }],
          services: ['postgres'],
          migrate: ['npm run db:migrate'],
          seed: ['npm run db:seed'],
          starts: true,
        },
      ],
      skipped: [],
    },
  };
}

export function secretApi(): Corpus {
  return {
    ...makeRepo('secret-api', {
      'package.json': json({ name: 'secret-api', private: true, scripts: { start: 'node server.js' }, dependencies: { express: '^4.21.2' } }),
      '.env.example': lines('STRIPE_SECRET_KEY=sk_test_replace_me'),
      'server.js': lines("if (!process.env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is not set');", '', "const express = require('express');", '', 'const app = express();', ...health, listen),
    }),
    expect: {
      apps: [{ ...base, dir: '', name: 'secret-api', runtime: 'node', framework: 'express', installDir: '', start: 'npm start', confidence: 'read', from: "package.json's start script", env: [{ name: 'STRIPE_SECRET_KEY', value: madeUpValue('STRIPE_SECRET_KEY', []), from: '.env.example' }], starts: true }],
      skipped: [],
    },
  };
}

export function mongoApp(): Corpus {
  return {
    ...makeRepo('mongo-app', {
      'package.json': json({ name: 'mongo-app', private: true, scripts: { start: 'node server.js' }, dependencies: { express: '^4.21.2', mongoose: '^8.9.2' } }),
      '.env.example': lines('MONGODB_URI=mongodb://localhost:27017/app'),
      'server.js': lines("const express = require('express');", "const mongoose = require('mongoose');", '', 'const app = express();', ...health, 'mongoose.connect(process.env.MONGODB_URI).then(() => {', `  ${listen}`, '});'),
    }),
    expect: {
      apps: [{ ...base, dir: '', name: 'mongo-app', runtime: 'node', framework: 'express', installDir: '', start: 'npm start', confidence: 'read', from: "package.json's start script", env: [{ name: 'MONGODB_URI', value: 'mongodb://localhost:27017/app', from: '.env.example' }], unsupported: ['MongoDB'], starts: false }],
      skipped: [],
    },
  };
}

// The lockfile only marks the repository as pnpm's: a real one needs the registry to write, so a frozen
// install of this one fails, and neither app is expected to start.
export function pnpmWorkspace(): Corpus {
  const pnpm = { install: 'corepack pnpm install --frozen-lockfile', installDir: '', confidence: 'read' as const, from: "package.json's start script", start: 'corepack pnpm start', starts: false };
  return {
    ...makeRepo('shop', {
      'package.json': json({ name: 'shop', private: true, packageManager: 'pnpm@9.15.0', scripts: { dev: 'pnpm -r --parallel dev' } }),
      'pnpm-workspace.yaml': lines('packages:', "  - 'apps/*'"),
      'pnpm-lock.yaml': lines("lockfileVersion: '9.0'", '', 'importers:', '', '  .: {}'),
      ...nextFiles('apps/admin/', '@shop/admin'),
      'apps/server/package.json': json({ name: '@shop/server', private: true, scripts: { start: 'node index.js' }, dependencies: { koa: '^2.15.3' } }),
      'apps/server/index.js': lines("const Koa = require('koa');", '', 'const app = new Koa();', 'app.use((ctx) => {', "  if (ctx.path === '/health') ctx.body = { ok: true };", '});', listen),
    }),
    expect: {
      apps: [
        { ...base, ...pnpm, dir: 'apps/admin', name: '@shop/admin', runtime: 'node', framework: 'next', build: 'corepack pnpm run build' },
        { ...base, ...pnpm, dir: 'apps/server', name: '@shop/server', runtime: 'node', framework: 'koa' },
      ],
      skipped: [''],
    },
  };
}

export function dockerGuess(): Corpus {
  return {
    ...makeRepo('docker-guess', {
      'package.json': json({ name: 'docker-guess', private: true, dependencies: { express: '^4.21.2' } }),
      Dockerfile: lines('FROM node:22-slim', 'WORKDIR /app', 'COPY . .', 'RUN npm install', 'EXPOSE 8080', 'CMD ["node", "src/main.js"]'),
      'src/main.js': lines("const express = require('express');", '', 'const app = express();', ...health, listen),
    }),
    expect: { apps: [{ ...base, dir: '', name: 'docker-guess', runtime: 'node', framework: 'express', installDir: '', start: 'node src/main.js', confidence: 'guess', from: "a guess from Dockerfile's CMD", starts: true }], skipped: [] },
  };
}

export const corpus: Record<string, () => Corpus> = { expressApi, fastifyApi, honoNode, viteReact, nextApp, workerHono, npmMonorepo, expressPostgres, secretApi, mongoApp, pnpmWorkspace, dockerGuess };
