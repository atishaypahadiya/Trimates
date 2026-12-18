import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { textOf } from '../brain/brain.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { body, renderAt, screen, tick, unmountAll, until } from '../test/render.js';
import { services } from '../test/services.js';
import { App, type ExitReport } from './app.js';
import { ANSWER_GUARD_MS } from './permission.js';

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
  await tick();
  r.stdin.write(text);
  await tick();
  r.stdin.write('\r');
}
// The box takes answers only once the keys have been quiet for a moment.
async function answer(r: ReturnType<typeof renderAt>, key: string) {
  await until(r, (f) => f.includes('Run this command?'));
  await new Promise((resolve) => setTimeout(resolve, ANSWER_GUARD_MS + 50));
  r.stdin.write(key);
}
const touch = (name: string, reason = 'To make the file.'): FakeBrainScript => ({
  replies: [[{ tool: 'run_shell', input: { command: `touch ${name}`, reason } }], ['Done.']],
});

describe('the permission box', () => {
  for (const columns of [80, 120])
    it(`shows the command, the folder and why, with three answers, at ${columns} columns`, async () => {
      const { r } = app(touch('a.txt'), columns);
      await say(r, 'make a.txt');
      await until(r, (f) => f.includes('Run this command?'));
      expect(body(r.lastFrame())).toMatchSnapshot();
    });

  it('runs the command on Yes, and the reply goes on', async () => {
    const { r } = app(touch('yes.txt'));
    await say(r, 'make it');
    await answer(r, '\r');
    await until(r, (f) => f.includes('Done.'));
    expect(existsSync(join(folder, 'yes.txt'))).toBe(true);
    await expect.poll(() => body(r.lastFrame())).toContain('● Ran touch yes.txt');
  });

  it("remembers \"don't ask again\" for the session, and /permissions lists it", async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch one.txt' } }], ['One.'], [{ tool: 'run_shell', input: { command: 'touch two.txt' } }], ['Two.']] });
    await say(r, 'one');
    await until(r, (f) => f.includes('don\'t ask again for "touch"'));
    await answer(r, '2');
    await until(r, (f) => f.includes('One.'));
    await say(r, 'two');
    await until(r, (f) => f.includes('Two.'));
    expect(existsSync(join(folder, 'two.txt'))).toBe(true);
    await say(r, '/permissions');
    await until(r, (f) => f.includes('Allowed without asking'));
    await expect.poll(() => body(r.lastFrame())).toMatch(/Allowed without asking {3}touch/);
  });

  it('takes Esc as No: nothing runs, the turn ends, and the next message says what to do instead', async () => {
    const { r, s, lastSent } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch no.txt' } }], ['Then I will not.']] });
    await say(r, 'make no.txt');
    await until(r, (f) => f.includes('Run this command?'));
    r.stdin.write(ESC);
    await until(r, (f) => f.includes('You said no'));
    await tick();
    expect(existsSync(join(folder, 'no.txt'))).toBe(false);
    expect(s.brains[0]!.sent).toHaveLength(1);
    await say(r, 'call it yes.txt instead');
    await until(r, (f) => f.includes('Then I will not.'));
    expect(lastSent()).toBe('call it yes.txt instead');
  });

  it('takes no answer from keys typed as it appears, only once they have been quiet', async () => {
    const { r } = app(touch('race.txt'));
    await say(r, 'make race.txt');
    await until(r, (f) => f.includes('Run this command?'));
    for (const key of ['2', 'a', '\r', '1', '\r']) {
      r.stdin.write(key);
      await new Promise((resolve) => setTimeout(resolve, ANSWER_GUARD_MS / 3));
    }
    await expect.poll(() => r.lastFrame()).toContain('Run this command?');
    expect(existsSync(join(folder, 'race.txt'))).toBe(false);
    await answer(r, '\r');
    await until(r, (f) => f.includes('Done.'));
    expect(existsSync(join(folder, 'race.txt'))).toBe(true);
  });

  it('guards each question anew, even the same command asked twice in a row', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch twice.txt' } }], [{ tool: 'run_shell', input: { command: 'touch twice.txt' } }], ['Twice.']] });
    await say(r, 'make it twice');
    await answer(r, '\r');
    await until(r, (f) => (f.match(/Ran touch twice\.txt/g) ?? []).length >= 1 && f.includes('Run this command?'));
    r.stdin.write('\r');
    await tick();
    await expect.poll(() => r.lastFrame()).toContain('Run this command?');
    await answer(r, '\r');
    await until(r, (f) => f.includes('Twice.'));
  });

  it('warns in red about a dangerous command and offers only to run it once', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'rm -rf build' } }], ['Gone.']] });
    await say(r, 'clean');
    await until(r, (f) => f.includes('Run this command?'));
    const shown = body(r.lastFrame());
    expect(shown).toContain('✗ This command deletes files recursively without asking');
    expect(shown).toContain('1. Yes, run once');
    expect(shown).toContain('2. No');
    expect(shown).not.toContain("don't ask again");
  });
});

describe('background shells under the input', () => {
  const server = (): FakeBrainScript => ({
    replies: [[{ tool: 'start_background_shell', input: { command: 'echo listening on 3000; sleep 30', label: 'dev server' } }], ['It is running.'], ['Noted.']],
  });

  it('show a row while running; Ctrl+B and Enter show the output; x stops it', async () => {
    const { r } = app(server());
    await say(r, 'start the server');
    await until(r, (f) => f.includes('It is running.'));
    await expect.poll(() => screen(r.lastFrame()).below.join('\n')).toMatch(/⠋|⠙|⠹|⠸|⠼|⠴|⠦|⠧|⠇|⠏/);
    await expect.poll(() => r.lastFrame()).toMatch(/ Shell · dev server · running \d+s/);
    r.stdin.write(CTRL_B);
    await until(r, (f) => f.includes('❯ ') && f.includes('enter to see output'));
    r.stdin.write('\r');
    await until(r, (f) => f.includes('    listening on 3000'));
    await expect.poll(() => r.lastFrame()).toContain('$ echo listening on 3000; sleep 30');
    r.stdin.write('x');
    await until(r, (f) => /Shell · dev server · stopped \(\d+s\)/.test(f));
    r.stdin.write(ESC);
    await until(r, (f) => !f.includes('listening on 3000'));
  });

  it('tell the model how a job ended with the next message', async () => {
    const { r, lastSent } = app({ replies: [[{ tool: 'start_background_shell', input: { command: 'sleep 1.5; echo built; exit 2', label: 'build' } }], ['Started.'], ['I see it failed.']] });
    await say(r, 'build it');
    await answer(r, '\r');
    await until(r, (f) => f.includes('Started.'));
    await until(r, (f) => /✗ Shell · build · exit 2/.test(f), 5000);
    await say(r, 'how did it go?');
    await until(r, (f) => f.includes('I see it failed.'));
    expect(lastSent()).toMatch(/^Background job bg-1 \(build\) ended: exit 2 \(\d+s\)\. read_background_output/);
    expect(lastSent()).toMatch(/how did it go\?$/);
  });

  it('are stopped on exit, and the summary says how many', async () => {
    const { r, report } = app(server());
    await say(r, 'start the server');
    await until(r, (f) => f.includes('It is running.'));
    r.stdin.write(CTRL_C);
    await tick();
    r.stdin.write(CTRL_C);
    await r.instance.waitUntilExit();
    expect(report().lines.map((l) => l.text)).toContain('Stopped 1 background job');
  });
});

describe('! commands', () => {
  it('mark the box with an amber ! and say it runs in the shell', async () => {
    const { r } = app({ replies: [] });
    await tick();
    r.stdin.write('!ls');
    await tick();
    const { box, below } = screen(r.lastFrame());
    expect(box[1]).toMatch(/^ {2}! ls *$/);
    expect(below[0]).toMatch(/^ {2}shell · enter to run/);
  });

  it('run in the shell without asking, and the next message carries what they printed', async () => {
    const { r, lastSent } = app({ replies: [['I see the greeting.']] });
    await say(r, '!echo hello there && touch bang.txt');
    await until(r, (f) => f.includes('  hello there'));
    await expect.poll(() => body(r.lastFrame())).toContain('! echo hello there && touch bang.txt');
    await until(r, () => existsSync(join(folder, 'bang.txt')));
    expect(existsSync(join(folder, 'bang.txt'))).toBe(true);
    await say(r, 'what did it say?');
    await until(r, (f) => f.includes('I see the greeting.'));
    expect(lastSent()).toContain('The user ran this in their own shell, in ~/shop:\n$ echo hello there && touch bang.txt\nhello there\n[exit 0]');
  });

  it('show a failure with its exit code', async () => {
    const { r } = app({ replies: [] });
    await say(r, '!echo broken >&2; exit 4');
    await until(r, (f) => /✗ exit 4 · \d+s/.test(f));
    await expect.poll(() => body(r.lastFrame())).toContain('  broken');
  });

  it('stop on Esc', async () => {
    const { r } = app({ replies: [] });
    await say(r, '!sleep 20');
    await until(r, (f) => f.includes('Running'));
    r.stdin.write(ESC);
    await until(r, (f) => /✗ stopped after \d+s/.test(f));
  });

  it('move Trimates with !cd, and come back in history', async () => {
    const { r } = app({ replies: [] });
    await say(r, '!cd src');
    await until(r, (f) => f.includes('Working directory: ~/shop/src'));
    await say(r, '!cd ~/.ssh');
    await until(r, (f) => f.includes('No such folder: ~/.ssh') || f.includes('Blocked'));
    r.stdin.write('\x1b[A');
    await tick();
    await expect.poll(() => screen(r.lastFrame()).box[1]).toMatch(/^ {2}! cd ~\/\.ssh *$/);
  });
});
