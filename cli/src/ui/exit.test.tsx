import { afterEach, describe, expect, it, vi } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App, type ExitReport } from './app.js';

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

const CTRL_C = '\x03';

function app(s = services(), props: { resume?: boolean } = {}) {
  let report: ExitReport = { lines: [] };
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} {...props} onReport={(x) => (report = x)} />, 80, 24);
  return { r, s, report: () => report };
}

describe('Ctrl+C', () => {
  it('clears the input once and says how to exit, and a second press within 2 seconds exits', async () => {
    const { r } = app();
    await tick();
    r.stdin.write('half a thought');
    await tick();
    r.stdin.write(CTRL_C);
    await tick();
    const { box, below } = screen(r.lastFrame());
    expect(box[1]).toMatch(/^ {2}> Ask Trimates anything, or type \/ for commands$/);
    expect(below[0]).toMatch(/^ {2}press Ctrl\+C again to exit +claude-opus-5-5 · no agent$/);
    r.stdin.write(CTRL_C);
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
  });

  it('forgets the first press after 2 seconds', async () => {
    const { r } = app();
    await tick();
    r.stdin.write(CTRL_C);
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 2100));
    await expect.poll(() => screen(r.lastFrame()).below[0]).toMatch(/^ {2}▸ ask on writes/);
    r.stdin.write(CTRL_C);
    await tick();
    await expect.poll(() => screen(r.lastFrame()).below[0]).toMatch(/press Ctrl\+C again to exit/);
  }, 10_000);

  it('empties a message recalled with ↑, and the next ↑ starts the walk through earlier messages over', async () => {
    const { r } = app(services({}, { script: { replies: [['Four.']] } }));
    const typed = (frame: string) => (screen(frame).box[1] ?? '').trimEnd();
    await at(r, 'Ask Trimates anything', '2+2?');
    await at(r, (f) => typed(f) === '  > 2+2?', '\r');
    await at(r, 'Four.', '\x1b[A');
    await at(r, (f) => typed(f) === '  > 2+2?', CTRL_C);
    await at(r, (f) => /press Ctrl\+C again to exit/.test(screen(f).below[0] ?? '') && typed(f) === '  >', '\x1b[A');
    await shows(r, (f) => typed(f) === '  > 2+2?');
  }, SCREEN_TEST_MS);
});

describe('leaving and coming back', () => {
  it('prints nothing for an empty conversation, and a summary with the resume line otherwise', async () => {
    const { r, report } = app(services({}, { script: { replies: [['Four.']] } }));
    await tick();
    expect(report().lines).toEqual([]);
    r.stdin.write('2+2?');
    await tick();
    r.stdin.write('\r');
    await tick();
    await tick();
    expect(report().lines.map((l) => l.text)).toEqual([expect.stringMatching(/^1 message with claude-opus-5-5 · \d+s$/), 'Resume with trimates --continue']);
    expect(report().lines[0]!.dim).toBe(true);
  });

  it('saves each finished turn, and --continue shows it and sends it with the next message', async () => {
    const first = app(services({}, { script: { replies: [['Four.'], ['Five.']] } }));
    await tick();
    first.r.stdin.write('2+2?');
    await tick();
    first.r.stdin.write('\r');
    await tick();
    await tick();
    unmountAll();
    const saved = first.s.sessions;
    const s2 = { ...services({}, { script: { replies: [['Five.']] } }), sessions: saved };
    const second = app(s2, { resume: true });
    await tick();
    const text = screen(second.r.lastFrame()).transcript.join('\n');
    expect(text).toContain('> 2+2?');
    expect(text).toContain('Four.');
    expect(text).toContain('Continuing the last conversation in this folder.');
    second.r.stdin.write('and 2+3?');
    await tick();
    second.r.stdin.write('\r');
    await tick();
    await tick();
    expect(s2.brains[0]!.sent[0]!.messages).toEqual([
      { role: 'user', content: '2+2?' },
      { role: 'assistant', content: 'Four.' },
      { role: 'user', content: 'and 2+3?' },
    ]);
  });

  it('says so when there is nothing to continue', async () => {
    const { r } = app(services(), { resume: true });
    await tick();
    await expect.poll(() => screen(r.lastFrame()).transcript.join('\n')).toContain('No earlier conversation in this folder. This is a new one.');
  });
});
