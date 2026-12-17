import { LARGE, SMALL } from './header-art.js';
import type { Line } from './lines.js';
import { INSPECTORS } from './theme.js';

const TAGLINE = 'Three verifiers for your web app.';
const LARGE_WIDTH = 80;
// The logo's three dots are the three inspectors, in this order.
const DOT_COLORS = [INSPECTORS.itten.color, INSPECTORS.kerckhoffs.color, INSPECTORS.erlang.color];

// The wordmark keeps its drawn size; the rule and the tagline line span the terminal.
export function headerLines(columns: number, version: string): Line[] {
  const art = columns >= LARGE_WIDTH ? LARGE : SMALL;
  const rows: Line[] = art.map((row) =>
    row.split('●').flatMap((part, i, parts) => [{ text: part }, ...(i < parts.length - 1 ? [{ text: '●', ...(DOT_COLORS[i] ? { color: DOT_COLORS[i] } : {}) }] : [])]),
  );
  const v = `v${version}`;
  const gap = Math.max(1, columns - TAGLINE.length - v.length);
  return [...rows, [{ text: '─'.repeat(columns), dim: true }], [{ text: TAGLINE + ' '.repeat(gap) + v, dim: true }]];
}
