import { Text, useWindowSize } from 'ink';
import { contentWidth, PROSE_WIDTH } from './theme.js';
import { printable } from './printable.js';

export type Seg = { text: string; color?: string; bg?: string; bold?: boolean; dim?: boolean; italic?: boolean; strike?: boolean };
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
  const breakLine = () => {
    lines.push(line);
    line = indent.map((s) => ({ ...s }));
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
    if (used > 0 && used + spaceWidth + width(word) > room(lines.length === 0)) breakLine();
    else if (pendingSpace) push(' ', pendingSpace.style);
    pendingSpace = undefined;
    while (width(word) > room(lines.length === 0) - used) {
      const fit = room(lines.length === 0) - used;
      if (fit <= 0) {
        breakLine();
        continue;
      }
      push([...word].slice(0, fit).join(''), tok.style);
      word = [...word].slice(fit).join('');
      breakLine();
    }
    if (word) push(word, tok.style);
  }
  lines.push(line);
  return lines;
}

// Breaks at the width exactly, keeping every space: for code, where indentation is meaning.
export function hardWrap(segs: Seg[], max: number): Line[] {
  const lines: Line[] = [[]];
  let used = 0;
  for (const { text, ...style } of segs) {
    for (const ch of text) {
      if (used === max) {
        lines.push([]);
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

function sameStyle(a: Seg, b: Omit<Seg, 'text'>) {
  return a.color === b.color && a.bg === b.bg && !!a.bold === !!b.bold && !!a.dim === !!b.dim && !!a.italic === !!b.italic && !!a.strike === !!b.strike;
}

// Pads a line to a width with its last background, for blocks that carry one.
export function pad(line: Line, to: number, style: Omit<Seg, 'text'> = {}): Line {
  const gap = to - lineWidth(line);
  return gap > 0 ? [...line, { text: ' '.repeat(gap), ...style }] : line;
}

export function indentLines(lines: Line[], prefix: Line): Line[] {
  return lines.map((l) => [...prefix.map((s) => ({ ...s })), ...l]);
}

export function LineView({ line }: { line: Line }) {
  if (!line.length) return <Text> </Text>;
  return (
    <Text wrap="truncate-end">
      {line.map((s, i) => (
        <Text key={i} color={s.color} backgroundColor={s.bg} bold={s.bold} dimColor={s.dim} italic={s.italic} strikethrough={s.strike}>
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

export function LinesView({ lines }: { lines: Line[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <LineView key={i} line={line} />
      ))}
    </>
  );
}
