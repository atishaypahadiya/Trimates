import { describe, expect, it } from 'vitest';
import { type Line, lineText, wrap } from './lines.js';
import { markdown } from './markdown.js';
import { CODE, INLINE_CODE } from './theme.js';

const text = (lines: Line[]) => lines.map(lineText).join('\n');
const LONG = 'Kerckhoffs proves each finding on a copy of your app before it reports anything, so a finding you see is one that really happened, not a guess about what might.';

describe('wrapping', () => {
  it('stops prose at 76 columns however wide the terminal is', () => {
    for (const columns of [80, 120, 200]) for (const line of markdown(LONG, columns)) expect(lineText(line).length).toBeLessThanOrEqual(76);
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
