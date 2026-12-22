import { afterEach, describe, expect, it } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../test/render.js';
import { Gallery, Page, PAGES } from './gallery.js';

afterEach(unmountAll);

// Every component, at the narrowest width Trimates supports, a common one and a wide one.
describe('every component', () => {
  for (const [index, page] of PAGES.entries())
    for (const columns of [60, 80, 120])
      it(`${page.name} at ${columns} columns`, async () => {
        const r = renderAt(<Page index={index} columns={columns} />, columns, 40);
        // Pages share nothing every one of them draws, so what is waited for is the page done drawing, its effects included.
        const frame = await shows(r, () => true);
        for (const line of frame.split('\n')) expect([...line].length, line).toBeLessThanOrEqual(columns);
        // The spinner may have moved on by the time the frame is read.
        expect(frame.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋')).toMatchSnapshot();
      }, SCREEN_TEST_MS);
});

describe('the gallery', () => {
  it('moves between pages with the arrows, round from the last to the first', async () => {
    // Tall enough for the longest page: a live frame taller than its window is redrawn over itself.
    const r = renderAt(<Gallery />, 80, 45);
    // A page's name is matched as written: "Ctrl+O" is no pattern.
    const page = (n: number, name: string) => new RegExp(`^ {2}${n} of ${PAGES.length} · ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    await at(r, page(1, 'Header'), '\x1b[C');
    await at(r, page(2, 'Input box'), '\x1b[D');
    await at(r, page(1, 'Header'), '\x1b[D');
    const last = await shows(r, page(PAGES.length, PAGES.at(-1)!.name));
    expect(last.split('\n').at(-1)).toBe('  ← → to move between components · ctrl+c to quit');
  }, SCREEN_TEST_MS);
});
