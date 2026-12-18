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

  it('shows invisible Unicode in single-line text, so a name cannot read as something else', () => {
    expect(printable('shop\u202Etxt.exe')).toBe('shop\\u{202e}txt.exe');
    expect(printable('a\u200Bb\u2028c\uFEFF')).toBe('a\\u{200b}b\\u{2028}c\\u{feff}');
  });

  it('keeps emoji joiners in replies but still shows direction controls', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(printable(family, { multiline: true })).toBe(family);
    expect(printable('ok\u202Eko', { multiline: true })).toBe('ok\\u{202e}ko');
  });

  it('leaves ordinary text alone', () => {
    expect(printable('~/projects/shop — trimates ● ✓')).toBe('~/projects/shop — trimates ● ✓');
  });
});
