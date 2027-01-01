// The style sheets of a project as one page would meet them: every rule with
// the conditions it stands under, and whether it reaches an element that the
// markup writes. Three answers, yes, no and maybe: what the source alone does
// not say is never taken for a yes or a no.

import { classesOf, attr } from './markup.js';

export const YES = 'yes', NO = 'no', MAYBE = 'maybe';
const all = (xs) => (xs.includes(NO) ? NO : xs.includes(MAYBE) ? MAYBE : YES);
const any = (xs) => (xs.includes(YES) ? YES : xs.includes(MAYBE) ? MAYBE : NO);
const not = (x) => (x === YES ? NO : x === NO ? YES : MAYBE);

// Splits at a mark that stands in no bracket and no quotes.
export function parts(s, mark) {
  const out = [];
  let from = 0, n = 0, q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (q) { if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") q = c;
    else if ('([{'.includes(c)) n++;
    else if (')]}'.includes(c)) n--;
    else if (n === 0 && c === mark) { out.push(s.slice(from, i)); from = i + 1; }
  }
  return [...out, s.slice(from)].map((x) => x.trim()).filter(Boolean);
}

// Comments out, and nothing in quotes that could be taken for the end of a rule. null: the text ends inside of one.
function plain(css, lines) {
  let out = '', parens = [];
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '\\') { out += css.slice(i, i + 2); i++; continue; }
    if (css.startsWith('/*', i)) {
      const e = css.indexOf('*/', i + 2);
      if (e < 0) return null;
      out += css.slice(i, e + 2).replace(/[^\n]/g, ' '); i = e + 1;
    } else if (lines && css.startsWith('//', i) && !parens.includes('url')) {
      let e = css.indexOf('\n', i);
      if (e < 0) e = css.length;
      out += ' '.repeat(e - i); i = e - 1;
    } else if (c === '"' || c === "'") {
      let e = i + 1;
      while (e < css.length && css[e] !== c) { if (css[e] === '\n') return null; e += css[e] === '\\' ? 2 : 1; }
      if (e >= css.length) return null;
      out += css.slice(i, e + 1).replace(/[{};]/g, '_'); i = e;
    } else {
      if (c === '(') parens.push(/url$/i.test(out.slice(-3)) ? 'url' : ''); else if (c === ')') parens.pop();
      out += c;
    }
  }
  return out;
}

const KEEPS = /^@(media|supports|layer|container|include|mixin|if|else|each|for|while|screen|variant|custom-variant|utility|theme|starting-style|responsive|at-root|scope|function|keyframes|-webkit-keyframes|font-face|property|page|counter-style|plugin|source|config)\b/;
function joined(ups, head) {
  const own = parts(head, ',');
  if (!ups.length) return own;
  return ups.flatMap((up) => own.map((s) => (s.includes('&') ? s.replace(/&/g, up) : `${up} ${s}`)));
}

// Every statement of a sheet in order: { selectors, conds, prop, value, important, at }, with prop '@' for what brings in
// something by name. null when the sheet cannot be read to its end.
export function statements(css, lines = false) {
  const text = plain(css, lines);
  if (text === null) return null;
  const out = [], stack = [];
  let from = 0, round = 0;
  const say = (end) => {
    const raw = text.slice(from, end), at = from + raw.search(/\S/), said = raw.trim();
    if (!said) return;
    const top = stack.at(-1), place = { selectors: top?.selectors ?? [], conds: stack.flatMap((s) => s.cond ?? []), at, n: out.length };
    const m = /^(--[\w-]+|\$[\w-]+|@[\w-]+(?=\s*:)|-?[a-z][a-z-]*)\s*:\s*([\s\S]+)$/i.exec(said);
    if (m) { const value = m[2].replace(/\s*!(important|default|global)\b/gi, '').replace(/\s+/g, ' ').trim(); out.push({ ...place, prop: /^[-$@]/.test(m[1]) ? m[1] : m[1].toLowerCase(), value, important: /!important\b/i.test(m[2]) }); }
    else out.push({ ...place, prop: '@', value: said.replace(/\s+/g, ' '), important: false });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if ((c === '#' || c === '@') && text[i + 1] === '{') { const e = text.indexOf('}', i); if (e < 0) return null; i = e; continue; }
    if (c === '(') round++;
    else if (c === ')') round--;
    else if (round > 0) continue;
    else if (c === '{') {
      const head = text.slice(from, i).trim().replace(/\s+/g, ' '), ups = stack.at(-1)?.selectors ?? [];
      const at = from + Math.max(0, text.slice(from, i).search(/\S/));
      if (/^@(utility)\s/.test(head)) stack.push({ selectors: [`.${head.slice(9)}`], cond: '@layer utilities' });
      else if (/^(font|accent)\s*:$/.test(head)) { out.push({ selectors: ups, conds: stack.flatMap((s) => s.cond ?? []), prop: head.slice(0, -1).trim(), value: '{}', important: false, at, n: out.length }); stack.push({ selectors: [] }); }
      else if (KEEPS.test(head) || head.startsWith('@')) stack.push({ selectors: ups, cond: head });
      else stack.push({ selectors: joined(ups, head) });
      from = i + 1;
    } else if (c === ';' || c === '}') {
      say(i);
      from = i + 1;
      if (c === '}' && !stack.pop()) return null;
    }
    if (round < 0) return null;
  }
  say(text.length);
  return stack.length || round ? null : out;
}

// ------------------------------------------------------------- conditions
const pixels = (v) => { const m = /^([\d.]+)(px|em|rem)?$/.exec(v.trim()); return m ? Number(m[1]) * (/em/.test(m[2] ?? '') ? 16 : 1) : null; };
// Every iPhone held upright is between these, so a limit inside is a yes for some and a no for others.
const SMALLEST = 320, WIDEST = 440;
const least = (px) => (px === null ? MAYBE : px <= SMALLEST ? YES : px > WIDEST ? NO : MAYBE);
const most = (px) => (px === null ? MAYBE : px >= WIDEST ? YES : px < SMALLEST ? NO : MAYBE);
function feature(said, phone) {
  const f = said.replace(/^\(\s*|\s*\)$/g, '').trim(), [name, value] = f.split(/\s*:\s*/);
  if (!phone) return MAYBE;
  if (/^(any-)?pointer$/.test(name) && value) return value === 'coarse' ? YES : NO;
  if (/^(any-)?hover$/.test(name) && value) return value === 'none' ? YES : NO;
  if (name === 'orientation') return value === 'portrait' ? YES : NO;
  if (/^min-(device-)?width$/.test(name) && value) return least(pixels(value));
  if (/^max-(device-)?width$/.test(name) && value) return most(pixels(value));
  const range = /^width\s*(<=?|>=?)\s*([\d.]+\w*)$/.exec(f);
  if (range) return range[1][0] === '<' ? most(pixels(range[2])) : least(pixels(range[2]));
  return MAYBE;
}
function query(said, phone) {
  return any(parts(said, ',').map((one) => {
    const s = one.trim().replace(/^only\s+/, ''), turned = /^not\s+/.test(s), rest = s.replace(/^not\s+/, '');
    if (/\bor\b|\bnot\b/.test(rest) || /[#$@]/.test(rest)) return MAYBE;
    const got = all(rest.split(/\s+and\s+/).map((x) => (/^(screen|all)$/i.test(x) ? YES : /^(print|speech)$/i.test(x) ? NO : /^\([^()]*\)$/.test(x) ? feature(x, phone) : MAYBE)));
    return turned ? not(got) : got;
  }));
}
// Whether what stands under these conditions is in force, on a phone held upright or, without phone, anywhere.
export function inForce(conds, phone, screens = {}) {
  return all(conds.map((c) => {
    const [, name, rest] = /^@([\w-]+)\s*([\s\S]*)$/.exec(c) ?? [];
    if (name === 'layer') return YES;
    if (name === 'media') return query(rest, phone);
    if (name === 'screen') return phone && screens[rest] !== undefined ? least(screens[rest]) : MAYBE;
    if (name === 'supports') return phone && /^\(\s*-webkit-touch-callout\s*:\s*none\s*\)$/.test(rest) ? YES : MAYBE;
    if (/keyframes$|^(font-face|property|page|counter-style|theme|function|plugin|source|config)$/.test(name ?? '')) return NO;
    return MAYBE;
  }));
}

// -------------------------------------------------------------- selectors
// The simple parts of one compound, or null where it is put together as the sheet is built.
function simple(compound) {
  const out = [];
  let rest = compound;
  while (rest) {
    const m = /^(?:(\*|[a-z][\w-]*)|([.#])((?:\\[0-9a-f]{1,6} ?|\\.|[\w-]|[^\x00-\x7f])+)|\[\s*([\w-]+)\s*(?:([~^$*|]?=)\s*("[^"]*"|'[^']*'|[^\]\s]+)\s*i?\s*)?\]|(::?)([\w-]+))/i.exec(rest);
    if (!m) return null;
    rest = rest.slice(m[0].length);
    if (m[1]) out.push({ tag: m[1].toLowerCase() });
    else if (m[2]) out.push({ [m[2] === '.' ? 'cls' : 'id']: m[3].replace(/\\([0-9a-f]{1,6}) ?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1') });
    else if (m[4]) out.push({ attr: m[4].toLowerCase(), op: m[5], value: m[6]?.replace(/^["']|["']$/g, '') });
    else {
      const p = { pseudo: m[8].toLowerCase(), element: m[7] === '::' || /^(before|after|first-line|first-letter)$/.test(m[8]) };
      if (rest[0] === '(') {
        let n = 0, e = 0;
        for (; e < rest.length; e++) if (rest[e] === '(') n++; else if (rest[e] === ')' && --n === 0) break;
        if (e >= rest.length) return null;
        p.args = rest.slice(1, e); rest = rest.slice(e + 1);
      }
      out.push(p);
    }
  }
  return out;
}
function compounds(selector) {
  const out = [];
  let now = '', n = 0, by = '';
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === '\\') { now += selector.slice(i, i + 2); i++; continue; }
    if ('(['.includes(c)) n++; else if (')]'.includes(c)) n--;
    if (n === 0 && /[\s>+~]/.test(c)) {
      if (now) { out.push({ by, text: now }); now = ''; by = ' '; }
      if (c !== ' ' && /[>+~]/.test(c)) by = c;
    } else now += c;
  }
  if (now) out.push({ by, text: now });
  return out;
}

const NOT_TEXT = /^(submit|button|reset|image|checkbox|radio|range|file|color|hidden)$/;
function holdsAttr(t, { attr: name, op, value }) {
  const a = attr(t, name);
  if (!a) return t.loose ? MAYBE : NO;
  if (a.code || a.mixed) return name === 'type' && op === '=' && NOT_TEXT.test(value) ? (t.kindOfField === 'text' ? NO : MAYBE) : op ? MAYBE : YES;
  if (!op) return YES;
  const v = a.value;
  const hit = { '=': v === value || (name === 'type' && v.toLowerCase() === value.toLowerCase()), '^=': v.startsWith(value), '$=': v.endsWith(value), '*=': v.includes(value), '~=': v.split(/\s+/).includes(value), '|=': v === value || v.startsWith(`${value}-`) }[op];
  return hit ? YES : NO;
}
const classOn = (t, c) => { const can = classesOf(t); return can.fixed.has(c) ? YES : can.may.has(c) || can.open ? MAYBE : NO; };
function compound(t, text) {
  const list = simple(text);
  if (!list) return MAYBE;
  return all(list.map((s) => {
    if (s.tag) return s.tag === '*' || s.tag === t.tag.toLowerCase() ? YES : NO;
    if (s.cls !== undefined) return classOn(t, s.cls);
    if (s.id !== undefined) return holdsAttr(t, { attr: 'id', op: '=', value: s.id });
    if (s.attr) return holdsAttr(t, s);
    if (s.element || s.pseudo === 'root') return NO;
    if (s.args !== undefined && /^(not|is|where|matches|-webkit-any)$/.test(s.pseudo)) { const got = any(parts(s.args, ',').map((x) => reaches(t, x))); return s.pseudo === 'not' ? not(got) : got; }
    return MAYBE;
  }));
}
// Whether a selector reaches an element as the source has it. What stands round it in another file is not seen, so a
// part of the selector that is not found round it is a maybe.
export function reaches(t, selector) {
  if (/[#@]\{|\$|%|&/.test(selector)) return MAYBE;
  const list = compounds(selector.replace(/^:global\((.*)\)$/, '$1').replace(/:global\b/g, '').replace(/::?v-deep|:deep\b/g, ' ')), last = list.at(-1);
  if (!last) return NO;
  const own = compound(t, last.text);
  if (own === NO || list.length === 1) return own;
  let up = t.up, by = last.by, sure = YES;
  for (const c of list.slice(0, -1).reverse()) {
    if (/^(html|body|:root|:host|#(app|root|__next|__nuxt))$/.test(c.text)) { by = c.by; continue; }
    if (by === '+' || by === '~') { sure = MAYBE; break; }
    let hit = null;
    for (let p = up; p; p = p.up) { if (compound(p, c.text) === YES) { hit = p; break; } if (by === '>') break; }
    if (!hit) { sure = MAYBE; break; }
    up = hit.up; by = c.by;
  }
  return all([own, sure]);
}

export function weight(selector) {
  const w = [0, 0, 0], add = (x) => x.forEach((v, i) => { w[i] += v; });
  for (const c of compounds(selector)) for (const s of simple(c.text) ?? []) {
    if (s.id !== undefined) w[0]++;
    else if (s.cls !== undefined || s.attr) w[1]++;
    else if (s.tag) { if (s.tag !== '*') w[2]++; }
    else if (s.pseudo === 'where') continue;
    else if (s.args !== undefined && /^(not|is|has|matches)$/.test(s.pseudo)) add(parts(s.args, ',').map(weight).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0] ?? [0, 0, 0]);
    else w[s.element ? 2 : 1]++;
  }
  return w;
}

// What an element can come to have, of all that may set it. each: { sure, important, rank, weight, stream, n, got }, where
// two are in a known order only within one stream. Going down from the strongest, a maybe counts beside what is under it,
// and the first that is sure ends it. got of the outcome: every answer that can be, each with what gives it.
export function winners(each) {
  const key = (c) => [c.important ? 1 : 0, c.important ? -c.rank : c.rank, ...c.weight];
  const cmp = (a, b) => { const [x, y] = [key(a), key(b)]; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
  const left = [...each].sort(cmp), out = [];
  while (left.length) {
    const tied = left.filter((c) => cmp(c, left[0]) === 0), sure = tied.filter((c) => c.sure);
    left.splice(0, tied.length);
    for (const s of new Set(tied.map((c) => c.stream))) {
      const mine = tied.filter((c) => c.stream === s), last = Math.max(-1, ...mine.filter((c) => c.sure).map((c) => c.n));
      out.push(...mine.filter((c) => c.n >= last));
    }
    if (sure.length) return { out, ended: true };
  }
  return { out, ended: false };
}
