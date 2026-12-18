import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, screen, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { placeholderFor } from './chat.js';

afterEach(unmountAll);

function chat(script = {}) {
  const s = services({}, { script });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 30);
  const type = async (text: string) => {
    r.stdin.write(text);
    await tick();
  };
  return { r, type, box: () => screen(r.lastFrame()).box[1] };
}

describe('the empty box', () => {
  it('invites a first question, from the fourth column, with the cursor on its first letter', async () => {
    const c = chat();
    await tick();
    // The cursor block takes the place of the A, so nothing moves right.
    await expect.poll(c.box).toBe('  > Ask Trimates anything, or type / for commands');
  });

  it('goes at the first key and comes back when the box is empty again', async () => {
    const c = chat();
    await tick();
    await c.type('w');
    expect(c.box()).toBe('  > w');
    await c.type('\x7f');
    expect(c.box()).toBe('  > Ask Trimates anything, or type / for commands');
  });

  it('after a lone !, says where the command would run', async () => {
    const c = chat();
    await tick();
    await c.type('!');
    expect(c.box()).toBe('  ! run shell command in ~/projects/shop');
    await c.type('l');
    expect(c.box()).toBe('  ! l');
  });

  it('while a reply runs, offers to queue; with a queue, says how to edit it; once going, says nothing', async () => {
    const c = chat({ delayMs: 80, replies: [['one ', 'two ', 'three'], ['next']] });
    await tick();
    await c.type('first\r');
    await expect.poll(c.box).toBe('  > Type to queue a follow-up message...');
    await c.type('second\r');
    await expect.poll(c.box).toBe('  > Press up to edit queued messages');
    await expect.poll(() => c.r.lastFrame(), { timeout: 3000 }).toContain('next');
    await expect.poll(c.box).toBe('  >');
  });

  it('picks the first that applies', () => {
    expect(placeholderFor({ queued: 1, running: true, fresh: true })).toBe('Press up to edit queued messages');
    expect(placeholderFor({ queued: 0, running: true, fresh: true })).toBe('Type to queue a follow-up message...');
    expect(placeholderFor({ queued: 0, running: false, fresh: true })).toBe('Ask Trimates anything, or type / for commands');
    expect(placeholderFor({ queued: 0, running: false, fresh: false })).toBeUndefined();
  });
});
