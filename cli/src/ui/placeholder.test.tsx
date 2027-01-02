import { afterEach, describe, expect, it } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll, READY } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { placeholderFor } from './chat.js';

afterEach(unmountAll);

const PLACEHOLDER = '  > Ask Trimates anything, or type / for commands';
const box = (frame: string) => screen(frame).box[1];
const boxHas = (text: string) => (frame: string) => box(frame)?.includes(text) ?? false;

function chat(script = {}) {
  const s = services({}, { script });
  return renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 30);
}

describe('the empty box', () => {
  it('invites a first question, from the fourth column, with the cursor on its first letter', async () => {
    const r = chat();
    // The cursor block takes the place of the A, so nothing moves right.
    expect(box(await shows(r, READY))).toBe(PLACEHOLDER);
  }, SCREEN_TEST_MS);

  it('goes at the first key and comes back when the box is empty again', async () => {
    const r = chat();
    await at(r, READY, 'w');
    expect(box(await at(r, (f) => !boxHas('Ask')(f), '\x7f'))).toBe('  > w');
    expect(box(await shows(r, boxHas('Ask')))).toBe(PLACEHOLDER);
  }, SCREEN_TEST_MS);

  it('after a lone !, says where the command would run', async () => {
    const r = chat();
    await at(r, READY, '!');
    expect(box(await at(r, boxHas('!'), 'l'))).toBe('  ! run shell command in ~/projects/shop');
    expect(box(await shows(r, boxHas('l')))).toBe('  ! l');
  }, SCREEN_TEST_MS);

  it('while a reply runs, offers to queue; with a queue, says how to edit it; once going, says nothing', async () => {
    // Parts far enough apart that a slow machine still queues the second message before the first reply ends.
    const r = chat({ delayMs: 400, replies: [['one ', 'two ', 'three'], ['next']] });
    await at(r, READY, 'first\r');
    expect(box(await at(r, 'esc to interrupt', 'second\r'))).toBe('  > Type to queue a follow-up message...');
    expect(box(await shows(r, 'Queued'))).toBe('  > Press up to edit queued messages');
    await shows(r, /^ {2}● next$/m);
    expect(box(await shows(r, '/ for commands'))).toBe('  >');
  }, SCREEN_TEST_MS);

  it('picks the first that applies', () => {
    expect(placeholderFor({ queued: 1, running: true, fresh: true })).toBe('Press up to edit queued messages');
    expect(placeholderFor({ queued: 0, running: true, fresh: true })).toBe('Type to queue a follow-up message...');
    expect(placeholderFor({ queued: 0, running: false, fresh: true })).toBe('Ask Trimates anything, or type / for commands');
    expect(placeholderFor({ queued: 0, running: false, fresh: false })).toBeUndefined();
    expect(placeholderFor({ queued: 0, running: false, fresh: true, noModel: true })).toBe('Type /run to check this folder, or /model to connect a model');
  });
});
