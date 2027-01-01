// The elements a project's markup writes, read as text, and which one of them
// a page shows. An element is told by its tag, its classes, its id, name and
// type and its own words; what a template or a script works out counts as
// unknown, never as a match by itself.

import { extname } from 'node:path';

const TAGLESS = new Set(['.pug', '.haml', '.slim']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const JOINERS = /^(cn|cx|clsx|classNames|classnames|twMerge|twJoin)\s*\(/;
const NAMES = { className: 'class', htmlFor: 'for' };

const quoteEnd = (s, i) => {
  const q = s[i];
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === q) return j + 1;
    else if (q === '`' && s.startsWith('${', j)) { const e = braceEnd(s, j + 1); if (e < 0) return -1; j = e - 1; }
    else if (q !== '`' && s[j] === '\n') return -1;
  }
  return -1;
};
const braceEnd = (s, i) => {
  for (let j = i, n = 0; j < s.length; j++) {
    if (/["'`]/.test(s[j])) { const e = quoteEnd(s, j); if (e > 0) j = e - 1; } else if (s[j] === '{') n++;
    else if (s[j] === '}' && --n === 0) return j + 1;
  }
  return -1;
};

const kindOf = (file) => ({ '.jsx': 'jsx', '.tsx': 'jsx', '.svelte': 'svelte' })[extname(file)] ?? 'html';
const PAIRS = [['<%', '%>'], ['{{', '}}'], ['{%', '%}'], ['<?', '?>']];
// The end of a piece that the page does not hold as it is written, or 0.
function chunkEnd(s, i, kind) {
  if (kind !== 'html') return s[i] === '{' ? Math.max(0, braceEnd(s, i)) : 0;
  if (s.startsWith('${', i)) return Math.max(0, braceEnd(s, i + 1));
  const pair = PAIRS.find(([a]) => s.startsWith(a, i));
  return pair ? s.indexOf(pair[1], i) + 2 || s.length : 0;
}

function readTag(s, at, tag, kind) {
  const attrs = [];
  let i = at + 1 + tag.length, loose = '';
  const name = /[@:#\w[\].$|-]+/y;
  for (;;) {
    while (/\s/.test(s[i] ?? '')) i++;
    if (i >= s.length) return null;
    if (s[i] === '>') return { attrs, loose, end: i + 1, closed: false };
    if (s.startsWith('/>', i)) return { attrs, loose, end: i + 2, closed: true };
    const skip = chunkEnd(s, i, kind);
    if (skip) { loose += `${s.slice(i, skip)} `; i = skip; continue; }
    name.lastIndex = i;
    const m = name.exec(s);
    if (!m) return null;
    const from = i;
    i += m[0].length;
    let j = i;
    while (/\s/.test(s[j] ?? '')) j++;
    const bound = /^(:|v-bind:)(?=\w)/.test(m[0]), called = m[0].replace(/^(:|v-bind:)(?=\w)/, '');
    const a = { name: NAMES[called] ?? called, said: m[0], from, value: '', at: i, to: i, code: bound };
    if (s[j] === '=') {
      j++;
      while (/\s/.test(s[j] ?? '')) j++;
      if (s[j] === '"' || s[j] === "'") {
        const q = s[j];
        let e = j + 1;
        while (e < s.length && s[e] !== q) { const c = kind === 'jsx' ? 0 : chunkEnd(s, e, kind); if (c) a.mixed = true; e = c || e + 1; }
        if (e >= s.length) return null;
        Object.assign(a, { at: j + 1, to: e, quote: q }); i = e + 1;
      } else if (s[j] === '{' && kind !== 'html') {
        const e = braceEnd(s, j);
        if (e < 0) return null;
        const inner = s.slice(j + 1, e - 1), plain = /^\s*(["'`])([^"'`$]*)\1\s*$/.exec(inner);
        if (plain) { const f = j + 1 + inner.indexOf(plain[1]) + 1; Object.assign(a, { at: f, to: f + plain[2].length }); } else Object.assign(a, { at: j + 1, to: e - 1, code: true, braced: true });
        i = e;
      } else {
        let e = j;
        while (e < s.length && !/[\s>]/.test(s[e])) { const c = chunkEnd(s, e, kind); if (c) a.mixed = true; e = c || e + 1; }
        if (e === j) return null;
        Object.assign(a, { at: j, to: e }); i = e;
      }
      a.value = s.slice(a.at, a.to);
    }
    a.end = i;
    attrs.push(a);
  }
}

// Every opening tag of a file in order, with the one it stands in and where it ends.
export function tagsIn(text, file) {
  const kind = kindOf(file), out = [], open = [];
  const next = kind === 'html'
    ? /<!--[\s\S]*?-->|<%[\s\S]*?%>|<\?[\s\S]*?\?>|<\/([A-Za-z][\w.:-]*)\s*>|<([A-Za-z][\w.:-]*)/g
    : /<!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\}|<\/([A-Za-z][\w.:-]*)\s*>|<([A-Za-z][\w.:-]*)/g;
  for (let m = next.exec(text); m; m = next.exec(text)) {
    if (m[1]) {
      const k = open.findLastIndex((t) => t.tag === m[1]);
      if (k >= 0) { open[k].close = m.index; open.length = k; }
    } else if (m[2]) {
      const got = readTag(text, m.index, m[2], kind);
      if (!got) continue;
      const t = { file, kind, tag: m[2], at: m.index, ...got, up: open.at(-1) ?? null, close: null };
      out.push(t);
      next.lastIndex = got.end;
      if (got.closed || VOID.has(m[2].toLowerCase())) t.close = got.end; else open.push(t);
    }
  }
  return out;
}

export const attr = (t, name) => t.attrs.find((a) => a.name === name) ?? null;
// What an attribute says as it is written: its text, null when it is worked out, undefined when it is not there.
const said = (t, name) => { const a = attr(t, name); return !a ? undefined : a.code || a.mixed ? null : a.value; };

// ------------------------------------------------- the classes a tag can have
function topLevel(s, hit) {
  for (let i = 0, n = 0; i < s.length; i++) {
    if (/["'`]/.test(s[i])) { const e = quoteEnd(s, i); if (e < 0) return -1; i = e - 1; } else if (/[([{]/.test(s[i])) n++;
    else if (/[)\]}]/.test(s[i])) n--;
    else if (n === 0 && hit(s, i)) return i;
  }
  return -1;
}
function commas(s) {
  const out = [];
  for (let rest = s; ;) { const i = topLevel(rest, (x, k) => x[k] === ','); if (i < 0) return [...out, rest].filter((x) => x.trim()); out.push(rest.slice(0, i)); rest = rest.slice(i + 1); }
}
const wraps = (s, a, b) => s[0] === a && s.at(-1) === b && topLevel(s.slice(1, -1), () => false) < 0 && (() => { let n = 0; for (let i = 0; i < s.length - 1; i++) { if (/["'`]/.test(s[i])) { const e = quoteEnd(s, i); if (e < 0) return false; i = e - 1; continue; } if (s[i] === a) n++; else if (s[i] === b && --n === 0) return false; } return true; })();

// The class names an expression can give: those it always does, those it may, and whether others can come.
function fromCode(expr, got, always) {
  const e = expr.trim();
  const add = (s) => { for (const c of s.split(/\s+/).filter(Boolean)) got[always ? 'fixed' : 'may'].add(c); };
  if (!e || /^(null|undefined|false|true|\d+)$/.test(e)) return;
  if (/^["'`]/.test(e) && quoteEnd(e, 0) === e.length) { if (e[0] === '`') fromText(e.slice(1, -1), 'html', got, always); else add(e.slice(1, -1)); return; }
  if (wraps(e, '(', ')')) return fromCode(e.slice(1, -1), got, always);
  const ask = topLevel(e, (s, i) => s[i] === '?' && !/[.?]/.test(s[i + 1]) && s[i - 1] !== '?');
  if (ask >= 0) {
    let depth = 0;
    const rest = e.slice(ask + 1), other = topLevel(rest, (s, i) => { if (s[i] === '?' && !/[.?]/.test(s[i + 1]) && s[i - 1] !== '?') depth++; return s[i] === ':' && depth-- === 0; });
    if (other < 0) { got.open = true; return; }
    fromCode(rest.slice(0, other), got, false); fromCode(rest.slice(other + 1), got, false);
    return;
  }
  for (const op of ['||', '??', '&&']) {
    const i = topLevel(e, (s, k) => s.startsWith(op, k));
    if (i >= 0) { if (op !== '&&') fromCode(e.slice(0, i), got, false); fromCode(e.slice(i + 2), got, false); return; }
  }
  const call = JOINERS.exec(e);
  if (call && wraps(e.slice(call[0].length - 1), '(', ')')) { for (const a of commas(e.slice(call[0].length, -1))) fromCode(a, got, always); return; }
  if (wraps(e, '[', ']')) { for (const a of commas(e.slice(1, -1))) fromCode(a, got, always); return; }
  if (wraps(e, '{', '}')) {
    for (const entry of commas(e.slice(1, -1))) {
      const key = /^\s*(?:(["'])(.*?)\1|([\w$]+))\s*(:|$)/.exec(entry);
      if (!key) { got.open = true; continue; }
      for (const c of (key[2] ?? key[3]).split(/\s+/).filter(Boolean)) got.may.add(c);
    }
    return;
  }
  got.open = true;
}
function fromText(text, kind, got, always) {
  let plain = '', sure = always;
  const flush = (touches) => {
    const words = plain.split(/\s+/).filter(Boolean);
    if (touches && plain && !/\s$/.test(plain)) { words.pop(); got.open = true; }
    for (const c of words) got[sure ? 'fixed' : 'may'].add(c);
    plain = '';
  };
  for (let i = 0; i < text.length;) {
    const end = chunkEnd(text, i, kind);
    if (!end) { plain += text[i++]; continue; }
    const piece = text.slice(i, end);
    flush(true);
    if (text[end] !== undefined && !/\s/.test(text[end]) && !chunkEnd(text, end, kind)) { got.open = true; while (end + plain.length < text.length && !/\s/.test(text[end + plain.length])) plain += 'x'; i = end + plain.length; plain = ''; } else i = end;
    if (/^<%[^=-]/.test(piece) || /^(\{%|<\?(?!=))/.test(piece)) sure = false;
    else fromCode(piece.replace(/^(<%[=-]|\$\{|\{\{|<\?=|\{)|([-_]?%>|\}\}|\?>|\})$/g, ''), got, always);
  }
  flush(false);
}
export function classesOf(t) {
  if (t.can) return t.can;
  const got = { fixed: new Set(), may: new Set(), open: false };
  for (const a of t.attrs) {
    if (/^class:/.test(a.name)) got.may.add(a.name.slice(6));
    if (a.name !== 'class') continue;
    if (a.code) fromCode(a.value, got, true); else fromText(a.value, t.kind, got, true);
  }
  return (t.can = got);
}

// Whether an element of a page can be the one written here.
export function fits(t, el, text = '') {
  if (t.tag !== el.tag) return false;
  const can = classesOf(t), has = el.classes.split(' ').filter((c) => c && !/^svelte-\w{5,}$/.test(c));
  if ([...can.fixed].some((c) => !has.includes(c)) || (!can.open && has.some((c) => !can.fixed.has(c) && !can.may.has(c)))) return false;
  for (const [name, is] of Object.entries(el.attrs ?? {})) {
    const here = said(t, name);
    if (here === null || (here ?? '') === is) continue;
    // Spread attributes, and those a template puts in, can be any.
    if (here === undefined && t.loose) continue;
    return false;
  }
  if (el.text && t.close > t.end) {
    const own = text.slice(t.end, t.close).split(/</)[0];
    if (/\S/.test(own) && !/[{}$&]/.test(own) && text[t.end + own.length] !== undefined && !text.startsWith('<%', t.end + own.length) && !el.text.toLowerCase().startsWith(own.replace(/\s+/g, ' ').trim().slice(0, 30).toLowerCase())) return false;
  }
  return true;
}

const parents = (t) => { const out = []; for (let p = t.up; p; p = p.up) out.push(p); return out; };
// Whether what stands round it is what stands round the element on the page, as far as plain tags go.
function stands(t, el) {
  const above = el.up ?? [];
  for (const [i, p] of parents(t).entries()) {
    if (i >= above.length || !/^[a-z][a-z0-9]*$/.test(p.tag) || /^(template|slot|transition)$/.test(p.tag)) break;
    if (!fits(p, { ...above[i], attrs: {} })) return false;
  }
  return true;
}

const LOOPED = /(\b(for|while)\b\s*(await\s*)?\([^{}]*\)|\.(forEach|map|flatMap|each|times)\s*\([^{}]*)\s*$/;
function inLoop(text, t) {
  if ([t, ...parents(t)].some((p) => p.attrs.some((a) => /^(v-for|x-for|\*ngFor)$/.test(a.said)))) return true;
  const before = text.slice(0, t.at);
  const more = (open, close) => (before.match(open) ?? []).length > (before.match(close) ?? []).length;
  if (more(/\{#each\b/g, /\{\/each\}/g) || more(/\{\{#each\b/g, /\{\{\/each\}\}/g) || more(/\{%-?\s*for\b/g, /\{%-?\s*endfor\b/g) || more(/\{\{-?\s*range\b/g, /\{\{-?\s*end\b/g)) return true;
  const code = [...before.matchAll(/<%(?![=#-])([\s\S]*?)%>/g)].map((m) => m[1]).join('\n').replace(/"[^"\n]*"|'[^'\n]*'/g, '""'), open = [];
  for (let i = 0; i < code.length; i++) if (code[i] === '{') open.push(LOOPED.test(code.slice(Math.max(0, i - 300), i))); else if (code[i] === '}') open.pop();
  if (open.some(Boolean)) return true;
  for (const m of before.matchAll(/(\.(map|forEach|flatMap)|\bArray\.from)\s*\(/g)) {
    let n = 1, i = m.index + m[0].length;
    for (; i < t.at && n > 0; i++) if (text[i] === '(') n++; else if (text[i] === ')') n--;
    if (n > 0) return true;
  }
  return false;
}

const bare = (file) => file.replace(/\.\w+$/, '');
const pascal = (s) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1)).join('');

// files: [{ file, text, style }]. shown(page): how many class lists and ids of the page only that file holds.
export function openMarkup(files, shown) {
  const pages = files.filter((f) => !f.style && f.text.includes('<')), blind = files.some((f) => TAGLESS.has(extname(f.file)));
  let all = null;
  const tags = () => (all ??= pages.flatMap((f) => tagsIn(f.text, f.file).map((t) => Object.assign(t, { text: f.text }))));

  // The names other files call a file by, when it is a part that they put in.
  const names = (file) => { const parts = bare(file).split('/'), last = parts.at(-1), up = parts.at(-2) ?? ''; return new Set([pascal(last === 'index' ? up : last), pascal(`${up}-${last}`)].filter(Boolean)); };
  const calls = new Map();
  const callsOf = (f) => {
    if (!calls.has(f.file)) calls.set(f.file, [...f.text.matchAll(/\binclude\w*\s*\(?\s*['"`]([^'"`\n]+)['"`]/g)].map((m) => ({ path: bare(m[1]).replace(/^(\.{0,2}\/)+/, ''), at: m.index, f })));
    return calls.get(f.file);
  };
  let included = null, placed = null;
  const calledAt = (file, also = []) => {
    const own = names(file), is = (path) => bare(file) === path || bare(file).endsWith(`/${path}`) || bare(file).endsWith(`/_${path}`);
    for (const n of also) own.add(n);
    included ??= pages.flatMap(callsOf);
    if (!placed) { placed = new Map(); for (const t of tags()) if (/[A-Z-]/.test(t.tag)) { const k = pascal(t.tag); if (!placed.has(k)) placed.set(k, []); placed.get(k).push(t); } }
    return [...included.filter((c) => is(c.path)).map((c) => ({ at: c.at, text: c.f.text, file: c.f.file, attrs: [], up: null })), ...[...own].flatMap((k) => placed.get(k) ?? [])];
  };

  // The file whose path is the page's own, as file routers and plain folders have it.
  const routes = new Map();
  const routeOf = (page) => {
    if (!routes.has(page)) {
      const want = decodeURI(page.split('?')[0]).replace(/\.html?$/, '').replace(/(^|\/)index$/, '').split('/').filter(Boolean);
      const got = pages.filter((f) => !/\.(m?js|ts|py|rb|ex)$/.test(f.file)).flatMap((f) => {
        const segs = bare(f.file).split('/').filter((s) => !/^\(.*\)$/.test(s));
        if (/^(index|page|\+page)$/.test(segs.at(-1))) segs.pop();
        const starts = [0, ...segs.flatMap((s, i) => (/^(pages|app|routes|views|public)$/.test(s) ? [i + 1] : []))];
        const free = (s) => /^(\[.*\]|[$:_].+)$/.test(s);
        const fit = starts.map((i) => segs.slice(i)).find((xs) => xs.length === want.length && xs.every((s, i) => s === want[i] || free(s)));
        return fit ? [{ file: f.file, exact: !fit.some(free) }] : [];
      });
      const best = got.some((g) => g.exact) ? got.filter((g) => g.exact) : got;
      routes.set(page, best.length === 1 ? best[0].file : null);
    }
    return routes.get(page);
  };
  // The files a file is put together from, and those in turn.
  let parts = null;
  const reached = (from) => {
    if (!parts) {
      parts = new Map();
      for (const f of pages) for (const c of calledAt(f.file)) { if (!parts.has(c.file)) parts.set(c.file, new Set()); parts.get(c.file).add(f.file); }
    }
    const got = new Set(from);
    for (const file of got) for (const f of parts.get(file) ?? []) got.add(f);
    return got;
  };

  // The one of several that the page shows, or null when it cannot be told for certain.
  function choose(found, el, page) {
    if (blind || !found.length) return null;
    if (found.length === 1) return found[0];
    const around = found.filter((t) => stands(t, el));
    if (around.length < 2) return around[0] ?? null;
    const own = routeOf(page);
    for (const from of [own ? [own] : [], [...shown(page).keys()]]) {
      const near = reached(from), here = around.filter((t) => near.has(t.file));
      if (here.length) return here.length === 1 && from.includes(here[0].file) ? here[0] : null;
    }
    return null;
  }

  const lost = (n) => ({ none: n ? `which of the ${n} places it is written in this is cannot be told` : 'where it is written was not found' });
  return {
    fits: (t, el) => fits(t, el, t.text),
    place(el, page, also = () => true) {
      if (!el?.tag) return lost(0);
      const found = tags().filter((t) => t.tag === el.tag && fits(t, el, t.text) && also(t)), t = choose(found, el, page);
      if (!t) return lost(found.length > 1 ? found.length : 0);
      return classesOf(t).open ? { none: 'its classes are put together from several' } : { tag: t };
    },
    inside: (t, el) => { const got = tags().filter((x) => x.file === t.file && x.at > t.at && x.at < t.close && fits(x, el, x.text)); return got.length === 1 ? got[0] : null; },
    // Whether a field is written inside it.
    wraps: (t) => tags().some((x) => x.file === t.file && x.at > t.at && x.at < t.close && /^(input|select|textarea)$/.test(x.tag)),
    // A label and the field that comes next after it, with no other label between.
    pair(label, field, page) {
      const list = tags(), found = [];
      for (const [i, l] of list.entries()) {
        if (l.tag !== 'label' || !l.close || !/\.(html?|ejs|vue|svelte|jsx|tsx)$/.test(l.file) || !fits(l, label, l.text)) continue;
        const f = list.slice(i + 1).find((t) => t.file !== l.file || t.tag === 'label' || (/^(input|select|textarea)$/.test(t.tag) && !/^(hidden|submit|button|reset)$/.test(said(t, 'type') ?? '')));
        if (f && f.file === l.file && f.tag !== 'label' && f.at > l.close && fits(f, field, f.text)) found.push(Object.assign(Object.create(l), { field: f }));
      }
      const got = choose(found, label, page);
      return got ? { label: got, field: got.field } : lost(found.length > 1 ? found.length : 0);
    },
    // Whether one page can hold it more than once: in a loop, or in a part that is put in at several places.
    repeats(t) {
      if (inLoop(t.text, t)) return true;
      const made = t.kind === 'jsx' ? [...t.text.slice(0, t.at).matchAll(/\b(?:function|const|let|class)\s+([A-Z]\w*)/g)].slice(-1).map((m) => m[1]) : [];
      const from = calledAt(t.file, made);
      return from.length > 1 || from.some((c) => inLoop(c.text, c));
    },
    // Whether any file gives this id, or looks an element up by it.
    knows: (id) => files.some((f) => new RegExp(`(\\bid\\s*[=:]\\s*["'\`{]*|#|getElementById\\(\\s*["'\`]|\\bfor\\s*=\\s*["']|htmlFor\\s*=\\s*["'])${id.replace(/[^\w-]/g, '')}(?![\\w-])`).test(f.text)),
    // The colour in a style attribute, where it stands as plain text on the one element that has it.
    styled(el, page, value) {
      const same = (a, b) => a.replace(/\s/g, '').toLowerCase() === b.replace(/\s/g, '').toLowerCase();
      const colourOf = (t) => {
        const a = attr(t, 'style');
        if (!a) return null;
        const m = a.code ? /(?:^|[\s{,'"])color['"]?\s*:\s*(['"])([^'"]+)\1/.exec(a.value) : /(?:^|;)\s*color\s*:\s*()([^;]*[^;\s])/.exec(a.value);
        return m && !/[{}$%]/.test(m[2]) ? { value: m[2], at: a.at + m.index + m[0].lastIndexOf(m[2]) } : /(^|[\s;{,'"])color['"]?\s*:/.test(a.value) ? { worked: true } : null;
      };
      const on = tags().filter((t) => t.tag === el?.tag && fits(t, el, t.text)), plain = on.filter((t) => { const c = colourOf(t); return c?.value && same(c.value, value); });
      const t = choose(plain, el, page);
      if (t) { const c = colourOf(t); return { decl: { file: t.file, text: t.text, prop: 'color', selector: null, value: c.value, at: c.at, to: c.at + c.value.length } }; }
      if (plain.length) return { none: lost(plain.length).none };
      if (on.some((x) => colourOf(x)?.worked)) return { none: 'its colour is worked out as the page is made' };
      const code = files.some((f) => f.text.replace(/\/\*[\s\S]*?\*\/|<%#[\s\S]*?%>|<!--[\s\S]*?-->/g, '').replace(/\s/g, '').toLowerCase().includes(value.replace(/\s/g, '').toLowerCase()));
      return { none: code ? 'your code gives the colour as the page runs' : 'no line of yours writes that colour; a library or a script does as the page runs' };
    },
  };
}
