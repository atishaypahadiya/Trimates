import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { gone } from '../test/fake-agents.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { type FakeInspectorPlan, fakeInspector, report1 } from '../test/fake-inspectors.js';
import { body, renderAt, screen, settled, tick, unmountAll, until } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';
import { findingLines } from './blocks.js';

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
  { check: 'secret-in-repo', severity: 'error', file: '.env', line: 2, message: 'A Stripe secret key is committed in STRIPE_SECRET_KEY.' },
  { check: 'csrf', severity: 'warning', endpoint: 'POST /api/orders', message: 'A cross-site form can post here with the session cookie.' },
  { check: 'firebase-rules-permissive', severity: 'info', file: 'storage.rules', line: 4, message: 'Reads are open, writes are not.' },
]);
const scanning = (): FakeBrainScript => ({ replies: [[{ tool: 'run_inspector', input: { inspector: 'kerckhoffs' } }], ['Kerckhoffs found two high-severity issues.']] });

let n = 0;
function app(plan: FakeInspectorPlan, columns = 80) {
  const fake = fakeInspector(mkdtempSync(join(dir, `fake-${n++}-`)), { report: FINDINGS, exit: 1, ...plan });
  const s = services({ trustedFolders: [folder] }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fake.path }, script: scanning(), home: dir });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 44);
  return { r, fake };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await until(r, (f) => f.includes('no agent'));
  await tick();
  r.stdin.write(text);
  await tick();
  r.stdin.write('\r');
}
const steady = (text: string) =>
  text
    .replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋')
    .replace(/· \d+s\b/g, '· 4s')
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
      // The spinner turns every 100ms, so quiet here means between two of its frames.
      const frame = await settled(r, (f) => f.includes('scanning') && f.includes('← 1 scan'), { quietMs: 60, ms: 8000 });
      expect(frame).not.toContain('(read-only) in');
      const below = screen(frame).below.map((l) => l.trimEnd());
      expect(below.find((l) => l.includes('scanning'))!.trim()).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Kerckhoffs · scanning · \d+s$/);
      expect(below.at(-1)).toMatch(/← 1 scan/);
      expect(steady(below.join('\n'))).toMatchSnapshot();
    }, 15_000);

  for (const columns of [60, 80, 105, 120])
    it(`says what it found in one line, and Ctrl+O opens the findings by severity, at ${columns} columns`, async () => {
      const { r } = app({}, columns);
      await say(r, 'is my app secure?');
      const short = await settled(r, (f) => f.includes('two high-severity issues'));
      const transcript = screen(short).transcript.join('\n');
      expect(transcript).toMatch(/● Ran Kerckhoffs\n {4}2 high, 2 medium, 1 info · \d+\.\ds/);
      expect(transcript).not.toContain('rls-disabled');
      expect(steady(transcript)).toMatchSnapshot();
      r.stdin.write(CTRL_O);
      const open = await settled(r, (f) => f.includes('rls-disabled'));
      expect(steady(screen(open).transcript.join('\n'))).toMatchSnapshot();
    });

  it('says no findings when there are none, and the row says so too', async () => {
    const { r } = app({ report: report1([]), exit: 0 });
    await say(r, 'is my app secure?');
    const frame = await settled(r, (f) => f.includes('two high-severity issues'));
    expect(screen(frame).transcript.join('\n')).toMatch(/● Ran Kerckhoffs\n {4}no findings · \d+\.\ds/);
    expect(frame).toMatch(/● Kerckhoffs · no findings · \d+s/);
  });

  it('opens the output with Ctrl+B or ←, and x stops the scan', async () => {
    const { r, fake } = app({ lines: ['reading supabase/migrations…'], hang: true, ignoreTerm: true });
    await say(r, 'is my app secure?');
    await until(r, (f) => f.includes('scanning'), 4000);
    await tick();
    r.stdin.write(CTRL_B);
    await until(r, (f) => /❯ [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Kerckhoffs · scanning/.test(f));
    r.stdin.write('\x1b');
    await tick();
    r.stdin.write(LEFT);
    await until(r, (f) => f.includes('enter to see output · x to stop'));
    r.stdin.write('\r');
    const open = await until(r, (f) => f.includes('reading supabase/migrations…'));
    expect(open).toContain('in ~/shop');
    r.stdin.write('x');
    await until(r, (f) => /Kerckhoffs · stopped · \d+s/.test(f), 6000);
    expect(await gone(fake.calls()[0]!.pid)).toBe(true);
    const done = await until(r, (f) => f.includes('two high-severity issues'));
    expect(screen(done).transcript.join('\n')).toMatch(/✗ Ran Kerckhoffs\n {4}stopped after \d+\.\ds/);
  });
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
