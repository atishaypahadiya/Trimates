import { hardWrap, indentLines, type Line, pad, type Seg, wrap } from './lines.js';
import { CODE, ERROR, INLINE_CODE, PROSE_WIDTH, SUCCESS } from './theme.js';

// A small renderer for what a chat model writes: paragraphs, headings, lists, quotes, rules and
// fenced code. It takes a partial reply as it streams, so an unclosed fence is code to the end.
export function markdown(text: string, columns: number): Line[] {
  const width = Math.min(PROSE_WIDTH, columns);
  const src = text.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').split('\n');
  const out: Line[] = [];
  // One blank line between blocks; list items follow each other without one.
  const state: { previous: 'none' | 'list' | 'block' } = { previous: 'none' };
  const start = (kind: 'list' | 'block') => {
    if (state.previous !== 'none' && !(kind === 'list' && state.previous === 'list')) out.push([]);
    state.previous = kind;
  };
  let para: string[] = [];
  const flush = () => {
    if (!para.length) return;
    start('block');
    out.push(...wrap(inline(para.join(' ')), width));
    para = [];
  };

  for (let i = 0; i < src.length; i++) {
    const line = src[i]!;
    const fence = /^\s*(```+|~~~+)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      flush();
      const close = new RegExp(`^\\s*${fence[1]![0] === '`' ? '`' : '~'}{${fence[1]!.length},}\\s*$`);
      const code: string[] = [];
      for (i++; i < src.length && !close.test(src[i]!); i++) code.push(src[i]!);
      start('block');
      out.push(...codeBlock(code, fence[2] ?? '', columns));
      continue;
    }
    if (!line.trim()) {
      flush();
      if (state.previous === 'list') state.previous = 'block';
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      start('block');
      out.push(...wrap(inline(heading[1]!).map((seg) => ({ ...seg, bold: true })), width));
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      start('block');
      out.push([{ text: '─'.repeat(Math.min(width, 24)), dim: true }]);
      continue;
    }
    const item = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const depth = Math.min(4, Math.floor(item[1]!.length / 2));
      let body = item[3]!;
      // A list item's own wrapped lines continue it.
      while (i + 1 < src.length && /^\s{2,}\S/.test(src[i + 1]!) && !/^\s*([-*+]|\d{1,3}[.)])\s+/.test(src[i + 1]!)) body += ` ${src[++i]!.trim()}`;
      const numbered = /\d/.test(item[2]!);
      const marker = numbered ? `${item[2]!.replace(')', '.')} ` : '• ';
      const lead = '  '.repeat(depth);
      start('list');
      const lines = wrap([{ text: marker, dim: !numbered }, ...inline(body)], width - lead.length, [{ text: ' '.repeat(marker.length) }]);
      out.push(...(lead ? indentLines(lines, [{ text: lead }]) : lines));
      continue;
    }
    const quote = /^\s{0,3}>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      const body = [quote[1]!];
      while (i + 1 < src.length && /^\s{0,3}>/.test(src[i + 1]!)) body.push(src[++i]!.replace(/^\s{0,3}>\s?/, ''));
      start('block');
      out.push(...wrap([{ text: '│ ', dim: true }, ...inline(body.join(' ')).map((seg) => ({ ...seg, dim: true }))], width, [{ text: '│ ', dim: true }]));
      continue;
    }
    para.push(line.trim());
  }
  flush();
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
