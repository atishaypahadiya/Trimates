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
