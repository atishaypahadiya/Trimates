import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { fakeInspector, report1 } from '../test/fake-inspectors.js';
import { answer, at, body, renderAt, shows, unmountAll, READY } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';
import { ANSWER_GUARD_MS } from './permission.js';

let dir: string;
let folder: string;
let head: string;
const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-run-ui-')));
  writeFileSync(join(dir, 'global.gitconfig'), '');
  process.env.GIT_CONFIG_GLOBAL = join(dir, 'global.gitconfig');
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  folder = join(dir, 'shop');
  mkdirSync(folder);
  writeFileSync(join(folder, 'README.md'), 'shop\n');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'c');
  head = git('rev-parse', '--short=7', 'HEAD');
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  rmSync(dir, { recursive: true, force: true });
});
afterEach(unmountAll);

const FINDINGS = report1([{ check: 'rls-disabled', severity: 'error', file: 'supabase/migrations/001.sql', line: 2, message: 'Row-level security is off on public.payouts.' }]);
const running = (): FakeBrainScript => ({ replies: [[{ tool: 'start_run', input: { inspectors: ['kerckhoffs'] } }], ['Kerckhoffs found one issue, not yet proved.']] });

let n = 0;
function app(columns: number, delayMs = 0, script: FakeBrainScript = running()) {
  const fake = fakeInspector(mkdtempSync(join(dir, `fake-${n++}-`)), { report: FINDINGS, exit: 1, delayMs });
  const s = services({ trustedFolders: [folder] }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fake.path, ...fake.vars }, script, home: dir });
  return { s, r: renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 44), fake };
}

describe('a report-only run on the screen', { timeout: 30_000 }, () => {
  for (const columns of [60, 80, 120])
    it(`asks first, in a line each for the folder, what it reads, runs, changes and costs, then shows the plan and each part's result, at ${columns} columns`, async () => {
      const { r, fake } = app(columns);
      await at(r, READY, 'check my app');
      await at(r, 'check my app', '\r');
      const asking = body(await shows(r, 'Start a report-only run'));
      expect(fake.calls()).toEqual([]);
      const rows = asking.split('\n').map((l) => l.replace(/^[\s│]+|[\s│]+$/g, ''));
      const folderAt = rows.findIndex((l) => /^Folder +~\/.*shop$/.test(l));
      expect(folderAt).toBeGreaterThan(-1);
      const labels = rows.slice(folderAt).map((l) => l.match(/^(Reads|Runs|Changes|Costs) /)?.[1]).filter(Boolean);
      expect(labels).toEqual(['Reads', 'Runs', 'Changes', 'Costs']);
      expect(asking).not.toContain('.git/worktrees');
      expect(asking).not.toContain("don't ask again");
      // The details, which say what it writes to .git, are a key away.
      await at(r, 'ctrl+o for the details', '\x0f');
      const details = body(await shows(r, '.git/worktrees')).replace(/[│\s]+/g, ' ');
      expect(details).toContain("recorded under .git/worktrees, with git's hooks and filters off, and removes it when the run ends");
      expect(details).toContain('Folder');
      // Nothing has started while it waits for the answer.
      expect(asking).not.toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Running/);
      await answer(r, 'Start a report-only run', ANSWER_GUARD_MS);
      const done = body(await shows(r, 'not yet proved'));
      const lines = done.split('\n').map((l) => l.trim());
      const at0 = lines.findIndex((l) => l.startsWith('● Report-only run on'));
      expect(at0).toBeGreaterThan(-1);
      expect(lines.slice(at0 + 1, at0 + 3)).toEqual([`Kerckhoffs  the code at ${head}`, 'route → plan → read → prove → result']);
      expect(done).toMatch(/● Kerckhoffs · 1 problem found by reading the code, none/);
      expect(done).toMatch(/Why none was tried +proving runs the app in a Lima VM/);
      expect(done).not.toContain('Ran a report-only run');
      expect(fake.calls()).toHaveLength(1);
      expect(existsSync(join(folder, '.git', 'worktrees')) ? readdirSync(join(folder, '.git', 'worktrees')) : []).toEqual([]);
    });
});

describe('a report-only run as it goes', { timeout: 30_000 }, () => {
  for (const columns of [60, 80, 120])
    it(`shows the plan while the inspector reads, then the plan and its result once, at ${columns} columns`, async () => {
      const { r, fake } = app(columns, 1500);
      await at(r, READY, 'check my app');
      await at(r, 'check my app', '\r');
      await shows(r, 'Start a report-only run');
      await answer(r, 'Start a report-only run', ANSWER_GUARD_MS);
      const reading = body(await shows(r, (f) => f.includes('Report-only run on') && fake.calls().length === 1));
      const lines = reading.split('\n').map((l) => l.trim());
      const top = lines.findIndex((l) => /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Report-only run on/.test(l));
      expect(top).toBeGreaterThan(-1);
      expect(lines.slice(top + 1, top + 3)).toEqual([`Kerckhoffs  the code at ${head}`, 'route → plan → read → prove → result']);
      expect(reading).not.toMatch(/● Kerckhoffs ·/);
      const done = body(await shows(r, 'not yet proved'));
      expect(done.match(/Report-only run on/g)).toHaveLength(1);
      expect(done).toMatch(/● Report-only run on/);
      expect(done.match(/● Kerckhoffs · 1 problem found by reading the code/g)).toHaveLength(1);
    });
});

describe('/run', { timeout: 30_000 }, () => {
  it('checks the app after one question, shows the report, and leaves it for the next message', async () => {
    const note = (problems: object[]) => [{ tool: 'note', input: { problems, done: true } }];
    const told = { title: 'Anyone can read payouts', wrong: 'The table is open.', follows: 'Strangers see payouts.', fix: 'Turn row-level security on.', sure: true, where: [{ file: 'supabase/migrations/001.sql', from: 1 }] };
    const { r, s, fake } = app(100, 0, { replies: [note([told]), note([]), note([]), ['One table is open.']] });
    await at(r, READY, '/run');
    await at(r, '> /run', '\r');
    const asking = body(await shows(r, 'Check /'));
    expect(asking).toMatch(/Runs +Kerckhoffs, Erlang, Itten, read-only/);
    expect(fake.calls()).toEqual([]);
    expect(s.brains.flatMap((b) => b.sent)).toEqual([]);
    await answer(r, 'Check /', ANSWER_GUARD_MS);
    const done = body(await shows(r, 'Nothing was run, so nothing is proved.'));
    expect(done).toMatch(/Likely: Anyone can read payouts/);
    expect(done).toMatch(/What the checks report beside that, read in the code and not seen running: 1/);
    expect(done).not.toContain('rls-disabled');
    const before = s.brains.flatMap((b) => b.sent).length;
    await at(r, 'Nothing was run', 'what is it');
    await at(r, 'what is it', '\r');
    await shows(r, 'One table is open.');
    const { messages } = s.brains.flatMap((b) => b.sent)[before]!;
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user']);
    expect(JSON.stringify(messages[2])).toContain('Anyone can read payouts');
  });

  it('is named by Trimates when the model declines the run the person asked for in words', async () => {
    const { r, fake } = app(100, 0, { replies: [['I can’t run automated vulnerability discovery.']] });
    await at(r, READY, 'check this app');
    await at(r, 'check this app', '\r');
    expect(body(await shows(r, 'Type /run to check this folder'))).toContain('/run fix to also fix what it proves');
    expect(fake.calls()).toEqual([]);
  });

  it('runs nothing when the answer is no, and says how it is used when it is not', async () => {
    const { r, s, fake } = app(100);
    await at(r, READY, '/run everything');
    await at(r, '/run everything', '\r');
    await shows(r, '/run checks this folder and changes nothing;');
    await at(r, '/run checks this folder', '/run');
    await at(r, '> /run', '\r');
    await shows(r, 'Check /');
    await new Promise((done) => setTimeout(done, ANSWER_GUARD_MS));
    r.stdin.write('\x1b');
    await shows(r, (f) => !f.includes('Check /'));
    expect(fake.calls()).toEqual([]);
    expect(s.brains.flatMap((b) => b.sent)).toEqual([]);
  });
});
