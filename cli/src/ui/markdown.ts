import { hardWrap, indentLines, type Line, pad, type Seg, wrap } from './lines.js';
import stringWidth from 'string-width';
import { CODE, ERROR, INLINE_CODE, PROSE_WIDTH, SUCCESS } from './theme.js';

// A small renderer for what a chat model writes: paragraphs, headings, lists, quotes, rules, tables and
// fenced code. It takes a partial reply as it streams, so an unclosed fence is code to the end; live, it holds
// back a table it cannot tell is one yet and a row still being written, so nothing is drawn one way and then
// another. Prose stops at 100 columns; a table and code use the whole width.
export const PROSE_MAX = 100;
type Level = { src: number; at: number; text: number; n?: number };

export function markdown(text: string, columns: number, opts: { live?: boolean } = {}): Line[] {
  const width = Math.min(PROSE_MAX, columns);
  const src = text.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').split('\n');
  const out: Line[] = [];
  // One blank line between blocks; list items follow each other without one.
  const state: { previous: 'none' | 'list' | 'block' } = { previous: 'none' };
  const start = (kind: 'list' | 'block') => {
    if (state.previous !== 'none' && !(kind === 'list' && state.previous === 'list')) out.push([]);
    state.previous = kind;
  };
  // The open list's levels, outermost first: where each item's marker and text start on the screen.
  let levels: Level[] = [];
  let para: string[] = [];
  let paraIndent = 0;
  const flush = () => {
    if (!para.length) return;
    start('block');
    const owner = paraIndent >= 2 ? levels.filter((l) => l.src < paraIndent).at(-1) : undefined;
    if (!owner) levels = [];
    const at = owner?.text ?? 0;
    const lines = wrap(inline(para.join(' ')), Math.max(1, width - at));
    out.push(...(at ? indentLines(lines, [{ text: ' '.repeat(at) }]) : lines));
    para = [];
  };
  const unterminated = (i: number) => i === src.length - 1;

  for (let i = 0; i < src.length; i++) {
    const line = src[i]!;
    const top = !/^\s/.test(line);
    const fence = /^\s*(```+|~~~+)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      flush();
      if (top) levels = [];
      const close = new RegExp(`^\\s*${fence[1]![0] === '`' ? '`' : '~'}{${fence[1]!.length},}\\s*$`);
      const code: string[] = [];
      for (i++; i < src.length && !close.test(src[i]!); i++) code.push(src[i]!);
      start('block');
      out.push(...codeBlock(code, fence[2] ?? '', columns));
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (line.includes('|') && !para.length) {
      const next = src[i + 1];
      if (opts.live && /^\s*\|/.test(line) && (next === undefined || (unterminated(i + 1) && /^[\s|:-]*$/.test(next)))) break;
      if (next !== undefined && DELIMITER.test(next)) {
        flush();
        levels = [];
        const rows: string[] = [];
        let j = i + 2;
        for (; j < src.length && src[j]!.trim() && src[j]!.includes('|'); j++) {
          if (opts.live && unterminated(j)) break;
          rows.push(src[j]!);
        }
        start('block');
        out.push(...table(line, next, rows, columns));
        if (opts.live && j < src.length && unterminated(j) && src[j]!.trim()) break;
        i = j - 1;
        continue;
      }
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      levels = [];
      start('block');
      out.push(...wrap(inline(heading[1]!).map((seg) => ({ ...seg, bold: true })), width));
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      levels = [];
      start('block');
      out.push([{ text: '─'.repeat(Math.min(width, 24)), dim: true }]);
      continue;
    }
    const item = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const s = item[1]!.length;
      while (levels.length && s < levels.at(-1)!.src) levels.pop();
      const sibling = levels.length && s <= levels.at(-1)!.src + 1 ? levels.pop() : undefined;
      const at = sibling?.at ?? levels.at(-1)?.text ?? 0;
      let body = item[3]!;
      // A list item's own wrapped lines continue it.
      while (i + 1 < src.length && /^\s{2,}\S/.test(src[i + 1]!) && !/^\s*([-*+]|\d{1,3}[.)])\s+/.test(src[i + 1]!)) body += ` ${src[++i]!.trim()}`;
      const numbered = /\d/.test(item[2]!);
      // Numbered as the list goes, whatever the model wrote: "1." on every item is a common way to write it.
      const n = numbered ? (sibling?.n !== undefined ? sibling.n + 1 : Number.parseInt(item[2]!, 10)) : undefined;
      const marker = n !== undefined ? `${n}. ` : '• ';
      levels.push({ src: s, at, text: at + marker.length, ...(n !== undefined ? { n } : {}) });
      start('list');
      const lines = wrap([{ text: marker, dim: n === undefined }, ...inline(body)], Math.max(1, width - at), [{ text: ' '.repeat(marker.length) }]);
      out.push(...(at ? indentLines(lines, [{ text: ' '.repeat(at) }]) : lines));
      continue;
    }
    const quote = /^\s{0,3}>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      levels = [];
      const body = [quote[1]!];
      while (i + 1 < src.length && /^\s{0,3}>/.test(src[i + 1]!)) body.push(src[++i]!.replace(/^\s{0,3}>\s?/, ''));
      start('block');
      out.push(...wrap([{ text: '│ ', dim: true }, ...inline(body.join(' ')).map((seg) => ({ ...seg, dim: true }))], width, [{ text: '│ ', dim: true }]));
      continue;
    }
    if (!para.length) paraIndent = line.length - line.trimStart().length;
    para.push(line.trim());
  }
  flush();
  return out;
}

const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const GAP = 2;
// A column narrower than its longest word breaks words; past this, a long word (a path, a URL) breaks instead.
const WORD_MAX = 15;

// A row's cells: split on | outside code spans, and not escaped.
function cellsOf(row: string): string[] {
  const t = row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const cells: string[] = [];
  let cell = '';
  let tick = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === '\\' && t[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (c === '`') {
      tick = !tick;
      cell += c;
    } else if (c === '|' && !tick) {
      cells.push(cell.trim());
      cell = '';
    } else cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

const widthOf = (segs: Seg[]) => stringWidth(segs.map((s) => s.text).join(''));

function table(header: string, delimiter: string, rows: string[], columns: number): Line[] {
  const head = cellsOf(header);
  const n = head.length;
  const align = cellsOf(delimiter).map((d) => (/^:-+:$/.test(d) ? 'center' : /-:$/.test(d) ? 'right' : 'left'));
  const body = rows.map((r) => {
    const c = cellsOf(r);
    return Array.from({ length: n }, (_, i) => c[i] ?? '');
  });
  const segs = [head, ...body].map((r) => r.map((c) => inline(c)));
  const natural = Array.from({ length: n }, (_, c) => Math.max(1, ...segs.map((r) => widthOf(r[c]!))));
  const least = Array.from({ length: n }, (_, c) => Math.max(1, Math.min(WORD_MAX, ...segs.map((r) => Math.max(0, ...r[c]!.map((s) => s.text).join('').split(/\s+/).map((w) => stringWidth(w)))))));
  const room = columns - GAP * (n - 1);
  if (least.reduce((a, b) => a + b, 0) > room) return blocks(head, segs, columns);
  const widths = [...natural];
  for (let over = widths.reduce((a, b) => a + b, 0) - room; over > 0; over--) {
    let widest = -1;
    for (let c = 0; c < n; c++) if (widths[c]! > least[c]! && (widest === -1 || widths[c]! > widths[widest]!)) widest = c;
    widths[widest]!--;
  }
  const rowLines = (cells: Seg[][], bold: boolean): Line[] => {
    const wrapped = cells.map((c, i) => wrap(bold ? c.map((s) => ({ ...s, bold: true })) : c, widths[i]!));
    const height = Math.max(1, ...wrapped.map((w) => w.length));
    return Array.from({ length: height }, (_, k) => {
      const line: Line = [];
      for (let c = 0; c < n; c++) {
        const cell = wrapped[c]![k] ?? [];
        const room = widths[c]! - widthOf(cell);
        const before = align[c] === 'right' ? room : align[c] === 'center' ? Math.floor(room / 2) : 0;
        const after = room - before;
        if (c) line.push({ text: ' '.repeat(GAP) });
        if (before) line.push({ text: ' '.repeat(before) });
        line.push(...cell);
        if (after && c < n - 1) line.push({ text: ' '.repeat(after) });
      }
      return line;
    });
  };
  const total = widths.reduce((a, b) => a + b, 0) + GAP * (n - 1);
  return [...rowLines(segs[0]!, true), [{ text: '─'.repeat(total), dim: true }], ...segs.slice(1).flatMap((r) => rowLines(r, false))];
}

// A table too wide for the window: each row as a short block, its first cell as the head and the rest under it.
function blocks(head: string[], segs: Seg[][][], columns: number): Line[] {
  const out: Line[] = [];
  segs.slice(1).forEach((row, r) => {
    if (r) out.push([]);
    out.push(...wrap(row[0]!.map((s) => ({ ...s, bold: true })), columns));
    for (let c = 1; c < row.length; c++) {
      if (!widthOf(row[c]!)) continue;
      const label: Seg[] = head[c] ? [{ text: `${head[c]}: `, dim: true }] : [];
      out.push(...indentLines(wrap([...label, ...row[c]!], Math.max(1, columns - 2)), [{ text: '  ' }]));
    }
  });
  return out;
}

// **bold**, *em*, `code`, ~~strike~~ and [text](url). Unclosed marks stay as written.
export function inline(text: string): Seg[] {
  const out: Seg[] = [];
  const re = /(`+)([^`]+?)\1|\*\*([^*]+?)\*\*|__([^_]+?)__|~~([^~]+?)~~|(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])|(?<![\w_])_([^_\s][^_]*?)_(?![\w_])|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    if (m[2] !== undefined) out.push({ text: m[2], color: INLINE_CODE });
    else if (m[3] ?? m[4]) out.push(...inline((m[3] ?? m[4])!).map((s) => ({ ...s, bold: true })));
    else if (m[5]) out.push(...inline(m[5]).map((s) => ({ ...s, strike: true })));
    else if (m[6] ?? m[7]) out.push(...inline((m[6] ?? m[7])!).map((s) => ({ ...s, italic: true })));
    else if (m[8]) out.push(...inline(m[8]), ...(m[9] === m[8] ? [] : [{ text: ` (${m[9]})`, dim: true }]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export function codeBlock(code: string[], lang: string, columns: number): Line[] {
  const inner = Math.max(...code.map((l) => [...l].length), 0);
  const width = Math.max(1, Math.min(columns, Math.max(inner + 2, Math.min(PROSE_WIDTH, columns))));
  const base = { bg: CODE.bg, color: CODE.fg, code: true };
  const rows = code.length ? code : [''];
  // One column of background either side; long code lines break at the edge rather than run off it.
  return rows.flatMap((text) => {
    const segs = highlight(text, lang).map((s) => ({ ...base, ...s, bg: CODE.bg }));
    return hardWrap(segs, Math.max(1, width - 2)).map((l) => pad([{ text: ' ', ...base, chrome: true }, ...l], width, base));
  });
}

const KEYWORDS = new Set(
  'abstract and as async await break case catch class const continue def default del do elif else enum except export extends false final finally fn for from func function go if impl import in interface is lambda let match mut new nil none not null of or package pass pub raise return select self static struct super switch this throw true try type typeof undefined use var void while with yield'.split(' '),
);
const HASH_COMMENTS = /^(py|python|sh|bash|zsh|shell|rb|ruby|yaml|yml|toml|r|perl|pl|dockerfile|make|makefile|conf|ini)$/i;

// A light highlighter: comments, strings, numbers and keywords. Diffs colour their changed lines.
export function highlight(text: string, lang: string): Seg[] {
  if (/^(diff|patch)$/i.test(lang)) {
    if (/^\+(?!\+\+)/.test(text)) return [{ text, color: SUCCESS }];
    if (/^-(?!--)/.test(text)) return [{ text, color: ERROR }];
    return [{ text }];
  }
  const comment = HASH_COMMENTS.test(lang) ? '#.*$' : '\\/\\/.*$|\\/\\*.*?(?:\\*\\/|$)|^\\s*--\\s.*$';
  const re = new RegExp(
    `(?<comment>${comment})|(?<string>"(?:\\\\.|[^"\\\\])*"?|'(?:\\\\.|[^'\\\\])*'?|\`(?:\\\\.|[^\`\\\\])*\`?)|(?<number>\\b\\d[\\d_.]*\\b)|(?<word>[A-Za-z_]\\w*)`,
    'g',
  );
  const out: Seg[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const g = m.groups!;
    if (g.word !== undefined && !KEYWORDS.has(g.word)) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    const color = g.comment !== undefined ? CODE.comment : g.string !== undefined ? CODE.string : g.number !== undefined ? CODE.number : CODE.keyword;
    out.push({ text: m[0], color });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
