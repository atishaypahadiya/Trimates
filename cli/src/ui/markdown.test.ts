import { describe, expect, it } from 'vitest';
import { type Line, lineText, wrap } from './lines.js';
import { markdown } from './markdown.js';
import { CODE, INLINE_CODE } from './theme.js';

const text = (lines: Line[]) => lines.map(lineText).join('\n');
const LONG = 'Kerckhoffs proves each finding on a copy of your app before it reports anything, so a finding you see is one that really happened, not a guess about what might.';

describe('wrapping', () => {
  it('lets prose run to 100 columns however wide the terminal is', () => {
    const long = `${LONG} ${LONG}`;
    for (const columns of [120, 200]) {
      const lines = markdown(long, columns).map(lineText);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(100);
      expect(Math.max(...lines.map((l) => l.length))).toBeGreaterThan(90);
    }
  });

  it('fits a narrow terminal, and never starts a wrapped line with a space', () => {
    const lines = markdown(`${LONG}   with   extra   spaces.`, 60).map(lineText);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(60);
      expect(line).not.toMatch(/^\s/);
    }
  });

  it('keeps styles across a break and breaks a word longer than the line', () => {
    const lines = wrap([{ text: 'plain ' }, { text: 'bold words here', bold: true }], 10);
    expect(lines.map(lineText)).toEqual(['plain bold', 'words here']);
    expect(lines[1]![0]).toMatchObject({ bold: true });
    expect(wrap([{ text: 'a'.repeat(25) }], 10).map(lineText)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)]);
  });
});

describe('markdown', () => {
  it('renders bold, emphasis, inline code and links', () => {
    const [line] = markdown('Run **npm test**, then `trimates`; see [the docs](https://example.com).', 80);
    expect(lineText(line!)).toBe('Run npm test, then trimates; see the docs (https://example.com).');
    expect(line!.find((s) => s.text === 'npm test')).toMatchObject({ bold: true });
    expect(line!.find((s) => s.text === 'trimates')).toMatchObject({ color: INLINE_CODE });
  });

  it('renders lists with hanging indents, and one blank line between blocks', () => {
    expect(text(markdown(`Steps:\n\n- first item that is long enough to wrap onto a second line at this width\n- second\n  1. nested\n\nAfter.`, 60))).toBe(
      ['Steps:', '', '• first item that is long enough to wrap onto a second line', '  at this width', '• second', '  1. nested', '', 'After.'].join('\n'),
    );
  });

  it('puts code on a quiet background, keeps its indentation and colours it', () => {
    const lines = markdown('```ts\nconst x = "a"; // note\n  return 42\n```', 80);
    expect(lines.every((l) => l.every((s) => s.bg === CODE.bg))).toBe(true);
    expect(lineText(lines[1]!)).toMatch(/^   return 42 +$/);
    expect(lines[0]!.find((s) => s.text === 'const')).toMatchObject({ color: CODE.keyword });
    expect(lines[0]!.find((s) => s.text === '"a"')).toMatchObject({ color: CODE.string });
    expect(lines[0]!.find((s) => s.text === '// note')).toMatchObject({ color: CODE.comment });
    expect(new Set(lines.map((l) => lineText(l).length)).size).toBe(1);
  });

  it('treats an unclosed fence as code to the end, as a reply streams', () => {
    const lines = markdown('Here:\n\n```py\nprint(1)', 80);
    expect(lineText(lines.at(-1)!)).toMatch(/^ print\(1\)/);
    expect(lines.at(-1)![0]).toMatchObject({ bg: CODE.bg });
  });

  it('renders headings bold and quotes dim, and leaves unclosed marks as written', () => {
    const lines = markdown('# Result\n\n> quoted\n\nA * star and **half', 80);
    expect(lines[0]![0]).toMatchObject({ text: 'Result', bold: true });
    expect(lineText(lines[2]!)).toBe('│ quoted');
    expect(lineText(lines[4]!)).toBe('A * star and **half');
  });
});

const TABLE = '| Check | Result | Where |\n|---|:---|---:|\n| CSP | missing | 26 |\n| `nosniff` | set | 3 |\n';

describe('a table', () => {
  it('lines its columns up, with a bold header and one thin line under it', () => {
    const lines = markdown(`Two checks:\n\n${TABLE}\nThat is all.`, 80);
    expect(lines.map((l) => lineText(l).trimEnd())).toEqual(['Two checks:', '', 'Check    Result   Where', '───────────────────────', 'CSP      missing     26', 'nosniff  set          3', '', 'That is all.']);
    expect(lines[2]!.filter((s) => s.text.trim()).every((s) => s.bold)).toBe(true);
    expect(lines[3]!.every((s) => s.dim)).toBe(true);
    expect(lines[5]!.find((s) => s.text === 'nosniff')).toMatchObject({ color: INLINE_CODE });
  });

  it('wraps a long cell inside its column, every column still starting where it starts', () => {
    const long = '| Finding | Why it matters |\n|---|---|\n| No CSP | A script injected anywhere on the page runs with the full rights of the page and the user |\n| HSTS | Fine |';
    const lines = markdown(long, 50).map((l) => lineText(l).trimEnd());
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(50);
    const at = lines[0]!.indexOf('Why');
    expect(lines.slice(2, -1).every((l) => l.slice(0, at).trim() === '' || l.slice(0, at).trim() === 'No CSP')).toBe(true);
    expect(lines.slice(2).map((l) => l.slice(at)).join(' ').replace(/\s+/g, ' ')).toBe('A script injected anywhere on the page runs with the full rights of the page and the user Fine');
  });

  it('becomes a short block per row when its columns cannot fit', () => {
    const wide = '| Rule | Severity | File | Proof | Route | Fix |\n|---|---|---|---|---|---|\n| csp-missing | medium | apps/web/public/_headers | proved | GET / | fixed |';
    expect(markdown(wide, 34).map((l) => lineText(l).trimEnd())).toEqual(['csp-missing', '  Severity: medium', '  File: apps/web/public/_headers', '  Proof: proved', '  Route: GET /', '  Fix: fixed']);
  });

  it('uses the whole width when it needs it, past where prose stops', () => {
    const cells = Array.from({ length: 6 }, (_, i) => `column number ${i} here`);
    const wide = `| ${cells.join(' | ')} |\n|${'---|'.repeat(6)}\n| ${cells.join(' | ')} |`;
    const lines = markdown(wide, 160).map((l) => lineText(l).trimEnd());
    expect(lines).toHaveLength(3);
    expect(lines[0]!.length).toBeGreaterThan(100);
  });

  it('holds back what a streaming reply has not finished, so text never turns into a table or a row half-drawn', () => {
    const shown = (t: string) => markdown(t, 80, { live: true }).map((l) => lineText(l).trimEnd());
    expect(shown('Two checks:\n\n| Check | Result |')).toEqual(['Two checks:']);
    expect(shown('Two checks:\n\n| Check | Result |\n|---|--')).toEqual(['Two checks:']);
    expect(shown('Two checks:\n\n| Check | Result |\n|---|---|\n| CSP | miss')).toEqual(['Two checks:', '', 'Check  Result', '─────────────']);
    expect(shown('Two checks:\n\n| Check | Result |\n|---|---|\n| CSP | missing |\n')).toEqual(['Two checks:', '', 'Check  Result', '──────────────', 'CSP    missing']);
    expect(markdown('Two checks:\n\n| Check | Result |', 80).map(lineText)).toEqual(['Two checks:', '', '| Check | Result |']);
  });
});

describe('a list', () => {
  it('keeps a numbered list numbered, across blank lines and nested items, however the model numbered it', () => {
    expect(text(markdown('1. first\n   - a detail\n1. second\n\n1. third', 80))).toBe(['1. first', '   • a detail', '2. second', '3. third'].join('\n'));
  });

  it('indents a nested list under its item’s text, and a paragraph that belongs to the item', () => {
    expect(text(markdown('- outer\n  - inner that is long enough to wrap at this narrow width\n\n  More about outer.\n\nAfter.', 40))).toBe(
      ['• outer', '  • inner that is long enough to wrap at', '    this narrow width', '', '  More about outer.', '', 'After.'].join('\n'),
    );
  });
});
