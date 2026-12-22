import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { textOf } from '../brain/brain.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { answer, at, body, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll, READY } from '../test/render.js';
import { services } from '../test/services.js';
import { App, type ExitReport } from './app.js';
import { ANSWER_GUARD_MS } from './permission.js';
import { FRAMES } from './status.js';

let home: string;
let folder: string;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-ui-exec-')));
  folder = join(home, 'shop');
  mkdirSync(join(folder, 'src'), { recursive: true });
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
afterEach(() => unmountAll());

const ESC = '\x1b';
const DOWN = '\x1b[B';
const CTRL_B = '\x02';
const CTRL_C = '\x03';

function app(script: FakeBrainScript, columns = 80, rows = 40) {
  const s = services({ trustedFolders: [folder] }, { script, home, env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: process.env.PATH, SHELL: '/bin/sh' } });
  let report: ExitReport = { lines: [] };
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} onReport={(x) => (report = x)} />, columns, rows);
  const lastSent = (n = -1) => textOf(s.brains[0]!.sent.at(n)!.messages.at(-1)!);
  return { s, r, report: () => report, lastSent };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, READY, text);
  // A leading ! marks the box rather than being typed into it.
  await at(r, text.replace(/^!/, ''), '\r');
}
const BOX = 'Run this command?';
const yes = (r: ReturnType<typeof renderAt>, key = '\r', box: Parameters<typeof shows>[1] = BOX) => answer(r, box, ANSWER_GUARD_MS, key);
const touch = (name: string, reason = 'To make the file.'): FakeBrainScript => ({
  replies: [[{ tool: 'run_shell', input: { command: `touch ${name}`, reason } }], ['Done.']],
});

describe('the permission box', () => {
  for (const columns of [80, 120])
    it(`shows the command, the folder and why, with three answers, at ${columns} columns`, async () => {
      const { r } = app(touch('a.txt'), columns);
      await say(r, 'make a.txt');
      // The row above the box spins while it waits, so which frame of the spinner shows is the clock's.
      expect(body(await shows(r, BOX)).replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋')).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 120])
    it(`keeps the folder and why under the command's indent when they wrap, at ${columns} columns`, async () => {
      const why = 'To make the file the build script expects before it starts, so its first step does not stop on a file that is missing from the folder.';
      const { r } = app(touch('wrap.txt', why), columns);
      await say(r, 'make wrap.txt');
      const box = body(await shows(r, BOX)).split('\n');
      const from = box.findIndex((l) => l.includes('in ~/shop'));
      const dim = box.slice(from, box.findIndex((l, i) => i > from && /^ {2}│ +│$/.test(l.trimEnd())));
      expect(dim.length).toBeGreaterThan(columns < 120 ? 2 : 1);
      for (const line of dim) expect(line).toMatch(/^ {2}│ {3}\S/);
      expect(dim.map((l) => l.replace(/^ {2}│ {3}/, '').replace(/ *│ *$/, '')).join(' ')).toBe(`in ~/shop ${why}`);
    }, SCREEN_TEST_MS);

  // A box line's text after its border, padding and indent, to the padding before the right border.
  const inner = (line: string, indent = 2) => line.slice(4 + indent, line.lastIndexOf('│') - 1);
  const between = (box: string[], from: (l: string) => boolean, to: (l: string) => boolean) => {
    const start = box.findIndex(from);
    return box.slice(start, box.findIndex((l, i) => i > start && to(l)));
  };

  for (const columns of [60, 80])
    it(`wraps a long command at its spaces under its own indent, and a long answer under its own text, at ${columns} columns`, async () => {
      const long = 'touch first-of-the-report-files.txt second-of-the-report-files.txt third-of-the-report-files.txt';
      const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: long } }], ['Done.']] }, columns);
      await say(r, 'make the report files');
      const box = body(await shows(r, BOX)).split('\n').filter((l) => l.startsWith('  │'));
      const command = between(box, (l) => l.includes('touch first'), (l) => l.includes('in ~/shop'));
      expect(command.length).toBeGreaterThan(1);
      for (const line of command) expect(line).toMatch(/^ {2}│ {3}\S/);
      expect(command.map((l) => inner(l).trimEnd()).join(' ')).toBe(long);
      const always = between(box, (l) => /2\. Yes, and don't ask again/.test(l), (l) => /3\. No/.test(l));
      expect(always.length).toBeGreaterThan(columns === 60 ? 1 : 0);
      for (const line of always.slice(1)) expect(line).toMatch(/^ {2}│ {6}\S/);
      expect(always.map((l) => inner(l, 5).trimEnd()).join(' ')).toBe('Yes, and don\'t ask again for "touch" in this session');
    }, SCREEN_TEST_MS);

  for (const columns of [60, 80])
    it(`shows a command whose spaces matter with every one kept, broken at the edge, at ${columns} columns`, async () => {
      const spaced = "touch 'the  quarterly  report.txt' 'the  monthly  summary.txt' 'the  weekly  digest.txt'";
      const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: spaced } }], ['Done.']] }, columns);
      await say(r, 'make the reports');
      const box = body(await shows(r, BOX)).split('\n').filter((l) => l.startsWith('  │'));
      const command = between(box, (l) => l.includes("touch 'the"), (l) => l.includes('in ~/shop'));
      expect(command.length).toBeGreaterThan(1);
      for (const line of command) expect(line).toMatch(/^ {2}│ {3}/);
      expect(command.map((l, i) => (i === command.length - 1 ? inner(l).trimEnd() : inner(l))).join('')).toBe(spaced);
    }, SCREEN_TEST_MS);

  const HINT = '↑↓ or a number to choose · enter to confirm · esc for No';
  const PHRASES = HINT.split(' · ');
  for (const columns of [60, 80, 120])
    it(`breaks the key hint only between its phrases, each line from the same edge, at ${columns} columns`, async () => {
      const { r } = app(touch('hint.txt'), columns);
      await say(r, 'make hint.txt');
      const box = body(await shows(r, BOX)).split('\n').filter((l) => l.startsWith('  │'));
      const hint = box.slice(box.findIndex((l) => l.includes('↑↓'))).map((l) => inner(l, 0).trimEnd());
      expect(hint.length).toBe(columns === 60 ? 2 : 1);
      for (const line of hint) for (const phrase of line.split(' · ')) expect(PHRASES).toContain(phrase);
      expect(hint.join(' · ')).toBe(HINT);
    }, SCREEN_TEST_MS);

  it('runs the command on Yes, and the reply goes on', async () => {
    const { r } = app(touch('yes.txt'));
    await say(r, 'make it');
    await yes(r);
    expect(body(await shows(r, 'Done.'))).toContain('● Ran touch yes.txt');
    expect(existsSync(join(folder, 'yes.txt'))).toBe(true);
  }, SCREEN_TEST_MS);

  it("remembers \"don't ask again\" for the session, and /permissions lists it", async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch one.txt' } }], ['One.'], [{ tool: 'run_shell', input: { command: 'touch two.txt' } }], ['Two.']] });
    await say(r, 'one');
    await shows(r, 'don\'t ask again for "touch"');
    await yes(r, '2');
    await shows(r, 'One.');
    await say(r, 'two');
    await shows(r, 'Two.');
    expect(existsSync(join(folder, 'two.txt'))).toBe(true);
    await say(r, '/permissions');
    expect(body(await shows(r, 'Allowed without asking'))).toMatch(/Allowed without asking {3}touch/);
  }, SCREEN_TEST_MS);

  it('takes Esc as No: nothing runs, the turn ends, and the next message says what to do instead', async () => {
    const { r, s, lastSent } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch no.txt' } }], ['Then I will not.']] });
    await say(r, 'make no.txt');
    await at(r, BOX, ESC);
    await shows(r, 'You said no');
    expect(existsSync(join(folder, 'no.txt'))).toBe(false);
    expect(s.brains[0]!.sent).toHaveLength(1);
    await say(r, 'call it yes.txt instead');
    await shows(r, 'Then I will not.');
    expect(lastSent()).toBe('call it yes.txt instead');
  }, SCREEN_TEST_MS);

  it('takes no answer from keys typed as it appears, only once they have been quiet', async () => {
    const { r } = app(touch('race.txt'));
    await say(r, 'make race.txt');
    await shows(r, BOX);
    // Keys typed faster than the guard, as one typing on as the box comes up does: the timing is what is tested.
    for (const key of ['2', 'a', '\r', '1', '\r']) {
      r.stdin.write(key);
      await new Promise((resolve) => setTimeout(resolve, ANSWER_GUARD_MS / 3));
    }
    await shows(r, BOX);
    expect(existsSync(join(folder, 'race.txt'))).toBe(false);
    await yes(r);
    await shows(r, 'Done.');
    expect(existsSync(join(folder, 'race.txt'))).toBe(true);
  }, SCREEN_TEST_MS);

  it('guards each question anew, even the same command asked twice in a row', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch twice.txt' } }], [{ tool: 'run_shell', input: { command: 'touch twice.txt' } }], ['Twice.']] });
    await say(r, 'make it twice');
    // Both boxes have the same title. A command waiting on its box has no row yet, and one that ran has its
    // row, so the rows tell them apart.
    const asking = (rows: number) => (f: string) => f.includes(BOX) && (f.match(/(?:Running|Ran) touch twice\.txt/g) ?? []).length === rows;
    await yes(r, '\r', asking(0));
    await at(r, asking(1), '\r');
    await shows(r, asking(1));
    await yes(r, '\r', asking(1));
    const done = await shows(r, 'Twice.');
    expect(done.match(/● Ran touch twice\.txt/g)).toHaveLength(2);
  }, SCREEN_TEST_MS);

  it('warns in red about a dangerous command and offers only to run it once', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'rm -rf build' } }], ['Gone.']] });
    await say(r, 'clean');
    const shown = body(await shows(r, BOX));
    expect(shown).toContain('✗ This command deletes files recursively without asking');
    expect(shown).toContain('1. Yes, run once');
    expect(shown).toContain('2. No');
    expect(shown).not.toContain("don't ask again");
  }, SCREEN_TEST_MS);
});

// A command that runs until it is let go: cat waits on a pipe that nothing writes until a writer opens it and
// closes it. The writer is a process of its own, so letting go waits on it, not on a clock.
let pipes = 0;
function heldCommand(args: string) {
  const name = `held-${++pipes}`;
  const pipe = join(home, name);
  execFileSync('/usr/bin/mkfifo', [pipe]);
  let writer: ChildProcess | undefined;
  return {
    command: `cat ../${name} ${args}`,
    letGo: () => (writer = spawn('/bin/sh', ['-c', ': > "$1"', 'sh', pipe], { stdio: 'ignore' })),
    // A test that failed before the writer let go must still let go: removing the pipe does not wake a cat blocked
    // opening it, which would outlive the run. The open needs no wait while cat is reading, and fails at once
    // while it is not, so it is tried until cat has come to read or a short while has passed.
    done: async () => {
      if (writer && writer.exitCode === null) await Promise.race([once(writer, 'exit'), new Promise((resolve) => setTimeout(resolve, 2000))]);
      const released = writer?.exitCode === 0;
      if (writer && writer.exitCode === null) writer.kill();
      if (!released) await vi.waitFor(() => closeSync(openSync(pipe, constants.O_WRONLY | constants.O_NONBLOCK)), { timeout: 2000, interval: 20 }).catch(() => {});
      rmSync(pipe, { force: true });
    },
  };
}

describe("a command's rows in the transcript", () => {
  // Leading spaces inside quotes and runs of spaces, which a word wrap would close up.
  const FILE = '  the  quarterly   report.txt';
  beforeAll(() => writeFileSync(join(folder, FILE), 'Q3\n'));
  const SPIN = `[${FRAMES.join('')}]`;
  // The row and the lines it goes on to, each under the row's text.
  const row = (frame: string, start: RegExp, count: number) => {
    const lines = screen(frame).lines;
    const from = lines.findIndex((l) => start.test(l));
    expect(from).toBeGreaterThan(-1);
    const rows = lines.slice(from, from + count);
    for (const line of rows.slice(1)) expect(line).toMatch(/^ {4}/);
    return rows.map((l, i) => (i === 0 ? l.slice(2) : l.slice(4))).join('');
  };

  for (const columns of [60, 80, 120])
    it(`keep every space of the command while it runs and once it ran, at ${columns} columns`, async () => {
      const held = heldCommand(`'${FILE}'`);
      const target = `${held.command} · ~/shop`;
      const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: held.command } }], ['Read it.']] }, columns);
      try {
        await say(r, 'read the report');
        const running = await shows(r, new RegExp(`${SPIN} Running cat`));
        expect(row(running, new RegExp(`^ {2}${SPIN} Running cat`), columns === 60 ? 2 : 1).replace(new RegExp(`^${SPIN}`), '⠋')).toBe(`⠋ Running ${target}`);
        held.letGo();
        const done = await shows(r, 'Read it.');
        expect(row(done, /^ {2}● Ran cat/, columns === 60 ? 2 : 1)).toBe(`● Ran ${target}`);
      } finally {
        await held.done();
      }
    }, SCREEN_TEST_MS);
});

describe('background shells under the input', () => {
  const server = (): FakeBrainScript => ({
    replies: [[{ tool: 'start_background_shell', input: { command: 'echo listening on 3000; sleep 30', label: 'dev server' } }], ['It is running.'], ['Noted.']],
  });

  it('show a row while running; Ctrl+B and Enter show the output; x stops it', async () => {
    const { r } = app(server());
    await say(r, 'start the server');
    const running = await shows(r, (f) => f.includes('It is running.') && / Shell · dev server · running \d+s/.test(f));
    expect(screen(running).below.join('\n')).toMatch(/⠋|⠙|⠹|⠸|⠼|⠴|⠦|⠧|⠇|⠏/);
    r.stdin.write(CTRL_B);
    await at(r, (f) => f.includes('❯ ') && f.includes('enter to see output'), '\r');
    const output = await at(r, '    listening on 3000', 'x');
    expect(output).toContain('$ echo listening on 3000; sleep 30');
    await at(r, /Shell · dev server · stopped \(\d+s\)/, ESC);
    await shows(r, (f) => !f.includes('listening on 3000'));
  }, SCREEN_TEST_MS);

  it('tell the model how a job ended with the next message', async () => {
    const { r, lastSent } = app({ replies: [[{ tool: 'start_background_shell', input: { command: 'sleep 1.5; echo built; exit 2', label: 'build' } }], ['Started.'], ['I see it failed.']] });
    await say(r, 'build it');
    await yes(r);
    await shows(r, (f) => f.includes('Started.') && /✗ Shell · build · exit 2/.test(f));
    await say(r, 'how did it go?');
    await shows(r, 'I see it failed.');
    expect(lastSent()).toMatch(/^Background job bg-1 \(build\) ended: exit 2 \(\d+s\)\. read_background_output/);
    expect(lastSent()).toMatch(/how did it go\?$/);
  }, SCREEN_TEST_MS);

  it('are stopped on exit, and the summary says how many', async () => {
    const { r, report } = app(server());
    await say(r, 'start the server');
    await at(r, 'It is running.', CTRL_C, CTRL_C);
    await r.instance.waitUntilExit();
    expect(report().lines.map((l) => l.text)).toContain('Stopped 1 background job');
  }, SCREEN_TEST_MS);
});

describe('! commands', () => {
  it('mark the box with an amber ! and say it runs in the shell', async () => {
    const { r } = app({ replies: [] });
    await at(r, READY, '!ls');
    const { box, below } = screen(await shows(r, 'shell · enter to run'));
    expect(box[1]).toMatch(/^ {2}! ls *$/);
    expect(below[0]).toMatch(/^ {2}shell · enter to run/);
  }, SCREEN_TEST_MS);

  it('run in the shell without asking, and the next message carries what they printed', async () => {
    const { r, lastSent } = app({ replies: [['I see the greeting.']] });
    await say(r, '!echo hello there && touch bang.txt');
    expect(body(await shows(r, '  hello there'))).toContain('! echo hello there && touch bang.txt');
    expect(existsSync(join(folder, 'bang.txt'))).toBe(true);
    await say(r, 'what did it say?');
    await shows(r, 'I see the greeting.');
    expect(lastSent()).toContain('The user ran this in their own shell, in ~/shop:\n$ echo hello there && touch bang.txt\nhello there\n[exit 0]');
  }, SCREEN_TEST_MS);

  it('show a failure with its exit code', async () => {
    const { r } = app({ replies: [] });
    await say(r, '!echo broken >&2; exit 4');
    expect(body(await shows(r, /✗ exit 4 · \d+s/))).toContain('  broken');
  }, SCREEN_TEST_MS);

  it('stop on Esc', async () => {
    const { r } = app({ replies: [] });
    await say(r, '!sleep 20');
    await at(r, 'Running', ESC);
    await shows(r, /✗ stopped after \d+s/);
  }, SCREEN_TEST_MS);

  it('move Trimates with !cd, and come back in history', async () => {
    const { r } = app({ replies: [] });
    await say(r, '!cd src');
    await shows(r, 'Working directory: ~/shop/src');
    await say(r, '!cd ~/.ssh');
    await at(r, (f) => f.includes('No such folder: ~/.ssh') || f.includes('Blocked'), '\x1b[A');
    expect(screen(await shows(r, (f) => screen(f).box[1]!.includes('cd ~/.ssh'))).box[1]).toMatch(/^ {2}! cd ~\/\.ssh *$/);
  }, SCREEN_TEST_MS);
});
