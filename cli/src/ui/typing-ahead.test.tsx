import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { TerminalInput } from '../term/terminal.js';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(() => unmountAll());

const CTRL_C = '\x03';
const PLACEHOLDER = 'Ask Trimates anything';
const typed = (frame: string) => (screen(frame).box[1] ?? '').trimEnd();
const notice = (frame: string) => screen(frame).below[0] ?? '';

const app = (stdin?: NodeJS.ReadStream) => renderAt(<App version="0.0.1" folder={FOLDER} services={services()} onReport={() => {}} />, 80, 24, stdin);

// Keys that come faster than the screen redraws, as a quick typist or a loaded machine sends them.
describe('keys typed ahead of the screen', () => {
  for (const [how, send] of [
    ['in the same read as Ctrl+C', (r: ReturnType<typeof app>) => r.stdin.write(`${CTRL_C}next`)],
    ['in the read right after it', (r: ReturnType<typeof app>) => (r.stdin.write(CTRL_C), r.stdin.write('next'))],
  ] as const) {
    it(`keeps what is typed right after Ctrl+C, ${how}, in the box it emptied`, async () => {
      const r = app();
      await at(r, PLACEHOLDER, 'half a thought');
      await shows(r, (f) => typed(f) === '  > half a thought');
      send(r);
      const frame = await shows(r, (f) => /press Ctrl\+C again to exit/.test(notice(f)) && typed(f) === '  > next');
      expect(screen(frame).box).toHaveLength(3);
      r.stdin.write(CTRL_C);
      await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
    }, SCREEN_TEST_MS);
  }

  it('shows a key typed before the box read any, without waiting for another, and none of the reports around it', async () => {
    const keyboard = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, ref() {}, unref() {} });
    const terminal = new TerminalInput(keyboard as unknown as NodeJS.ReadStream, () => {});
    // The kitty answer, a focus report and a click come with the key, and a paste right after, all before Ink listens.
    keyboard.emit('data', Buffer.from('\x1b[?0u\x1b[Ix\x1b[<0;3;3M\x1b[<0;3;3m\x1b[200~ and a paste\x1b[201~'));
    const r = app(terminal as unknown as NodeJS.ReadStream);
    await shows(r, (f) => typed(f) === '  > x and a paste');
    expect(r.allFrames()).not.toMatch(/\[\?\d*u|\[[IO]|\[<\d|20[01]~/);
  }, SCREEN_TEST_MS);
});
