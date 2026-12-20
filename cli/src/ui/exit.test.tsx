import { afterEach, describe, expect, it, vi } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App, type ExitReport } from './app.js';

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

const CTRL_C = '\x03';
const PLACEHOLDER = 'Ask Trimates anything';
// The window app.tsx gives a second Ctrl+C to exit, which it does not export.
const DOUBLE_PRESS_MS = 2000;
const typed = (frame: string) => (screen(frame).box[1] ?? '').trimEnd();
const notice = (frame: string) => screen(frame).below[0] ?? '';

function app(s = services(), props: { resume?: boolean } = {}) {
  let report: ExitReport = { lines: [] };
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} {...props} onReport={(x) => (report = x)} />, 80, 24);
  return { r, s, report: () => report };
}

describe('Ctrl+C', () => {
  it('clears the input once and says how to exit, and a second press within 2 seconds exits', async () => {
    const { r } = app();
    await at(r, PLACEHOLDER, 'half a thought');
    await at(r, (f) => typed(f) === '  > half a thought', CTRL_C);
    const { box, below } = screen(await shows(r, (f) => /press Ctrl\+C again to exit/.test(notice(f))));
    expect(box[1]).toMatch(/^ {2}> Ask Trimates anything, or type \/ for commands$/);
    expect(below[0]).toMatch(/^ {2}press Ctrl\+C again to exit +claude-opus-5-5 · no agent$/);
    r.stdin.write(CTRL_C);
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
  }, SCREEN_TEST_MS);

  it('forgets the first press after 2 seconds', async () => {
    const { r } = app();
    await at(r, PLACEHOLDER, CTRL_C);
    await shows(r, (f) => /press Ctrl\+C again to exit/.test(notice(f)));
    // The window is real time the app measures with Date.now(), so the test lets it pass.
    await new Promise((resolve) => setTimeout(resolve, DOUBLE_PRESS_MS + 100));
    await at(r, (f) => /^ {2}▸ ask on writes/.test(notice(f)), CTRL_C);
    await shows(r, (f) => /press Ctrl\+C again to exit/.test(notice(f)));
  }, SCREEN_TEST_MS);

  it('empties a message recalled with ↑, and the next ↑ starts the walk through earlier messages over', async () => {
    const { r } = app(services({}, { script: { replies: [['Four.']] } }));
    await at(r, PLACEHOLDER, '2+2?');
    await at(r, (f) => typed(f) === '  > 2+2?', '\r');
    await at(r, 'Four.', '\x1b[A');
    await at(r, (f) => typed(f) === '  > 2+2?', CTRL_C);
    await at(r, (f) => /press Ctrl\+C again to exit/.test(notice(f)) && typed(f) === '  >', '\x1b[A');
    await shows(r, (f) => typed(f) === '  > 2+2?');
  }, SCREEN_TEST_MS);
});

describe('leaving and coming back', () => {
  it('prints nothing for an empty conversation, and a summary with the resume line otherwise', async () => {
    const { r, report } = app(services({}, { script: { replies: [['Four.']] } }));
    await shows(r, PLACEHOLDER);
    expect(report().lines).toEqual([]);
    await at(r, PLACEHOLDER, '2+2?');
    await at(r, (f) => typed(f) === '  > 2+2?', '\r');
    await shows(r, 'Four.');
    // The report follows the render that ends the turn, which can come after the reply is on the screen.
    await vi.waitFor(() => expect(report().lines.map((l) => l.text)).toEqual([expect.stringMatching(/^1 message with claude-opus-5-5 · \d+s$/), 'Resume with trimates --continue']));
    expect(report().lines[0]!.dim).toBe(true);
  }, SCREEN_TEST_MS);

  it('saves each finished turn, and --continue shows it and sends it with the next message', async () => {
    const first = app(services({}, { script: { replies: [['Four.'], ['Five.']] } }));
    await at(first.r, PLACEHOLDER, '2+2?');
    await at(first.r, (f) => typed(f) === '  > 2+2?', '\r');
    await shows(first.r, 'Four.');
    // Saved by the render that ends the turn, which can come after the reply is on the screen.
    await vi.waitFor(() => expect(first.s.sessions.load(FOLDER)?.messages).toHaveLength(2));
    unmountAll();
    const saved = first.s.sessions;
    const s2 = { ...services({}, { script: { replies: [['Five.']] } }), sessions: saved };
    const second = app(s2, { resume: true });
    const text = screen(await shows(second.r, 'Continuing the last conversation in this folder.')).transcript.join('\n');
    expect(text).toContain('> 2+2?');
    expect(text).toContain('Four.');
    expect(text).toContain('Continuing the last conversation in this folder.');
    await at(second.r, (f) => typed(f) === '  >', 'and 2+3?');
    await at(second.r, (f) => typed(f) === '  > and 2+3?', '\r');
    await shows(second.r, 'Five.');
    expect(s2.brains[0]!.sent[0]!.messages).toEqual([
      { role: 'user', content: '2+2?' },
      { role: 'assistant', content: 'Four.' },
      { role: 'user', content: 'and 2+3?' },
    ]);
  }, SCREEN_TEST_MS);

  it('says so when there is nothing to continue', async () => {
    const { r } = app(services(), { resume: true });
    const frame = await shows(r, 'No earlier conversation in this folder. This is a new one.');
    expect(screen(frame).transcript.join('\n')).toContain('No earlier conversation in this folder. This is a new one.');
  }, SCREEN_TEST_MS);
});
