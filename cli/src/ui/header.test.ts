import { describe, expect, it } from 'vitest';
import { LARGE, SMALL } from './header-art.js';
import { type HeaderInfo, headerLines } from './header-lines.js';
import { lineText } from './lines.js';

const INFO = { where: 'Ollama', model: 'qwen3:4b', folder: '~/projects/trimates' };
const text = (width: number, info: HeaderInfo = INFO) => headerLines(width, '0.0.1', info).map(lineText);

describe('the header', () => {
  it('at 80 columns: the small wordmark with the version flush right on its first row, then what Trimates talks to', () => {
    const out = text(77);
    expect(out).toHaveLength(6);
    expect(out[0]).toBe(`${SMALL[0]}${' '.repeat(77 - SMALL[0]!.length - 6)}v0.0.1`);
    expect(out.slice(1, 5)).toEqual(SMALL.slice(1));
    expect(out[5]).toBe('Ollama · qwen3:4b · ~/projects/trimates');
  });

  it('uses the eight-row wordmark once it fits beside the version', () => {
    const out = text(117);
    expect(out).toHaveLength(9);
    expect(out[0]).toMatch(/● ● ● +v0\.0\.1$/);
    expect(out[0]).toHaveLength(117);
    expect(out.slice(1, 8)).toEqual(LARGE.slice(1));
  });

  it('at 60 columns moves the dots in and the version to the line below, and nothing passes the width', () => {
    const out = text(57);
    for (const line of out) expect([...line].length).toBeLessThanOrEqual(57);
    expect(out[0]).toMatch(/aa +● ● ●$/);
    expect(out[5]).toMatch(/^Ollama · qwen3:4b · ~\/projects\/trimates +v0\.0\.1$/);
    expect(out[5]).toHaveLength(57);
  });

  it('cuts a long folder from its start, keeping where and what it talks to', () => {
    const out = text(57, { where: 'Anthropic', model: 'claude-opus-5-5', folder: '/Users/someone/projects/a-rather-long-folder-name' });
    expect(out[5]).toMatch(/^Anthropic · claude-opus-5-5 · …[^ ]*folder-name +v0\.0\.1$/);
    expect(out[5]).toHaveLength(57);
  });

  it('shows the folder alone before a model is chosen', () => {
    expect(text(77, { folder: '~/projects/trimates' })[5]).toBe('~/projects/trimates');
  });

  it('colours the three dots as the three inspectors', () => {
    const dots = headerLines(77, '0.0.1', INFO)[0]!.filter((s) => s.text === '●');
    expect(dots.map((d) => d.color)).toEqual([undefined, '#1F8F52', '#C1282D']);
  });
});
