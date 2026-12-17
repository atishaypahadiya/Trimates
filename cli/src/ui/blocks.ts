import { indentLines, type Line, plain, wrap } from './lines.js';
import { markdown } from './markdown.js';
import { AMBER, ERROR, PROSE_WIDTH } from './theme.js';

export type Entry =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; thinking?: string; thoughtMs?: number }
  | { kind: 'interrupted' }
  | { kind: 'note'; text: string }
  | { kind: 'info'; rows: [string, string][] }
  | { kind: 'error'; text: string; hint: string };

export function duration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

const prose = (columns: number) => Math.min(PROSE_WIDTH, columns);

// Each entry as lines at a width. expanded opens what is collapsed, such as a model's thinking.
export function entryLines(entry: Entry, columns: number, expanded = false): Line[] {
  switch (entry.kind) {
    case 'user':
      return entry.text
        .split('\n')
        .flatMap((para, i) => wrap([{ text: i === 0 ? '> ' : '  ', color: AMBER }, { text: para }], prose(columns), [{ text: '  ' }]));
    case 'assistant': {
      const thought: Line[] = entry.thoughtMs === undefined ? [] : [plain(`Thought for ${duration(entry.thoughtMs)}`, { dim: true })];
      if (expanded && entry.thinking) thought.push(...indentLines(wrap([{ text: entry.thinking.trim(), dim: true }], prose(columns) - 2), [{ text: '  ' }]), []);
      return [...thought, ...markdown(entry.text, columns)];
    }
    case 'interrupted':
      return [plain('Interrupted · what should Trimates do instead?')];
    case 'note':
      return entry.text.split('\n').flatMap((para) => wrap([{ text: para, dim: true }], prose(columns)));
    case 'info': {
      const left = Math.max(...entry.rows.map(([a]) => [...a].length)) + 3;
      return entry.rows.flatMap(([a, b]) =>
        wrap([{ text: b, dim: true }], Math.max(10, prose(columns) - left)).map((l, i) => [{ text: i === 0 ? a.padEnd(left) : ' '.repeat(left) }, ...l]),
      );
    }
    case 'error':
      return [
        ...wrap([{ text: '✗ ', color: ERROR }, { text: entry.text }], prose(columns), [{ text: '  ' }]),
        ...wrap([{ text: entry.hint, dim: true }], prose(columns) - 2).map((l) => [{ text: '  ' }, ...l]),
      ];
  }
}

// Blocks with one blank line between them.
export function stack(blocks: Line[][]): Line[] {
  return blocks.filter((b) => b.length).flatMap((b, i) => (i === 0 ? b : [[], ...b]));
}
