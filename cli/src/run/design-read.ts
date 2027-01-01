import { declared, lengthsIn, type Uses } from './design-values.js';

// A file of a page, read so that two versions of it can be held against each other: the few places that only say how the
// page looks are taken out, each with what it uses, and all the rest must be the same to the letter, line breaks too. What
// cannot be read for certain is never such a place, so a change there is a change of the page.

const GONE = '\u0000';

// unknown: every comment, and every statement that is neither a plain rule, a declaration nor a query, as written.
export type Style = { unknown: string[]; found: Uses; bad?: true };
const SELECTOR = /^[\w\s.#:>+~*,()[\]="'&|^$%-]+$/;
const QUERY = /^@(?:media|container)\b[\w\s():,.-]*$/i;
const DECLARATION = /^((?:--|[$@])?[a-zA-Z_-][\w-]*)\s*:\s*([^{}\\`<]+)$/;

// inline: the value of a style attribute, where declarations stand in no rule. nested: the language has // comments.
export function readStyle(text: string, found: Uses, { inline = false, nested = false } = {}): Style {
  const unknown: string[] = [];
  let depth = 0;
  let parens = 0;
  let start = '';
  const take = (pattern: RegExp, at: number) => {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0];
  };
  const statement = (said: string) => {
    const s = said.trim();
    if (!s) return;
    const apply = /^@apply\s+([\w\s:.\/[\]%#!-]+)$/.exec(s);
    if (apply) return void found.classes.push(...apply[1]!.split(/\s+/).filter((c) => c && c !== '!important'));
    const d = DECLARATION.exec(s);
    const own = d && /^(?:--|[$@])/.test(d[1]!);
    if (!d || d[2]!.includes('//') || (!inline && !depth && !own) || /^@(?:media|container|import|charset|use|forward|include|extend|plugin)$/i.test(d[1]!)) return void unknown.push(s);
    if (own) found.tokens.push(d[1]!.toLowerCase());
    found.uses.push(declared(own ? d[1]! : d[1]!.toLowerCase(), d[2]!));
  };
  const head = (said: string) => {
    const s = said.trim();
    if (QUERY.test(s)) found.uses.push({ whole: s.replace(/\s+/g, ' ').toLowerCase(), parts: lengthsIn(s) });
    else if (!SELECTOR.test(s)) unknown.push(`${s} {`);
  };
  for (let i = 0; i < text.length; ) {
    const comment = take(/\/\*[\s\S]*?\*\//y, i) ?? (nested ? take(/\/\/[^\n]*/y, i) : undefined);
    if (comment !== undefined) {
      unknown.push(comment);
      i += comment.length;
      start += ' ';
      continue;
    }
    const whole = take(/url\(\s*(?!["'\s])[^)]*\)|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[#@]\{[^{}]*\}/iy, i);
    if (whole !== undefined) {
      start += whole;
      i += whole.length;
      continue;
    }
    const c = text[i++]!;
    if (c === '"' || c === "'" || (c === '/' && text[i] === '*') || c === GONE) return { unknown, found, bad: true };
    if (c === '(') parens++;
    else if (c === ')') parens--;
    if (!/[;{}]/.test(c)) {
      start += c;
      continue;
    }
    if (parens) return { unknown, found, bad: true };
    if (c === '{') {
      head(start);
      depth++;
    } else {
      statement(start);
      if (c === '}' && --depth < 0) return { unknown, found, bad: true };
    }
    start = '';
  }
  statement(start);
  return { unknown, found, ...(depth || parens ? { bad: true as const } : {}) };
}

// The end of a quoted value or a brace. past: the tags of a template inside it, whose own quotes end nothing.
function endOf(text: string, from: number, past?: RegExp): number {
  const open = text[from]!;
  let depth = 0;
  for (let i = from + 1; i < text.length; i++) {
    if (past) {
      past.lastIndex = i;
      const tag = past.exec(text);
      if (tag) {
        i += tag[0].length - 1;
        continue;
      }
    }
    if (open !== '{') {
      if (text[i] === open) return i;
    } else if (/['"`]/.test(text[i]!)) {
      const end = endOf(text, i);
      if (end < 0) return -1;
      i = end;
    } else if (text[i] === '{') depth++;
    else if (text[i] === '}' && depth-- === 0) return i;
  }
  return -1;
}

// Nothing in one of these can end the text, the tag or the comment it stands in, whatever language it is read as.
const plain = (s: string) => /^[\w:./[\]()%#,&~+*=!@ -]*$/.test(s) && !/\/\/|\/\*|\*\//.test(s);
const plainStyle = (s: string) => /^[\w #%.,()+*/:;!-]*$/.test(s) && !/\/\/|\/\*|\*\//.test(s);

const BEFORE = /(?:^|[,?:([{]|&&|\|\||\?\?)$/;
const AFTER = /^(?:$|[),:}\]])/;
const HELPER = /(?:^|[^\w$.])(?:cn|clsx|cx|classNames|twMerge)$/;

// Code that picks classes, without the names it picks from. A text that is compared, joined, looked up or given to any
// other call is code, and so is all of it where a comment, a pattern or an escape makes that hard to tell.
function picked(code: string, words: string[]): string {
  const mine: string[] = [];
  const open: { ok: boolean; held: number }[] = [{ ok: true, held: 0 }];
  let out = '';
  const may = (content: string, after: string) => open.at(-1)!.ok && BEFORE.test(out.trimEnd()) && AFTER.test(after.trimStart()) && plain(content);
  for (let i = 0; i < code.length; ) {
    const c = code[i]!;
    if (c === "'" || c === '"') {
      const end = code.indexOf(c, i + 1);
      const content = code.slice(i + 1, end);
      if (end < 0 || /[\\\n]/.test(content)) return code;
      const ok = may(content, code.slice(end + 1));
      if (ok) mine.push(content);
      out += ok ? `${c}${GONE}${c}` : code.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (/[`\\#/]/.test(c)) return code;
    const before = out.trimEnd();
    if (c === '(') open.push({ ok: open.at(-1)!.ok && (BEFORE.test(before) || HELPER.test(before)), held: mine.length });
    else if (c === '[' || c === '{') open.push({ ok: open.at(-1)!.ok && BEFORE.test(before), held: mine.length });
    else if (/[)\]}]/.test(c)) {
      const closed = open.pop()!;
      if (!open.length) return code;
      if (closed.ok && mine.length > closed.held && !AFTER.test(code.slice(i + 1).trimStart())) return code;
    }
    out += c;
    i++;
  }
  if (open.length !== 1) return code;
  words.push(...mine);
  return out;
}

// A template literal of classes alone: its own words are names, and what it puts in is code.
function literal(code: string, words: string[]): string {
  const m = /^\s*`((?:[^`\\$]|\$\{[^{}`]*\})*)`\s*$/.exec(code);
  return m ? `\`${between(m[1]!, /\$\{([^{}`]*)\}/g, words, true)}\`` : picked(code, words);
}
function between(text: string, tags: RegExp, words: string[], inside: boolean): string {
  let out = '';
  let from = 0;
  const named = (s: string) => {
    if (!plain(s)) return s;
    words.push(s);
    return GONE;
  };
  for (const m of text.matchAll(tags)) {
    const code = m[1];
    out += named(text.slice(from, m.index)) + (inside && code !== undefined ? m[0].replace(code, () => picked(code, words)) : m[0]);
    from = m.index + m[0].length;
  }
  return out + named(text.slice(from));
}

const UNITLESS = /^(?:flex|flex-grow|flex-shrink|order|opacity|z-index|font-weight|line-height|zoom|grid-row|grid-column)$/;
function styleObject(code: string): Uses['uses'] | undefined {
  const inner = /^\s*\{([^{}]*)\}\s*$/.exec(code)?.[1];
  if (inner === undefined) return undefined;
  const uses: Uses['uses'] = [];
  const entry = /\s*(['"]?)([a-zA-Z-][\w-]*)\1\s*:\s*(?:(-?\d*\.?\d+)|'([^'\n]*)'|"([^"\n]*)")\s*(?:,|$)/y;
  while (/\S/.test(inner.slice(entry.lastIndex))) {
    const from = entry.lastIndex;
    const m = entry.exec(inner);
    if (!m || m.index !== from) return undefined;
    const prop = m[2]!.startsWith('--') ? m[2]! : m[2]!.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    const text = m[4] ?? m[5];
    if (text !== undefined && !plainStyle(text)) return undefined;
    uses.push(declared(prop, text ?? (UNITLESS.test(prop) ? m[3]! : `${m[3]}px`)));
  }
  return uses;
}

// look: it holds nothing but how the thing looks, so it may come and go as a whole.
type Attribute = { space: string; name: string; text: string; look: boolean; classes?: string[] };
export type Piece = { raw: string } | { tag: string; attributes: Attribute[]; end: string; held: boolean };
type Kind = { code: boolean; past?: RegExp; tags?: RegExp; inside?: boolean };

function kindOf(file: string): Kind {
  if (/\.(?:ejs|erb)$/i.test(file)) return { code: false, past: /<%[\s\S]*?%>/y, tags: /<%[=-]?((?:(?!%>)[\s\S])*?)-?%>/g, inside: true };
  if (/\.hbs$/i.test(file)) return { code: false, past: /\{\{[\s\S]*?\}\}/y, tags: /\{\{[\s\S]*?\}\}/g };
  if (/\.svelte$/i.test(file)) return { code: false, past: /\{[^{}]*\}/y, tags: /\{([^{}]*)\}/g, inside: true };
  return { code: /\.[jt]sx?$/i.test(file) };
}

const LOOKS = /^(:|v-bind:|x-bind:)?(class|className|class:list|style)$/;
const JOINS = /^(?:id|for|htmlFor|aria-labelledby)$/;

function attribute(space: string, name: string, value: string | undefined, kind: Kind, found: Uses): Attribute {
  const exact: Attribute = { space, name, text: value ?? '', look: false };
  const m = LOOKS.exec(name);
  if (!m || value === undefined || !/^["'{]/.test(value)) return exact;
  const inner = value.slice(1, -1);
  const [q, z] = [value[0]!, value.at(-1)!];
  const words: string[] = [];
  const took = (text: string, look = false): Attribute => {
    const classes = words.flatMap((w) => w.split(/\s+/).filter(Boolean));
    found.classes.push(...classes);
    return { space, name, text: `${q}${text}${z}`, look, classes };
  };
  if (q === '{' || m[1]) {
    if (m[2] !== 'style') return took(literal(inner, words));
    const uses = styleObject(inner);
    if (uses) found.uses.push(...uses);
    return uses ? took(GONE, true) : exact;
  }
  if (m[2] === 'style') {
    const own: Uses = { uses: [], classes: [], tokens: [] };
    const read = plainStyle(inner) ? readStyle(inner, own, { inline: true }) : undefined;
    if (!read || read.bad || read.unknown.length) return exact;
    found.uses.push(...own.uses);
    return took(GONE, true);
  }
  // Where several languages could each read a brace in a class as their own, it is no name of one.
  const text = kind.tags ? between(inner, kind.tags, words, kind.inside === true) : between(inner, /(?!)/g, words, false);
  if (text !== GONE) return took(text);
  return took(text, true);
}

function tagAt(text: string, from: number, kind: Kind, found: Uses): { piece: Extract<Piece, { tag: string }>; to: number } | undefined {
  const open = /<([A-Za-z][\w.:-]*)/y;
  open.lastIndex = from;
  const name = open.exec(text)?.[1];
  if (!name) return undefined;
  const own: Uses = { uses: [], classes: [], tokens: [] };
  const attributes: Attribute[] = [];
  let i = from + 1 + name.length;
  for (;;) {
    const end = /\s*\/?>/y;
    end.lastIndex = i;
    const closed = end.exec(text)?.[0];
    if (closed !== undefined) {
      const names = attributes.map((a) => LOOKS.exec(a.name)?.[2] ?? a.name).map((n) => (n === 'style' ? n : /^class/.test(n) ? 'class' : n));
      if (names.some((n, k) => /^(?:class|style)$/.test(n) && names.indexOf(n) !== k)) return undefined;
      found.uses.push(...own.uses);
      found.classes.push(...own.classes);
      return { piece: { tag: name, attributes, end: closed, held: false }, to: i + closed.length };
    }
    const next = /(\s+)(?:([^\s"'<>/=`{}]+)(=?)|(?=\{))/y;
    next.lastIndex = i;
    const m = next.exec(text);
    if (!m) return undefined;
    i += m[0].length;
    let value: string | undefined;
    if (m[3] || m[2] === undefined) {
      if (/["'{]/.test(text[i] ?? '')) {
        const close = endOf(text, i, text[i] === '{' ? undefined : kind.past);
        if (close < 0) return undefined;
        value = text.slice(i, close + 1);
      } else {
        const bare = /[^\s"'=<>`{}]+/y;
        bare.lastIndex = i;
        value = bare.exec(text)?.[0];
        if (value === undefined) return undefined;
      }
      i += value.length;
    }
    attributes.push(attribute(m[1]!, `${m[2] ?? ''}`, value, kind, own));
  }
}

const UTILITY_TEXT = /(['"`])([\w:./[\]%#!-]+(?: [\w:./[\]%#!-]+)*)\1/g;
// A list of utility classes that code holds by itself, as the variants of a component do.
function listsIn(code: string, isList: ((s: string) => boolean) | undefined, found: Uses): string {
  return !isList ? code : code.replace(UTILITY_TEXT, (whole, q: string, s: string, at: number) => {
    if (!plain(s) || !isList(s) || /(?:[=!]=|\bcase)\s*$/.test(code.slice(0, at)) || /^\s*[=!]==?/.test(code.slice(at + whole.length))) return whole;
    found.classes.push(...s.split(' '));
    return `${q}${GONE}${q}`;
  });
}

export function readPage(file: string, text: string, isList: ((s: string) => boolean) | undefined): { pieces: Piece[]; found: Uses } | undefined {
  const found: Uses = { uses: [], classes: [], tokens: [] };
  if (text.includes(GONE)) return undefined;
  if (/\.pug$/i.test(file)) return { pieces: [{ raw: text }], found };
  const kind = kindOf(file);
  const pieces: Piece[] = [];
  let raw = '';
  const flush = (code = kind.code) => {
    if (raw) pieces.push({ raw: code ? listsIn(raw, isList, found) : raw });
    raw = '';
  };
  const apart = kind.code ? undefined : /<!--[\s\S]*?(?:-->|$)|<%[\s\S]*?(?:%>|$)|\{\{[\s\S]*?(?:\}\}|$)|\{%[\s\S]*?(?:%\}|$)|<script\b[\s\S]*?(?:<\/script\s*>|$)/iy;
  let i = 0;
  const front = /\.astro$/i.test(file) ? /^---\r?\n[\s\S]*?\n---/.exec(text)?.[0] : undefined;
  if (front) {
    raw = front;
    flush(true);
    i = front.length;
  }
  while (i < text.length) {
    if (apart) {
      apart.lastIndex = i;
      const whole = apart.exec(text)?.[0];
      if (whole !== undefined) {
        flush();
        raw = whole;
        flush(/^<script/i.test(whole));
        i += whole.length;
        continue;
      }
    }
    const at = text[i] === '<' ? tagAt(text, i, kind, found) : undefined;
    if (!at) {
      raw += text[i++];
      continue;
    }
    // Inside a text of some language a quote that is added would end it, and what follows would be code.
    const line = raw.slice(raw.lastIndexOf('\n') + 1);
    const earlier = pieces.slice(Math.max(0, pieces.findLastIndex((p) => 'raw' in p && p.raw.includes('\n'))));
    const quoted = /["'\\]/.test(line) || (!raw.includes('\n') && earlier.some((p, k) => 'raw' in p && /["'\\]/.test(k ? p.raw : p.raw.slice(p.raw.lastIndexOf('\n') + 1)))) || /\\\r?\n[^\n]*$/.test(raw);
    flush();
    pieces.push({ ...at.piece, held: quoted });
    i = at.to;
    if (!kind.code && /^style$/i.test(at.piece.tag) && !at.piece.end.includes('/')) {
      const end = text.slice(i).search(/<\/style\s*>/i);
      const body = end < 0 ? undefined : text.slice(i, i + end);
      const lang = at.piece.attributes.find((a) => a.name === 'lang')?.text.replace(/["']/g, '');
      if (body !== undefined && !/<|\{\{|\{%|\$\{/.test(body) && (!lang || /^(?:css|scss|less|postcss)$/.test(lang))) {
        const own: Uses = { uses: [], classes: [], tokens: [] };
        const read = readStyle(body, own, { nested: lang === 'scss' || lang === 'less' });
        if (!read.bad) {
          for (const k of ['uses', 'classes', 'tokens'] as const) (found[k] as unknown[]).push(...own[k]);
          pieces.push({ raw: `${GONE}style ${JSON.stringify(read.unknown)}` });
          i += end;
        }
      }
    }
  }
  flush();
  return { pieces, found };
}

// The first class of those asked for that one thing of the page has in one version and not in the other.
export function classMoved(was: Piece[], now: Piece[], asked: (name: string) => boolean): string | undefined {
  const at = (p: Piece | undefined) => (p && 'tag' in p ? p.attributes.flatMap((a) => a.classes ?? []).filter(asked) : []);
  for (const [i, p] of was.entries()) {
    const [a, b] = [at(p), at(now[i])];
    const moved = a.find((c) => !b.includes(c)) ?? b.find((c) => !a.includes(c));
    if (moved !== undefined) return moved;
  }
  return undefined;
}

// joins: a label may be joined to its field, by attributes that were not there.
export function samePage(was: Piece[], now: Piece[], joins: boolean): boolean {
  if (was.length !== now.length) return false;
  return was.every((a, i) => {
    const b = now[i]!;
    if ('raw' in a || 'raw' in b) return 'raw' in a && 'raw' in b && a.raw === b.raw;
    if (a.tag !== b.tag || a.end !== b.end) return false;
    const [had, has] = [a, b].map((t) => new Map(t.attributes.map((x) => [x.name, x])));
    const same = (x: Attribute, y: Attribute | undefined) => y !== undefined && x.space === y.space && x.text === y.text && x.look === y.look;
    // One that comes or goes takes the one space before it along, and no line break.
    const comes = (x: Attribute) => x.space === ' ' && !b.held && (x.look ? /^["'{]/.test(x.text) : joins && JOINS.test(x.name) && /^"[\w -]{1,80}"$/.test(x.text));
    const goes = (x: Attribute) => x.look && x.space === ' ';
    if (had!.size !== a.attributes.length || has!.size !== b.attributes.length) return JSON.stringify(a) === JSON.stringify(b);
    if (!b.attributes.every((x) => (had!.has(x.name) ? same(x, had!.get(x.name)) : comes(x))) || !a.attributes.every((x) => has!.has(x.name) || goes(x))) return false;
    const order = (xs: Attribute[], other: Map<string, Attribute>) => xs.filter((x) => other.has(x.name)).map((x) => x.name).join('\n');
    return order(a.attributes, has!) === order(b.attributes, had!);
  });
}
