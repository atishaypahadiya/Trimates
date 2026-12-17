import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, tick, unmountAll } from '../test/render.js';
import { Header } from './header.js';

afterEach(unmountAll);

const lines = (frame: string) => frame.split('\n');

describe('the header', () => {
  it('uses the eight-row wordmark at 80 columns', () => {
    const out = lines(renderAt(<Header version="0.0.1" />, 80).lastFrame());
    expect(out).toHaveLength(10);
    expect(out[0]).toMatch(/● ● ●\s*$/);
    expect(out[8]).toBe('─'.repeat(80));
    expect(out[9]).toMatch(/^Three verifiers for your web app\. +v0\.0\.1$/);
    expect(out[9]).toHaveLength(80);
  });

  it('uses the six-row wordmark below 80 columns', () => {
    const out = lines(renderAt(<Header version="0.0.1" />, 79).lastFrame());
    expect(out).toHaveLength(8);
    expect(out[0]).toMatch(/● ● ●\s*$/);
    expect(out[6]).toBe('─'.repeat(60));
    expect(out[7]).toMatch(/^Three verifiers for your web app\. +v0\.0\.1$/);
    expect(out[7]).toHaveLength(60);
  });

  it('switches wordmark when the terminal is resized', async () => {
    const r = renderAt(<Header version="0.0.1" />, 120);
    expect(lines(r.lastFrame())).toHaveLength(10);
    r.resize(70);
    await tick();
    expect(lines(r.lastFrame())).toHaveLength(8);
  });

  it('cuts lines short rather than wrapping them in a terminal narrower than the small wordmark', () => {
    const out = lines(renderAt(<Header version="0.0.1" />, 40).lastFrame());
    expect(out).toHaveLength(8);
    for (const line of out) expect(line.length).toBeLessThanOrEqual(40);
  });

  it('matches the large wordmark', () => {
    expect(renderAt(<Header version="0.0.1" />, 80).lastFrame()).toMatchSnapshot();
  });

  it('matches the small wordmark', () => {
    expect(renderAt(<Header version="0.0.1" />, 79).lastFrame()).toMatchSnapshot();
  });
});
