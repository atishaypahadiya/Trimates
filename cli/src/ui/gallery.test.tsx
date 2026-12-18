import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, tick, unmountAll } from '../test/render.js';
import { Gallery, Page, PAGES } from './gallery.js';

afterEach(unmountAll);

// Every component, at the narrowest width Trimates supports, a common one and a wide one.
describe('every component', () => {
  for (const [index, page] of PAGES.entries())
    for (const columns of [60, 80, 120])
      it(`${page.name} at ${columns} columns`, async () => {
        const r = renderAt(<Page index={index} columns={columns} />, columns, 40);
        await tick();
        const frame = r.lastFrame();
        for (const line of frame.split('\n')) expect([...line].length, line).toBeLessThanOrEqual(columns);
        // The spinner may have moved on by the time the frame is read.
        expect(frame.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋')).toMatchSnapshot();
      });
});

describe('the gallery', () => {
  it('moves between pages with the arrows, round from the last to the first', async () => {
    const r = renderAt(<Gallery />, 80, 30);
    await tick();
    await expect.poll(() => r.lastFrame()).toMatch(new RegExp(`^ {2}1 of ${PAGES.length} · Header`));
    r.stdin.write('\x1b[C');
    await tick();
    await expect.poll(() => r.lastFrame()).toMatch(new RegExp(`^ {2}2 of ${PAGES.length} · Input box`));
    r.stdin.write('\x1b[D');
    await tick();
    r.stdin.write('\x1b[D');
    await tick();
    await expect.poll(() => r.lastFrame()).toMatch(new RegExp(`^ {2}${PAGES.length} of ${PAGES.length} · ${PAGES.at(-1)!.name}`));
    await expect.poll(() => r.lastFrame().split('\n').at(-1)).toBe('  ← → to move between components · ctrl+c to quit');
  });
});
