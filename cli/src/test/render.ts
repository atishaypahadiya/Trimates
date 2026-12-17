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

// The full-screen layout: the conversation from the top, the input box and its rows at the bottom.
export function screen(frame: string) {
  const lines = frame.split('\n');
  const top = lines.findLastIndex((l) => l.startsWith('╭'));
  const transcript = lines.slice(0, top);
  while (transcript.length && transcript.at(-1) === '') transcript.pop();
  return { lines, transcript, box: lines.slice(top, top + 3), below: lines.slice(top + 3) };
}

// What the conversation shows under the header.
export const body = (frame: string) => screen(frame).transcript.slice(11).join('\n');

// A screen drawn under the header, without the blank rows that push it to the bottom of the window.
export function panel(frame: string) {
  const lines = frame.split('\n').slice(10);
  while (lines.length && lines[0] === '') lines.shift();
  return lines.join('\n');
}
