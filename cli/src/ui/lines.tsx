import { Text, useWindowSize } from 'ink';
import { contentWidth, PROSE_WIDTH } from './theme.js';
import stringWidth from 'string-width';
import { printable } from './printable.js';

// For copying a selection: chrome is drawn but never copied (bullets, the band's prompt, hanging
// indents, padding); code marks a code block's lines, copied exactly; soft, on a line's last segment,
// says the line goes on in the next one: after a space ('space') or straight on ('join').
export type Seg = {
  text: string;
  color?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  strike?: boolean;
  inverse?: boolean;
  chrome?: boolean;
  code?: boolean;
  soft?: 'space' | 'join';
};
export type Line = Seg[];

export const blank = (): Line => [];
export const plain = (text: string, style: Omit<Seg, 'text'> = {}): Line => [{ text, ...style }];
export const lineText = (line: Line) => line.map((s) => s.text).join('');
export const lineWidth = (line: Line) => [...lineText(line)].length;

const width = (text: string) => [...text].length;

// Word wrap that keeps each segment's style. A wrapped line never starts with a space; a word longer
// than the line is broken. indent goes in front of every line after the first.
export function wrap(segs: Seg[], max: number, indent: Line = []): Line[] {
  const room = (first: boolean) => Math.max(1, max - (first ? 0 : lineWidth(indent)));
  type Tok = { text: string; style: Omit<Seg, 'text'>; space: boolean };
  const toks: Tok[] = [];
  for (const { text, ...style } of segs) for (const part of text.split(/(\s+)/)) if (part) toks.push({ text: part, style, space: /^\s+$/.test(part) });

  const lines: Line[] = [];
  let line: Line = [];
  let used = 0;
  let pendingSpace: Tok | undefined;
  const push = (text: string, style: Omit<Seg, 'text'>) => {
    const last = line.at(-1);
    if (last && sameStyle(last, style)) last.text += text;
    else line.push({ text, ...style });
    used += width(text);
  };
  const breakLine = (soft: 'space' | 'join') => {
    const last = line.at(-1);
    if (last) last.soft = soft;
    lines.push(line);
    line = indent.map((s) => ({ ...s, chrome: true }));
    used = 0;
    pendingSpace = undefined;
  };
  for (const tok of toks) {
    if (tok.space) {
      if (used > 0) pendingSpace = tok;
      continue;
    }
    let word = tok.text;
    const spaceWidth = pendingSpace ? 1 : 0;
    if (used > 0 && used + spaceWidth + width(word) > room(lines.length === 0)) breakLine('space');
    else if (pendingSpace) push(' ', pendingSpace.style);
    pendingSpace = undefined;
    while (width(word) > room(lines.length === 0) - used) {
      const fit = room(lines.length === 0) - used;
      if (fit <= 0) {
        breakLine('space');
        continue;
      }
      push([...word].slice(0, fit).join(''), tok.style);
      word = [...word].slice(fit).join('');
      breakLine('join');
    }
    if (word) push(word, tok.style);
  }
  lines.push(line);
  return lines;
}

// Breaks at the width exactly, keeping every space: for code, where indentation is meaning. indent goes in
// front of every line after the first.
export function hardWrap(segs: Seg[], max: number, indent: Line = []): Line[] {
  const room = (first: boolean) => Math.max(1, max - (first ? 0 : lineWidth(indent)));
  const lines: Line[] = [[]];
  let used = 0;
  for (const { text, ...style } of segs) {
    for (const ch of text) {
      if (used === room(lines.length === 1)) {
        const full = lines.at(-1)!.at(-1);
        if (full) full.soft = 'join';
        lines.push(indent.map((s) => ({ ...s, chrome: true })));
        used = 0;
      }
      const line = lines.at(-1)!;
      const last = line.at(-1);
      if (last && sameStyle(last, style)) last.text += ch;
      else line.push({ text: ch, ...style });
      used++;
    }
  }
  return lines;
}

// Text that must show exactly as it is, such as a command: word-wrapped where that changes none of it, and
// otherwise broken at the edge with every character kept, as the word wrap closes up a run of spaces and
// drops leading ones. Each continuation goes under the same indent either way.
export function exactWrap(segs: Seg[], max: number, indent: Line = []): Line[] {
  const words = wrap(segs, max, indent);
  const text = segs.map((s) => s.text).join('');
  // Text over several lines cannot show exactly on one row; it shows joined, as the word wrap joins it.
  if (text.includes('\n')) return words;
  const skip = lineText(indent).length;
  const said = words.map((l, i) => (i === 0 ? '' : words[i - 1]!.at(-1)?.soft === 'space' ? ' ' : '') + lineText(l).slice(i === 0 ? 0 : skip)).join('');
  if (said === text) return words;
  // Broken as it is drawn: a control character, such as a tab, shows as its escape, wider than itself.
  return hardWrap(segs.map((s) => ({ ...s, text: printable(s.text) })), max, indent);
}

// A key hint broken only between its phrases, so no key is parted from what it does; each line starts at the
// same edge. A phrase wider than the room is word-wrapped.
export function phraseWrap(text: string, max: number, sep = ' · '): string[] {
  const lines: string[] = [];
  let line = '';
  for (const phrase of text.split(sep)) {
    if (line && width(line + sep + phrase) <= max) {
      line += sep + phrase;
      continue;
    }
    if (line) lines.push(line);
    const pieces = width(phrase) > max ? wrap([{ text: phrase }], max).map(lineText) : [phrase];
    lines.push(...pieces.slice(0, -1));
    line = pieces.at(-1) ?? '';
  }
  lines.push(line);
  return lines;
}

function sameStyle(a: Seg, b: Omit<Seg, 'text'>) {
  return (
    a.color === b.color &&
    a.bg === b.bg &&
    !!a.bold === !!b.bold &&
    !!a.dim === !!b.dim &&
    !!a.italic === !!b.italic &&
    !!a.strike === !!b.strike &&
    !!a.inverse === !!b.inverse &&
    !!a.chrome === !!b.chrome &&
    !!a.code === !!b.code
  );
}

// Pads a line to a width with its last background, for blocks that carry one. The padding is never copied.
export function pad(line: Line, to: number, style: Omit<Seg, 'text'> = {}): Line {
  const gap = to - lineWidth(line);
  return gap > 0 ? [...line, { text: ' '.repeat(gap), ...style, chrome: true }] : line;
}

export function indentLines(lines: Line[], prefix: Line): Line[] {
  return lines.map((l) => [...prefix.map((s) => ({ ...s })), ...l]);
}

// selected: the columns [from, to) drawn as selected.
export function LineView({ line, selected }: { line: Line; selected?: [number, number] | undefined }) {
  if (!line.length) return <Text> </Text>;
  const segs = selected ? highlighted(line, selected) : line;
  return (
    <Text wrap="truncate-end">
      {segs.map((s, i) => (
        <Text key={i} color={s.color} backgroundColor={s.bg} bold={s.bold} dimColor={s.dim} italic={s.italic} strikethrough={s.strike} inverse={s.inverse}>
          {printable(s.text)}
        </Text>
      ))}
    </Text>
  );
}

// A paragraph wrapped by Trimates rather than Ink, whose wrapping keeps the space at a break.
export function Paragraph({ text, dim }: { text: string; dim?: boolean }) {
  const width = Math.min(PROSE_WIDTH, contentWidth(useWindowSize().columns));
  return <LinesView lines={wrap([{ text, ...(dim ? { dim } : {}) }], width)} />;
}

export function LinesView({ lines, selected }: { lines: Line[]; selected?: (i: number) => [number, number] | undefined }) {
  return (
    <>
      {lines.map((line, i) => (
        <LineView key={i} line={line} selected={selected?.(i)} />
      ))}
    </>
  );
}

// The line with the selected cells in reverse video: the terminal's own colours swapped, so it reads on any
// theme and in 256 colours, and every cell keeps its width.
export function highlighted(line: Line, [from, to]: [number, number]): Line {
  const out: Line = [];
  for (const cell of cells(line)) {
    const on = cell.col + cell.width > from && cell.col < to;
    const { text: _, soft: __, ...style } = cell.seg;
    const s: Omit<Seg, 'text'> = on ? { ...style, inverse: true, dim: false } : style;
    const last = out.at(-1);
    if (last && sameStyle(last, s)) last.text += cell.text;
    else out.push({ text: cell.text, ...s });
  }
  return out;
}

export type Cell = { text: string; col: number; width: number; seg: Seg };

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Each character as the terminal draws it, with the column it starts at: wide ones (CJK, emoji) take two.
// From the drawn text, escapes and all, so a selection copies what the person saw and never a hidden
// control or direction character that would paste into a shell as something else.
export function cells(line: Line): Cell[] {
  const out: Cell[] = [];
  let col = 0;
  for (const seg of line) {
    for (const { segment } of graphemes.segment(printable(seg.text))) {
      const w = stringWidth(segment);
      out.push({ text: segment, col, width: w, seg });
      col += w;
    }
  }
  return out;
}
