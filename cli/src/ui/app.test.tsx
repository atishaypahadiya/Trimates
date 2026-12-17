import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, screen, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

const lines = (frame: string) => frame.split('\n');

describe('the blank chat', () => {
  it('fills the window: the header at the top, the input box and hint pinned to the bottom', () => {
    const out = lines(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80, 24).lastFrame());
    expect(out).toHaveLength(24);
    expect(out[0]!.startsWith(',')).toBe(true);
    expect(out.slice(10, 20).every((l) => l === '')).toBe(true);
    expect(out[20]).toMatch(/^╭─+╮$/);
    expect(out[21]).toMatch(/^│ > +│$/);
    expect(out[22]).toMatch(/^╰─+╯$/);
    expect(out[23]).toMatch(/^    \/ for commands · \? for shortcuts +claude-opus-5-5 · no agent$/);
  });

  it('gives the rule, the version, the box and the hint one right edge, the terminal width', () => {
    for (const columns of [60, 80, 120]) {
      const out = lines(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, columns, 24).lastFrame());
      const ruleAt = columns >= 80 ? 8 : 5;
      for (const i of [ruleAt, ruleAt + 1, 20, 21, 22, 23]) expect(out[i], `line ${i} at ${columns} columns`).toHaveLength(columns);
    }
  });

  it('starts the box at the wordmark column and the hint at the column of typed text', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    r.stdin.write('x');
    await tick();
    const { lines: out, box, below } = screen(r.lastFrame());
    expect(out[0]!.indexOf(',')).toBe(0);
    expect(box[0]!.indexOf('╭')).toBe(0);
    expect(below[0]!.indexOf('/')).toBe(box[1]!.indexOf('x'));
  });

  it('shows what is typed', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    r.stdin.write('check');
    await tick();
    r.stdin.write('s');
    await tick();
    expect(screen(r.lastFrame()).box[1]).toMatch(/^│ > checks +│$/);
    r.stdin.write('\x7f');
    await tick();
    expect(screen(r.lastFrame()).box[1]).toMatch(/^│ > check +│$/);
  });

  it('keeps every key typed faster than the screen redraws', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    for (const key of 'fast') r.stdin.write(key);
    r.stdin.write('\x7f');
    await tick();
    expect(screen(r.lastFrame()).box[1]).toMatch(/^│ > fas +│$/);
  });

  it('exits on /exit typed together with its Enter, as a slow link delivers it', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    r.stdin.write('/exit\r');
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
  });

  it('exits on /exit', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    r.stdin.write('/exit');
    await tick();
    r.stdin.write('\r');
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
  });

  for (const columns of [60, 80, 120])
    it(`matches the blank screen at ${columns} columns`, () => {
      expect(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, columns, 24).lastFrame()).toMatchSnapshot();
    });
});
