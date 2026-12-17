import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, tick, unmountAll } from '../test/render.js';
import { LARGE, SMALL } from './header-art.js';
import { Header } from './header.js';

afterEach(unmountAll);

const lines = (frame: string) => frame.split('\n');

describe('the header', () => {
  it('uses the eight-row wordmark at 80 columns', () => {
    const out = lines(renderAt(<Header version="0.0.1" />, 80).lastFrame());
    expect(out).toHaveLength(10);
    expect(out.slice(0, 8)).toEqual(LARGE);
    expect(out[8]).toBe('─'.repeat(80));
    expect(out[9]).toMatch(/^Three verifiers for your web app\. +v0\.0\.1$/);
    expect(out[9]).toHaveLength(80);
  });

  it('uses the five-row wordmark below 80 columns', () => {
    const out = lines(renderAt(<Header version="0.0.1" />, 79).lastFrame());
    expect(out).toHaveLength(7);
    expect(out.slice(0, 5)).toEqual(SMALL);
    expect(out[5]).toBe('─'.repeat(79));
    expect(out[6]).toHaveLength(79);
  });

  it('keeps the wordmark at its drawn size and spans the rule and the version to the terminal edge', () => {
    const out = lines(renderAt(<Header version="0.0.1" />, 120).lastFrame());
    expect(out.slice(0, 8)).toEqual(LARGE);
    expect(out[8]).toBe('─'.repeat(120));
    expect(out[9]).toMatch(/ v0\.0\.1$/);
    expect(out[9]).toHaveLength(120);
  });

  it('switches wordmark when the terminal is resized', async () => {
    const r = renderAt(<Header version="0.0.1" />, 120);
    expect(lines(r.lastFrame())).toHaveLength(10);
    r.resize(70);
    await tick();
    expect(lines(r.lastFrame())).toHaveLength(7);
  });

  it('cuts lines short rather than wrapping them in a terminal narrower than the small wordmark', () => {
    const out = lines(renderAt(<Header version="0.0.1" />, 40).lastFrame());
    expect(out).toHaveLength(7);
    for (const line of out) expect(line.length).toBeLessThanOrEqual(40);
  });

  it('matches the large wordmark', () => {
    expect(renderAt(<Header version="0.0.1" />, 80).lastFrame()).toMatchSnapshot();
  });

  it('matches the small wordmark', () => {
    expect(renderAt(<Header version="0.0.1" />, 79).lastFrame()).toMatchSnapshot();
  });
});
