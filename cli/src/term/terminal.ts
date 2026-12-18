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
export const ENTER_ALT = '\x1b[?1049h';
export const CLEAR_HOME = '\x1b[2J\x1b[H';
const KITTY_QUERY = '\x1b[?u';

// eslint-disable-next-line no-control-regex
const MOUSE = /\x1b\[<(\d+);\d+;\d+[Mm]/g;
// eslint-disable-next-line no-control-regex
const FOCUS = /\x1b\[([IO])/g;
// The answer to the kitty keyboard query: CSI ? flags u.
// eslint-disable-next-line no-control-regex
const KITTY_REPLY = /\x1b\[\?\d*u/g;
// The start of a report cut off at the end of a chunk; a lone Escape is a key and is never held.
// eslint-disable-next-line no-control-regex
const PARTIAL = /\x1b\[(?:<[\d;]*|\?\d*)?$/;
const PARTIAL_MS = 50;
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;
const MODIFIERS = 4 | 8 | 16;

// Stands between the terminal and Ink: takes the mouse wheel, focus reports and the kitty keyboard
// answer out of the input, so they never reach Ink as keys, and passes everything else through unchanged.
export class TerminalInput extends EventEmitter {
  readonly isTTY = true;
  readonly isRawModeSupported = true;
  focused: boolean | undefined;
  private buffer: string | null = null;
  private partial = '';
  private partialTimer: NodeJS.Timeout | undefined;
  private held = false;
  private inkRaw = false;
  private kittyWaiter: (() => void) | undefined;

  constructor(private readonly real: NodeJS.ReadStream) {
    super();
    real.on('data', this.receive);
  }

  receive = (chunk: Buffer | string) => {
    clearTimeout(this.partialTimer);
    let text = this.partial + (typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
    this.partial = '';
    const cut = PARTIAL.exec(text);
    if (cut) {
      this.partial = cut[0];
      text = text.slice(0, cut.index);
      // Not a report after all, such as Alt+[: it goes on as typed.
      this.partialTimer = setTimeout(() => {
        const held = this.partial;
        this.partial = '';
        this.pass(held);
      }, PARTIAL_MS);
    }
    text = text.replace(KITTY_REPLY, () => {
      this.kittyWaiter?.();
      return '';
    });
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
    this.pass(text);
  };

  private pass(text: string) {
    if (!text) return;
    this.buffer = (this.buffer ?? '') + text;
    this.emit('readable');
  }

  // Raw mode from before the first byte Trimates writes until after the last: a terminal answers some of
  // those bytes, and with echo still on the answer would be printed on the screen as ^[[I or ^[[?0u.
  // Ink turns raw mode off and on as its input hooks come and go; while held, only the real switch counts.
  hold() {
    this.held = true;
    this.real.setRawMode?.(true);
  }
  release() {
    if (!this.held) return;
    this.held = false;
    this.real.setRawMode?.(this.inkRaw);
  }

  // Whether the terminal speaks the kitty keyboard protocol: it answers the query, or says nothing in time.
  kittyKeyboard(timeoutMs = 200, write: (text: string) => void = writeNow): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.kittyWaiter = undefined;
        resolve(false);
      }, timeoutMs);
      this.kittyWaiter = () => {
        clearTimeout(timer);
        this.kittyWaiter = undefined;
        resolve(true);
      };
      write(KITTY_QUERY);
    });
  }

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
    this.inkRaw = mode;
    if (!this.held) this.real.setRawMode?.(mode);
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
