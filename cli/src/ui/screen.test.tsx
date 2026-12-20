import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { TerminalInput } from '../term/terminal.js';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { TerminalContext } from './screen.js';

afterEach(unmountAll);

const LONG = Array.from({ length: 30 }, (_, i) => `- line ${i + 1}`).join('\n');
const PGUP = '\x1b[5~';
const PGDN = '\x1b[6~';
const LAST = '    • line 30';
const BELOW = /↓ \d+ more lines · PgDn/;
const typed = (frame: string) => (screen(frame).box[1] ?? '').trimEnd();

async function withLongReply(terminal?: TerminalInput) {
  const s = services({}, { script: { replies: [[LONG], ['short']] } });
  const app = <App version="0.0.1" folder={FOLDER} services={s} />;
  const r = renderAt(terminal ? <TerminalContext.Provider value={terminal}>{app}</TerminalContext.Provider> : app, 80, 24);
  await at(r, 'Ask Trimates anything', 'list');
  await at(r, (f) => typed(f) === '  > list', '\r');
  await shows(r, LAST);
  return r;
}

const transcript = (frame: string) => screen(frame).transcript;

describe('the screen', () => {
  it('shows the newest lines when the conversation is taller than the window', async () => {
    const r = await withLongReply();
    const frame = await shows(r, LAST);
    expect(transcript(frame).at(-1)).toBe(LAST);
    expect(frame.split('\n')).toHaveLength(24);
  }, SCREEN_TEST_MS);

  it('pages up and down through the conversation, and says what is below', async () => {
    const r = await withLongReply();
    await at(r, LAST, PGUP);
    const up = transcript(await shows(r, BELOW));
    expect(up).not.toContain(LAST);
    expect(up.at(-1)).toMatch(/^ {2}↓ \d+ more lines · PgDn$/);
    await at(r, BELOW, PGDN);
    expect(transcript(await shows(r, LAST)).at(-1)).toBe(LAST);
  }, SCREEN_TEST_MS);

  it('stops at the top: the header is the first thing there is', async () => {
    const r = await withLongReply();
    await shows(r, LAST);
    for (let i = 0; i < 6; i++) r.stdin.write(PGUP);
    expect(transcript(await shows(r, 'v0.0.1'))[0]).toMatch(/^ {2}\S.*v0\.0\.1$/);
  }, SCREEN_TEST_MS);

  it('scrolls with the mouse wheel', async () => {
    const real = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, ref() {}, unref() {} });
    const terminal = new TerminalInput(real as unknown as NodeJS.ReadStream);
    const r = await withLongReply(terminal);
    terminal.emit('wheel', -1);
    expect(transcript(await shows(r, BELOW)).at(-1)).toBe('  ↓ 3 more lines · PgDn');
    terminal.emit('wheel', 1);
    expect(transcript(await shows(r, LAST)).at(-1)).toBe(LAST);
  }, SCREEN_TEST_MS);

  it('snaps back to the bottom when new output arrives', async () => {
    const r = await withLongReply();
    await at(r, LAST, PGUP);
    await at(r, BELOW, 'more');
    await at(r, (f) => typed(f) === '  > more', '\r');
    expect(transcript(await shows(r, '● short')).at(-1)).toBe('  ● short');
  }, SCREEN_TEST_MS);

  it('redraws cleanly when the window shrinks to 60 columns, and grows back', async () => {
    const r = await withLongReply();
    r.resize(60, 20);
    const small = await shows(r, (f) => f.split('\n').length === 20);
    const narrow = small.split('\n');
    expect(narrow).toHaveLength(20);
    for (const line of narrow) expect([...line].length).toBeLessThanOrEqual(60);
    expect(screen(small).box[0]!.trimEnd()).toHaveLength(59);
    r.resize(120, 30);
    const big = await shows(r, (f) => f.split('\n').length === 30);
    expect(big.split('\n')).toHaveLength(30);
    expect(screen(big).box[0]!.trimEnd()).toHaveLength(119);
  }, SCREEN_TEST_MS);
});
