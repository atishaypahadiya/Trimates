import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { type MouseEvent, TerminalInput } from './terminal.js';

function input() {
  const raw: boolean[] = [];
  const real = Object.assign(new EventEmitter(), { setRawMode: (m: boolean) => raw.push(m), resume() {}, pause() {}, ref() {}, unref() {} });
  const written: string[] = [];
  const t = new TerminalInput(real as unknown as NodeJS.ReadStream, (text) => written.push(text));
  const got: string[] = [];
  t.on('readable', () => got.push(t.read() ?? ''));
  const wheel: number[] = [];
  t.on('wheel', (d: number) => wheel.push(d));
  const focus: boolean[] = [];
  t.on('focus', (f: boolean) => focus.push(f));
  const mouse: MouseEvent[] = [];
  t.on('mouse', (m: MouseEvent) => mouse.push(m));
  return { send: (s: string) => real.emit('data', Buffer.from(s)), got, wheel, focus, mouse, written, t, raw };
}

describe('the terminal input', () => {
  it('tells a reader that starts listening late what came before it, once, and without the reports', async () => {
    const real = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, ref() {}, unref() {} });
    const t = new TerminalInput(real as unknown as NodeJS.ReadStream, () => {});
    real.emit('data', Buffer.from('\x1b[?0ua\x1b[Ib\x1b[<0;3;3M'));
    const got: string[] = [];
    t.on('readable', () => got.push(t.read() ?? ''));
    await new Promise((resolve) => setImmediate(resolve));
    expect(got).toEqual(['ab']);
    t.on('readable', () => got.push(t.read() ?? ''));
    await new Promise((resolve) => setImmediate(resolve));
    expect(got).toEqual(['ab']);
  });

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

  it('passes every other key through unchanged, arrows included', () => {
    const i = input();
    for (const key of ['\x1b[A', '\x1b[5~', 'hello\r', '\x1b[13;2u', '\x1bb']) i.send(key);
    expect(i.got).toEqual(['\x1b[A', '\x1b[5~', 'hello\r', '\x1b[13;2u', '\x1bb']);
  });

  it('passes Escape on alone after a moment, in case it was the start of a mouse report', () => {
    vi.useFakeTimers();
    try {
      const i = input();
      i.send('\x1b');
      expect(i.got).toEqual([]);
      vi.advanceTimersByTime(60);
      expect(i.got).toEqual(['\x1b']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns left-button presses, drags and releases into mouse events, at 0-based cells', () => {
    const i = input();
    i.send('\x1b[<0;3;4M\x1b[<32;5;4M\x1b[<36;6;5M\x1b[<0;6;5m');
    expect(i.mouse).toEqual([
      { kind: 'press', col: 2, row: 3 },
      { kind: 'drag', col: 4, row: 3 },
      { kind: 'drag', col: 5, row: 4 },
      { kind: 'release', col: 5, row: 4 },
    ]);
    expect(i.got).toEqual([]);
    expect(i.wheel).toEqual([]);
  });

  it('drops the middle and right buttons and motion with no button, and lets none of it through', () => {
    const i = input();
    i.send('\x1b[<1;3;4M\x1b[<2;3;4M\x1b[<2;3;4m\x1b[<35;9;9M');
    expect(i.mouse).toEqual([]);
    expect(i.got).toEqual([]);
  });

  it('puts a report together when it arrives in pieces, wherever it was cut, the Escape included', () => {
    const packet = '\x1b[<0;12;7M';
    for (let cut = 1; cut < packet.length; cut++) {
      const i = input();
      i.send(`a${packet.slice(0, cut)}`);
      i.send(`${packet.slice(cut)}b`);
      expect(i.mouse, `cut at ${cut}`).toEqual([{ kind: 'press', col: 11, row: 6 }]);
      expect(i.got.join(''), `cut at ${cut}`).toBe('ab');
    }
  });

  it('still puts a report together when its wait ran out while the rest was already on its way', () => {
    vi.useFakeTimers();
    try {
      const i = input();
      i.send('\x1b[<0;12;');
      // The wait ends in a busy moment, before the event loop has read the next chunk.
      vi.advanceTimersToNextTimer();
      i.send('7M');
      vi.runAllTimers();
      expect(i.mouse).toEqual([{ kind: 'press', col: 11, row: 6 }]);
      expect(i.got).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits longer for the rest of a report it has the start of, since no key begins that way', () => {
    vi.useFakeTimers();
    try {
      const i = input();
      i.send('\x1b[<0;12;');
      vi.advanceTimersByTime(500);
      i.send('7M');
      expect(i.mouse).toEqual([{ kind: 'press', col: 11, row: 6 }]);
      expect(i.got).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('types none of a report whose Escape went on as a key before the rest arrived', () => {
    vi.useFakeTimers();
    try {
      for (const [first, rest] of [
        ['\x1b', '[<32;20;5M'],
        ['\x1b[', '<32;20;5M'],
      ]) {
        const i = input();
        i.send(first!);
        vi.runAllTimers();
        expect(i.got).toEqual([first]);
        vi.advanceTimersByTime(200);
        i.send(`${rest}x`);
        expect(i.mouse).toEqual([{ kind: 'drag', col: 19, row: 4 }]);
        expect(i.got).toEqual([first, 'x']);
      }
      // Later, the same characters are typing again.
      const i = input();
      i.send('\x1b');
      vi.runAllTimers();
      vi.advanceTimersByTime(600);
      i.send('[<32;20;5M');
      expect(i.mouse).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('while the button is down, holds an Escape for the next report, and passes it on first if it was the key', () => {
    vi.useFakeTimers();
    try {
      const i = input();
      const order: string[] = [];
      i.t.on('readable', () => order.push('key'));
      i.t.on('mouse', (m: MouseEvent) => order.push(m.kind));
      i.send('\x1b[<0;3;4M\x1b');
      vi.advanceTimersByTime(300);
      i.send('[<32;5;4M');
      expect(i.got).toEqual([]);
      i.send('\x1b');
      vi.advanceTimersByTime(300);
      i.send('\x1b[<0;5;4m');
      expect(i.got).toEqual(['\x1b']);
      expect(order).toEqual(['press', 'drag', 'key', 'release']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends a copy to the terminal clipboard as OSC 52', () => {
    const i = input();
    i.t.copy('héllo\nworld');
    expect(i.written).toEqual([`\x1b]52;c;${Buffer.from('héllo\nworld').toString('base64')}\x07`]);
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
