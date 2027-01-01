import { describe, expect, it } from 'vitest';
import { editsOf } from '../inspectors/ready.js';
import { placesOf } from '../inspectors/types.js';
import { measuredOf, measuredSaid, placesSaid } from './control.js';

describe('the places a design fix mends', () => {
  it('tells those on opened pages apart from those nobody saw', () => {
    expect(placesSaid({ all: 61, seen: 5, forms: 0 })).toBe('Mended in 61 places: 5 on pages Trimates opened and measured, the other 56 changed the same way and not seen.');
    expect(placesSaid({ all: 2, seen: 1, forms: 0 })).toBe('Mended in 2 places: 1 on pages Trimates opened and measured, the other changed the same way and not seen.');
    expect(placesSaid({ all: 3, seen: 0, forms: 0 })).toBe('Mended in 3 places: all were changed the same way and not seen.');
  });
  it('says nothing where all of them were seen as they are', () => {
    expect(placesSaid({ all: 2, seen: 2, forms: 0 })).toBe('');
  });
  it('says that a part has more forms than the pages showed', () => {
    expect(placesSaid({ all: 3, seen: 1, forms: 1 })).toContain('1 of them can look otherwise where another part of the app asks for it');
    expect(placesSaid({ all: 1, seen: 1, forms: 1 })).toContain('only the way these pages show was measured');
  });
  it('stands beside what was measured, and comes back from the record', () => {
    const m = { pages: ['/'], widths: [390], beside: [], places: { all: 61, seen: 5, forms: 0 } };
    expect(measuredOf(JSON.parse(JSON.stringify(m)))).toEqual(m);
    expect(measuredSaid(m)).toMatch(/got worse\. Mended in 61 places: 5 on pages/);
  });
  it('takes no numbers that do not fit each other', () => {
    for (const p of [undefined, {}, { all: 0, seen: 0, forms: 0 }, { all: 2, seen: 3, forms: 0 }, { all: 2, seen: 1, forms: 2 }, { all: 1.5, seen: 1, forms: 0 }]) expect(placesOf(p)).toBeUndefined();
  });
  it('takes a fix that stands in many files', () => {
    expect(editsOf(Array.from({ length: 118 }, (_, i) => ({ file: `views/${i}.ejs`, line: 1, column: 1, length: 0, replace: ' for="a"' })))).toHaveLength(118);
  });
});
