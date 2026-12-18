import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { TerminalInput } from './terminal.js';

function input() {
  const raw: boolean[] = [];
  const real = Object.assign(new EventEmitter(), { setRawMode: (m: boolean) => raw.push(m), resume() {}, pause() {}, ref() {}, unref() {} });
  const t = new TerminalInput(real as unknown as NodeJS.ReadStream);
  const got: string[] = [];
  t.on('readable', () => got.push(t.read() ?? ''));
  const wheel: number[] = [];
  t.on('wheel', (d: number) => wheel.push(d));
  const focus: boolean[] = [];
  t.on('focus', (f: boolean) => focus.push(f));
  return { send: (s: string) => real.emit('data', Buffer.from(s)), got, wheel, focus, t, raw };
}

describe('the terminal input', () => {
  it('takes the mouse wheel out of the input, with or without modifier keys', () => {
    const i = input();
    i.send('\x1b[<64;10;5M\x1b[<65;10;5M\x1b[<68;1;1M');
    expect(i.wheel).toEqual([-1, 1, -1]);
    expect(i.got).toEqual([]);
  });

  it('takes focus reports out and remembers the last one', () => {
    const i = input();
    i.send('\x1b[O');
    i.send('a\x1b[Ib');
    expect(i.focus).toEqual([false, true]);
    expect(i.t.focused).toBe(true);
    expect(i.got).toEqual(['ab']);
  });

  it('passes every other key through unchanged, Escape and arrows included', () => {
    const i = input();
    for (const key of ['\x1b', '\x1b[A', '\x1b[5~', 'hello\r', '\x1b[13;2u']) i.send(key);
    expect(i.got).toEqual(['\x1b', '\x1b[A', '\x1b[5~', 'hello\r', '\x1b[13;2u']);
  });

  it('ignores clicks, which Trimates never asks for but a terminal may still send', () => {
    const i = input();
    i.send('\x1b[<0;3;4M\x1b[<0;3;4m');
    expect(i.got).toEqual([]);
    expect(i.wheel).toEqual([]);
  });

  it('takes the answer to the kitty keyboard query out, alone or among keys', () => {
    const i = input();
    i.send('\x1b[I\x1b[?0u');
    i.send('a\x1b[?1ub');
    expect(i.got).toEqual(['ab']);
  });

  it('takes out a report cut across two chunks, and passes on a cut-off start that turns out to be typed', async () => {
    vi.useFakeTimers();
    try {
      const i = input();
      i.send('x\x1b[');
      i.send('Iy\x1b[?');
      i.send('0u');
      expect(i.got).toEqual(['x', 'y']);
      expect(i.focus).toEqual([true]);
      i.send('\x1b[');
      await vi.advanceTimersByTimeAsync(60);
      expect(i.got).toEqual(['x', 'y', '\x1b[']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('knows the terminal speaks the kitty protocol when it answers the query, and not when it stays silent', async () => {
    const i = input();
    const written: string[] = [];
    const asked = i.t.kittyKeyboard(200, (text) => written.push(text));
    expect(written).toEqual(['\x1b[?u']);
    i.send('\x1b[?0u');
    expect(await asked).toBe(true);
    expect(await input().t.kittyKeyboard(20, (text) => written.push(text))).toBe(false);
    expect(written).toEqual(['\x1b[?u', '\x1b[?u']);
    expect(i.got).toEqual([]);
  });

  it('keeps raw mode on while held, whatever Ink asks, and gives Ink its last wish on release', () => {
    const i = input();
    i.t.hold();
    i.t.setRawMode(true);
    i.t.setRawMode(false);
    expect(i.raw).toEqual([true]);
    i.t.release();
    expect(i.raw).toEqual([true, false]);
    i.t.setRawMode(true);
    expect(i.raw).toEqual([true, false, true]);
  });
});
