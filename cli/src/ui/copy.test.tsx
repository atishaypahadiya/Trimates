import { afterEach, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { entryLines } from './blocks.js';

afterEach(unmountAll);

const PLACEHOLDER = 'Ask Trimates anything';
const transcript = (frame: string) => screen(frame).transcript.map((l) => l.trimEnd());
const typed = (text: string) => (frame: string) => (screen(frame).box[1] ?? '').trimEnd() === `  > ${text}`;

function chat(script: FakeBrainScript = {}, clipboard?: (text: string) => Promise<void>) {
  const s = services({}, { script, ...(clipboard ? { clipboard } : {}) });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 30);
  // Typed first and sent once the box shows it, as a person would.
  const say = async (after: Parameters<typeof at>[1], text: string) => {
    await at(r, after, text);
    await at(r, typed(text), '\r');
  };
  return { s, r, say };
}

describe('/copy', () => {
  it('copies the last reply as it was written, and says so in one dim line', async () => {
    const c = chat({ replies: [['the first'], ['**Second** reply,\n', 'with `code`.']] });
    await c.say(PLACEHOLDER, 'one');
    await c.say(/^ {2}● the first$/m, 'two');
    await c.say(/with code\.$/m, '/copy');
    const frame = await shows(c.r, 'Copied last reply');
    expect(c.s.copied).toEqual(['**Second** reply,\nwith `code`.']);
    expect(transcript(frame).at(-1)).toBe('  Copied last reply');
    expect(transcript(frame).filter((l) => l.includes('Copied'))).toHaveLength(1);
    expect(entryLines({ kind: 'note', text: 'Copied last reply' }, 80)).toEqual([[{ text: 'Copied last reply', dim: true }]]);
  }, SCREEN_TEST_MS);

  it('copies nothing in an empty conversation, and says there is no reply yet', async () => {
    const c = chat();
    await c.say(PLACEHOLDER, '/copy');
    const frame = await shows(c.r, 'No reply to copy yet');
    expect(c.s.copied).toEqual([]);
    expect(transcript(frame).at(-1)).toBe('  No reply to copy yet');
    await shows(c.r, (f) => /^ {2}> Ask Trimates anything, or type \/ for commands$/.test(screen(f).box[1] ?? ''));
  }, SCREEN_TEST_MS);

  it('skips a reply stopped before it wrote anything', async () => {
    // Parts far enough apart that a slow machine still presses Esc after the reasoning and before the text.
    const c = chat({ replies: [['kept'], [{ thinking: 'hmm' }, 'never shown']], delayMs: 400 });
    await c.say(PLACEHOLDER, 'one');
    await c.say(/^ {2}● kept$/m, 'two');
    await at(c.r, /Working… .*· thinking/, '\x1b');
    await c.say('Interrupted', '/copy');
    await shows(c.r, 'Copied last reply');
    expect(c.s.copied).toEqual(['kept']);
    expect(c.r.allFrames()).not.toContain('never shown');
  }, SCREEN_TEST_MS);

  it('says what went wrong when the clipboard refuses', async () => {
    const c = chat({ replies: [['hi']] }, () => Promise.reject(new Error('pbcopy stopped with code 1')));
    await c.say(PLACEHOLDER, 'one');
    await c.say(/^ {2}● hi$/m, '/copy');
    const frame = await shows(c.r, 'pbcopy stopped with code 1');
    expect(transcript(frame).slice(-2)).toEqual(['  ✗ Could not copy the reply.', '    pbcopy stopped with code 1']);
  }, SCREEN_TEST_MS);

  it('is in the slash menu, and runs from it', async () => {
    const c = chat({ replies: [['hi']] });
    await c.say(PLACEHOLDER, 'one');
    await at(c.r, /^ {2}● hi$/m, '/co');
    await at(c.r, (f) => /^ {2}❯ \/copy +Copy the last reply$/.test(screen(f).below[0] ?? ''), '\r');
    await shows(c.r, 'Copied last reply');
    expect(c.s.copied).toEqual(['hi']);
  }, SCREEN_TEST_MS);
});
