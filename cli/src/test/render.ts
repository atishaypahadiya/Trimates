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

export function renderAt(tree: ReactElement, columns: number, rows = 40) {
  const stdout = new FakeStdout(columns, rows);
  const stderr = new FakeStdout(columns, rows);
  const stdin = new FakeStdin();
  const instance = render(tree, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stderr as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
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

export function unmountAll() {
  for (const instance of mounted.splice(0)) instance.unmount();
}

export const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

// For what waits on something outside the frame, such as a provider's answer: a fixed tick is too short on a slow machine.
export async function until(r: { lastFrame: () => string }, shown: (frame: string) => boolean, ms = 2000) {
  for (const start = Date.now(); !shown(r.lastFrame()) && Date.now() - start < ms; ) await tick();
  return r.lastFrame();
}

// For a check on the whole screen: until it shows what is wanted and nothing new has been drawn for quietMs.
// A frame that matches can still be followed by one drawn mid-change, and an effect of the last render
// (a selection dropped on resize) runs only after its frame is out.
export async function settled(r: { lastFrame: () => string; drawn: () => number }, shown: (frame: string) => boolean, { quietMs = 150, ms = 4000 } = {}) {
  const start = Date.now();
  let count = r.drawn();
  let since = Date.now();
  while (Date.now() - start < ms) {
    await tick();
    if (r.drawn() !== count) {
      count = r.drawn();
      since = Date.now();
    } else if (Date.now() - since >= quietMs && shown(r.lastFrame())) return r.lastFrame();
  }
  return r.lastFrame();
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
