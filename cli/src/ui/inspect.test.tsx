import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BUNDLED_INSPECTORS } from '../inspectors/locate.js';
import { gone } from '../test/fake-agents.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { erlangReport, type FakeInspectorPlan, fakeErlang, fakeInspector, fakeItten, ittenReport, report1 } from '../test/fake-inspectors.js';
import { answer, at, body, keepAlive, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll, READY } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';
import { findingLines } from './blocks.js';
import { ANSWER_GUARD_MS } from './permission.js';

let dir: string;
let folder: string;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-inspect-ui-')));
  folder = join(dir, 'shop');
  mkdirSync(join(folder, '.git'), { recursive: true });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(unmountAll);

const FINDINGS = report1([
  { check: 'brief-missing', severity: 'warning', file: 'supabase/migrations/001_payouts.sql', line: 2, message: 'public.payouts has no entry in the brief, so who may read it is not stated.' },
  { check: 'rls-disabled', severity: 'error', file: 'supabase/migrations/001_payouts.sql', line: 2, message: 'Row-level security is off on public.payouts: anyone with the anon key can read every row.' },
  { check: 'secret-in-repo', severity: 'error', file: '.env', line: 2, message: 'A Stripe secret key is committed in STRIPE_SECRET_KEY.', kerckhoffs: { basis: 'value', variable: 'STRIPE_SECRET_KEY', secret: { issuer: 'stripe', kind: 'secret key', test: false, prefix: 'sk_live_', length: 107 } } },
  { check: 'csrf', severity: 'warning', endpoint: 'POST /api/orders', message: 'A cross-site form can post here with the session cookie.' },
  { check: 'firebase-rules-permissive', severity: 'info', file: 'storage.rules', line: 4, message: 'Reads are open, writes are not.' },
]);
const scanning = (): FakeBrainScript => ({ replies: [[{ tool: 'run_inspector', input: { inspector: 'kerckhoffs' } }], ['Kerckhoffs found two high-severity issues.']] });

let n = 0;
function app(plan: FakeInspectorPlan, columns = 80) {
  const fake = fakeInspector(mkdtempSync(join(dir, `fake-${n++}-`)), { report: FINDINGS, exit: 1, ...plan });
  const s = services({ trustedFolders: [folder] }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fake.path, ...fake.vars }, script: scanning(), home: dir });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 44);
  return { r, fake };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, READY, text);
  await at(r, text, '\r');
}
const steady = (text: string) =>
  text
    .replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋')
    .replace(/Worked for \d+s\b/g, 'Worked for 1s')
    .replace(/· \d+s\b/g, '· 4s')
    .replace(/Worked for \d+s\b/g, 'Worked for 1s')
    .replace(/\d+\.\ds\b/g, '2.1s');
const CTRL_B = '\x02';
const CTRL_O = '\x0f';
const LEFT = '\x1b[D';

describe('a Kerckhoffs scan on the screen', () => {
  for (const columns of [60, 80, 105, 120])
    it(`shows a row while it scans and ← 1 scan in the footer, without asking, at ${columns} columns`, async () => {
      // It scans until the test ends, so a slow machine cannot see it finish before the row is checked.
      const { r } = app({ hang: true }, columns);
      await say(r, 'is my app secure?');
      const frame = await shows(r, (f) => f.includes('scanning') && f.includes('← 1 scan'));
      expect(frame).not.toContain('(read-only) in');
      const below = screen(frame).below.map((l) => l.trimEnd());
      expect(below.find((l) => l.includes('scanning'))!.trim()).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Kerckhoffs · scanning · \d+s$/);
      expect(below.at(-1)).toMatch(/← 1 scan/);
      expect(steady(below.join('\n'))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 105, 120])
    it(`says what it found in one line, and Ctrl+O opens the findings by severity, at ${columns} columns`, async () => {
      const { r } = app({}, columns);
      await say(r, 'is my app secure?');
      const transcript = screen(await at(r, 'two high-severity issues', CTRL_O)).transcript.join('\n');
      expect(transcript).toMatch(/● Ran Kerckhoffs\n {4}2 high, 2 medium, 1 info · \d+\.\ds/);
      expect(transcript).not.toContain('rls-disabled');
      expect(steady(transcript)).toMatchSnapshot();
      const open = await shows(r, 'rls-disabled');
      expect(steady(screen(open).transcript.join('\n'))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  it('says no findings when there are none, and the row says so too', async () => {
    const { r } = app({ report: report1([]), exit: 0 });
    await say(r, 'is my app secure?');
    const frame = await shows(r, 'two high-severity issues');
    expect(screen(frame).transcript.join('\n')).toMatch(/● Ran Kerckhoffs\n {4}no findings · \d+\.\ds/);
    expect(frame).toMatch(/● Kerckhoffs · no findings · \d+s/);
  }, SCREEN_TEST_MS);

  it('opens the output with Ctrl+B or ←, holding back what it printed while it runs, and x stops the scan', async () => {
    const { r, fake } = app({ lines: ['reading supabase/migrations…'], hang: true, ignoreTerm: true });
    await say(r, 'is my app secure?');
    await at(r, 'scanning', CTRL_B);
    await at(r, /❯ [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Kerckhoffs · scanning/, '\x1b', LEFT);
    await at(r, 'enter to see output · x to stop', '\r');
    // It reads credentials, so what it prints is held until it ends, when what to hide in it is known.
    const open = await at(r, (f) => f.includes('in ~/shop') && f.includes('x to stop'), 'x');
    expect(open).not.toContain('reading supabase/migrations…');
    await shows(r, 'reading supabase/migrations…');
    await shows(r, /Kerckhoffs · stopped · \d+s/);
    expect(await gone(fake.calls()[0]!.pid)).toBe(true);
    const done = await shows(r, 'two high-severity issues');
    expect(screen(done).transcript.join('\n')).toMatch(/✗ Ran Kerckhoffs\n {4}stopped after \d+\.\ds/);
  }, SCREEN_TEST_MS);
});

const PAGE = ittenReport([
  { check: 'spacing-scale', severity: 'warning', sel: 'body > main > h1', message: '21.44 px is fractional, usually compounded from em or percentage maths; used 2 times as margin-top, margin-bottom.' },
  { check: 'overflow', severity: 'error', sel: 'body > div.hero', message: 'Sticks out 193 px past the right edge; the page scrolls sideways (WCAG 1.4.10, LAY-03).' },
  { check: 'measure', severity: 'info', sel: 'main > p', message: 'Lines run to 92 characters at 1440 px.' },
]);
const checking = (): FakeBrainScript => ({ replies: [[{ tool: 'run_inspector', input: { inspector: 'itten', url: 'http://localhost:5173/' } }], ['Itten found one layout error.']] });
function ittenApp(plan: FakeInspectorPlan, columns = 80) {
  const made = fakeItten(mkdtempSync(join(dir, `fake-${n++}-`)), { report: PAGE, exit: 1, ...plan });
  // One that checks until the test ends is stopped then.
  const fake = plan.hang ? keepAlive(made) : made;
  const s = services({ trustedFolders: [folder] }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fake.path, ...fake.vars }, script: checking(), home: dir });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 44);
  return { r, fake };
}
const yes = (r: ReturnType<typeof renderAt>, key = '\r') => answer(r, 'Run the design check (Itten), read-only,', ANSWER_GUARD_MS, key);

describe('an Itten check on the screen', () => {
  for (const columns of [60, 80, 105, 120])
    it(`asks first, naming the page and the one port the browser may reach, at ${columns} columns`, async () => {
      const { r, fake } = ittenApp({}, columns);
      await say(r, 'how does my landing page look?');
      const frame = await shows(r, 'Run the design check (Itten), read-only,');
      expect(fake.calls()).toEqual([]);
      expect(body(frame)).toContain("don't ask again for the design check");
      // Every line of why it is safe, wrapped or not, starts under the command, inside the border.
      const box = body(frame).split('\n');
      const from = box.findIndex((l) => l.includes('Trimates opens the page'));
      const explanation = box.slice(from, box.findIndex((l, i) => i > from && /^ {2}│ +│$/.test(l.trimEnd())));
      expect(explanation.length).toBeGreaterThan(columns < 120 ? 1 : 0);
      for (const line of explanation) expect(line).toMatch(/^ {2}│ {3}\S/);
      // The answer that remembers the page wraps under its own text, past the marker and its number.
      const two = box.findIndex((l) => /2\. Yes, and don't ask again for the design check/.test(l));
      const always = box.slice(two, box.findIndex((l) => /3\. No/.test(l)));
      expect(always.length).toBeGreaterThan(columns <= 80 ? 1 : 0);
      for (const line of always.slice(1)) expect(line).toMatch(/^ {2}│ {6}\S/);
      expect(always.map((l) => l.slice(9, l.lastIndexOf('│')).trim()).join(' ')).toBe("Yes, and don't ask again for the design check (Itten) on http://localhost:5173 in this session");
      expect(steady(body(frame))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 105, 120])
    it(`shows a row while it checks and ← 1 scan in the footer, at ${columns} columns`, async () => {
      const { r } = ittenApp({ hang: true }, columns);
      await say(r, 'how does my landing page look?');
      await yes(r);
      const frame = await shows(r, (f) => f.includes('scanning') && f.includes('← 1 scan'));
      const below = screen(frame).below.map((l) => l.trimEnd());
      expect(below.find((l) => l.includes('scanning'))!.trim()).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Itten · scanning · \d+s$/);
      expect(below.at(-1)).toMatch(/← 1 scan/);
      expect(steady(below.join('\n'))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 105, 120])
    it(`says what it found in one line, and Ctrl+O opens the findings by severity on their elements, at ${columns} columns`, async () => {
      const { r } = ittenApp({}, columns);
      await say(r, 'how does my landing page look?');
      await yes(r);
      // Its findings exist only once it has ended, so this waits for the screen that says so, however long a
      // busy runner takes, and fails with what it showed if that never comes.
      const transcript = screen(await at(r, (f) => f.includes('one layout error') && /● Ran Itten\n/.test(f), CTRL_O)).transcript.join('\n');
      expect(transcript).toMatch(/● Ran Itten\n {4}1 high, 1 medium, 1 info · \d+\.\ds/);
      expect(transcript).not.toContain('body > div.hero');
      expect(steady(transcript)).toMatchSnapshot();
      const open = await shows(r, 'body > div.hero');
      expect(steady(screen(open).transcript.join('\n'))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  it("remembers don't ask again for that page's address, and /permissions lists it", async () => {
    const { r } = ittenApp({ report: ittenReport([]), exit: 0 });
    await say(r, 'how does my landing page look?');
    await yes(r, '2');
    await at(r, 'one layout error', '/permissions');
    await at(r, '/permissions', '\r');
    const shown = await shows(r, 'Pages to inspect');
    expect(shown).toMatch(/Pages to inspect +Itten on http:\/\/localhost:5173/);
  }, SCREEN_TEST_MS);

  it('opens the output with ←, naming the page it is on, and x stops it', async () => {
    const { r, fake } = ittenApp({ lines: ['Loading http://localhost:5173/'], hang: true, ignoreTerm: true });
    await say(r, 'how does my landing page look?');
    await yes(r);
    await at(r, 'scanning', LEFT);
    await at(r, 'enter to see output · x to stop', '\r');
    const open = await at(r, 'Loading http://localhost:5173/', 'x');
    expect(open).toContain('on http://localhost:5173/');
    await shows(r, /Itten · stopped · \d+s/);
    expect(await gone(fake.calls()[0]!.pid)).toBe(true);
    const done = await shows(r, 'one layout error');
    expect(screen(done).transcript.join('\n')).toMatch(/✗ Ran Itten\n {4}stopped after \d+\.\ds/);
  }, SCREEN_TEST_MS);
});

describe('the row of a scan under way', () => {
  const transcript = (frame: string) => screen(frame).transcript.join('\n');
  for (const columns of [60, 80, 120]) {
    it(`says Running Itten while it checks, and Ran Itten once it has, at ${columns} columns`, async () => {
      const running = ittenApp({ hang: true }, columns);
      await say(running.r, 'how does my landing page look?');
      await yes(running.r);
      expect(transcript(await shows(running.r, /^ {2}[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Running Itten *$/m))).not.toContain('Ran Itten');
      const done = ittenApp({}, columns);
      await say(done.r, 'how does my landing page look?');
      await yes(done.r);
      const finished = transcript(await shows(done.r, (f) => f.includes('one layout error') && /● Ran Itten\n/.test(f)));
      expect(finished).not.toContain('Running Itten');
    }, SCREEN_TEST_MS);

    it(`says Running Kerckhoffs while it scans, and Ran Kerckhoffs once it has, at ${columns} columns`, async () => {
      const running = app({ hang: true }, columns);
      await say(running.r, 'is my app secure?');
      expect(transcript(await shows(running.r, /^ {2}[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Running Kerckhoffs *$/m))).not.toContain('Ran Kerckhoffs');
      const done = app({}, columns);
      await say(done.r, 'is my app secure?');
      const finished = transcript(await shows(done.r, (f) => f.includes('two high-severity issues') && /● Ran Kerckhoffs\n/.test(f)));
      expect(finished).not.toContain('Running Kerckhoffs');
    }, SCREEN_TEST_MS);
  }
});

describe('the findings, opened', () => {
  const findings = [
    { rule: 'rls-disabled', severity: 'high' as const, file: 'db/001.sql', line: 2, message: 'Row-level security is off on public.payouts.' },
    { rule: 'a-rule-name-far-longer-than-the-rest', severity: 'high' as const, file: 'POST /orders', message: 'Short.' },
    { rule: 'csp', severity: 'medium' as const, file: 'next.config.js', message: 'No Content-Security-Policy.' },
  ];
  const text = (width: number) => findingLines(findings, width).map((l) => l.map((s) => s.text).join('').trimEnd());

  it('line the messages up in a column beside the rules, the place under each, a long rule on its own line', () => {
    expect(text(76)).toEqual([
      '    High · 2',
      '    rls-disabled  Row-level security is off on public.payouts.',
      '                  db/001.sql:2',
      '    a-rule-name-far-longer-than-the-rest',
      '                  Short.',
      '                  POST /orders',
      '    Medium · 1',
      '    csp           No Content-Security-Policy.',
      '                  next.config.js',
    ]);
  });

  it('line up a rule with a control character in it by the escape that is drawn', () => {
    const lines = findingLines([{ rule: 'a\u0007b', severity: 'low', file: 'f', message: 'M' }, { rule: 'longer-rule', severity: 'low', file: 'g', message: 'N' }], 76).map((l) => l.map((s) => s.text).join('').trimEnd());
    expect(lines).toEqual(['    Low · 2', '    a\\x07b       M', '                 f', '    longer-rule  N', '                 g']);
  });

  it('put the message under the rule when there is no room beside it', () => {
    expect(text(30)).toEqual([
      '    High · 2',
      '    rls-disabled',
      '      Row-level security is',
      '      off on public.payouts.',
      '      db/001.sql:2',
      '    a-rule-name-far-longer-tha',
      '    n-the-rest',
      '      Short.',
      '      POST /orders',
      '    Medium · 1',
      '    csp',
      '      No',
      '      Content-Security-Policy.',
      '      next.config.js',
    ]);
  });
});

describe('an Erlang scan of a service whose .env.example holds secrets', () => {
  // Made up here, so no secret-shaped text sits in the source.
  function leaky(name: string, plan: FakeInspectorPlan) {
    const service = join(dir, name);
    mkdirSync(join(service, '.git'), { recursive: true });
    const ref = Array.from(randomBytes(20), (b) => String.fromCharCode(97 + (b % 26))).join('');
    const password = `Pw-${randomBytes(9).toString('base64url')}`;
    const url = `postgresql://postgres.${ref}:${password}@db.${ref}.supabase.co:5432/postgres`;
    const session = randomBytes(16).toString('hex');
    writeFileSync(join(service, '.env.example'), `DATABASE_URL=${url}\nSESSION_SECRET=${session}\n`);
    // An Erlang that read the file and says every value back.
    const report = erlangReport([{ check: 'pool-sizing', severity: 'warning', file: 'lib/db.ts', line: 3, message: `pool connects straight to the database: DATABASE_URL is Supabase's direct connection (db.${ref}.supabase.co, port 5432), in .env.example. Password ${password}, secret ${session}.` }]);
    const fake = fakeErlang(mkdtempSync(join(dir, `fake-${n++}-`)), { report, exit: 1, lines: [`warning pool-sizing  lib/db.ts:3  DATABASE_URL is ${url}`, `SESSION_SECRET is ${session}`], ...plan });
    const script: FakeBrainScript = { replies: [[{ tool: 'run_inspector', input: { inspector: 'erlang' } }], ['Erlang found one pool that connects directly.']] };
    const s = services({ trustedFolders: [service] }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fake.path, ...fake.vars }, script, home: dir });
    const r = renderAt(<App version="0.0.1" folder={service} services={s} />, 100, 44);
    return { r, s, fake, values: [url, password, `db.${ref}.supabase.co`, `postgres.${ref}`, session] };
  }

  it('names the key and the file, and no value reaches the screen, the findings, the model or the saved session', async () => {
    const { r, s, values } = leaky('service', {});
    await say(r, 'will my service hold up?');
    const short = await at(r, 'connects directly', CTRL_O);
    expect(steady(screen(short).transcript.join('\n'))).toMatchSnapshot();
    const open = await shows(r, 'pool-sizing');
    const findings = steady(screen(open).transcript.join('\n'));
    expect(findings).toContain('DATABASE_URL is');
    expect(findings).toContain("Supabase's direct connection ([hidden], port 5432), in");
    expect(findings).toContain('.env.example. Password [hidden], secret [hidden].');
    expect(findings).toMatchSnapshot();
    const seen = [r.allFrames(), JSON.stringify(s.brains.map((b) => b.sent)), JSON.stringify([...s.sessions.saved.values()])].join('\n');
    expect(seen).toContain('DATABASE_URL');
    for (const value of values) expect(seen).not.toContain(value);
  }, SCREEN_TEST_MS);

  it('holds back the output of a scan that is still running, and shows it with every value hidden once it ends', async () => {
    const { r, fake, values } = leaky('running-service', { hang: true });
    await say(r, 'will my service hold up?');
    await at(r, (f) => f.includes('scanning') && fake.calls().length > 0, LEFT);
    await at(r, 'enter to see output · x to stop', '\r');
    const running = await at(r, (f) => f.includes('Erlang') && f.includes('x to stop'), 'x');
    expect(running).not.toContain('SESSION_SECRET');
    const output = await shows(r, 'SESSION_SECRET is');
    expect(output).toContain('DATABASE_URL is [hidden]');
    expect(output).toContain('SESSION_SECRET is [hidden]');
    await shows(r, /Erlang · stopped · \d+s/);
    for (const value of values) expect(r.allFrames()).not.toContain(value);
  }, SCREEN_TEST_MS);
});

describe('a Kerckhoffs scan of a repository with a .env committed', () => {
  // A real repository with the .env in a commit, its values made up here so none sits in the source, and a
  // Kerckhoffs that says every one of them back.
  function committed(name: string) {
    const repo = join(dir, name);
    mkdirSync(repo, { recursive: true });
    const letters = (n: number) => Array.from(randomBytes(n), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
    const stripe = `sk_live_${letters(99)}`;
    const password = `Pw-${letters(14)}`;
    const url = `postgres://app:${password}@db.${letters(10).toLowerCase()}.example.co:5432/app`;
    writeFileSync(join(repo, '.env'), `STRIPE_SECRET_KEY=${stripe}\nDATABASE_URL=${url}\n`);
    const git = (...args: string[]) => expect(spawnSync('git', args, { cwd: repo, env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).status).toBe(0);
    git('init', '-q');
    git('add', '.env');
    git('commit', '-qm', 'init');
    const report = report1([
      { check: 'secret-in-repo', severity: 'error', file: '.env', line: 1, column: 19, message: `.env:1 holds ${stripe} in STRIPE_SECRET_KEY, and the file is committed.`, kerckhoffs: { basis: 'value', stands: 'committed', variable: 'STRIPE_SECRET_KEY', secret: { issuer: 'stripe', kind: 'secret key', test: false, prefix: 'sk_live_', length: stripe.length } } },
      { check: 'secret-in-repo', severity: 'warning', file: '.env', line: 2, message: `.env:2 sets DATABASE_URL to ${url}, and the file is committed.`, kerckhoffs: { basis: 'name', stands: 'committed', variable: 'DATABASE_URL' } },
    ]);
    const fake = fakeInspector(mkdtempSync(join(dir, `fake-${n++}-`)), { report, exit: 1, lines: [`error   secret-in-repo  .env:1  .env:1 holds ${stripe}`, `warning secret-in-repo  .env:2  DATABASE_URL is ${url}`, `connected to ${url} as ${password}`] });
    const script: FakeBrainScript = { replies: [[{ tool: 'run_inspector', input: { inspector: 'kerckhoffs' } }], ['Kerckhoffs found a live Stripe key committed in .env.']] };
    const s = services({ trustedFolders: [repo] }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fake.path, ...fake.vars }, script, home: dir });
    const r = renderAt(<App version="0.0.1" folder={repo} services={s} />, 100, 44);
    return { r, s, values: [stripe, url, password, stripe.slice(0, 16)] };
  }

  it('names the key, the file and a masked fingerprint, and no value reaches the screen, the findings, the model or the saved session', async () => {
    const { r, s, values } = committed('repo');
    await say(r, 'is anything secret committed?');
    const short = await at(r, 'live Stripe key committed', CTRL_O);
    expect(steady(screen(short).transcript.join('\n'))).toMatchSnapshot();
    const open = await shows(r, 'secret-in-repo');
    const findings = steady(screen(open).transcript.join('\n'));
    expect(findings).toMatchSnapshot();
    const sent = JSON.stringify(s.brains.map((b) => b.sent));
    // What the model was sent: where, what kind and the fingerprint, from Trimates' words alone.
    expect(sent).toContain('secret-in-repo .env:1: Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed.');
    expect(sent).toContain('secret-in-repo .env:2: Sets DATABASE_URL, whose name says it is secret, to a value. The file is committed.');
    const seen = [r.allFrames(), sent, JSON.stringify([...s.sessions.saved.values()])].join('\n');
    for (const value of values) expect(seen).not.toContain(value);
  }, SCREEN_TEST_MS);
});

// The real Kerckhoffs through the whole app, only when asked for: TRIMATES_REAL_INSPECTORS=1, the copy bundled
// into inspectors/ (npm run bundle), or the one TRIMATES_KERCKHOFFS names.
describe.skipIf(process.env.TRIMATES_REAL_INSPECTORS !== '1')('the real Kerckhoffs on a repository with a .env committed', () => {
  it('names each key, the file and a masked fingerprint, and no value reaches the screen, the findings, the model or the saved session', async () => {
    const real = process.env.TRIMATES_KERCKHOFFS ?? join(BUNDLED_INSPECTORS, 'kerckhoffs', 'bin', 'kerckhoffs.js');
    expect(existsSync(real), 'Kerckhoffs is not bundled; run npm run bundle, or set TRIMATES_KERCKHOFFS').toBe(true);
    const repo = join(dir, 'real-repo');
    mkdirSync(repo, { recursive: true });
    const run = (n: number, alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') => Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');
    const stripe = `sk_live_${run(99)}`;
    const aws = `AKIA${run(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`;
    const session = randomBytes(16).toString('hex');
    const password = `Pw-${run(14)}`;
    const url = `postgres://app:${password}@db.${run(10, 'abcdefghij')}.example.co:5432/app`;
    writeFileSync(join(repo, '.env'), `STRIPE_SECRET_KEY=${stripe}\nAWS_ACCESS_KEY_ID=${aws}\nSESSION_SECRET=${session}\nDATABASE_URL=${url}\n`);
    const git = (...args: string[]) => expect(spawnSync('git', args, { cwd: repo, env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).status).toBe(0);
    git('init', '-q');
    git('add', '.env');
    git('commit', '-qm', 'init');
    const script: FakeBrainScript = { replies: [[{ tool: 'run_inspector', input: { inspector: 'kerckhoffs' } }], ['Kerckhoffs found keys committed in .env.']] };
    const s = services({ trustedFolders: [repo] }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TRIMATES_KERCKHOFFS: real }, script, home: dir });
    const r = renderAt(<App version="0.0.1" folder={repo} services={s} />, 100, 44);
    await say(r, 'is anything secret committed?');
    await at(r, 'keys committed in .env', CTRL_O);
    await shows(r, 'secret-in-repo');
    const sent = JSON.stringify(s.brains.map((b) => b.sent));
    expect(sent).toContain('secret-in-repo .env:1: Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed.');
    expect(sent).toContain('secret-in-repo .env:2: Holds an access key ID (aws) in AWS_ACCESS_KEY_ID: AKIA… (20 characters). The file is committed.');
    expect(sent).toContain('Sets SESSION_SECRET, whose name says it is secret, to a value.');
    const seen = [r.allFrames(), sent, JSON.stringify([...s.sessions.saved.values()])].join('\n');
    for (const value of [stripe, aws, session, url, password, stripe.slice(0, 16)]) expect(seen).not.toContain(value);
  });
});
