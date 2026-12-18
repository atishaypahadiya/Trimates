import { afterEach, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { renderAt, screen, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { entryLines } from './blocks.js';

afterEach(unmountAll);

function chat(script: FakeBrainScript = {}, clipboard?: (text: string) => Promise<void>) {
  const s = services({}, { script, ...(clipboard ? { clipboard } : {}) });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 30);
  const type = async (...keys: string[]) => {
    for (const key of keys) {
      r.stdin.write(key);
      await tick();
    }
  };
  return { s, r, type, transcript: () => screen(r.lastFrame()).transcript.map((l) => l.trimEnd()) };
}

describe('/copy', () => {
  it('copies the last reply as it was written, and says so in one dim line', async () => {
    const c = chat({ replies: [['the first'], ['**Second** reply,\n', 'with `code`.']] });
    await tick();
    await c.type('one', '\r');
    await c.type('two', '\r');
    await c.type('/copy', '\r');
    await tick();
    expect(c.s.copied).toEqual(['**Second** reply,\nwith `code`.']);
    expect(c.transcript().at(-1)).toBe('  Copied last reply');
    expect(c.transcript().filter((l) => l.includes('Copied'))).toHaveLength(1);
    expect(entryLines({ kind: 'note', text: 'Copied last reply' }, 80)).toEqual([[{ text: 'Copied last reply', dim: true }]]);
  });

  it('copies nothing in an empty conversation, and says there is no reply yet', async () => {
    const c = chat();
    await tick();
    await c.type('/copy', '\r');
    await tick();
    expect(c.s.copied).toEqual([]);
    expect(c.transcript().at(-1)).toBe('  No reply to copy yet');
    await expect.poll(() => screen(c.r.lastFrame()).box[1]).toMatch(/^ {2}> Ask Trimates anything, or type \/ for commands$/);
  });

  it('skips a reply stopped before it wrote anything', async () => {
    const c = chat({ replies: [['kept'], [{ thinking: 'hmm' }, 'never shown']], delayMs: 40 });
    await tick();
    await c.type('one', '\r');
    await new Promise((resolve) => setTimeout(resolve, 200));
    await c.type('two', '\r', '\x1b');
    await tick();
    await c.type('/copy', '\r');
    await tick();
    expect(c.s.copied).toEqual(['kept']);
  });

  it('says what went wrong when the clipboard refuses', async () => {
    const c = chat({ replies: [['hi']] }, () => Promise.reject(new Error('pbcopy stopped with code 1')));
    await tick();
    await c.type('one', '\r');
    await c.type('/copy', '\r');
    await tick();
    expect(c.transcript().slice(-2)).toEqual(['  ✗ Could not copy the reply.', '    pbcopy stopped with code 1']);
  });

  it('is in the slash menu, and runs from it', async () => {
    const c = chat({ replies: [['hi']] });
    await tick();
    await c.type('one', '\r');
    await c.type('/co');
    await expect.poll(() => screen(c.r.lastFrame()).below[0]).toMatch(/^ {2}❯ \/copy +Copy the last reply$/);
    await c.type('\r');
    await tick();
    expect(c.s.copied).toEqual(['hi']);
  });
});
