import { execFileSync } from 'node:child_process';
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { at, body, renderAt, SCREEN_TEST_MS, shows, unmountAll, READY } from '../test/render.js';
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
  await at(r, READY, text);
  await at(r, text, '\r');
}

// A tool that runs until the test lets it end, so a slow machine still draws it running: one that ran for a set
// time could end before the screen showed it. cat ../go reads a pipe, which nothing writes to until then.
// Given a minute, since a busy runner can take longer than a read-only command's 15 seconds to draw the screen.
function heldTool() {
  const go = join(home, 'go');
  execFileSync('/usr/bin/mkfifo', [go]);
  // Opened without waiting for a reader, so letting go never hangs: it tries until the tool is reading.
  let held = true;
  const letGo = async () => {
    if (!held) return;
    // A tool that never came to read leaves the test failing on its own check, not here.
    await vi.waitFor(() => closeSync(openSync(go, constants.O_WRONLY | constants.O_NONBLOCK)), { timeout: 5000, interval: 20 }).then(
      () => (held = false),
      () => {},
    );
  };
  return { call: { tool: 'run_shell', input: { command: 'cat ../go', timeout_ms: 60_000 } }, letGo, done: async () => (await letGo(), rmSync(go, { force: true })) };
}
const RUNNING_CAT = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Running cat \.\.\/go · ~\/shop/;
const CTRL_O = '\x0f';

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
      const frame = await shows(r, 'Worked for');
      // How long it took depends on the machine.
      expect(body(frame).replace(/Worked for [\dhms ]+·/, 'Worked for Ns ·')).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  it('shows what each tool did, a refusal in red words, and nothing of the credential', async () => {
    const { r } = app(readAround());
    await say(r, 'what is the plan?');
    const shown = body(await shows(r, 'The plan has 94 steps.'));
    expect(shown).toContain('● Listed ~/shop\n    2 entries');
    expect(shown).toContain('● Read ~/shop/PLAN.md\n    94 lines');
    expect(shown).toContain('✗ Blocked ~/.ssh/id_rsa\n    Sensitive credential path');
    expect(shown).not.toContain('PRIVATE');
  }, SCREEN_TEST_MS);

  it('opens the output of the tools that ran together with Ctrl+O, and closes it again', async () => {
    const { r } = app(readAround(), 80, 200);
    await say(r, 'what is the plan?');
    await at(r, 'The plan has 94 steps.', '\x0f');
    const open = body(await at(r, 'step 94', '\x0f'));
    expect(open).toContain('      1  step 1');
    expect(open).toContain('PLAN.md  ');
    await shows(r, (f) => !f.includes('step 94'));
  }, SCREEN_TEST_MS);

  it('shows a running tool with the spinner, saying what it is doing, then what it did', async () => {
    // The clock stands still, so the spinner says 0s however slow the machine is.
    vi.useFakeTimers({ toFake: ['Date'] });
    const tool = heldTool();
    const { r } = app({ replies: [[tool.call], ['Slept.']] });
    try {
      await say(r, 'sleep');
      const running = await shows(r, RUNNING_CAT);
      expect(body(running)).not.toContain('Ran cat');
      expect(running).toMatch(/^ {2}. Working… \(0s · ↓ \d+ tokens · running 1 tool\)$/m);
      expect(running).toMatch(/^ {4}└ Tip: Press Ctrl\+O to expand tool output$/m);
      await tool.letGo();
      const done = body(await shows(r, '● Ran cat ../go · ~/shop'));
      expect(done).toContain('    exit 0 · no output');
      expect(done).not.toContain('Running cat');
    } finally {
      await tool.done();
    }
  }, SCREEN_TEST_MS);

  it('tells the model what is in the folder, without showing it, and looks again after a move', async () => {
    // Turn two asks twice: for the move, then for what follows it.
    const { s, r } = app({ replies: [['Noted.'], [{ tool: 'set_workdir', input: { path: 'src' } }], ['Moved.'], ['There.']] });
    await say(r, 'hi');
    const noted = await shows(r, 'Noted.');
    const sent = () => s.brains.flatMap((b) => b.sent);
    expect(sent()[0]!.system).toContain('The working directory is ~/shop. What was in it when you arrived');
    expect(sent()[0]!.system).toMatch(/Top level \(2\):\n {2}src\/, PLAN\.md/);
    expect(noted).not.toContain('Top level');
    await say(r, 'go to src');
    await shows(r, 'Moved.');
    await say(r, 'and now?');
    await shows(r, 'There.');
    expect(sent()).toHaveLength(4);
    expect(sent().at(-1)!.system).toMatch(/The working directory is ~\/shop\/src\. What was in it when you arrived[^]*Top level \(1\):\n {2}app\.ts/);
  }, SCREEN_TEST_MS);

  for (const columns of [80, 120])
    it(`draws a search and its results at ${columns} columns`, async () => {
      const results = [
        { title: 'Green tea prices in 2026, by region and grade, with a long title that runs on', url: 'https://tea.example/prices/2026/green?region=all' },
        { title: 'Cups', url: 'https://cups.example/' },
      ];
      const { r } = app({ replies: [[{ search: 'green tea prices 2026', results }, 'About $5 a box.']] }, columns, 40);
      await say(r, 'tea?');
      expect(body(await at(r, 'About $5 a box.', '\x0f'))).toMatchSnapshot();
      expect(body(await shows(r, 'cups.example'))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  it("shows a provider's own search between what it wrote before and after", async () => {
    const { r } = app({ replies: [['Let me look. ', { search: 'tea prices 2026', results: [{ title: 'Tea prices', url: 'https://tea.example/prices' }, { title: 'Cups', url: 'https://cups.example/' }] }, 'About $5 a box.']] }, 80, 60);
    await say(r, 'what does tea cost?');
    expect(body(await at(r, 'About $5 a box.', '\x0f'))).toContain('  ● Let me look.\n\n  ● Searched "tea prices 2026"\n    2 results\n\n  ● About $5 a box.');
    await shows(r, 'https://tea.example/prices · Tea prices');
  }, SCREEN_TEST_MS);

  it('moves the header and status to where set_workdir went, and keeps it with the conversation', async () => {
    const { r, s } = app({ replies: [[{ tool: 'set_workdir', input: { path: 'src' } }], ['Moved.']] });
    await say(r, 'go to src');
    expect(await shows(r, 'Moved.')).toContain('~/shop/src');
    await shows(r, () => s.sessions.load(folder)?.cwd === join(folder, 'src'));
  }, SCREEN_TEST_MS);

  it('says how long a reply worked when tools ran, but not when it would repeat the thinking line', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { r, s } = app({ replies: [[{ thinking: 'Hmm.' }, 'Four.']], delayMs: 200 });
    await say(r, 'two and two?');
    // The clock jumps once the turn has started it and before the reply's first words, which its delay leaves time for.
    await vi.waitFor(() => expect(s.brains[0]?.sent).toHaveLength(1), { interval: 5 });
    vi.setSystemTime(Date.now() + 12_000);
    const done = body(await shows(r, (f) => f.includes('Four.') && f.includes('Thought for')));
    expect(done).toContain('Thought for 12s');
    expect(done).not.toContain('Worked for');
  }, SCREEN_TEST_MS);
});

describe('thinking around tools', () => {
  const BEFORE = 'Weighing which file to read first.';
  const AFTER = 'The plan is long; the answer is its length.';
  const thoughts = (frame: string) => [BEFORE, AFTER].filter((t) => body(frame).includes(t));

  for (const columns of [60, 80, 120])
    it(`keeps each thought collapsed through a turn with a tool, and Ctrl+O opens the tool's output, at ${columns} columns`, async () => {
      const { r } = app({ replies: [[{ thinking: BEFORE }, { tool: 'read_file', input: { path: 'PLAN.md' } }], [{ thinking: AFTER }, 'The plan has 94 steps.']] }, columns);
      await say(r, 'how long is the plan?');
      const done = await shows(r, 'The plan has 94 steps.');
      expect(body(done).match(/Thought for \d+s/g)).toHaveLength(2);
      expect(thoughts(done)).toEqual([]);
      const open = await at(r, 'The plan has 94 steps.', CTRL_O).then(() => shows(r, 'step 94'));
      expect(thoughts(open)).toEqual([]);
      await at(r, 'step 94', CTRL_O);
      expect(thoughts(await shows(r, (f) => f.includes('The plan has 94 steps.') && !f.includes('step 94')))).toEqual([]);
    }, SCREEN_TEST_MS);

  it('opens no thought with Ctrl+O while a tool runs, and none after it ends', async () => {
    const tool = heldTool();
    const { r } = app({ replies: [[{ thinking: BEFORE }, tool.call], [{ thinking: AFTER }, 'Slept.']] });
    try {
      await say(r, 'sleep');
      await at(r, RUNNING_CAT, CTRL_O);
      expect(thoughts(await shows(r, RUNNING_CAT))).toEqual([]);
      await tool.letGo();
      expect(thoughts(await shows(r, 'Slept.'))).toEqual([]);
    } finally {
      await tool.done();
    }
  }, SCREEN_TEST_MS);

  for (const columns of [60, 80])
    it(`opens and closes the thought with Ctrl+O when the turn ran no tool, at ${columns} columns`, async () => {
      const { r } = app({ replies: [[{ thinking: AFTER }, 'Ninety-four.']] }, columns);
      await say(r, 'how long?');
      await at(r, 'Ninety-four.', CTRL_O);
      await at(r, AFTER, CTRL_O);
      expect(thoughts(await shows(r, (f) => f.includes('Ninety-four.') && !f.includes(AFTER)))).toEqual([]);
    }, SCREEN_TEST_MS);
});
