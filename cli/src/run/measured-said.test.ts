import { describe, expect, it } from 'vitest';
import { measuredOf, measuredSaid } from './control.js';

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

describe('an edit that mends a part', () => {
  const m = { pages: ['/'], widths: [390], beside: [], part: true as const };
  it('is never told as the whole of it, and is not read at all when that it is a part is lost', () => {
    expect(measuredSaid(m)).toBe('it mends a part, and the rest is still open. The places its edit is for were mended on `/` at 390 px, and nothing measured there got worse.');
    expect(measuredOf(JSON.parse(JSON.stringify(m)))).toEqual(m);
    expect(measuredOf({ ...m, part: 'yes' })).toBeUndefined();
  });
});
