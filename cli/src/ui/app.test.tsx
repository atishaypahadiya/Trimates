import { afterEach, describe, expect, it } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

const lines = (frame: string) => frame.split('\n');
const PLACEHOLDER = 'Ask Trimates anything';
const input = (frame: string) => screen(frame).box[1] ?? '';

describe('the blank chat', () => {
  it('fills the window: the header scrolls with the conversation, the input between two rules pinned to the bottom', () => {
    const out = lines(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80, 24).lastFrame());
    expect(out).toHaveLength(24);
    expect(out[0]).toMatch(/^ {2}d8888888 .*● ● ● +v0\.0\.1$/);
    expect(out[5]).toBe('  Anthropic · claude-opus-5-5 · ~/projects/shop');
    expect(out.slice(6, 20).every((l) => l.trim() === '')).toBe(true);
    expect(out[20]).toBe(`  ${'─'.repeat(77)}`);
    expect(out[21]).toMatch(/^ {2}> Ask Trimates anything, or type \/ for commands$/);
    expect(out[22]).toBe(`  ${'─'.repeat(77)}`);
    expect(out[23]).toMatch(/^ {2}▸ ask on writes \(shift\+tab\) · \/ for commands +claude-opus-5-5 · no agent$/);
  });

  it('keeps two columns free on the left and one on the right, with the rules, version and hint ending at the same column', () => {
    for (const columns of [60, 80, 120]) {
      const out = lines(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, columns, 24).lastFrame());
      for (const line of out) {
        expect(line.slice(0, 2).trim(), `${columns}: ${line}`).toBe('');
        expect([...line].length, `${columns}: ${line}`).toBeLessThanOrEqual(columns - 1);
      }
      for (const i of [20, 22, 23]) expect(out[i], `line ${i} at ${columns} columns`).toHaveLength(columns - 1);
      expect(out.find((l) => l.includes('v0.0.1')), `${columns}`).toHaveLength(columns - 1);
    }
  });

  it('starts the wordmark, the rules, the prompt and the hint at column 2, and typed text at column 4', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await at(r, PLACEHOLDER, 'x');
    const { lines: out, box, below } = screen(await shows(r, (f) => /x\s*$/.test(input(f))));
    expect(out[0]!.search(/\S/)).toBe(2);
    expect(box[0]!.indexOf('─')).toBe(2);
    expect(box[1]!.indexOf('>')).toBe(2);
    expect(box[1]!.indexOf('x')).toBe(4);
    expect(below[0]!.indexOf('▸')).toBe(2);
  }, SCREEN_TEST_MS);

  it('shows what is typed', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await at(r, PLACEHOLDER, 'check');
    await at(r, (f) => input(f).includes('check'), 's');
    expect(input(await shows(r, (f) => input(f).includes('checks')))).toMatch(/^ {2}> checks *$/);
    r.stdin.write('\x7f');
    expect(input(await shows(r, (f) => !input(f).includes('checks')))).toMatch(/^ {2}> check *$/);
  }, SCREEN_TEST_MS);

  it('keeps every key typed faster than the screen redraws', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await shows(r, PLACEHOLDER);
    for (const key of 'fast') r.stdin.write(key);
    r.stdin.write('\x7f');
    expect(input(await shows(r, (f) => /^ {2}> fas *$/.test(input(f))))).toMatch(/^ {2}> fas *$/);
  }, SCREEN_TEST_MS);

  it('exits on /exit typed together with its Enter, as a slow link delivers it', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await at(r, PLACEHOLDER, '/exit\r');
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
  }, SCREEN_TEST_MS);

  it('exits on /exit', async () => {
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80);
    await at(r, PLACEHOLDER, '/exit');
    await at(r, (f) => input(f).includes('/exit'), '\r');
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
  }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 120])
    it(`matches the blank screen at ${columns} columns`, () => {
      expect(renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, columns, 24).lastFrame()).toMatchSnapshot();
    });
});
