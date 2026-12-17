import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { TerminalInput } from './terminal.js';

function input() {
  const real = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, ref() {}, unref() {} });
  const t = new TerminalInput(real as unknown as NodeJS.ReadStream);
  const got: string[] = [];
  t.on('readable', () => got.push(t.read() ?? ''));
  const wheel: number[] = [];
  t.on('wheel', (d: number) => wheel.push(d));
  const focus: boolean[] = [];
  t.on('focus', (f: boolean) => focus.push(f));
  return { send: (s: string) => real.emit('data', Buffer.from(s)), got, wheel, focus, t };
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
});
