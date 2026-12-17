import { describe, expect, it } from 'vitest';
import { printable } from './printable.js';

describe('printable', () => {
  it('shows escape sequences and other control characters as text', () => {
    expect(printable('shop\x1b[2J\x1b[Hfake')).toBe('shop\\x1b[2J\\x1b[Hfake');
    expect(printable('a\rb\x07c\x9bd')).toBe('a\\x0db\\x07c\\x9bd');
  });

  it('keeps newlines and tabs only when asked', () => {
    expect(printable('a\nb\tc')).toBe('a\\x0ab\\x09c');
    expect(printable('a\nb\tc\x1b', { multiline: true })).toBe('a\nb\tc\\x1b');
  });

  it('leaves ordinary text alone', () => {
    expect(printable('~/projects/shop — trimates ● ✓')).toBe('~/projects/shop — trimates ● ✓');
  });
});
