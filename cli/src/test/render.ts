import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { render, type Instance } from 'ink';
import type { ReactElement } from 'react';

// ink-testing-library fixes the terminal at 100 columns; the header and the chat depend on the width.
class FakeStdout extends EventEmitter {
  frames: string[] = [];
  isTTY = true;
  constructor(public columns: number, public rows: number) {
    super();
  }
  // Ink resolves waitUntilExit only after a final empty write calls back.
  write = (frame: string, callback?: () => void) => {
    if (frame) this.frames.push(frame);
    callback?.();
    return true;
  };
}

class FakeStdin extends EventEmitter {
  isTTY = true;
  private data: string | null = null;
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
  read = () => {
    const { data } = this;
    this.data = null;
    return data;
  };
  write(data: string) {
    this.data = data;
    this.emit('readable');
    this.emit('data', data);
  }
}

const mounted: Instance[] = [];

// A test can give the stdin Ink reads, such as the TerminalInput the CLI puts between it and the terminal.
export function renderAt(tree: ReactElement, columns: number, rows = 40, input?: NodeJS.ReadStream) {
  const stdout = new FakeStdout(columns, rows);
  const stderr = new FakeStdout(columns, rows);
  const stdin = new FakeStdin();
  const instance = render(tree, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stderr as unknown as NodeJS.WriteStream,
    stdin: input ?? (stdin as unknown as NodeJS.ReadStream),
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  mounted.push(instance);
  return {
    instance,
    stdin,
    // Skip writes of control sequences alone, such as showing the cursor again on exit.
    // Every frame ever drawn, for checks that something never appeared at all.
    allFrames: () => [...stdout.frames, ...stderr.frames].join('\n'),
    drawn: () => stdout.frames.length,
    lastFrame: () => stdout.frames.filter((f) => f.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim() !== '').at(-1) ?? '',
    resize(newColumns: number, newRows = stdout.rows) {
      stdout.columns = newColumns;
      stdout.rows = newRows;
      stdout.emit('resize');
    },
  };
}

// Fakes a test keeps running until it ends, so a slow machine cannot see one finish before the screen it
// draws is checked; each is stopped once the test is over. A fake's program is in a folder of its own, the
// first on the PATH it gives or the one above it when that is a bin folder (Itten's script runs from the
// checkout beside it), and only a process whose command names that folder is stopped: one already gone can have
// its pid taken by another program.
type Kept = { calls: () => { pid: number; childPid?: number }[]; path: string };
const kept: Kept[] = [];

export function keepAlive<T extends Kept>(fake: T): T {
  kept.push(fake);
  return fake;
}

const commandOf = (pid: number) => spawnSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '';

export function unmountAll() {
  for (const instance of mounted.splice(0)) instance.unmount();
  for (const fake of kept.splice(0)) {
    const folder = fake.path.split(':')[0]!.replace(/\/bin$/, '');
    for (const call of fake.calls())
      for (const pid of [call.pid, call.childPid])
        if (pid && commandOf(pid).includes(folder))
          try {
            process.kill(pid, 'SIGKILL');
          } catch {}
  }
}

// Only the waits below poll with it: a test that sleeps a fixed step instead reads a frame that may not have come yet.
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

// Until the screen shows what is wanted and nothing new has been drawn for quietMs: a frame that matches can
// still be followed by one drawn mid-change, and an effect of the last render (a selection dropped on resize)
// runs only after its frame is out. It hands back the last frame either way, so only the waits below, which
// check what it hands back, use it. It keeps time by the monotonic clock, which a test that fakes Date
// leaves running.
async function settled(r: { lastFrame: () => string }, shown: (frame: string) => boolean, { quietMs, ms }: { quietMs: number; ms: number }) {
  const start = performance.now();
  // Two spinners that turn half a step apart leave no quiet between them, so a turn alone is not a new frame.
  const still = () => r.lastFrame().replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋');
  let last = still();
  let since = performance.now();
  while (performance.now() - start < ms) {
    await tick();
    if (still() !== last) {
      last = still();
      since = performance.now();
    } else if (performance.now() - since >= quietMs && shown(r.lastFrame())) return r.lastFrame();
  }
  return r.lastFrame();
}

// The one way a screen test waits and acts, so none checks or types into a frame from before the one it waits
// on. A spinner turns every 100ms: 60ms of quiet falls between two of its frames, and anything slower than a
// spinner has finished drawing.
export const QUIET_MS = 60;
// Far past what any screen takes, so only a screen that never comes runs it out: a busy runner is slow, not wrong.
export const SHOWS_MS = 10_000;
// A test that waits with these needs this long, its own timeout.
export const SCREEN_TEST_MS = 30_000;

type Shown = string | RegExp | ((frame: string) => boolean);
const matches = (shown: Shown) => (frame: string) => (typeof shown === 'string' ? frame.includes(shown) : shown instanceof RegExp ? shown.test(frame) : shown(frame));

type Screen = { lastFrame: () => string; drawn: () => number; stdin: { write: (s: string) => unknown } };

// The screen once it shows what is wanted and has been quiet QUIET_MS. One that never comes fails the test with
// the last frame, rather than handing a frame from before it to the check.
export async function shows(r: Screen, shown: Shown, ms = SHOWS_MS): Promise<string> {
  const frame = await settled(r, matches(shown), { quietMs: QUIET_MS, ms });
  if (!matches(shown)(frame)) throw new Error(`The screen did not show ${typeof shown === 'function' ? 'what was waited for' : String(shown)} within ${ms}ms. It last showed:\n${frame}`);
  return frame;
}

// Keys for a screen once shows has it: one typed before, while the last step is still drawing, can be lost.
// The footer's mode, drawn with the input once the screen takes keys.
export const READY = /^ {2}▸{1,2} (ask on writes|auto mode on|read-only)/m;

export async function at(r: Screen, shown: Shown, ...keys: string[]): Promise<string> {
  const frame = await shows(r, shown);
  for (const key of keys) {
    r.stdin.write(key);
    await tick();
  }
  return frame;
}

// An answer to a box that takes none until the keys have been quiet guardMs, a time nothing on the screen
// marks. The key goes once the box has been up that long, and again if the box is still up after it, as when
// a slow machine starts the guard after it draws the box: what decides is that the box went, not the timer.
const TRIES = 3;
export async function answer(r: Screen, box: Shown, guardMs: number, key = '\r'): Promise<void> {
  for (let tries = 0; tries < TRIES; tries++) {
    await shows(r, box);
    await new Promise((resolve) => setTimeout(resolve, guardMs + 50));
    r.stdin.write(key);
    const after = await settled(r, (f) => !matches(box)(f), { quietMs: QUIET_MS, ms: guardMs * 2 });
    if (!matches(box)(after)) return;
  }
  throw new Error(`The box ${String(box)} took no answer in ${TRIES} tries. It last showed:\n${r.lastFrame()}`);
}

// The full-screen layout: the conversation from the top, then the input between its two rules, then
// what is under it. box holds the top rule, the input lines and the bottom rule.
export function screen(frame: string) {
  const lines = frame.split('\n');
  const rules = lines.flatMap((l, i) => (/^ {2}─{20,}$/.test(l.trimEnd()) ? [i] : []));
  const top = rules.at(-2) ?? lines.length;
  const bottom = rules.at(-1) ?? lines.length;
  const transcript = lines.slice(0, top);
  while (transcript.length && transcript.at(-1)!.trim() === '') transcript.pop();
  return { lines, transcript, box: lines.slice(top, bottom + 1), below: lines.slice(bottom + 1) };
}

// The header runs to its first blank line.
const afterHeader = (lines: string[]) => {
  const blank = lines.findIndex((l) => l.trim() === '');
  return blank === -1 ? [] : lines.slice(blank + 1);
};

// What the conversation shows under the header.
export const body = (frame: string) => afterHeader(screen(frame).transcript).join('\n');

// A screen drawn under the header, without the blank rows that push it to the bottom of the window.
export function panel(frame: string) {
  const lines = afterHeader(frame.split('\n'));
  while (lines.length && lines[0]!.trim() === '') lines.shift();
  return lines.join('\n');
}
