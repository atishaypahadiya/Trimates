import { describe, expect, it } from 'vitest';
import { measuredSaid } from './control.js';

describe('what a commit says of the pages a fix was measured on', () => {
  const on = (...pages: string[]) => measuredSaid({ pages, widths: [390, 1280], beside: [] });
  const said = (where: string) => `what it was made for was gone on ${where} at 390 and 1280 px, and nothing measured there got worse.`;

  it('names a plain path as code, and only counts one that could be read as anything else', () => {
    expect(on('/', '/team/a-b_c.html')).toBe(said('`/` and `/team/a-b_c.html`'));
    expect(on('/', '/@octocat', '/](https://evil.example)![x](https://evil.example/i.png)')).toBe(said('`/` and 2 more pages'));
    expect(on('/a', '//evil.example', `/${'a'.repeat(121)}`, '/`x`')).toBe(said('`/a` and 3 more pages'));
    expect(on('/@octocat')).toBe(said('1 page'));
  });
});
