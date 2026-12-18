import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { body, renderAt, settled, tick, unmountAll, until } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';

// A real folder, since the tools really run; the home folder is its parent, so it shows as ~/shop.
let home: string;
let folder: string;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-ui-tools-')));
  folder = join(home, 'shop');
  mkdirSync(join(folder, 'src'), { recursive: true });
  mkdirSync(join(home, '.ssh'));
  writeFileSync(join(home, '.ssh', 'id_rsa'), 'PRIVATE');
  writeFileSync(join(folder, 'PLAN.md'), Array.from({ length: 94 }, (_, i) => `step ${i + 1}`).join('\n') + '\n');
  writeFileSync(join(folder, 'src', 'app.ts'), 'export {};\n');
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

function app(script: FakeBrainScript, columns = 80, rows = 40) {
  const s = services({ trustedFolders: [folder] }, { script, home });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, rows);
  return { s, r };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await tick();
  r.stdin.write(text);
  await tick();
  r.stdin.write('\r');
}

const readAround = (): FakeBrainScript => ({
  replies: [
    ['I will look around.', { tool: 'list_dir', input: {} }, { tool: 'read_file', input: { path: 'PLAN.md' } }, { tool: 'read_file', input: { path: '~/.ssh/id_rsa' } }],
    ['The plan has 94 steps.'],
  ],
});

describe('tool calls on screen', () => {
  for (const columns of [80, 120])
    it(`stack as two-line entries, then one blank line and the reply, at ${columns} columns`, async () => {
      const { r } = app(readAround(), columns);
      await say(r, 'what is the plan?');
      const frame = await settled(r, (f) => f.includes('Worked for'));
      // How long it took depends on the machine.
      expect(body(frame).replace(/Worked for [\dhms ]+·/, 'Worked for Ns ·')).toMatchSnapshot();
    });

  it('shows what each tool did, a refusal in red words, and nothing of the credential', async () => {
    const { r } = app(readAround());
    await say(r, 'what is the plan?');
    await until(r, (f) => f.includes('The plan has 94 steps.'));
    const shown = body(r.lastFrame());
    expect(shown).toContain('● Listed ~/shop\n    2 entries');
    expect(shown).toContain('● Read ~/shop/PLAN.md\n    94 lines');
    expect(shown).toContain('✗ Blocked ~/.ssh/id_rsa\n    Sensitive credential path');
    expect(shown).not.toContain('PRIVATE');
  });

  it('opens the output of the tools that ran together with Ctrl+O, and closes it again', async () => {
    const { r } = app(readAround(), 80, 200);
    await say(r, 'what is the plan?');
    await until(r, (f) => f.includes('The plan has 94 steps.'));
    r.stdin.write('\x0f');
    await until(r, (f) => f.includes('step 94'));
    await expect.poll(() => body(r.lastFrame())).toContain('      1  step 1');
    await expect.poll(() => body(r.lastFrame())).toContain('PLAN.md  ');
    r.stdin.write('\x0f');
    await until(r, (f) => !f.includes('step 94'));
  });

  it('shows a running tool with the spinner, then its result', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'sleep 0.6' } }], ['Slept.']] });
    await say(r, 'sleep');
    await until(r, (f) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Ran sleep 0\.6 · ~\/shop/.test(f));
    await expect.poll(() => r.lastFrame()).toMatch(/^ {2}. Working… \(0s · ↓ \d+ tokens · running 1 tool\)$/m);
    await expect.poll(() => r.lastFrame()).toMatch(/^ {4}└ Tip: Press Ctrl\+O to expand tool output$/m);
    await until(r, (f) => f.includes('● Ran sleep 0.6 · ~/shop'));
    await expect.poll(() => body(r.lastFrame())).toContain('    exit 0 · no output');
  });

  it('tells the model what is in the folder, without showing it, and looks again after a move', async () => {
    // Turn two asks twice: for the move, then for what follows it.
    const { s, r } = app({ replies: [['Noted.'], [{ tool: 'set_workdir', input: { path: 'src' } }], ['Moved.'], ['There.']] });
    await say(r, 'hi');
    await until(r, (f) => f.includes('Noted.'));
    const sent = () => s.brains.flatMap((b) => b.sent);
    expect(sent()[0]!.system).toContain('The working directory is ~/shop. What was in it when you arrived');
    expect(sent()[0]!.system).toMatch(/Top level \(2\):\n {2}src\/, PLAN\.md/);
    expect(r.lastFrame()).not.toContain('Top level');
    await say(r, 'go to src');
    await until(r, (f) => f.includes('Moved.'));
    await say(r, 'and now?');
    await until(r, (f) => f.includes('There.'));
    expect(sent()).toHaveLength(4);
    expect(sent().at(-1)!.system).toMatch(/The working directory is ~\/shop\/src\. What was in it when you arrived[^]*Top level \(1\):\n {2}app\.ts/);
  });

  for (const columns of [80, 120])
    it(`draws a search and its results at ${columns} columns`, async () => {
      const results = [
        { title: 'Green tea prices in 2026, by region and grade, with a long title that runs on', url: 'https://tea.example/prices/2026/green?region=all' },
        { title: 'Cups', url: 'https://cups.example/' },
      ];
      const { r } = app({ replies: [[{ search: 'green tea prices 2026', results }, 'About $5 a box.']] }, columns, 40);
      await say(r, 'tea?');
      await until(r, (f) => f.includes('About $5 a box.'));
      expect(body(r.lastFrame())).toMatchSnapshot();
      r.stdin.write('\x0f');
      await until(r, (f) => f.includes('cups.example'));
      expect(body(r.lastFrame())).toMatchSnapshot();
    });

  it("shows a provider's own search between what it wrote before and after", async () => {
    const { r } = app({ replies: [['Let me look. ', { search: 'tea prices 2026', results: [{ title: 'Tea prices', url: 'https://tea.example/prices' }, { title: 'Cups', url: 'https://cups.example/' }] }, 'About $5 a box.']] }, 80, 60);
    await say(r, 'what does tea cost?');
    await until(r, (f) => f.includes('About $5 a box.'));
    await expect.poll(() => body(r.lastFrame())).toContain('  ● Let me look.\n\n  ● Searched "tea prices 2026"\n    2 results\n\n  ● About $5 a box.');
    r.stdin.write('\x0f');
    await until(r, (f) => f.includes('https://tea.example/prices · Tea prices'));
  });

  it('moves the header and status to where set_workdir went, and keeps it with the conversation', async () => {
    const { r, s } = app({ replies: [[{ tool: 'set_workdir', input: { path: 'src' } }], ['Moved.']] });
    await say(r, 'go to src');
    await until(r, (f) => f.includes('Moved.'));
    await expect.poll(() => r.lastFrame()).toContain('~/shop/src');
    await until(r, () => s.sessions.load(folder)?.cwd === join(folder, 'src'));
  });

  it('says how long a reply worked when tools ran, but not when it would repeat the thinking line', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { r } = app({ replies: [[{ thinking: 'Hmm.' }, 'Four.']], delayMs: 60 });
    await say(r, 'two and two?');
    await tick();
    vi.setSystemTime(Date.now() + 12_000);
    await until(r, (f) => f.includes('Four.'));
    await tick();
    await expect.poll(() => body(r.lastFrame())).toContain('Thought for 12s');
    expect(body(r.lastFrame())).not.toContain('Worked for');
  });
});
