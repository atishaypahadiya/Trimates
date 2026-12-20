import { describe, expect, it } from 'vitest';
import { runningToolLine, toolLines } from './blocks.js';
import { exactWrap, type Line, lineText, phraseWrap, type Seg, wrap } from './lines.js';

const INDENT: Line = [{ text: '  ' }];
// The text a set of wrapped lines stands for: each continuation without its indent, joined as its break says.
const unwrapped = (lines: Line[], indent = '  ') =>
  lines.map((l, i) => (i === 0 ? lineText(l) : (lines[i - 1]!.at(-1)?.soft === 'space' ? ' ' : '') + lineText(l).slice(indent.length))).join('');

describe('exactWrap', () => {
  const ordinary: Seg[][] = [
    [{ text: '● ', chrome: true }, { text: 'Read src/checkout/cart-summary.tsx · ~/projects/shop' }],
    [{ text: '● ', chrome: true }, { text: 'Ran npm run build -- --filter checkout --filter cart --filter summary · ~/projects/shop' }],
    [{ text: '● ', chrome: true }, { text: 'Read src/a-very-long-folder-name/that-goes-on/and-on-past-the-edge/of-the-row.tsx' }],
    [{ text: '● ', color: 'cyan', chrome: true }, { text: 'Ran ' }, { text: 'Itten on the checkout page and the cart page', color: 'cyan' }],
  ];
  for (const width of [20, 40, 57, 76])
    it(`gives what the word wrap gives where that keeps the text as it is, at ${width}`, () => {
      for (const segs of ordinary) expect(exactWrap(segs, width, INDENT)).toEqual(wrap(segs, width, INDENT));
    });

  const spaced = "touch 'the  quarterly  report.txt'   '  leading.txt'";
  for (const width of [30, 57, 76, 120])
    it(`keeps every space of a command, and breaks it at the edge under the indent, at ${width}`, () => {
      const segs: Seg[] = [{ text: '● ', chrome: true }, { text: `Ran ${spaced}` }];
      const lines = exactWrap(segs, width, INDENT);
      expect(lines.length).toBe(width >= 2 + 4 + spaced.length ? 1 : Math.ceil((2 + 4 + spaced.length - width) / (width - 2)) + 1);
      expect(unwrapped(lines)).toBe(`● Ran ${spaced}`);
      for (const line of lines) expect([...lineText(line)].length).toBeLessThanOrEqual(width);
      for (const line of lines.slice(1)) expect(line[0]).toEqual({ text: '  ', chrome: true });
      for (const line of lines.slice(0, -1)) expect(line.at(-1)!.soft).toBe('join');
      expect(lines[0]![0]).toEqual({ text: '● ', chrome: true });
    });

  it('shows a tab as the escape it is drawn as, breaking where it is drawn', () => {
    expect(exactWrap([{ text: 'printf a\tb  c' }], 10, INDENT).map(lineText)).toEqual(['printf a\\x', '  09b  c']);
  });

  it('joins text over several lines as the word wrap does, as a row is one line', () => {
    const segs: Seg[] = [{ text: '● ', chrome: true }, { text: "Ran cat <<'EOF' > notes.txt\n  two  spaces\nEOF" }];
    expect(exactWrap(segs, 20, INDENT)).toEqual(wrap(segs, 20, INDENT));
  });

  it('keeps each segment its style when it breaks at the edge', () => {
    const segs: Seg[] = [{ text: '● ', color: 'cyan', chrome: true }, { text: 'Ran ' }, { text: 'Itten  on  the  checkout  page', color: 'cyan' }];
    const lines = exactWrap(segs, 20, INDENT);
    expect(lines.map(lineText)).toEqual(['● Ran Itten  on  the', '    checkout  page']);
    expect(lines[0]).toEqual([{ text: '● ', color: 'cyan', chrome: true }, { text: 'Ran ' }, { text: 'Itten  on  the', color: 'cyan', soft: 'join' }]);
    expect(lines[1]).toEqual([{ text: '  ', chrome: true }, { text: '  checkout  page', color: 'cyan' }]);
  });
});

describe("a tool's rows in the transcript", () => {
  const command = "touch 'the  quarterly  report.txt'   '  leading.txt' · ~/shop";
  for (const columns of [57, 77, 117]) {
    it(`keep every space of the command when finished, at ${columns} content columns`, () => {
      const lines = toolLines({ kind: 'tool', verb: 'Ran', target: command, summary: 'exit 0 · no output', detail: [] }, columns);
      const head = lines.slice(0, -1);
      expect(unwrapped(head)).toBe(`● Ran ${command}`);
      expect(head.length).toBe(columns < 76 ? 2 : 1);
    });

    it(`keep every space of the command while it runs, at ${columns} content columns`, () => {
      const lines = runningToolLine('⠋', 'Ran', command, columns);
      expect(unwrapped(lines)).toBe(`⠋ Running ${command}`);
      expect(lines.length).toBe(columns < 76 ? 2 : 1);
    });
  }

  it('wrap an ordinary row as before', () => {
    const target = 'npm run build -- --filter checkout --filter cart --filter summary · ~/projects/shop';
    expect(toolLines({ kind: 'tool', verb: 'Ran', target, summary: 'exit 0', detail: [] }, 57).slice(0, -1)).toEqual(wrap([{ text: '● ', chrome: true }, { text: `Ran ${target}` }], 57, INDENT));
    expect(runningToolLine('⠋', 'Ran', target, 57)).toEqual(wrap([{ text: '⠋ ', chrome: true }, { text: `Running ${target}`, dim: true }], 57, INDENT));
  });
});

describe('phraseWrap', () => {
  const HINT = '↑↓ or a number to choose · enter to confirm · esc for No';
  it('keeps a hint that fits on one line', () => {
    expect(phraseWrap(HINT, 56)).toEqual([HINT]);
    expect(phraseWrap(HINT, 80)).toEqual([HINT]);
  });

  it('breaks between phrases, never inside one, each line from the same edge', () => {
    expect(phraseWrap(HINT, 53)).toEqual(['↑↓ or a number to choose · enter to confirm', 'esc for No']);
    expect(phraseWrap(HINT, 40)).toEqual(['↑↓ or a number to choose', 'enter to confirm · esc for No']);
    expect(phraseWrap(HINT, 24)).toEqual(['↑↓ or a number to choose', 'enter to confirm', 'esc for No']);
  });

  it('word-wraps only a phrase wider than the room', () => {
    expect(phraseWrap(HINT, 16)).toEqual(['↑↓ or a number', 'to choose', 'enter to confirm', 'esc for No']);
  });
});
