import { EventEmitter } from 'node:events';
import { writeSync } from 'node:fs';

// Mouse reports in SGR form, presses, releases and drags with a button held (1002) as well as the wheel,
// and focus reports. Trimates turns these on itself, so it turns them off on every way out.
export const MOUSE_ON = '\x1b[?1000h\x1b[?1002h\x1b[?1006h';
export const MOUSE_OFF = '\x1b[?1006l\x1b[?1002l\x1b[?1000l';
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
const MOUSE = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g;
// eslint-disable-next-line no-control-regex
const FOCUS = /\x1b\[([IO])/g;
// The answer to the kitty keyboard query: CSI ? flags u.
// eslint-disable-next-line no-control-regex
const KITTY_REPLY = /\x1b\[\?\d*u/g;
// The start of a report cut off at the end of a chunk. A lone Escape at the end is held too, for at most
// PARTIAL_MS: it may be the first byte of a mouse report whose rest is in the next chunk, and passed on
// as a key it would stop the reply. An Escape pressed alone goes on after that short wait.
// eslint-disable-next-line no-control-regex
const PARTIAL = /\x1b(?:\[(?:<[\d;]*|\?\d*)?)?$/;
const PARTIAL_MS = 50;
// No key starts with ESC [ <, so the start of a mouse report can wait much longer for its rest.
const MOUSE_PARTIAL_MS = 1000;
// The rest of a report that comes this soon after its Escape (or ESC [) was passed on as a key is still
// a report: on a loaded machine the two halves can arrive further apart than PARTIAL_MS.
const ORPHAN_MS = 500;
// eslint-disable-next-line no-control-regex
const MOUSE_AT_START = /^\x1b\[<\d+;\d+;\d+[Mm]/;
const WHEEL = 64;
const MOTION = 32;
const LEFT = 0;

// A left-button press, a drag with it held, or its release, at a 0-based column and row of the window.
export type MouseEvent = { kind: 'press' | 'drag' | 'release'; col: number; row: number };

// Stands between the terminal and Ink: takes mouse reports, focus reports and the kitty keyboard
// answer out of the input, so they never reach Ink as keys, and passes everything else through unchanged.
export class TerminalInput extends EventEmitter {
  readonly isTTY = true;
  readonly isRawModeSupported = true;
  focused: boolean | undefined;
  private buffer: string | null = null;
  private partial = '';
  private partialTimer: NodeJS.Timeout | undefined;
  private partialFlush: NodeJS.Immediate | undefined;
  private flushed: { text: string; at: number } | undefined;
  // The left button is down: reports keep coming until it is released.
  private buttonDown = false;
  private held = false;
  private inkRaw = false;
  private kittyWaiter: (() => void) | undefined;

  constructor(
    private readonly real: NodeJS.ReadStream,
    private readonly write: (text: string) => void = writeNow,
  ) {
    super();
    real.on('data', this.receive);
    // Ink reads only when told there is something to read, and starts listening a moment after it first draws:
    // keys that came before then would wait for the next key and land with it, so it hears of them once it listens.
    this.on('newListener', (event) => {
      if (event === 'readable') process.nextTick(() => this.buffer !== null && this.emit('readable'));
    });
  }

  receive = (chunk: Buffer | string) => {
    clearTimeout(this.partialTimer);
    clearImmediate(this.partialFlush);
    let text = this.partial + (typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
    this.partial = '';
    // Put a report back together with the part of it already passed on, so none of it is typed; the
    // part passed on had its effect as a key, which is all that is lost.
    const flushed = this.flushed;
    this.flushed = undefined;
    if (flushed && Date.now() - flushed.at < ORPHAN_MS) {
      const joined = flushed.text + text;
      const m = MOUSE_AT_START.exec(joined);
      if (m && m[0].length > flushed.text.length) text = joined;
    }
    // An Escape held for the next report that did not come: it was the key, and goes on first, before the
    // report that came instead, so Escape can still cancel a drag.
    if (text.startsWith('\x1b\x1b')) {
      this.pass('\x1b');
      text = text.slice(1);
    }
    const cut = PARTIAL.exec(text);
    if (cut) {
      this.partial = cut[0];
      text = text.slice(0, cut.index);
    }
    text = text.replace(KITTY_REPLY, () => {
      this.kittyWaiter?.();
      return '';
    });
    text = text.replace(MOUSE, (_, button: string, x: string, y: string, final: string) => {
      const b = Number(button);
      // The low two bits name the button, the next three the modifier keys, then motion and wheel.
      if (b & WHEEL) {
        if ((b & 3) === 0) this.emit('wheel', -1);
        else if ((b & 3) === 1) this.emit('wheel', 1);
        return '';
      }
      if ((b & 3) !== LEFT) return '';
      const kind = final === 'm' ? 'release' : b & MOTION ? 'drag' : 'press';
      this.buttonDown = kind !== 'release';
      this.emit('mouse', { kind, col: Number(x) - 1, row: Number(y) - 1 } satisfies MouseEvent);
      return '';
    });
    text = text.replace(FOCUS, (_, state: string) => {
      this.focused = state === 'I';
      this.emit('focus', this.focused);
      return '';
    });
    this.pass(text);
    // Set after the reports before it are read, so a press in the same chunk counts.
    if (this.partial) this.holdPartial();
  };

  // Not a report after all, such as Alt+[: it goes on as typed. Timers run before reads in each turn of
  // the event loop, so after a busy moment (a long redraw) the rest may already be waiting: one more turn
  // lets it be read first. While the button is down another report is on its way, so an Escape is most
  // likely its start and waits as long as one.
  private holdPartial() {
    const long = this.partial.startsWith('\x1b[<') || (this.partial === '\x1b' && this.buttonDown);
    this.partialTimer = setTimeout(
      () => {
        this.partialFlush = setImmediate(() => {
          const held = this.partial;
          this.partial = '';
          this.flushed = { text: held, at: Date.now() };
          this.pass(held);
        });
      },
      long ? MOUSE_PARTIAL_MS : PARTIAL_MS,
    );
  }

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
  kittyKeyboard(timeoutMs = 200, write: (text: string) => void = this.write): Promise<boolean> {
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
    this.write(`\x07\x1b]9;${message.replace(/[\x00-\x1f\x7f]/g, ' ')}\x07`);
  }

  // The terminal's own clipboard (OSC 52), which reaches the Mac's even over SSH, in iTerm2, Ghostty,
  // WezTerm, kitty and VS Code; terminals without it ignore the sequence.
  copy(text: string) {
    this.write(`\x1b]52;c;${Buffer.from(text, 'utf8').toString('base64')}\x07`);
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
