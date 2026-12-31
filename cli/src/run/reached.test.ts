import { describe, expect, it } from 'vitest';
import { onTheWay } from './full-strength.js';

const files = (all: Record<string, string>) => ({ files: Object.keys(all), read: (f: string) => all[f] });
const MAIL = 'export function mailer() { if (!process.env.SMTP_FROM) return null; return send; }';
const ROUTES = "import { mailer } from './mail.js';\nexport async function routes(app) {\n  app.post('/forgot', async (q) => { const m = mailer(); return m; });\n  app.get('/notes/:id', async (q) => find(q.params.id));\n}";
const on = (more: Record<string, string> = {}, name = 'SMTP_FROM') => onTheWay(files({ 'src/mail.js': MAIL, 'src/routes.js': ROUTES, 'src/app.js': "import { routes } from './routes.js';\napp.register(routes, { prefix: '/api' });", ...more }), name, ['GET /api/notes/{note}']);

describe('a setting read in a function of its own', () => {
  it('has no part in a request when only another route leads to it', () => {
    expect(on()).toBeUndefined();
    expect(on({ 'src/routes.js': ROUTES.replace('{ mailer }', '{ mailer as makeMail }').replace('mailer()', 'makeMail()') })).toBeUndefined();
    expect(on({ 'src/routes.js': "import { mailer } from './mail.js';\nconst forgot = async () => mailer();\nrouter.post('/forgot', forgot);\nrouter.get('/notes/:id', read);" })).toBeUndefined();
  });

  it('may have one when the id asked could be the other route’s last word', () => {
    expect(on({ 'src/routes.js': ROUTES.replace("app.post('/forgot'", "app.get('/forgot'") })).toMatch(/mail\.js:1/);
  });

  it.each([
    ['the asked route calls it too', { 'src/routes.js': ROUTES.replace('find(q.params.id)', 'mailer()') }],
    ['a guard two files away does', { 'src/guard.js': "import { check } from './check.js';\nexport const guard = async (q, r, next) => { check(q); next(); };", 'src/check.js': "import { mailer } from './mail.js';\nexport function check(q) { return mailer(); }", 'src/app.js': "import { guard } from './guard.js';\nimport { routes } from './routes.js';\napp.use(guard);\napp.register(routes);" }],
    ['a guard in the list of the asked route does', { 'src/routes.js': ROUTES.replace("'/notes/:id', async", "'/notes/:id', { preHandler: [guard] }, async"), 'src/guard.js': "import { mailer } from './mail.js';\nexport const guard = () => mailer();" }],
    ['a plugin does', { 'src/plugin.js': "import { mailer } from './mail.js';\nexport default async function (app) { app.addHook('onRequest', async () => mailer()); }" }],
    ['a plugin loaded by its folder does', { 'src/plugins/x.js': "import { mailer } from '../mail.js';\nmodule.exports = fp(async (app) => { app.decorate('m', mailer()); });" }],
    ['a router mounted under a variable holds the asked route', { 'src/routes.js': "import { mailer } from './mail.js';\nrouter.get('/:id', () => mailer());\napp.use(`${base}/notes`, router);" }],
    ['an optional part of its path leaves the asked route', { 'src/routes.js': "import { mailer } from './mail.js';\napp.get('/api/notes/:id/:more?', () => mailer());" }],
    ['a pattern takes in the asked route', { 'src/routes.js': "import { mailer } from './mail.js';\napp.all('/api/*', (c, next) => mailer() && next());" }],
    ['a class method a framework calls does', { 'src/g.js': "import { mailer } from './mail.js';\nexport class Guard { canActivate() { return mailer(); } }" }],
    ['a function a framework calls by name does', { 'src/middleware.js': "import { mailer } from './mail.js';\nexport function middleware() { return mailer(); }" }],
    ['a function nothing names does', { 'src/z.js': "import { mailer } from './mail.js';\nexport function odd() { return mailer(); }" }],
    ['it runs at start', { 'src/z.js': "import { mailer } from './mail.js';\nexport const post = mailer();" }],
    ['a guard is made for another route by a call', { 'src/routes.js': "import { mailer } from './mail.js';\napp.post('/forgot', limit(mailer), h);" }],
    ['a cache is given it', { 'src/z.js': "import { mailer } from './mail.js';\nexport const x = () => cache.get('/key', mailer);\napp.use(x);" }],
    ['the asked route picks it out of its file by a name made while it runs', { 'src/routes.js': "import * as mail from './mail.js';\nimport { mailer } from './mail.js';\nconst pick = (how) => () => mail[`mail${how}`]();\napp.get('/notes/:id', pick('er'));\napp.post('/forgot', () => mailer());" }],
    ['it does so through a file that lets the other out', { 'src/all.js': "export * as mail from './mail.js';", 'src/routes.js': "import { mail as post } from './all.js';\nimport { mailer } from './mail.js';\nconst pick = (how) => () => post[`mail${how}`]();\napp.get('/notes/:id', pick('er'));\napp.post('/forgot', () => mailer());" }],
    ['it does so in code brought in while it runs', { 'src/routes.js': "import { mailer } from './mail.js';\nconst pick = async (how) => { const m = await import('./mail.js'); return m[how]; };\napp.get('/notes/:id', pick);\napp.post('/forgot', () => mailer());" }],
    ['code is brought in by a name made while it runs', { 'src/z.js': 'await import(`./plugins/${name}.js`);' }],
    ['a page of another kind may call it', { 'src/p.svelte': '<script>mailer()</script>' }],
    ['a file cannot be read as code', { 'src/z.js': 'const = ;' }],
  ])('may have one when %s', (_, more) => expect(on(more)).toMatch(/SMTP_FROM|mail\.js:1 reads it/));

  it('is told from a value that waits to be named', () => {
    const conf = (use: string) => on({ 'src/conf.js': 'export const conf = { from: process.env.SMTP_NAME };', 'src/routes.js': `import { conf } from './conf.js';\napp.post('/forgot', () => conf.from);\n${use}` }, 'SMTP_NAME');
    expect(conf('')).toBeUndefined();
    expect(conf('app.use(() => conf.from);')).toMatch(/conf\.js:1/);
  });
});

describe('a route that asks another route', () => {
  const HELD = "app.get('/internal/notes/:id', async (q) => process.env.OPEN === 'true' || own(q));";
  const asks = (code: string, more: Record<string, string> = {}) => onTheWay(files({ 'src/app.js': `${code}\n${HELD}`, ...more }), 'OPEN', ['GET /notes/{note}']);
  it.each([
    'app.get(\'/notes/:id\', async (q) => app.inject({ url: `/internal/notes/${q.params.id}` }));',
    "app.get('/notes/:id', async (q) => fetch('http://127.0.0.1:3000/internal/notes/' + q.params.id));",
    'app.get(\'/notes/:id\', async (q) => fetch(`${base}/internal/notes/${q.params.id}`));',
    'const ask = (id) => app.inject(`/internal/notes/${id}`);\napp.get(\'/notes/:id\', async (q) => ask(q.params.id));',
    'export async function routes(app) {\n  const ask = (id) => app.inject(`/internal/notes/${id}`);\n  app.get(\'/notes/:id\', async (q) => ask(q.params.id));\n}',
    'app.get(\'/notes/:id\', async (q) => app.inject(`/step/${q.params.id}`));\napp.get(\'/step/:id\', async (q) => app.inject(`/internal/notes/${q.params.id}`));',
    "app.get('/notes/:id', async (q) => app.inject(where(q)));",
    'app.use(async (q) => app.inject(`/internal/notes/${q.id}`));\napp.get(\'/notes/:id\', read);',
  ])('has its part in %s', (code) => expect(asks(code)).toMatch(/app\.js/));
  it('has none in one it does not ask', () => {
    expect(asks("app.get('/notes/:id', async (q) => fetch('/elsewhere/' + q.params.id));")).toBeUndefined();
    expect(asks("app.get('/notes/:id', read);\napp.get('/both/:id', async (q) => app.inject(`/internal/notes/${q.params.id}`));")).toBeUndefined();
  });
});

describe('a setting that only says a line was shown', () => {
  const told = (code: string) => onTheWay(files({ 'a.js': code }), 'TOLD', ['GET /a']);
  it('has no part in any answer', () => {
    expect(told("if (!process.env.NAME && !process.env.TOLD) {\n  process.env.TOLD = '1';\n  console.warn('no name');\n}")).toBeUndefined();
  });
  it.each([
    "if (!process.env.TOLD) { process.env.TOLD = '1'; open(); }",
    "if (!process.env.TOLD) { process.env.OPEN = '1'; console.warn('x'); }",
    "if (!process.env.TOLD) { console.warn('x'); } else open();",
    "if (!process.env.TOLD) { console.warn(open()); }",
    "if (open(process.env.TOLD)) { console.warn('x'); }",
    "if (!process.env.NAME) { process.env.TOLD = '1'; }\nif (process.env.TOLD) open();",
  ])('may have one in %s', (code) => expect(told(code)).toMatch(/a\.js/));
});
