import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TerminalInput } from '../term/terminal.js';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { runTool, TOOLS, toolLabel } from '../tools/index.js';
import type { ToolContext } from '../tools/types.js';
import { diffLines, doing, entryLines, planLines, runningToolLine, toolLines } from './blocks.js';
import { lineText } from './lines.js';
import { type Answer, Permission } from './permission.js';
import { Runs } from './runs.js';
import { DIFF } from './theme.js';
import { TerminalContext } from './screen.js';

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

const text = (lines: ReturnType<typeof planLines>) => lines.map(lineText);
const PLACEHOLDER = 'Ask Trimates anything';
const typed = (frame: string) => (screen(frame).box[1] ?? '').trimEnd();

describe('Ctrl+O', () => {
  it('opens and closes the latest collapsed result', async () => {
    const s = services({}, { script: { replies: [[{ thinking: 'Two and two make four.' }, 'Four.']] } });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 24);
    await at(r, PLACEHOLDER, '2+2?');
    await at(r, (f) => typed(f) === '  > 2+2?', '\r');
    // The thinking line is added only once the turn has ended.
    expect(await at(r, 'Thought for', '\x0f')).not.toContain('Two and two');
    expect(screen(await shows(r, 'Two and two')).transcript.join('\n')).toMatch(/ {2}Thought for \d+s\n {4}Two and two make four\.\n\n {2}● Four\./);
    r.stdin.write('\x0f');
    const closed = await shows(r, (f) => !f.includes('Two and two'));
    expect(closed).toContain('Thought for');
    expect(closed).toContain('● Four.');
  }, SCREEN_TEST_MS);

  it('shows an action as one bullet line with its result collapsed under it', () => {
    const entry = { kind: 'action' as const, by: 'kerckhoffs' as const, what: 'attacked /api/login', result: '3 findings', detail: ['SQL injection in email', 'No rate limit', 'Session id in URL'] };
    expect(entryLines(entry, 80).map(lineText)).toEqual(['● Kerckhoffs · attacked /api/login', '  └ 3 findings · ctrl+o to open']);
    expect(entryLines(entry, 80, true).map(lineText)).toEqual(['● Kerckhoffs · attacked /api/login', '  └ 3 findings', '    SQL injection in email', '    No rate limit', '    Session id in URL']);
    const [head] = entryLines(entry, 80);
    expect(head![0]).toMatchObject({ color: '#1F8F52' });
    expect(head![2]).not.toHaveProperty('color');
  });
});

describe('a long run', () => {
  async function longRun(focused: boolean, seconds: number) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    const real = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, ref() {}, unref() {} });
    const terminal = new TerminalInput(real as unknown as NodeJS.ReadStream);
    terminal.focused = focused;
    const notify = vi.spyOn(terminal, 'notify').mockImplementation(() => {});
    // Spaced out so the clock moves on while the reply is still coming, however slow the machine.
    const s = services({}, { script: { delayMs: 200, replies: [['Done ', 'now.']] } });
    const r = renderAt(
      <TerminalContext.Provider value={terminal}>
        <App version="0.0.1" folder={FOLDER} services={s} />
      </TerminalContext.Provider>,
      80,
      24,
    );
    await at(r, PLACEHOLDER, 'go');
    await at(r, (f) => typed(f) === '  > go', '\r');
    // The turn has started its clock once the brain has the message.
    await vi.waitFor(() => expect(s.brains[0]?.sent).toHaveLength(1), { interval: 5 });
    vi.setSystemTime(new Date(Date.parse('2026-12-17T10:00:00Z') + seconds * 1000));
    // Saved only once the turn has ended, after the notification would have gone.
    await vi.waitFor(() => expect(s.sessions.load(FOLDER)).toBeDefined());
    const frame = await shows(r, '● Done now.');
    return { r, notify, frame };
  }

  it('ends with one dim line saying how long it worked', async () => {
    const { r } = await longRun(true, 73);
    expect(screen(await shows(r, 'Worked for')).transcript.slice(-1)).toEqual(['  Worked for 1m 13s · ↓ 2 tokens']);
  }, SCREEN_TEST_MS);

  it('rings and notifies when the terminal is not in front', async () => {
    const { notify } = await longRun(false, 40);
    expect(notify).toHaveBeenCalledWith('Trimates: the reply is ready after 40s');
  }, SCREEN_TEST_MS);

  it('does not ring when the terminal is in front, or for a quick reply', async () => {
    expect((await longRun(true, 40)).notify).not.toHaveBeenCalled();
    unmountAll();
    const quick = await longRun(false, 1);
    expect(quick.notify).not.toHaveBeenCalled();
    expect(quick.frame).not.toContain('Worked for');
  }, SCREEN_TEST_MS);
});

describe('a diff', () => {
  const hunks = [{ oldStart: 12, newStart: 12, lines: [{ type: ' ' as const, text: 'const user = await find(email);' }, { type: '-' as const, text: 'if (user.password == password) {' }, { type: '+' as const, text: 'if (await verify(user.hash, password)) {' }, { type: '+' as const, text: '  audit(user);' }, { type: '+' as const, text: '  limit(email);' }] }];

  it('shows the path, numbered lines, and a count', () => {
    expect(text(diffLines('src/auth.ts', hunks, 80))).toEqual([
      'src/auth.ts',
      expect.stringMatching(/^12 {3}const user = await find\(email\);$/),
      expect.stringMatching(/^13 - if \(user\.password == password\) \{ +$/),
      expect.stringMatching(/^13 \+ if \(await verify\(user\.hash, password\)\) \{ +$/),
      expect.stringMatching(/^14 \+ {3}audit\(user\); +$/),
      expect.stringMatching(/^15 \+ {3}limit\(email\); +$/),
      '3 additions, 1 removal',
    ]);
  });

  it('puts removals on red and additions on green, across the whole line', () => {
    const lines = diffLines('src/auth.ts', hunks, 80);
    expect(lines[2]!.at(-1)).toMatchObject({ bg: DIFF.removeBg });
    expect(lines[3]!.at(-1)).toMatchObject({ bg: DIFF.addBg });
    expect(lineText(lines[2]!)).toHaveLength(lineText(lines[3]!).length);
  });
});

describe('a plan', () => {
  it('strikes done items and dims them, makes the current one bold, and leaves the rest plain', () => {
    const lines = planLines(
      [
        { text: 'Copy the app', state: 'done' },
        { text: 'Attack the login', state: 'current' },
        { text: 'Prove each finding', state: 'todo' },
      ],
      80,
    );
    expect(text(lines)).toEqual(['✓ Copy the app', '▸ Attack the login', '○ Prove each finding']);
    const seg = (i: number, word: string) => lines[i]!.find((s) => s.text.includes(word));
    expect(seg(0, 'Copy')).toMatchObject({ dim: true, strike: true });
    expect(seg(1, 'Attack')).toMatchObject({ bold: true });
    expect(seg(2, 'Prove')).not.toHaveProperty('bold');
    expect(seg(2, 'Prove')).not.toHaveProperty('dim');
  });
});

describe('a permission prompt', () => {
  it('asks in a small box with three numbered answers, Esc meaning No', async () => {
    const answers: Answer[] = [];
    const r = renderAt(<Permission question="Start a VM to attack a copy of the app?" detail="A Linux VM with 4 GB of memory" onAnswer={(a) => answers.push(a)} />, 80, 20);
    const box = await shows(r, '3. No, and tell Trimates');
    const frame = box.split('\n');
    expect(frame[0]).toMatch(/^╭─+╮$/);
    expect(frame[0]!.length).toBeLessThan(80);
    expect(box).toMatch(/❯ 1\. Yes +│\n│ {3}2\. Yes, and don't ask again for this +│\n│ {3}3\. No, and tell Trimates what to do instead +│/);
    r.stdin.write('2');
    r.stdin.write('\x1b');
    await vi.waitFor(() => expect(answers).toEqual(['always', 'no']));
  }, SCREEN_TEST_MS);
});

describe('the rows of parallel work', () => {
  const runs = [
    { by: 'kerckhoffs' as const, phase: 'proving', progress: '3 of 7', detail: ['proving SQL injection in email'] },
    { by: 'erlang' as const, phase: 'ramping', progress: '400 users', detail: ['p95 220 ms'] },
    { by: 'itten' as const, phase: 'judging', progress: '2 of 5 pages', detail: [], crossCheck: true },
  ];

  it('shows one row per inspector, with a cross-check as a row of its own', () => {
    const r = renderAt(<Runs runs={runs} focused={false} onLeave={() => {}} />, 80);
    expect(r.lastFrame().split('\n')).toEqual(['  ● Kerckhoffs · proving · 3 of 7', '  ● Erlang · ramping · 400 users', '  ● Itten · cross-check · judging · 2 of 5 pages']);
  });

  it('moves with the arrows, opens a row on Enter and closes it on Esc', async () => {
    let left = 0;
    const r = renderAt(<Runs runs={runs} focused onLeave={() => left++} />, 80);
    await at(r, '❯ ● Kerckhoffs', '\x1b[B');
    expect((await shows(r, '❯ ● Erlang')).split('\n')[1]).toBe('❯ ● Erlang · ramping · 400 users');
    await at(r, '❯ ● Erlang', '\r');
    expect(await shows(r, 'esc to close')).toContain('p95 220 ms');
    r.stdin.write('\x1b');
    expect(await shows(r, '↑↓ to choose')).toContain('Kerckhoffs');
    await at(r, '❯ ● Erlang', '\x1b[A');
    await at(r, '❯ ● Kerckhoffs', '\x1b[A');
    await vi.waitFor(() => expect(left).toBe(1));
  }, SCREEN_TEST_MS);
});

describe('the row of a tool under way', () => {
  it('says what every tool is doing while it runs, from the label that says what it did', () => {
    const ctx: ToolContext = { cwd: '/p', home: '/h', setCwd: () => {}, signal: new AbortController().signal, env: {} };
    const inputs = [{}, { inspector: 'itten' }, { inspector: 'kerckhoffs' }];
    const verbs = new Set(TOOLS.flatMap((t) => inputs.map((input) => toolLabel({ id: 'x', name: t.spec.name, input }, ctx).verb)));
    verbs.add(toolLabel({ id: 'x', name: 'no_such_tool', input: {} }, ctx).verb);
    for (const verb of verbs) expect(doing(verb).split(' ')[0], verb).toMatch(/ing$/);
    expect(runningToolLine('⠋', 'Ran', 'Itten', 80).map(lineText)).toEqual(['⠋ Running Itten']);
    expect(runningToolLine('⠋', 'Read output of', 'job-1 · dev server', 80).map(lineText)).toEqual(['⠋ Reading output of job-1 · dev server']);
  });

  for (const [name, input, did, does] of [
    ['web_fetch', { url: 'https://example.com/pricing' }, 'Fetched', 'Fetching'],
    ['web_search', { query: 'tea prices 2026' }, 'Searched', 'Searching'],
  ] as const)
    it(`says ${does} while ${name} runs, and ${did} on its error line when it crashes`, async () => {
      const ctx: ToolContext = { cwd: '/p', home: '/h', setCwd: () => {}, signal: new AbortController().signal, env: {} };
      const call = { id: 'x', name, input };
      const { verb, target } = toolLabel(call, ctx);
      expect(runningToolLine('⠋', verb, target, 80).map(lineText)).toEqual([`⠋ ${does} ${target}`]);
      vi.spyOn(TOOLS.find((t) => t.spec.name === name)!, 'run').mockRejectedValue(new Error('the socket closed'));
      const { outcome } = await runTool(call, ctx);
      vi.restoreAllMocks();
      expect(outcome.failed).toBe(true);
      const shown = toolLines({ kind: 'tool', verb: outcome.verb, target: outcome.target, summary: outcome.summary, detail: outcome.detail, failed: true }, 80).map(lineText);
      expect(shown[0]).toBe(`✗ ${did} ${target}`);
    });
});
