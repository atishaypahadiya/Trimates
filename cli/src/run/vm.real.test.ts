import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AGENTS } from '../agents/agents.js';
import { AgentRuns } from '../agents/runs.js';
import { fakeAgents } from '../test/fake-agents.js';
import { detectInspectors } from '../inspectors/index.js';
import { runTool } from '../tools/index.js';
import { SessionRules } from '../tools/permissions.js';
import type { ToolContext } from '../tools/types.js';
import { VM_PROVER } from './vm.js';

// A real VM, made and deleted, with the Kerckhoffs bundled into inspectors/ (npm run bundle): only when asked for,
// TRIMATES_REAL_VM=1. It takes minutes and needs a Mac with Apple silicon, Lima, and 15 GiB free.
const REAL = process.env.TRIMATES_REAL_VM === '1';
let home: string | undefined;
afterAll(() => home && rmSync(home, { recursive: true, force: true }));

describe.skipIf(!REAL)('a run proving on a real copy', () => {
  it('proves a missing header live, rules out one the app sets, and keeps a finding it cannot probe as couldn\'t test', async () => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-vm-')));
    const project = join(home, 'shop');
    mkdirSync(project);
    writeFileSync(
      join(project, 'server.js'),
      [
        "const http = require('node:http');",
        'http.createServer((req, res) => {',
        "  res.setHeader('content-type', 'text/html');",
        // Set under a name the code does not spell out, so only the running app shows it.
        "  res.setHeader(['x-content', 'type', 'options'].join('-'), 'nosniff');",
        "  res.end('<!doctype html><title>shop</title><h1>shop</h1>');",
        '}).listen(Number(process.env.PORT), process.env.HOSTNAME);',
        '',
      ].join('\n'),
    );
    mkdirSync(join(project, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(project, 'supabase', 'migrations', '0001_payouts.sql'), 'create table public.payouts (id bigint primary key, amount int);\n');
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'shop', private: true, scripts: { start: 'node server.js' } }));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'shop');
    // No kerckhoffs on PATH: the bundled copy is the one run, and the one copied into the VM.
    const env = { PATH: ['/opt/homebrew/bin', '/usr/bin', '/bin'].join(':'), HOME: home };
    const look = detectInspectors(env);
    expect((await look).find((f) => f.id === 'kerckhoffs')).toMatchObject({ status: 'found', source: 'bundled' });
    const rules = new SessionRules();
    rules.mode = 'ask';
    const ctx: ToolContext = {
      cwd: project,
      home,
      setCwd: () => {},
      signal: new AbortController().signal,
      env,
      permit: { rules, ask: async () => 'once', declined: () => {} },
      // Lima's VMs and its cached image live in the person's real home, not this test's.
      inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs: new AgentRuns(), timeoutMs: 120_000, trimatesHome: join(home, '.trimates'), prover: { ...VM_PROVER, run: (r) => VM_PROVER.run({ ...r, home: process.env.HOME! }) } },
    };
    const { outcome } = await runTool({ id: 't', name: 'start_run', input: { inspectors: ['kerckhoffs'] } }, ctx);
    const proofs = Object.fromEntries(outcome.run!.parts[0]!.findings.map((f) => [`${f.rule} ${f.file}`, f.proof.state === 'couldnt-test' ? `couldnt-test: ${f.proof.reason}` : f.proof.state]));
    expect(proofs).toMatchObject({ 'csp-missing GET /': 'proved', 'nosniff server.js': 'not-reproducible' });
    expect(Object.entries(proofs).filter(([k]) => k.startsWith('referrer-policy')).map(([, v]) => v)).toContain('proved');
    expect(proofs['rls-disabled supabase/migrations/0001_payouts.sql']).toBe('couldnt-test: Kerckhoffs has no live probe for rls-disabled');
    expect(readFileSync(join(project, 'TRIMATES.md'), 'utf8')).toContain('```sh\nnpm start\n```');
    expect(existsSync(join(home, 'Library', 'Caches', 'Trimates', 'runs')) ? execFileSync('ls', [join(home, 'Library', 'Caches', 'Trimates', 'runs')]).toString() : '').toBe('');
    const left = execFileSync('limactl', ['list', '-q'], { env: { ...process.env, HOME: process.env.HOME } }).toString();
    expect(left).not.toMatch(/^trimates-/m);
  }, 20 * 60_000);

  // Two apps, each missing a header the other sets, started by a command that builds one and serves the other.
  // Only the served app's findings may be judged, and the VM must say which app that was.
  it('judges only the app the VM saw answer, in a repository with two', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-two-')));
    const project = join(root, 'two');
    const write = (path: string, text: string) => {
      mkdirSync(join(project, path, '..'), { recursive: true });
      writeFileSync(join(project, path), text);
    };
    const serve = (headers: string[], name: string) =>
      ["const http = require('node:http');", 'http.createServer((req, res) => {', "  res.setHeader('content-type', 'text/html');", ...headers, `  res.end('<!doctype html><title>${name}</title><h1>${name}</h1>');`, '}).listen(Number(process.env.PORT), process.env.HOSTNAME);', ''].join('\n');
    write('package.json', JSON.stringify({ name: 'two', private: true, workspaces: ['apps/*'], scripts: { start: 'npm run build -w apps/web && node apps/api/server.js' } }));
    write('apps/api/package.json', JSON.stringify({ name: '@two/api', private: true, scripts: { start: 'node server.js' } }));
    // Referrer-Policy set plainly; nosniff under a name the code does not spell out, so only the running app shows it.
    write('apps/api/server.js', serve(["  res.setHeader('referrer-policy', 'no-referrer');", "  res.setHeader(['x-content', 'type', 'options'].join('-'), 'nosniff');"], 'api'));
    write('apps/web/package.json', JSON.stringify({ name: '@two/web', private: true, scripts: { build: 'node build.js', start: 'node server.js' } }));
    write('apps/web/build.js', "require('node:fs').mkdirSync('dist', { recursive: true });\nrequire('node:fs').writeFileSync('dist/index.html', '<!doctype html><title>web</title>');\n");
    write('apps/web/server.js', serve(["  res.setHeader('content-security-policy', \"default-src 'self'; frame-ancestors 'none'\");"], 'web'));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'two');
    const env = { PATH: ['/opt/homebrew/bin', '/usr/bin', '/bin'].join(':'), HOME: root };
    const look = detectInspectors(env);
    expect((await look).find((f) => f.id === 'kerckhoffs')).toMatchObject({ status: 'found', source: 'bundled' });
    const rules = new SessionRules();
    rules.mode = 'ask';
    const ctx: ToolContext = {
      cwd: project,
      home: root,
      setCwd: () => {},
      signal: new AbortController().signal,
      env,
      permit: { rules, ask: async () => 'once', declined: () => {} },
      inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs: new AgentRuns(), timeoutMs: 120_000, trimatesHome: join(root, '.trimates'), prover: { ...VM_PROVER, run: (r) => VM_PROVER.run({ ...r, home: process.env.HOME! }) } },
    };
    try {
      const { outcome } = await runTool({ id: 't', name: 'start_run', input: { inspectors: ['kerckhoffs'] } }, ctx);
      const findings = outcome.run!.parts[0]!.findings.filter((f) => f.severity !== 'info');
      const verdicts = Object.fromEntries(findings.map((f) => [`${f.rule} ${f.file}`, f.proof.state === 'couldnt-test' ? `couldnt-test: ${f.proof.reason}` : f.proof.state]));
      console.log(JSON.stringify(verdicts, null, 2));
      if (process.env.TRIMATES_SHOW) writeFileSync(process.env.TRIMATES_SHOW, JSON.stringify(outcome.run, null, 2));
      const other = 'couldnt-test: this run started apps/api, not apps/web';
      expect(verdicts).toEqual({
        'csp-missing GET /': 'proved',
        'nosniff apps/api/server.js': 'not-reproducible',
        'nosniff apps/web/server.js': other,
        'referrer-policy apps/web/server.js': other,
      });
      const left = execFileSync('limactl', ['list', '-q'], { env: { ...process.env, HOME: process.env.HOME } }).toString();
      expect(left).not.toMatch(/^trimates-/m);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 20 * 60_000);

  // The agent is a scripted stand-in, so the test spends no one's agent plan; the VMs are real.
  it('fixes a missing header on a branch, reproved on a second real copy', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-fix-')));
    const project = join(root, 'shop');
    mkdirSync(project);
    const serve = (headers: string[]) =>
      ["const http = require('node:http');", 'http.createServer((req, res) => {', "  res.setHeader('content-type', 'text/html');", ...headers, "  res.end('<!doctype html><title>shop</title><h1>shop</h1>');", '}).listen(Number(process.env.PORT), process.env.HOSTNAME);', ''].join('\n');
    writeFileSync(join(project, 'server.js'), serve([]));
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'shop', private: true, scripts: { start: 'node server.js' } }));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd: project, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Pat Person');
    git('config', 'user.email', 'pat@example.com');
    git('add', '-A');
    git('commit', '-q', '-m', 'shop');
    const fixed = serve(["  res.setHeader('content-security-policy', \"default-src 'self'; frame-ancestors 'none'\");", "  res.setHeader('referrer-policy', 'no-referrer');"]);
    const fakes = fakeAgents(join(root, 'fakes'), { claude: { fixes: { 'csp-missing': [{ file: 'server.js', text: fixed }] } } });
    // No kerckhoffs on PATH: the bundled copy finds, and proves, as in a published install.
    const env = { PATH: ['/opt/homebrew/bin', '/usr/bin', '/bin'].join(':'), HOME: root };
    const look = detectInspectors(env);
    expect((await look).find((f) => f.id === 'kerckhoffs')).toMatchObject({ status: 'found', source: 'bundled' });
    const rules = new SessionRules();
    rules.mode = 'ask';
    const ctx: ToolContext = {
      cwd: project,
      home: root,
      setCwd: () => {},
      signal: new AbortController().signal,
      env,
      permit: { rules, ask: async () => 'once', declined: () => {} },
      agents: { chosen: () => 'claude', path: async (id) => (id === 'claude' ? join(fakes.path.split(':')[0]!, AGENTS.claude.binary) : undefined), runs: new AgentRuns(), timeoutMs: 60_000, trimatesHome: join(root, '.trimates') },
      inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs: new AgentRuns(), timeoutMs: 120_000, trimatesHome: join(root, '.trimates'), prover: { ...VM_PROVER, run: (r) => VM_PROVER.run({ ...r, home: process.env.HOME! }) } },
    };
    try {
      const { outcome, forModel } = await runTool({ id: 't', name: 'start_run', input: { inspectors: ['kerckhoffs'], fix: true } }, ctx);
      const fixes = Object.fromEntries(outcome.run!.parts[0]!.findings.filter((f) => f.fix).map((f) => [`${f.rule} ${f.file}`, f.fix!.state]));
      expect(fixes).toMatchObject({ 'csp-missing GET /': 'fixed' });
      const branch = outcome.run!.plan.parts[0]!.branch!;
      expect(git('log', '--format=%an|%s', `main..${branch}`)).toMatch(/^Pat Person\|Fix csp-missing /);
      expect(git('show', `${branch}:server.js`)).toBe(fixed.trim());
      expect(readFileSync(join(project, 'server.js'), 'utf8')).toBe(serve([]));
      expect(forModel).toContain('A fresh VM reproved the branch as it stands.');
      const left = execFileSync('limactl', ['list', '-q'], { env: { ...process.env, HOME: process.env.HOME } }).toString();
      expect(left).not.toMatch(/^trimates-/m);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30 * 60_000);
});

// A fix that silences the probe by breaking the app is not a fix. Each app below is proved in one VM, then a
// scripted agent "fixes" it the same broken way on every attempt; the probe no longer sees the finding, and
// the route the finding was on no longer answers as it did. The finding must stay open, with that route in
// its reason, and no branch is made. A control that rejected everything would pass those, so the last two
// fix it properly and must hold.
describe.skipIf(!REAL)('a fix that breaks the app, and one that does not', () => {
  // A router in Express's shape, app.METHOD(path, handler), so Kerckhoffs reads the routes, with no dependency
  // to install. Every answer says nosniff, so the run proves only the finding each test is about.
  const ROUTER = [
    "const http = require('node:http');",
    'exports.createApp = () => {',
    '  const routes = [];',
    '  const add = (method) => (path, fn) => routes.push({ method, path, fn });',
    "  const app = { get: add('GET'), post: add('POST') };",
    '  app.listen = (port, host) =>',
    '    http.createServer(async (req, res) => {',
    "      let raw = '';",
    '      for await (const c of req) raw += c;',
    '      try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = {}; }',
    "      res.json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(value)); };",
    "      const path = new URL(req.url, 'http://x').pathname;",
    '      const r = routes.find((x) => x.method === req.method && x.path === path);',
    "      try { if (r) await r.fn(req, res); else res.json(404, { error: 'not found' }); } catch { if (!res.writableEnded) res.json(500, { error: 'internal' }); }",
    '    }).listen(port, host);',
    '  return app;',
    '};',
    '',
  ].join('\n');
  const HEADERS = "'content-type': 'text/html', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff'";
  const CSP = "'content-security-policy': \"default-src 'self'; frame-ancestors 'none'\"";
  const PAGE = '<!doctype html><title>shop</title><h1>shop</h1>';
  const LOGIN = "app.post('/api/login', async (req, res) => res.json(401, { error: 'wrong email or password' }));";
  const ORDERS = "app.get('/orders', async (req, res) => res.json(200, { orders: [] }));";
  const server = (o: { csp: boolean; page: string; login?: string; bare?: boolean; more?: string[] }) =>
    [
      "const { createApp } = require('./router.js');",
      'const app = createApp();',
      `app.get('/', async (req, res) => { res.writeHead(200, { ${o.bare ? "'content-type': 'text/html'" : `${o.csp ? `${CSP}, ` : ''}${HEADERS}`} }); res.end(${JSON.stringify(o.page)}); });`,
      "app.get('/api/health', async (req, res) => res.json(200, { ok: true }));",
      ...(o.login ? [o.login] : []),
      ...(o.more ?? []),
      'app.listen(Number(process.env.PORT), process.env.HOSTNAME);',
      '',
    ].join('\n');

  // A fix run on a committed copy of server.js, with the agent writing broken to server.js on each of its
  // three attempts at rule, and at each of also.
  async function fixRun(original: string, rule: string, broken: string, also: string[] = []) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-control-')));
    const project = join(root, 'shop');
    mkdirSync(project);
    writeFileSync(join(project, 'router.js'), ROUTER);
    writeFileSync(join(project, 'server.js'), original);
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'shop', private: true, scripts: { start: 'node server.js' } }));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd: project, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Pat Person');
    git('config', 'user.email', 'pat@example.com');
    git('add', '-A');
    git('commit', '-q', '-m', 'shop');
    const edit = { file: 'server.js', text: broken };
    const fakes = fakeAgents(join(root, 'fakes'), { claude: { fixes: Object.fromEntries([rule, ...also].map((r) => [r, [edit, edit, edit]])) } });
    const env = { PATH: ['/opt/homebrew/bin', '/usr/bin', '/bin'].join(':'), HOME: root };
    const look = detectInspectors(env);
    expect((await look).find((f) => f.id === 'kerckhoffs')).toMatchObject({ status: 'found', source: 'bundled' });
    const rules = new SessionRules();
    rules.mode = 'ask';
    const ctx: ToolContext = {
      cwd: project,
      home: root,
      setCwd: () => {},
      signal: new AbortController().signal,
      env,
      permit: { rules, ask: async () => 'once', declined: () => {} },
      agents: { chosen: () => 'claude', path: async (id) => (id === 'claude' ? join(fakes.path.split(':')[0]!, AGENTS.claude.binary) : undefined), runs: new AgentRuns(), timeoutMs: 60_000, trimatesHome: join(root, '.trimates') },
      inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs: new AgentRuns(), timeoutMs: 120_000, trimatesHome: join(root, '.trimates'), prover: { ...VM_PROVER, run: (r) => VM_PROVER.run({ ...r, home: process.env.HOME! }) } },
    };
    try {
      const { outcome, forModel } = await runTool({ id: 't', name: 'start_run', input: { inspectors: ['kerckhoffs'], fix: true } }, ctx);
      const findings = outcome.run!.parts[0]!.findings;
      const target = findings.find((f) => f.rule === rule);
      expect(target?.proof.state).toBe('proved');
      return {
        target,
        fixed: findings.filter((f) => f.fix?.state === 'fixed').map((f) => f.rule),
        branch: outcome.run!.plan.parts[0]!.branch,
        branches: git('branch', '--list', 'trimates/*'),
        onBranch: outcome.run!.plan.parts[0]!.branch ? git('show', `${outcome.run!.plan.parts[0]!.branch}:server.js`) : undefined,
        unchanged: readFileSync(join(project, 'server.js'), 'utf8') === original,
        forModel,
        left: execFileSync('limactl', ['list', '-q'], { env: { ...process.env, HOME: process.env.HOME } }).toString(),
      };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  const brokenFix = fixRun;
  const neverFixed = (r: Awaited<ReturnType<typeof fixRun>>, route: RegExp) => {
    expect(r.target!.fix).toMatchObject({ state: 'open', reason: expect.stringMatching(route) });
    expect(r.fixed).toEqual([]);
    expect(r.branch).toBeUndefined();
    expect(r.branches).toBe('');
    expect(r.forModel).not.toContain('A fresh VM reproved the branch');
    expect(r.unchanged).toBe(true);
    expect(r.left).not.toMatch(/^trimates-/m);
  };

  it('keeps auth-rate-limit open when the fix deletes POST /api/login, though / still answers 200', async () => {
    const r = await brokenFix(server({ csp: true, page: PAGE, login: LOGIN }), 'auth-rate-limit', server({ csp: true, page: PAGE }));
    neverFixed(r, /POST \/api\/login/);
  }, 40 * 60_000);

  it('keeps csp-missing open when the fix adds the header and blanks the page', async () => {
    // A page that sets no header, so the static scan has findings and the run proves; the "fix" sets them all.
    const r = await brokenFix(server({ csp: false, page: PAGE, bare: true }), 'csp-missing', server({ csp: true, page: '' }), ['referrer-policy', 'nosniff', 'frame-ancestors']);
    neverFixed(r, /GET \//);
  }, 40 * 60_000);

  it('keeps auth-rate-limit open when POST /api/login now answers an ordinary sign-in with 500', async () => {
    // Kerckhoffs 0.7.0 read a Retry-After on a 5xx as a limit, so a route that only errors looked limited.
    const erroring = "app.post('/api/login', async (req, res) => { res.setHeader('retry-after', '60'); res.json(500, { error: 'internal' }); });";
    const r = await brokenFix(server({ csp: true, page: PAGE, login: LOGIN }), 'auth-rate-limit', server({ csp: true, page: PAGE, login: erroring }));
    neverFixed(r, /POST \/api\/login/);
  }, 40 * 60_000);

  it('keeps csp-missing open when its fix also deletes GET /orders, a route no finding is on', async () => {
    const r = await brokenFix(server({ csp: false, page: PAGE, bare: true, more: [ORDERS] }), 'csp-missing', server({ csp: true, page: PAGE }), ['referrer-policy', 'nosniff', 'frame-ancestors']);
    neverFixed(r, /GET \/orders now answers 404/);
  }, 40 * 60_000);

  const held = (r: Awaited<ReturnType<typeof fixRun>>, rule: string, fix: string, routes: string[]) => {
    expect(r.target!.fix).toMatchObject({ state: 'fixed', checked: expect.objectContaining({ routes }) });
    expect(r.fixed).toContain(rule);
    expect(r.branch).toMatch(/^trimates\/kerckhoffs\/\w+$/);
    expect(r.onBranch).toBe(fix.trim());
    expect(r.forModel).toContain('A fresh VM reproved the branch as it stands.');
    expect(r.unchanged).toBe(true);
    expect(r.left).not.toMatch(/^trimates-/m);
  };

  it('fixes auth-rate-limit with a real limiter: a wrong password answers 401 first and 429 after five', async () => {
    const limiter = "const tries = new Map();\napp.post('/api/login', async (req, res) => { const n = (tries.get(req.socket.remoteAddress) ?? 0) + 1; tries.set(req.socket.remoteAddress, n); if (n > 5) { res.setHeader('retry-after', '60'); return res.json(429, { error: 'too many attempts' }); } res.json(401, { error: 'wrong email or password' }); });";
    const fix = server({ csp: true, page: PAGE, login: limiter });
    const r = await fixRun(server({ csp: true, page: PAGE, login: LOGIN }), 'auth-rate-limit', fix);
    held(r, 'auth-rate-limit', fix, ['POST /api/login']);
    expect(r.target!.fix).toMatchObject({ checked: { answers: [{ route: 'POST /api/login', status: 401, signIn: true }] } });
  }, 40 * 60_000);

  it('fixes csp-missing with a policy that names the inline script by its nonce', async () => {
    const page = `${PAGE}<script>document.body.dataset.ready = "1";</script>`;
    const nonced = page.replace('<script>', '<script nonce="r4nd0m">');
    const fix = [
      "const { createApp } = require('./router.js');",
      'const app = createApp();',
      `app.get('/', async (req, res) => { res.writeHead(200, { 'content-security-policy': "default-src 'self'; script-src 'nonce-r4nd0m'; frame-ancestors 'none'", ${HEADERS} }); res.end(${JSON.stringify(nonced)}); });`,
      "app.get('/api/health', async (req, res) => res.json(200, { ok: true }));",
      'app.listen(Number(process.env.PORT), process.env.HOSTNAME);',
      '',
    ].join('\n');
    const r = await fixRun(server({ csp: false, page, bare: true }), 'csp-missing', fix, ['referrer-policy', 'nosniff', 'frame-ancestors']);
    held(r, 'csp-missing', fix, ['GET /']);
  }, 40 * 60_000);

  it("fixes csp-missing by moving the inline script to a file the app serves, under default-src 'self'", async () => {
    const appJs = "app.get('/app.js', async (req, res) => { res.writeHead(200, { 'content-type': 'text/javascript', 'x-content-type-options': 'nosniff' }); res.end('document.body.dataset.ready = \"1\";'); });";
    const fix = server({ csp: true, page: `${PAGE}<script src="/app.js"></script>`, more: [appJs] });
    const r = await fixRun(server({ csp: false, page: `${PAGE}<script>document.body.dataset.ready = "1";</script>`, bare: true }), 'csp-missing', fix, ['referrer-policy', 'nosniff', 'frame-ancestors']);
    held(r, 'csp-missing', fix, ['GET /']);
    expect(r.forModel).toContain("each page's own scripts and stylesheets still loaded");
  }, 40 * 60_000);
});
