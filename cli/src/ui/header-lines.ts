import { LARGE, SMALL } from './header-art.js';
import type { Line, Seg } from './lines.js';
import { INSPECTORS } from './theme.js';

// The logo's three dots are the three inspectors, in this order.
const DOT_COLORS = [INSPECTORS.itten.color, INSPECTORS.kerckhoffs.color, INSPECTORS.erlang.color];
const DOTS = '● ● ●';

// Where and what Trimates talks to, and the folder: "Ollama · qwen3:4b · ~/projects/trimates".
export type HeaderInfo = { where?: string; model?: string; folder: string };

const dots = (row: string): Seg[] =>
  row.split('●').flatMap((part, i, parts) => [{ text: part }, ...(i < parts.length - 1 ? [{ text: '●', ...(DOT_COLORS[i] ? { color: DOT_COLORS[i] } : {}) }] : [])]);

// The first lines of the conversation, at the content width: the wordmark with the version on its
// first row, flush right, then one dim line of what Trimates is connected to. It scrolls away with the rest.
// `height` is how many lines can show above the input: the large wordmark is used only if it fits
// whole, since the screen keeps the end of the conversation and a taller header would lose its top row.
export function headerLines(width: number, version: string, info?: HeaderInfo, height = Infinity): Line[] {
  const v = `v${version}`;
  const large = width >= [...LARGE[0]!].length + 2 + v.length && height >= LARGE.length + 1;
  const art = [...(large ? LARGE : SMALL)];
  // In the narrowest windows the dots move left to stay on screen; the letters never reach them.
  const first = art[0]!;
  if ([...first].length > width) art[0] = first.slice(0, first.length - DOTS.length).trimEnd().padEnd(width - DOTS.length) + DOTS;
  const rows: Line[] = art.map((row) => dots(row));
  const firstWidth = [...art[0]!].length;
  const versionOnArt = firstWidth + 2 + v.length <= width;
  if (versionOnArt) rows[0]!.push({ text: ' '.repeat(width - firstWidth - v.length) }, { text: v, dim: true });
  const room = width - (versionOnArt ? 0 : v.length + 2);
  const lead = info ? [info.where, info.model].filter((p): p is string => !!p).map((p) => `${p} · `).join('') : '';
  let folder = info?.folder ?? '';
  // A long folder loses its start, which says least; then the line is cut.
  const spare = room - [...lead].length;
  if ([...folder].length > spare) folder = spare > 1 ? `…${[...folder].slice(-(spare - 1)).join('')}` : '';
  let text = (lead + folder).replace(/ · $/, '');
  if ([...text].length > room) text = [...text].slice(0, Math.max(0, room - 1)).join('') + '…';
  const line: Line = text ? [{ text, dim: true }] : [];
  if (!versionOnArt) line.push({ text: ' '.repeat(Math.max(1, width - [...text].length - v.length)) }, { text: v, dim: true });
  return [...rows, line];
}
