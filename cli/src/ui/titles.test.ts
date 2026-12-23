import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixingOf, hasTitle, titleOf } from './titles.js';

// Every check Kerckhoffs emits, as its reference lists them.
const CHECKS = [...readFileSync(new URL('../../../packages/kerckhoffs/docs/reference/checks.md', import.meta.url), 'utf8').matchAll(/\*\*Check ids:\*\* (.+)\./g)].flatMap((m) => [...m[1]!.matchAll(/`([a-z0-9-]+)`/g)].map((c) => c[1]!));

describe("a finding's title", () => {
  it('exists for every check Kerckhoffs emits, short and plain', () => {
    expect(CHECKS.length).toBeGreaterThan(60);
    for (const c of CHECKS) {
      expect(hasTitle(c), c).toBe(true);
      expect(titleOf(c).length, c).toBeLessThanOrEqual(50);
      expect(titleOf(c), c).not.toContain(c);
    }
  });

  it("is another inspector's rule in words until it has one", () => {
    expect(titleOf('contrast-low')).toBe('Contrast low');
  });
});

describe('what a fix attempt is fixing', () => {
  it('reads as a phrase after “fixing”', () => {
    expect(fixingOf('csp-missing')).toBe('fixing the missing Content-Security-Policy');
    expect(fixingOf('nosniff')).toBe('fixing the missing X-Content-Type-Options header');
    expect(fixingOf('cors-origin')).toBe('fixing “Any site can read its answers”');
  });
});
