import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentRuns } from '../agents/runs.js';
import { detectInspectors } from '../inspectors/index.js';
import { VM_PROVER } from '../run/vm.js';
import { rowsApp } from '../test/rows-app.js';
import { twoApps } from '../test/two-apps.js';
import { runTool } from '../tools/index.js';
import { SessionRules } from '../tools/permissions.js';
import type { ToolContext } from '../tools/types.js';

// Real VMs, as vm.real.test.ts has them, and only when asked for with TRIMATES_REAL_VM=1: eight in all.
const REAL = process.env.TRIMATES_REAL_VM === '1';

// TRIMATES_REAL_OUT, a folder outside the repository: what became of each app is kept there, with its board.
const OUT = process.env.TRIMATES_REAL_OUT;
if (OUT && !isAbsolute(OUT)) throw new Error('TRIMATES_REAL_OUT is a full path');

// Folders of apps to start, for how many of them come up: read as copies, run only in their VMs, and named by number.
const APPS = (process.env.TRIMATES_REAL_APPS ?? '').split(delimiter).filter(Boolean);

const page = (...headers: string[]) =>
  ["const http = require('node:http');", 'http.createServer((req, res) => {', "  res.setHeader('content-type', 'text/html');", ...headers, "  res.end('<!doctype html><title>shop</title><h1>shop</h1>');", '}).listen(Number(process.env.PORT), process.env.HOSTNAME);', ''].join('\n');
// Under a name the code does not spell out, so only the running app shows it is set.
const NOSNIFF = "  res.setHeader(['x-content', 'type', 'options'].join('-'), 'nosniff');";

function shop() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-case-')));
  const project = join(root, 'shop');
  mkdirSync(project);
  writeFileSync(join(project, 'server.js'), page(NOSNIFF));
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'shop', private: true, scripts: { start: 'node server.js' } }));
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '-m', 'shop']]) execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project, stdio: 'ignore' });
  return { root, project };
}

async function both(at: { root: string; project: string }) {
  const { root, project } = at;
  const env = { PATH: ['/opt/homebrew/bin', '/usr/bin', '/bin'].join(':'), HOME: root };
  const look = detectInspectors(env);
  expect((await look).find((f) => f.id === 'kerckhoffs')).toMatchObject({ status: 'found', source: 'bundled' });
  const rules = new SessionRules();
  rules.mode = 'ask';
  const trimatesHome = join(root, '.trimates');
  const ctx: ToolContext = {
    cwd: project,
    home: root,
    setCwd: () => {},
    signal: new AbortController().signal,
    env,
    permit: { rules, ask: async () => 'once', declined: () => {} },
    // Lima's VMs and its cached image live in the person's real home, not this test's.
    inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs: new AgentRuns(), timeoutMs: 120_000, trimatesHome, prover: { ...VM_PROVER, run: (r) => VM_PROVER.run({ ...r, home: process.env.HOME! }) } },
  };
  return {
    run: async () => {
      const { outcome } = await runTool({ id: 'r', name: 'start_run', input: { inspectors: ['kerckhoffs'] } }, ctx);
      return outcome.run!.parts[0]!.findings.filter((f) => f.proof.state === 'proved').map((f) => `${f.rule} ${f.file}`).sort();
    },
    check: async (leave_out = ['erlang', 'itten'], keep?: string) => {
      const began = Date.now();
      const { outcome } = await runTool({ id: 'c', name: 'check_app', input: { leave_out } }, ctx);
      const runs = join(trimatesHome, 'runs');
      const id = readdirSync(runs).find((d) => readdirSync(join(runs, d)).includes('tried.json'))!;
      const read = (name: string) => readFileSync(join(runs, id, name), 'utf8');
      const board = read('board.jsonl').trim().split('\n').map((l) => JSON.parse(l) as { finding?: { rule: string; file: string } });
      const tried = JSON.parse(read('tried.json')) as { noCopy?: string; copies: { started: boolean; minutes: number; signedIn?: string; why?: string; app?: string }[]; reports: { n: number; became: string; reason?: string }[]; counted?: { rule: string; became: string; on: string[]; reason: string }[] };
      if (OUT && keep) {
        const said = (n: number, reason?: string) => ({ rule: board[n - 1]!.finding!.rule, file: board[n - 1]!.finding!.file, ...(reason ? { reason } : {}) });
        const all = [...tried.reports, ...(tried.counted ?? [])] as { n: number; became: string; reason?: string }[];
        const became = (b: string) => all.filter((r) => r.became === b).map((r) => said(r.n, r.reason));
        mkdirSync(join(OUT, keep), { recursive: true });
        for (const name of ['board.jsonl', 'tried.json']) cpSync(join(runs, id, name), join(OUT, keep, name));
        writeFileSync(join(OUT, keep, 'said.txt'), outcome.output);
        writeFileSync(join(OUT, keep, 'summary.json'), JSON.stringify({ app: keep, noCopy: tried.noCopy, minutes: Math.round((Date.now() - began) / 6000) / 10, copies: tried.copies, proved: became('seen'), cleared: became('not seen'), notTried: became('not tried') }, null, 1));
      }
      rmSync(join(runs, id), { recursive: true });
      console.log(outcome.output, JSON.stringify(tried, null, 1));
      const of = (became: string) => tried.reports.filter((r) => r.became === became).map((r) => `${board[r.n - 1]!.finding!.rule} ${board[r.n - 1]!.finding!.file}`).sort();
      return { seen: of('seen'), notSeen: of('not seen'), started: tried.copies.map((c) => c.started), counted: tried.counted ?? [], signedIn: tried.copies[0]?.signedIn };
    },
  };
}
const noneLeft = () => expect(execFileSync('limactl', ['list', '-q']).toString()).not.toMatch(/^trimates-/m);

describe.skipIf(!REAL)('the proof inside a case, on real copies', () => {
  it('proves all that start_run proves, and says of a header the app does set that it was not seen missing', async () => {
    // Of the two apps only apps/api sends nosniff: that it is missing from apps/web is so, and must be seen.
    for (const { make, sends, lacks } of [{ make: shop, sends: ['nosniff server.js'], lacks: [] }, { make: twoApps, sends: ['nosniff apps/api/server.js'], lacks: ['nosniff apps/web/server.js'] }]) {
      const at = make();
      try {
        const { run, check } = await both(at);
        const proved = await run();
        const { seen, notSeen, started } = await check();
        expect(proved.length).toBeGreaterThan(0);
        expect(seen).toEqual(expect.arrayContaining(proved));
        expect(seen.filter((s) => s.startsWith('nosniff'))).toEqual(lacks);
        expect(notSeen.filter((s) => s.startsWith('nosniff'))).toEqual(sends);
        expect(started).toContain(true);
        noneLeft();
      } finally {
        rmSync(at.root, { recursive: true, force: true });
      }
    }
  }, 80 * 60_000);

  it('tries the folder as it stands: with a change nobody committed, and with no git', async () => {
    const at = shop();
    try {
      const { check } = await both(at);
      const before = await check();
      expect(before.seen.some((s) => s.startsWith('referrer-policy'))).toBe(true);
      // Again under a name the code does not spell out: Kerckhoffs still reports it, and only this copy shows it is set.
      writeFileSync(join(at.project, 'server.js'), page(NOSNIFF, "  res.setHeader(['referrer', 'policy'].join('-'), 'no-referrer');"));
      for (const git of [true, false]) {
        if (!git) rmSync(join(at.project, '.git'), { recursive: true });
        const { seen, notSeen, started } = await check();
        expect([git, started]).toEqual([git, [true]]);
        expect(seen.some((s) => s.startsWith('csp-missing'))).toBe(true);
        expect(seen.some((s) => s.startsWith('referrer-policy'))).toBe(false);
        expect(notSeen.some((s) => s.startsWith('referrer-policy'))).toBe(true);
      }
      noneLeft();
    } finally {
      rmSync(at.root, { recursive: true, force: true });
    }
  }, 80 * 60_000);
});

describe.skipIf(!REAL)('counting rows inside a case, on a real copy', () => {
  it('sees what grows with the tables and the index that is missing, and not what a view holds or a sign-in hides', async () => {
    const at = rowsApp();
    try {
      const { check } = await both(at);
      const { counted, started, signedIn } = await check(['itten']);
      const all = counted.map((c) => `${c.rule} ${c.became} ${c.on.join(', ') || c.reason}`);
      expect(started).toEqual([true]);
      expect(all).toEqual(expect.arrayContaining(['unbounded-query seen GET /events', 'unbounded-query not seen GET /latest', 'missing-index seen GET /owners/:id/goods', 'no-timeout seen GET /events', 'unbounded-query not tried it asks for a sign-in (401)']));
      // As two people who signed up in the copy: one can read the other's note, and not the other's letter.
      expect(signedIn).toContain('object-ownership seen on GET /notes/:id, not seen on GET /letters/:id');
      noneLeft();
    } finally {
      rmSync(at.root, { recursive: true, force: true });
    }
  }, 60 * 60_000);
});

describe.skipIf(!REAL || !APPS.length)('the proof inside a case, on apps with a database', () => {
  it.each(APPS.map((from, i) => ({ from, n: i + 1 })))('starts app $n, or says why not', async ({ from, n }) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-app-')));
    const project = join(root, 'app');
    cpSync(from, project, { recursive: true, verbatimSymlinks: true });
    try {
      const { check } = await both({ root, project });
      const { seen, notSeen, started } = await check(['itten'], `app-${n}`);
      console.log(`app ${n}: ${started.filter(Boolean).length} of ${started.length} copies started, ${seen.length} reports seen, ${notSeen.length} not seen`);
      expect(started.length).toBeGreaterThan(0);
      noneLeft();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 160 * 60_000);
});
