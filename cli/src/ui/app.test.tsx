import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

const lines = (frame: string) => frame.split('\n');

describe('the blank chat', () => {
  it('shows the header, an empty input box and the hint line, and nothing else', () => {
    const out = lines(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80).lastFrame());
    // 10 header rows, a blank line, the three rows of the input box, the hint line.
    expect(out).toHaveLength(15);
    expect(out[10]).toBe('');
    expect(out[11]).toMatch(/^╭─+╮$/);
    expect(out[12]).toMatch(/^│ > +│$/);
    expect(out[13]).toMatch(/^╰─+╯$/);
    expect(out[14]).toMatch(/^    \/ for commands · \? for shortcuts +claude-opus-5-5 · no agent$/);
  });

  it('gives the rule, the version, the box and the hint one right edge, the terminal width', () => {
    for (const columns of [80, 120]) {
      const out = lines(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, columns).lastFrame());
      for (const i of [8, 9, 11, 12, 13, 14]) expect(out[i], `line ${i} at ${columns} columns`).toHaveLength(columns);
    }
  });

  it('starts the box at the wordmark column and the hint at the column of typed text', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    r.stdin.write('x');
    await tick();
    const out = lines(r.lastFrame());
    expect(out[0]!.indexOf(',')).toBe(0);
    expect(out[11]!.indexOf('╭')).toBe(0);
    expect(out[14]!.indexOf('/')).toBe(out[12]!.indexOf('x'));
  });

  it('shows what is typed', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    r.stdin.write('check');
    await tick();
    r.stdin.write('s');
    await tick();
    expect(lines(r.lastFrame())[12]).toMatch(/^│ > checks +│$/);
    r.stdin.write('\x7f');
    await tick();
    expect(lines(r.lastFrame())[12]).toMatch(/^│ > check +│$/);
  });

  it('keeps every key typed faster than the screen redraws', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await tick();
    for (const key of 'fast') r.stdin.write(key);
    r.stdin.write('\x7f');
    await tick();
    expect(lines(r.lastFrame())[12]).toMatch(/^│ > fas +│$/);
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

  it('matches the blank screen at 80 columns', () => {
    expect(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80).lastFrame()).toMatchSnapshot();
  });

  it('matches the blank screen at 120 columns', () => {
    expect(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 120).lastFrame()).toMatchSnapshot();
  });

  it('matches the blank screen at 72 columns, with the small wordmark', () => {
    expect(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 72).lastFrame()).toMatchSnapshot();
  });
});
