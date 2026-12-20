import { afterEach, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { contextWarning } from './chat.js';

afterEach(() => unmountAll());

function app(script: FakeBrainScript, columns = 80) {
  const s = services({}, { script });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, columns, 30);
  return { s, r };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, 'no agent', text);
  await at(r, text, '\r');
}
// Every count the working line showed, in order.
const counts = (frames: string) => [...frames.matchAll(/↓ ([\d.]+)(k?) tokens/g)].map((m) => Number(m[1]) * (m[2] ? 1000 : 1));

describe('the token count', () => {
  it('rises with the reply, never goes back when the provider counts fewer, and snaps up when it counts more', async () => {
    // A tool round with no count, then a reply the provider counts: first under the estimate, then over it.
    const { r } = app({
      delayMs: 30,
      replies: [[{ tool: 'list_dir', input: { path: '.' } }], ['a'.repeat(400), { usage: { input: 1000, output: 40 } }, 'b'.repeat(40), { usage: { output: 500 } }, 'c']],
    });
    await say(r, 'go');
    const done = await shows(r, 'Worked for');
    const seen = counts(r.allFrames().split('Worked for')[0]!);
    expect(seen.length).toBeGreaterThan(2);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen).toContain(103);
    expect(seen).toContain(503);
    // At the end, the provider's own count for each request it counted; the estimate for the one it did not.
    expect(screen(done).transcript.at(-1)).toMatch(/^ {2}Worked for \ds · ↓ 503 tokens$/);
  }, SCREEN_TEST_MS);

  it('puts the count on the thinking line when the two would say the same time, and adds no second line', async () => {
    // Thinking takes the whole run, past the two seconds that earn a closing line.
    const { r } = app({ delayMs: 700, replies: [[{ thinking: 'Two' }, { thinking: ' and two.' }, { usage: { output: 1200 } }, 'Four.']] });
    await say(r, 'two and two?');
    const done = await shows(r, (f) => f.includes('Four.') && f.includes('Thought for'));
    expect(done).toMatch(/Thought for \ds · ↓ 1\.2k tokens/);
    expect(done).not.toContain('Worked for');
  }, SCREEN_TEST_MS);

  it('says nothing more after a quick reply with no tools', async () => {
    const { r } = app({ replies: [['Hi.', { usage: { output: 3 } }]] });
    await say(r, 'hi');
    expect(await shows(r, 'Hi.')).not.toMatch(/Worked for|tokens/);
  }, SCREEN_TEST_MS);
});

describe('how full the context is', () => {
  it('says nothing under 75%, then the share in amber, and in red from 90%', () => {
    expect(contextWarning({ used: 1400, window: 2000 })).toBeUndefined();
    expect(contextWarning({ used: 1500, window: 2000 })).toEqual({ text: '75% ctx', color: expect.stringMatching(/./) });
    const amber = contextWarning({ used: 1560, window: 2000 })!;
    const red = contextWarning({ used: 1800, window: 2000 })!;
    expect(amber.text).toBe('78% ctx');
    expect(red.text).toBe('90% ctx');
    expect(red.color).not.toBe(amber.color);
    expect(contextWarning({ used: 5000, window: 2000 })!.text).toBe('100% ctx');
    expect(contextWarning(undefined)).toBeUndefined();
  });

  it('shows in the footer once a reply has filled three quarters of the window', async () => {
    const { r } = app({ contextWindow: 2000, replies: [['Done.', { usage: { input: 1500, output: 60 } }]] });
    expect(await shows(r, /no agent$/m)).not.toContain('% ctx');
    await say(r, 'go');
    expect(screen(await shows(r, '78% ctx')).below.join('\n')).toMatch(/78% ctx · claude-opus-5-5 · no agent$/m);
  }, SCREEN_TEST_MS);

  it('stays quiet where the provider does not say how much the model takes', async () => {
    const { r } = app({ replies: [['Done.', { usage: { input: 1_000_000, output: 60 } }]] });
    await say(r, 'go');
    expect(await shows(r, 'Done.')).not.toContain('% ctx');
  }, SCREEN_TEST_MS);
});
