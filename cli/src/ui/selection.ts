import { type Cell, cells, type Line } from './lines.js';

// A place in the conversation: a line of it and a column of that line. Kept in these terms rather than
// screen rows, so a selection stays on its text while the conversation scrolls under it.
export type Point = { line: number; col: number };
// Both ends are cells in the selection; col Infinity runs to the end of the line.
export type Range = { start: Point; end: Point };

const before = (a: Point, b: Point) => a.line < b.line || (a.line === b.line && a.col < b.col);

export const ordered = (a: Point, b: Point): Range => (before(b, a) ? { start: b, end: a } : { start: a, end: b });

// The columns [from, to) of one line that a range covers.
export function columnsOf(range: Range, line: number): [number, number] | undefined {
  if (line < range.start.line || line > range.end.line) return undefined;
  return [line === range.start.line ? range.start.col : 0, line === range.end.line ? range.end.col + 1 : Infinity];
}

const isCode = (line: Line | undefined) => !!line?.some((s) => s.code);
const softOf = (line: Line | undefined) => line?.find((s) => s.soft)?.soft;
const covers = (c: Cell, from: number, to: number) => c.col + c.width > from && c.col < to;

// The selected text as it was written, not as it is drawn: no margins, bullets, prompts or padding,
// lines that were only wrapped to fit joined again, code exactly as it is.
export function extract(lines: Line[], range: Range): string {
  let out = '';
  for (let i = range.start.line; i <= Math.min(range.end.line, lines.length - 1); i++) {
    const line = lines[i]!;
    const [from, to] = columnsOf(range, i)!;
    let text = cells(line)
      .filter((c) => !c.seg.chrome && covers(c, from, to))
      .map((c) => c.text)
      .join('');
    if (!isCode(line)) text = text.trimEnd();
    out += text;
    if (i === range.end.line) break;
    const soft = to === Infinity ? softOf(line) : undefined;
    if (soft === 'join') continue;
    if (soft === 'space') out += out && !out.endsWith(' ') ? ' ' : '';
    else out += '\n';
  }
  return out.replace(/^\n+|\n+$/g, '');
}

// Letters and digits, and the marks that hold paths and flags together.
const WORD = /^[\p{L}\p{N}_\-/.~]+$/u;

// The word under a point, as a double-click takes it.
export function wordAt(lines: Line[], p: Point): Range | undefined {
  const all = cells(lines[p.line] ?? []);
  const i = all.findIndex((c) => c.col <= p.col && p.col < c.col + c.width);
  const inWord = (c: Cell | undefined) => !!c && !c.seg.chrome && WORD.test(c.text);
  if (!inWord(all[i])) return undefined;
  let a = i;
  let b = i;
  while (inWord(all[a - 1])) a--;
  while (inWord(all[b + 1])) b++;
  return { start: { line: p.line, col: all[a]!.col }, end: { line: p.line, col: all[b]!.col + all[b]!.width - 1 } };
}

// What a triple-click takes: the whole of a code block, or the line as it was written, all its wrapped parts.
export function blockAt(lines: Line[], p: Point): Range | undefined {
  const line = lines[p.line];
  if (!line?.length) return undefined;
  let a = p.line;
  let b = p.line;
  if (isCode(line)) {
    while (isCode(lines[a - 1])) a--;
    while (isCode(lines[b + 1])) b++;
  } else {
    while (a > 0 && softOf(lines[a - 1])) a--;
    while (b < lines.length - 1 && softOf(lines[b])) b++;
  }
  return { start: { line: a, col: 0 }, end: { line: b, col: Infinity } };
}
