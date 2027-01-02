import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { designHarm } from './design-harm.js';

const itten = (path: string) => readFileSync(new URL(`../../../packages/itten/${path}`, import.meta.url), 'utf8');
const FIRST_PAGE = [...itten('docs/reference/checks.md').matchAll(/^## `([a-z-]+)`$/gm)].map((m) => m[1]!);
const titles = /^export const TITLES = \{$([^]*?)^\};$/m.exec(itten('inspector/app.js'))![1]!;
const ON_PAGES = [...titles.matchAll(/'([a-z]+(?:-[a-z]+)+)': /g)].map((m) => m[1]!);

describe('what a design report would mean for who uses the app', () => {
  it('has a kind for every check Itten has', () => {
    expect([FIRST_PAGE.length, ON_PAGES.length]).toEqual([48, 18]);
    expect([...FIRST_PAGE, ...ON_PAGES].filter((c) => !designHarm(c))).toEqual([]);
  });

  it('puts only flashing among what can hurt somebody, and what was not measured with no harm', () => {
    const of = (kind: string) => [...FIRST_PAGE, ...ON_PAGES].filter((c) => designHarm(c) === kind);
    expect(of('body')).toEqual(['flash']);
    expect(of('none').sort()).toEqual(['page-load', 'timed-out']);
    expect([of('way').length, of('practice').length]).toEqual([21, 42]);
    expect(designHarm('constructor')).toBeUndefined();
  });
});
