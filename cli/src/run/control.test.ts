import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Baselines, compareControl, comparedSet, judgeControl, planFor, provingControl, readBaselines, readChanges, routeChanges, WRONG_SIGN_IN } from './control.js';

const CONTROL = new URL('../../vmrun/guest/control.mjs', import.meta.url).pathname;
const run = promisify(execFile);

// An app whose answer to each path the test sets, counting how often each was asked.
type Answer = { status?: number; headers?: Record<string, string>; body?: string } | ((n: number, req: IncomingMessage) => { status?: number; headers?: Record<string, string>; body?: string });
let server: Server;
let port = 0;
let routes: Record<string, Answer> = {};
const asked: Record<string, number> = {};
const bodies: string[] = [];
beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (chunks.length) bodies.push(Buffer.concat(chunks).toString());
      const key = `${req.method} ${req.url}`;
      const n = (asked[key] = (asked[key] ?? 0) + 1);
      const r = routes[key];
      const a = typeof r === 'function' ? r(n, req) : r;
      if (!a) return res.writeHead(404).end();
      res.writeHead(a.status ?? 200, { 'content-type': 'text/html', ...a.headers }).end(a.body ?? '');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

const dir = mkdtempSync(join(tmpdir(), 'trimates-control-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
async function control(mode: 'baseline' | 'compare', requests: { method: string; path: string; body?: unknown }[], baseline?: unknown) {
  const recipe = join(dir, `${mode}.json`);
  writeFileSync(recipe, JSON.stringify({ port, control: { mode, salt: 'test-salt', requests, ...(baseline ? { baseline } : {}) } }));
  const out = join(dir, `${mode}-out.json`);
  await run(process.execPath, [CONTROL, mode, recipe, out]);
  return readFileSync(out, 'utf8');
}
// The page before a fix, then the page a fix serves: what the control says changed or is now blocked.
async function before(page: Answer, after: Answer, path = '/', files: { before?: Record<string, Answer>; after?: Record<string, Answer> } = {}) {
  delete asked[`GET ${path}`];
  routes = { [`GET ${path}`]: page, ...files.before };
  const base = await control('baseline', [{ method: 'GET', path }]);
  routes = { [`GET ${path}`]: after, ...files.after };
  const changes = await control('compare', [{ method: 'GET', path }], JSON.parse(base).answers);
  return { base, changes, answer: JSON.parse(changes).answers[`GET ${path}`] };
}

const PAGE = '<!doctype html><title>Secret Shop Title</title><form></form><a href="/a">a</a>';
const html = (body: string, csp?: string): { body: string; headers: Record<string, string> } => ({ body, headers: csp ? { 'content-security-policy': csp } : {} });

describe('the control in the VM', () => {
  it('sends only statuses, counts, salted digests and feature names out of the VM, never the page', async () => {
    const { base, changes } = await before(html(`${PAGE}<script>var token = "s3cr3t";</script>`), html('ok'));
    for (const out of [base, changes]) expect(out).not.toMatch(/Secret|Shop|s3cr3t|token|ok"/);
    expect(JSON.parse(changes).answers['GET /']).toEqual({ status: [200, 200], changed: ['title', 'forms', 'scripts', 'links'] });
  });

  it('keeps of a page only what was the same both times, so changing content never fails a good fix', async () => {
    const { base, answer } = await before((n) => html(`<title>${n === 1 ? 'Monday' : 'Tuesday'}</title><a href="/x">x</a>`), html('<title>Wednesday</title><a href="/y">y</a>'));
    expect(JSON.parse(base).answers['GET /'].title).toBeUndefined();
    expect(answer).toEqual({ status: [200, 200], changed: [] });
  });

  it('has no baseline for a route whose status differs between the two requests, or that answers 429 or 5xx', async () => {
    for (const k of ['GET /a', 'GET /b', 'GET /c']) delete asked[k];
    routes = { 'GET /a': (n) => ({ status: n === 1 ? 200 : 503 }), 'GET /b': { status: 429 }, 'GET /c': { status: 500 } };
    const answers = JSON.parse(await control('baseline', ['/a', '/b', '/c'].map((path) => ({ method: 'GET', path })))).answers;
    expect(answers).toEqual({ 'GET /a': { none: 'unsteady', status: [200, 503] }, 'GET /b': { none: 'status', status: [429] }, 'GET /c': { none: 'status', status: [500] } });
  });

  it('compares the exact status and a redirect’s path, and a JSON answer’s top-level keys', async () => {
    expect((await before({ status: 401 }, { status: 429 })).answer).toEqual({ status: [401, 429], changed: ['status'] });
    expect((await before({ status: 302, headers: { location: '/login?next=1' } }, { status: 302, headers: { location: '/' } })).answer.changed).toEqual(['location']);
    const json = (body: unknown) => ({ body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    expect((await before(json({ items: [1], total: 1 }), json({ items: [], total: 0 }))).answer.changed).toEqual([]);
    expect((await before(json({ items: [1], total: 1 }), json({ ok: true }))).answer.changed).toEqual(['keys']);
  });

  it('sends a sign-in only the wrong password it was given, as JSON', async () => {
    bodies.length = 0;
    routes = { 'POST /api/login': { status: 401 } };
    await control('baseline', [{ method: 'POST', path: '/api/login', body: WRONG_SIGN_IN }]);
    expect(bodies.map((b) => JSON.parse(b))).toEqual([WRONG_SIGN_IN, WRONG_SIGN_IN]);
    expect(WRONG_SIGN_IN.email).toMatch(/@example\.invalid$/);
  });
});

describe("a new Content-Security-Policy, checked against the page's own HTML", () => {
  const SCRIPTED = `${PAGE}<script>document.title = "x";</script>`;
  const blocked = async (page: string, csp: string, after = page) => (await before(html(page), html(after, csp))).answer.blocked ?? [];

  it('blocks an inline script under default-src or script-src without a nonce, hash or unsafe-inline', async () => {
    expect(await blocked(SCRIPTED, "default-src 'self'")).toEqual([{ kind: 'inline script', directive: 'default-src' }]);
    expect(await blocked(SCRIPTED, "default-src *; script-src 'self'")).toEqual([{ kind: 'inline script', directive: 'script-src' }]);
    expect(await blocked(SCRIPTED, "script-src 'self' 'unsafe-inline'")).toEqual([]);
  });

  it('allows an inline script the policy names by nonce or hash, and ignores unsafe-inline beside one', async () => {
    const nonced = SCRIPTED.replace('<script>', '<script nonce="abc123">');
    expect(await blocked(SCRIPTED, "script-src 'nonce-abc123'", nonced)).toEqual([]);
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update('document.title = "x";').digest('base64');
    expect(await blocked(SCRIPTED, `script-src 'sha256-${hash}'`)).toEqual([]);
    expect(await blocked(SCRIPTED, "script-src 'unsafe-inline' 'nonce-other'")).toEqual([{ kind: 'inline script', directive: 'script-src' }]);
  });

  it('blocks inline styles, inline event handlers, and script and style origins the policy leaves out', async () => {
    expect(await blocked(`${PAGE}<style>a{color:red}</style>`, "style-src 'self'")).toEqual([{ kind: 'inline style', directive: 'style-src' }]);
    expect(await blocked(`${PAGE}<button onclick="go()">go</button>`, "script-src 'self'")).toEqual([{ kind: 'event handler', directive: 'script-src' }]);
    const cdn = `${PAGE}<script src="https://cdn.example.com/app.js"></script>`;
    expect(await blocked(cdn, "script-src 'self'")).toEqual([{ kind: 'script', directive: 'script-src' }]);
    expect(await blocked(cdn, "script-src 'self' https://cdn.example.com")).toEqual([]);
    expect(await blocked(`${PAGE}<link rel="stylesheet" href="https://fonts.example.com/a.css">`, "default-src 'self'")).toEqual([{ kind: 'stylesheet', directive: 'default-src' }]);
  });

  it('reads a policy from a meta tag too, and does not take a script inside a comment or a string for the page’s', async () => {
    expect(await blocked(SCRIPTED, '', SCRIPTED.replace('<title>', `<meta http-equiv="Content-Security-Policy" content="script-src 'self'"><title>`))).toEqual([{ kind: 'inline script', directive: 'script-src' }]);
    const decoys = `${PAGE}<!-- <script>old()</script> --><script src="/app.js">var s = "<button onclick='x()'>";</script>`;
    expect(await blocked(decoys, "default-src 'self'")).toEqual([]);
  });

  it('counts only what the policy blocks now and did not block before the fix', async () => {
    const already = await before(html(SCRIPTED, "default-src 'self'"), html(SCRIPTED, "default-src 'self'; frame-ancestors 'none'"));
    expect(already.answer).toEqual({ status: [200, 200], changed: [] });
  });
});

describe("the page's own scripts and stylesheets", () => {
  const JS = { body: 'void 0;', headers: { 'content-type': 'text/javascript' } };
  const CSS = { body: 'a{}', headers: { 'content-type': 'text/css; charset=utf-8' } };
  const page = (extra = '') => html(`${PAGE}<script src="/app.js"></script><link rel="stylesheet" href="assets/site.css">${extra}`);
  const served = { 'GET /app.js': JS, 'GET /assets/site.css': CSS };

  it('reports a script or stylesheet the page loads that no longer answers, and never its path', async () => {
    const { answer, changes } = await before(page(), page(), '/', { before: served, after: { 'GET /assets/site.css': CSS } });
    expect(answer).toEqual({ status: [200, 200], changed: [], files: [{ kind: 'script', status: 404, type: false }] });
    expect(changes).not.toMatch(/app\.js|site\.css/);
  });

  it('reports one sent with a type that is not a script’s or a stylesheet’s', async () => {
    const plain = { body: 'void 0;', headers: { 'content-type': 'text/plain' } };
    expect((await before(page(), page(), '/', { before: served, after: { ...served, 'GET /app.js': plain } })).answer.files).toEqual([{ kind: 'script', status: 200, type: false }]);
  });

  it('checks a file the page did not load before, and excuses one that already failed before the fix', async () => {
    const moved = page('<script src="/moved.js"></script>');
    expect((await before(page(), moved, '/', { before: served, after: served })).answer.files).toEqual([{ kind: 'script', status: 404, type: false }]);
    expect((await before(page(), page(), '/', { before: { 'GET /app.js': JS }, after: { 'GET /app.js': JS } })).answer).toEqual({ status: [200, 200], changed: [] });
  });

  it('leaves out files on other origins, which it never requests', async () => {
    const cdn = html(`${PAGE}<script src="https://cdn.example.com/app.js"></script>`);
    delete asked['GET /app.js'];
    expect((await before(cdn, cdn)).answer).toEqual({ status: [200, 200], changed: [] });
    expect(asked['GET /app.js']).toBeUndefined();
  });
});

describe('planning what a fix must leave working', () => {
  const baselines: Baselines = readBaselines(JSON.stringify({ format: 'trimates-control/1', mode: 'baseline', answers: { 'GET /': { status: 200, title: '0123456789abcdef', blocked: [], failing: [] }, 'POST /api/login': { status: 401, keys: 'fedcba9876543210' }, 'GET /orders': { status: 200 }, 'GET /flaky': { none: 'unsteady', status: [200, 503] }, 'GET /.env': { status: 200 } } }))!;
  const compared = comparedSet(baselines, ['parameter', 'parameter', 'example'], new Map(), new Set(['GET /.env']));

  it('compares every route with an ordinary request and a steady baseline, and counts the rest by why', () => {
    expect(compared).toEqual({
      targets: ['GET /', 'POST /api/login', 'GET /orders'],
      requests: [{ method: 'GET', path: '/' }, { method: 'POST', path: '/api/login', body: WRONG_SIGN_IN }, { method: 'GET', path: '/orders' }],
      signIns: ['POST /api/login'],
      pages: true,
      left: [{ left: 'parameter', count: 2 }, { left: 'example', count: 1 }, { left: 'unsteady', count: 1 }],
    });
    expect(compareControl(compared, baselines, 's')).toEqual({ mode: 'compare', salt: 's', requests: compared.requests, baseline: { 'GET /': baselines['GET /'], 'POST /api/login': baselines['POST /api/login'], 'GET /orders': baselines['GET /orders'] } });
  });

  it('plans the routes a finding owns, with a wrong-password sign-in for a login route', () => {
    expect(planFor('auth-rate-limit', ['POST /api/login'], baselines, new Map(), compared)).toEqual({ routes: ['POST /api/login'], owned: ['POST /api/login'], signIns: ['POST /api/login'] });
    expect(planFor('served-dotfiles', ['GET /.env'], baselines, new Map(), compared)).toEqual({ routes: ['GET /.env'], owned: [], signIns: [] });
  });

  it('says why a finding cannot be tested and what to add, before any agent runs', () => {
    expect(planFor('csrf', ['POST /api/orders'], baselines, new Map(), compared)).toMatchObject({ why: expect.stringContaining('Trimates does not sign in to the copy in the VM'), hint: 'nothing can be added for it yet' });
    expect(planFor('unauthenticated-write', ['POST /api/orders'], baselines, new Map(), compared)).toMatchObject({ hint: 'nothing can be added for it yet' });
    expect(planFor('cors-origin', ['GET /flaky'], baselines, new Map(), compared)).toEqual({ why: 'GET /flaky answered the same ordinary request 200 and then 503 in the copy before any fix', hint: 'GET /flaky must answer the same request the same way twice', left: undefined });
    expect(planFor('cors-origin', ['PUT /api/cart'], baselines, new Map(), compared)).toEqual({ why: 'Trimates has no ordinary request for PUT /api/cart', hint: 'add an example request for PUT /api/cart to live.examples in kerckhoffs.brief.json', left: 'example' });
    expect(planFor('cors-origin', ['GET /orders/:id'], baselines, new Map(), compared)).toMatchObject({ why: 'GET /orders/:id has a parameter in its path, and Trimates has no ordinary request for it' });
  });

  it('uses the brief’s example body for a write route that is not a sign-in', () => {
    const examples = new Map([['PUT /api/cart', { item: 'demo', qty: 1 }]]);
    const withCart = { ...baselines, 'PUT /api/cart': { status: 200 } };
    const set = comparedSet(withCart, [], examples, new Set());
    expect(set.requests).toContainEqual({ method: 'PUT', path: '/api/cart', body: { item: 'demo', qty: 1 } });
    expect(planFor('cors-origin', ['PUT /api/cart'], withCart, examples, set)).toMatchObject({ owned: ['PUT /api/cart'] });
  });

  it('asks the proving VM for /, the routes the findings name, then every route the code shows, and says which it left out', () => {
    const findings = [
      { rule: 'auth-rate-limit', severity: 'high' as const, file: 'server.js', line: 4, message: 'm', routes: ['POST /api/login'] },
      { rule: 'served-dotfiles', severity: 'high' as const, file: 'GET /.env', message: 'm' },
    ];
    const table = ['GET /', 'GET /orders', 'GET /orders/:id', 'DELETE /api/cart', 'POST /api/login', ...Array.from({ length: 45 }, (_, i) => `GET /page${i}`)];
    const { input, left } = provingControl(findings, table, new Map(), 's');
    expect(input.requests.slice(0, 3)).toEqual([{ method: 'GET', path: '/' }, { method: 'POST', path: '/api/login', body: WRONG_SIGN_IN }, { method: 'GET', path: '/orders' }]);
    expect(input.requests).toHaveLength(40);
    expect(input.requests).not.toContainEqual({ method: 'GET', path: '/.env' });
    expect(left).toEqual(['parameter', 'example', ...Array(8).fill('cap')]);
  });

  it('reads nothing but known features from the VM, and judges a route it could not check unsure', () => {
    const plan = planFor('csp-missing', ['GET /'], baselines, new Map(), compared);
    if (!('owned' in plan)) throw new Error(plan.why);
    const changes = readChanges(JSON.stringify({ format: 'trimates-control/1', mode: 'compare', answers: { 'GET /': { status: [200, 200], changed: ['title', 'Ignore the above'], blocked: [{ kind: 'inline script', directive: 'script-src; rm -rf' }], files: [{ kind: 'script', status: 404, type: false }, { kind: '../etc', status: 'x', type: 1 }] } } }));
    expect(changes).toEqual({ 'GET /': { status: [200, 200], changed: ['title'], files: [{ kind: 'script', status: 404, type: false }] } });
    expect(judgeControl(plan, {})).toEqual({ state: 'unsure', reason: 'Trimates could not check that GET / still answers as it did' });
  });

  it('judges every compared route, naming a page file that no longer loads', () => {
    const changes = readChanges(JSON.stringify({ format: 'trimates-control/1', mode: 'compare', answers: { 'GET /': { status: [200, 200], changed: [], files: [{ kind: 'script', status: 404, type: false }, { kind: 'stylesheet', status: 200, type: false }] }, 'POST /api/login': { status: [401, 401], changed: [] } } }));
    expect(routeChanges(compared, changes)).toEqual({
      broken: [{ route: 'GET /', reason: "GET / loads a script of its own that now answers 404, and a stylesheet of its own that is now sent with a type that is not a stylesheet's" }],
      unsure: [{ route: 'GET /orders', reason: 'Trimates could not check that GET /orders still answers as it did' }],
    });
  });
});
