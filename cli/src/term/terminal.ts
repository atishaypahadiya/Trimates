import { EventEmitter } from 'node:events';
import { writeSync } from 'node:fs';

// Mouse reports (wheel only, in SGR form) and focus reports. Trimates turns these on itself, so it
// turns them off on every way out.
export const MOUSE_ON = '\x1b[?1000h\x1b[?1006h';
export const MOUSE_OFF = '\x1b[?1006l\x1b[?1000l';
export const FOCUS_ON = '\x1b[?1004h';
export const FOCUS_OFF = '\x1b[?1004l';
// Line wrapping, off while Trimates draws. On a resize Ink draws one frame at the old width before
// React has the new one; with wrapping on, its long lines wrap, the frame outgrows the screen and its
// top rows scroll away for good. With wrapping off they are cut at the edge and the next frame is right.
export const AUTOWRAP_OFF = '\x1b[?7l';
export const AUTOWRAP_ON = '\x1b[?7h';

// eslint-disable-next-line no-control-regex
const MOUSE = /\x1b\[<(\d+);\d+;\d+[Mm]/g;
// eslint-disable-next-line no-control-regex
const FOCUS = /\x1b\[([IO])/g;
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;
const MODIFIERS = 4 | 8 | 16;

// Stands between the terminal and Ink: takes the mouse wheel and focus reports out of the input,
// so they never reach Ink as keys, and passes everything else through unchanged.
export class TerminalInput extends EventEmitter {
  readonly isTTY = true;
  readonly isRawModeSupported = true;
  focused: boolean | undefined;
  private buffer: string | null = null;

  constructor(private readonly real: NodeJS.ReadStream) {
    super();
    real.on('data', this.receive);
  }

  receive = (chunk: Buffer | string) => {
    let text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    text = text.replace(MOUSE, (_, button: string) => {
      const b = Number(button) & ~MODIFIERS;
      if (b === WHEEL_UP) this.emit('wheel', -1);
      else if (b === WHEEL_DOWN) this.emit('wheel', 1);
      return '';
    });
    text = text.replace(FOCUS, (_, state: string) => {
      this.focused = state === 'I';
      this.emit('focus', this.focused);
      return '';
    });
    if (!text) return;
    this.buffer = (this.buffer ?? '') + text;
    this.emit('readable');
  };

  // A bell, and a desktop notification where the terminal shows OSC 9 (iTerm2, WezTerm, Ghostty); others ignore it.
  notify(message: string) {
    writeNow(`\x07\x1b]9;${message.replace(/[\x00-\x1f\x7f]/g, ' ')}\x07`);
  }

  read = () => {
    const out = this.buffer;
    this.buffer = null;
    return out;
  };
  setRawMode(mode: boolean) {
    this.real.setRawMode?.(mode);
    return this;
  }
  setEncoding() {
    return this;
  }
  resume() {
    this.real.resume();
    return this;
  }
  pause() {
    this.real.pause();
    return this;
  }
  ref() {
    this.real.ref();
    return this;
  }
  unref() {
    this.real.unref();
    return this;
  }
}

// Synchronous, so it still runs from an exit handler.
export function writeNow(text: string) {
  try {
    writeSync(1, text);
  } catch {}
}
