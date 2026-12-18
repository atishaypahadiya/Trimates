import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { TerminalInput } from '../term/terminal.js';
import { renderAt, screen, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { TerminalContext } from './screen.js';

afterEach(unmountAll);

const LONG = Array.from({ length: 30 }, (_, i) => `- line ${i + 1}`).join('\n');
const PGUP = '\x1b[5~';
const PGDN = '\x1b[6~';

async function withLongReply(terminal?: TerminalInput) {
  const s = services({}, { script: { replies: [[LONG], ['short']] } });
  const app = <App version="0.0.1" folder={FOLDER} services={s} />;
  const r = renderAt(terminal ? <TerminalContext.Provider value={terminal}>{app}</TerminalContext.Provider> : app, 80, 24);
  await tick();
  r.stdin.write('list');
  await tick();
  r.stdin.write('\r');
  await tick();
  await tick();
  return r;
}

const transcript = (r: Awaited<ReturnType<typeof withLongReply>>) => screen(r.lastFrame()).transcript;

describe('the screen', () => {
  it('shows the newest lines when the conversation is taller than the window', async () => {
    const r = await withLongReply();
    expect(transcript(r).at(-1)).toBe('    • line 30');
    expect(r.lastFrame().split('\n')).toHaveLength(24);
  });

  it('pages up and down through the conversation, and says what is below', async () => {
    const r = await withLongReply();
    r.stdin.write(PGUP);
    await tick();
    const up = transcript(r);
    expect(up).not.toContain('    • line 30');
    expect(up.at(-1)).toMatch(/^ {2}↓ \d+ more lines · PgDn$/);
    r.stdin.write(PGDN);
    await tick();
    expect(transcript(r).at(-1)).toBe('    • line 30');
  });

  it('stops at the top: the header is the first thing there is', async () => {
    const r = await withLongReply();
    for (let i = 0; i < 6; i++) r.stdin.write(PGUP);
    await tick();
    expect(transcript(r)[0]).toMatch(/^ {2}\S.*v0\.0\.1$/);
  });

  it('scrolls with the mouse wheel', async () => {
    const real = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, ref() {}, unref() {} });
    const terminal = new TerminalInput(real as unknown as NodeJS.ReadStream);
    const r = await withLongReply(terminal);
    terminal.emit('wheel', -1);
    await tick();
    expect(transcript(r).at(-1)).toBe('  ↓ 3 more lines · PgDn');
    terminal.emit('wheel', 1);
    await tick();
    expect(transcript(r).at(-1)).toBe('    • line 30');
  });

  it('snaps back to the bottom when new output arrives', async () => {
    const r = await withLongReply();
    r.stdin.write(PGUP);
    await tick();
    r.stdin.write('more');
    await tick();
    r.stdin.write('\r');
    await tick();
    await tick();
    expect(transcript(r).at(-1)).toBe('  ● short');
  });

  it('redraws cleanly when the window shrinks to 60 columns, and grows back', async () => {
    const r = await withLongReply();
    r.resize(60, 20);
    await tick();
    const narrow = r.lastFrame().split('\n');
    expect(narrow).toHaveLength(20);
    for (const line of narrow) expect([...line].length).toBeLessThanOrEqual(60);
    expect(screen(r.lastFrame()).box[0]!.trimEnd()).toHaveLength(59);
    r.resize(120, 30);
    await tick();
    expect(r.lastFrame().split('\n')).toHaveLength(30);
    expect(screen(r.lastFrame()).box[0]!.trimEnd()).toHaveLength(119);
  });
});
