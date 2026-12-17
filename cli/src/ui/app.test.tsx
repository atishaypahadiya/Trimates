import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, tick, unmountAll } from '../test/render.js';
import { App } from './app.js';

afterEach(unmountAll);

const lines = (frame: string) => frame.split('\n');

describe('the blank chat', () => {
  it('shows the header, an empty input box and the hint line, and nothing else', () => {
    const out = lines(renderAt(<App version="0.0.1" />, 80).lastFrame());
    // Ink drops trailing spaces, so the hint ends at its text: two columns in from the edge, under the box's text.
    // 10 header rows, a blank line, the three rows of the input box, the hint line.
    expect(out).toHaveLength(15);
    expect(out[10]).toBe('');
    expect(out[11]).toMatch(/^╭─+╮$/);
    expect(out[12]).toMatch(/^│ > +│$/);
    expect(out[13]).toMatch(/^╰─+╯$/);
    expect(out[14]).toMatch(/^  \/ for commands · \? for shortcuts +no model · no agent$/);
  });

  it('spans the terminal width', () => {
    const out = lines(renderAt(<App version="0.0.1" />, 120).lastFrame());
    expect(out[11]).toHaveLength(120);
    expect(out[14]).toHaveLength(118);
  });

  it('shows what is typed', async () => {
    const r = renderAt(<App version="0.0.1" />, 80);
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

  it('exits on /exit', async () => {
    const r = renderAt(<App version="0.0.1" />, 80);
    await tick();
    r.stdin.write('/exit');
    await tick();
    r.stdin.write('\r');
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
  });

  it('matches the blank screen at 80 columns', () => {
    expect(renderAt(<App version="0.0.1" />, 80).lastFrame()).toMatchSnapshot();
  });

  it('matches the blank screen at 120 columns', () => {
    expect(renderAt(<App version="0.0.1" />, 120).lastFrame()).toMatchSnapshot();
  });

  it('matches the blank screen at 72 columns, with the small wordmark', () => {
    expect(renderAt(<App version="0.0.1" />, 72).lastFrame()).toMatchSnapshot();
  });
});
