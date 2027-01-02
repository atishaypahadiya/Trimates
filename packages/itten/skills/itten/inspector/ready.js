// The edits that settle a finding about a whole app, where one shared place
// settles it: in the project's own source, with a value the app has already or
// a number a rule asks for. Each maker returns { edits }, { offer, note } when
// the change would reach what was fine, or { none: why }. One that judges its
// causes apart can return edits and an offer together, and { rest } for what
// neither settles. Beside a reason stands who can go on from it: `work` is left
// where layout or structure holds an edit back, a `choice` is the owner's.

import { extname } from 'node:path';
import { positionOf } from './edits.js';
import { attr, classesOf } from './markup.js';

const SHEET = new Set(['.css', '.scss', '.less', '.pcss', '.postcss']);
const FIELD_TAGS = ['input', 'select', 'textarea'];

const none = (why, open = 'work') => ({ none: why, open });
const choice = (why) => none(why, 'choice');
const replaceAt = ({ file, text }, at, length, replace) => ({ file, ...positionOf(text, at), length, replace });
const escaped = (cls) => cls.replace(/^\d/, (d) => `\\3${d} `).replace(/[^\w\s\\-]/g, (c) => (c > '\x7f' ? c : `\\${c}`));

// A sheet that rules can be added to and reach the page as they are written: not one whose names a build changes, nor
// one that is put in a layer as a whole.
const takesRules = (code, sheet) => SHEET.has(extname(sheet.file)) && !/\.module\.\w+$/.test(sheet.file)
  && !code.all.some((f) => new RegExp(`@import[^;]*${sheet.file.split('/').at(-1).replace(/[.]/g, '\\.')}[^;]*\\blayer\\b`).test(f.text));

// After everything else in the sheet and in no layer, so it wins over a utility class and over the rule it corrects.
function added(sheet, block) {
  const nl = sheet.text.includes('\r\n') ? '\r\n' : '\n', at = sheet.text.length;
  const lead = sheet.text.endsWith('\n') ? nl : nl + nl;
  return replaceAt(sheet, at, 0, (lead + block + '\n').replace(/\r?\n/g, nl));
}

// ------------------------------------------- 16 px in fields on touch screens
// The selectors that reach the fields a rule sets, and no other element that rule sets.
function onFields(selector, only) {
  const out = [];
  for (const part of selector.split(/\s*,\s*(?![^(]*\))/)) {
    const m = /^(.*?[\s>+~]\s*|)([^\s>+~]+)$/.exec(part.trim());
    if (!m || /&|:(where|is|has)\(/.test(part)) return null;
    const [, before, last] = m, tag = /^[a-z][\w-]*/i.exec(last)?.[0];
    if (tag === 'input') out.push(before + last + only);
    else if (FIELD_TAGS.includes(tag)) out.push(part);
    else if (!tag && /^\[type/.test(last)) out.push(part);
    else if (!tag && last[0] !== '*') out.push(...FIELD_TAGS.map((t) => before + t + last + (t === 'input' ? only : '')));
  }
  return out.length ? out : null;
}

// An input that is a button would grow with the fields.
const notButtons = (code) => (code.all.some((f) => /<input\b[^>]*\btype=["'](submit|button|reset)["']/i.test(f.text)) ? ":where(:not([type='submit'], [type='button'], [type='reset']))" : '');
const fieldTags = (only) => FIELD_TAGS.map((t) => t + (t === 'input' ? only : ''));
// forced: for every field, whatever its classes say. In Tailwind 4 a class can force its size too, and only a forced rule
// of an earlier layer is over that.
export function fieldRule(sheet, selectors, size, { forced = false, layer = false } = {}) {
  const pad = layer ? '  ' : '', said = `/* An iPhone zooms the page in on a field whose text is under ${size} px. */\n`;
  const rule = `${pad}@media (pointer: coarse) {\n${pad}  ${[...selectors].join(`,\n${pad}  `)} {\n${pad}    font-size: ${size}px${forced ? ' !important' : ''};\n${pad}  }\n${pad}}`;
  return [added(sheet, said + (layer ? `@layer base {\n${rule}\n}` : rule))];
}
// The selectors for all fields, and those that reach a field through what gives it its size now.
export const everyField = (code) => fieldTags(notButtons(code));
export const fieldsUnder = (code, selector) => onFields(selector, notButtons(code));
export const classSelector = (cls) => `.${escaped(cls)}`;
export const canTakeRules = takesRules;

export function fieldText(code, small, size, classIn) {
  const only = notButtons(code);
  const selectors = new Set(), files = new Set();
  let build = false;
  for (const { why } of small.map((c) => ({ why: c.why?.font }))) {
    const selector = why?.inherited ? why.by : why?.selector;
    if (why && why.selector === null && !why.inherited) return none('the size stands in a style attribute');
    if (why?.important) return none('the size is forced with !important');
    if (!selector) { build = true; for (const t of FIELD_TAGS) selectors.add(t + (t === 'input' ? only : '')); continue; }
    const at = code.rule(selector, ['font-size', 'font']);
    const reach = onFields(at ? selector : `.${escaped(classIn(selector) ?? '')}`, only);
    if (!at && !classIn(selector)) { build = true; for (const t of FIELD_TAGS) selectors.add(t + (t === 'input' ? only : '')); continue; }
    if (!reach) return none('the size is set by a selector that is not only for fields');
    for (const s of reach) selectors.add(s);
    if (at) files.add(at.file); else build = true;
  }
  const entry = code.entry([...files]), sheet = !build && files.size === 1 ? code.file([...files][0]) : entry ?? (files.size === 1 ? code.file([...files][0]) : null);
  if (!sheet) return none('the app has no style file of its own to put it in');
  if (!takesRules(code, sheet)) return none(`${sheet.file} does not reach the page as it is written`);
  return { edits: fieldRule(sheet, selectors, size), rule: { sheet, selectors } };
}

// ------------------------------------------ one stray set to what the app uses
const near = (a, b) => Math.abs(a - b) < 0.06;
// The property a utility class is for: `py` of `py-1.5`, `max-w` of `max-w-md`.
const family = (cls) => /^(-?[a-z]+(?:-[a-z]+)*?)-(?:\[[^\]\s]+\]|\d[\w./]*|[a-z0-9]+)$/.exec(cls ?? '')?.[1] ?? null;

// The value of a declaration, when nothing but the value stands there.
function valueEdit(decl, value) {
  const said = decl.text.slice(decl.at, decl.to), at = decl.at + said.length - decl.value.length;
  return said.endsWith(decl.value) ? replaceAt(decl, at, decl.value.length, value) : null;
}
function tokenEdit(spot, token, value) {
  const at = ` ${spot.text.slice(spot.at + 1, spot.end - 1).replace(/\s/g, ' ')} `.indexOf(` ${token} `);
  return at < 0 ? null : replaceAt(spot, spot.at + 1 + at, token.length, value);
}
// The same in the class attribute of one element, where the class must stand once.
function classEdit(t, token, value) {
  const hits = t.attrs.filter((a) => a.name === 'class').flatMap((a) => [...a.value.matchAll(/[^\s"'`]+/g)].filter(([c]) => c === token).map((m) => a.at + m.index));
  return hits.length === 1 ? replaceAt(t, hits[0], token.length, value) : null;
}
const written = (code, at) => Math.max(at.places, code.copies(at.spot));
const manyTimes = (n) => `it is written out ${n} times and shared nowhere`;

// Sets what gives an element a size to what a kept one of the same kind has. `rest` are the elements that are fine.
function setOne({ code, classIn, setters }, { el, why, to }, kept, rest) {
  if (!why) return none('no line of yours sets the size');
  if (why.selector === null) return none('the size stands in a style attribute');
  if (why.important) return none('the size is forced with !important');
  const props = setters(why.prop), rule = code.rule(why.selector, props);
  if (rule) {
    const { decl } = rule;
    if (rest.some((r) => r.why?.selector === why.selector)) return none('the same rule sets a size that is fine');
    const parts = decl.value.split(/\s+/), padding = /^padding(-block)?$/.test(decl.prop);
    if (decl.prop === '@apply' || /\(/.test(decl.value) || (why.prop === 'padding-top' && !padding)) return none('the size is put together from several');
    const from = kept.find((k) => k.why?.selector && !/\(/.test(k.why.value));
    // The height is one the app uses, though the control that has it gets it another way.
    const plain = /^([\d.]+)(px|rem)$/.exec(decl.value);
    if (!from && plain && to && !padding) return { edit: valueEdit(decl, `${Math.round((plain[1] * to / el.h) * 1e4) / 1e4}${plain[2]}`) };
    if (!from) return none('no other of yours has the size it needs');
    if (!padding) return { edit: valueEdit(decl, from.why.value) };
    const v = from.why.value.trim().split(/\s+/)[0], [t, r = t, b = t, l = r] = parts;
    if (b !== t) return none('it is not the same above and below');
    return { edit: valueEdit(decl, decl.prop === 'padding-block' ? v : l === r ? (r === v ? v : `${v} ${r}`) : `${v} ${r} ${v} ${l}`) };
  }
  const token = classIn(why.selector);
  if (!token || !family(token)) return none('no line of yours sets the size');
  const at = code.classes(el.classes, token, el.page);
  if (!at) return none('where it is written was not found');
  // Written again and again, but this one element strays: its own place, if it can be told.
  const many = written(code, at) > 1 || !at.sure, one = many ? code.markup.place(why.el ?? el, el.page) : null;
  if (many && !one.tag) return none(written(code, at) > 1 ? `${manyTimes(written(code, at))}, and ${one.none}` : one.none);
  const sameLine = (r) => (many ? code.markup.fits(one.tag, r.el) && [undefined, one.tag].includes(code.markup.place(r.el, r.el.page).tag) : code.classes(r.el.classes, token, r.el.page)?.spot === at.spot);
  if (rest.some((r) => classIn(r.why?.selector) === token && sameLine(r))) return none('the same line sets a size that is fine');
  if (family(token) === 'p') return none('the same value sets its width');
  const kin = kept.map((k) => classIn(k.why?.selector)).find((t) => t && family(t) === family(token) && !code.rule(`.${t}`, props));
  return kin ? { edit: many ? classEdit(one.tag, token, kin) : tokenEdit(at.spot, token, kin) } : none('no other of yours has the size it needs');
}

function together(results) {
  const edits = new Map();
  for (const r of results) {
    if (!r.edit) return r.none ? r : none('the line could not be read');
    const key = `${r.edit.file}:${r.edit.line}:${r.edit.column}`;
    if ((edits.get(key)?.replace ?? r.edit.replace) !== r.edit.replace) return none('one line would need two sizes');
    edits.set(key, r.edit);
  }
  return edits.size ? { edits: [...edits.values()] } : none('no line of yours sets the size');
}

const named = (t) => `"${(t ?? '').replace(/["…]/g, '').trim().slice(0, 28)}"`;
const listOf = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs.join(''));
const sayRest = (left) => [...new Set(left.map((x) => x.why))].map((why) => { const words = [...new Set(left.filter((x) => x.why === why).map((x) => named(x.text)))]; return `${listOf(words.slice(0, 2))}${words.length > 2 ? ` and ${words.length - 2} more` : ''}: ${why}`; }).join('; ');
// The edits of those that have one, and of the rest, by name, why not. items: { text, result }. stays: the words of each
// place the edits leave as it is, here and wherever edits are made.
function apart(items) {
  const left = items.filter((x) => !x.result.edit).map((x) => ({ text: x.text, why: x.result.none ?? 'the line could not be read' }));
  const made = left.length < items.length ? together(items.filter((x) => x.result.edit).map((x) => x.result)) : null;
  if (made?.edits) return { ...made, ...(left.length ? { rest: sayRest(left), stays: left.map((x) => x.text) } : {}) };
  return made ?? none(new Set(left.map((x) => x.why)).size === 1 ? left[0].why : sayRest(left));
}

// cases: the controls that stray, each with the height it should have. rows: the pairs that stand side by side.
export function heights(tools, cases, all, { rows = [], apart: each = false } = {}) {
  const wrap = (el) => ({ el, why: el.why?.height });
  // The same control on another page, or alone in its row there, is the stray again and not one that is fine.
  const same = (x) => `${x.kind}|${x.classes}|${x.h}`, strays = new Set(cases.map((c) => same(c.el)));
  const rest = all.filter((x) => x.boxed && !strays.has(same(x))).map(wrap);
  // As the page has them, with their own borders: two that stand side by side must be level when it is done.
  const after = (x) => cases.find((c) => same(c.el) === same(x))?.to ?? x.h;
  const uneven = (el) => rows.flatMap(({ a, b }) => (same(a) === same(el) ? [[a, b]] : same(b) === same(el) ? [[b, a]] : [])).find(([a, b]) => Math.abs(after(a) - after(b)) >= 0.75);
  const results = cases.map(({ el, to }) => {
    const off = uneven(el), call = (x) => named(x.text || x.name);
    if (off) return none(`${call(off[0])} would be ${after(off[0])} px high and ${call(off[1])} beside it ${after(off[1])}`);
    const why = el.why?.height, pads = why?.prop === 'padding-top';
    if (pads && !near(el.padding[0], el.padding[2])) return none('it is not the same above and below');
    const kept = rest.filter((r) => r.why?.prop === why?.prop && (pads ? near(r.el.padding[0], el.padding[0] + (to - el.h) / 2) : near(r.el.h, to)));
    return setOne(tools, { el, why, to }, kept, rest);
  });
  return each ? apart(cases.map((c, i) => ({ text: c.el.text || c.el.name, result: results[i] }))) : together(results);
}

export const widths = (tools, off, kept) => together(off.map((c) => setOne(tools, { el: { ...c.cap, page: c.page }, why: c.cap.why }, kept.map((k) => ({ why: k.cap.why })), kept.map((k) => ({ el: { ...k.cap, page: k.page }, why: k.cap.why })))));

// ------------------------------------------------- a label in the others' style
const OF_TEXT = /^((text|font|tracking|leading)-.+|uppercase|lowercase|capitalize|italic)$/;
// The kind of a text class, so that one of a kind is changed for another: a size for a size, a colour for a colour.
const textKind = (c) => (/^text-(xs|sm|base|lg|\d?xl|\[[\d.]+\w+\])$/.test(c) ? 'size' : /^text-(left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)$/.test(c) ? null : /^text-/.test(c) ? 'colour'
  : /^font-(sans|serif|mono)$/.test(c) ? 'family' : /^font-/.test(c) ? 'weight' : /^(uppercase|lowercase|capitalize|normal-case)$/.test(c) ? 'case' : /^(not-)?italic$/.test(c) ? 'slant' : OF_TEXT.test(c) ? c.split('-')[0] : null);
// What the words of a label are set in: by their own classes first, then by the label's.
function dress(l) {
  const got = new Map();
  for (const at of l.words === l.sel ? ['label'] : ['worded', 'label']) for (const c of l[at]?.classes.split(' ') ?? []) { const k = textKind(c); if (k && !got.has(k)) got.set(k, { c, at }); }
  return got;
}
function dressed({ code }, off, kept) {
  const looks = new Set(kept.map((l) => [...dress(l)].map(([k, { c }]) => `${k} ${c}`).sort().join('|')));
  if (looks.size !== 1 || !dress(kept[0]).has('size')) return choice('your labels have no one style to give it');
  const want = dress(kept[0]);
  const results = off.flatMap((l) => {
    const field = l.facts?.controls[l.field];
    const has = dress(l), { tag, none: lost } = code.markup.place(l.label, l.page, (t) => (l.words === l.sel || !!code.markup.inside(t, l.worded)) && (!field?.attrs || !code.markup.wraps(t) || !!code.markup.inside(t, field)));
    if (!tag) return [none(lost)];
    const at = { label: tag, worded: l.words === l.sel ? tag : code.markup.inside(tag, l.worded) };
    if ([...has.keys(), ...want.keys()].some((k) => !has.has(k) || !want.has(k))) return [none('the others have text classes of another kind')];
    const turns = [...want].filter(([k, { c }]) => has.get(k).c !== c);
    if (!l.sole && turns.some(([k]) => has.get(k).at === 'label')) return [none('other words in the label would change with it')];
    return turns.length ? turns.map(([k, { c }]) => ({ edit: classEdit(at[has.get(k).at], has.get(k).c, c) })) : [none('its classes are those of the others')];
  });
  return together(results);
}
export function labels(tools, off, kept) {
  const { code, classIn } = tools;
  const own = kept.find((k) => k.why?.selector && !k.why.inherited && /^\.[\w-]+$/.test(k.why.selector) && code.rule(k.why.selector, ['font-size', 'font']));
  if (!own) return dressed(tools, off, kept);
  const style = classIn(own.why.selector);
  return together(off.map((l) => {
    const token = l.why?.selector && !l.why.inherited ? classIn(l.why.selector) : null;
    if (!token || !OF_TEXT.test(token) || code.rule(l.why.selector, ['font-size', 'font'])) return none('its style is not a class of its own');
    const at = code.classes(l.classes, token, l.page);
    if (!at) return none('where it is written was not found');
    if (written(code, at) > 1 || !at.sure) {
      const { tag, none: lost } = code.markup.place(l.worded, l.page), a = tag?.attrs.find((x) => x.name === 'class');
      if (!tag) return none(written(code, at) > 1 ? `${manyTimes(written(code, at))}, and ${lost}` : lost);
      if (a.code || a.mixed) return none('its classes are put together from several');
      return { edit: replaceAt(tag, a.at, a.value.length, [style, ...[...classesOf(tag).fixed].filter((t) => !OF_TEXT.test(t) && t !== style)].join(' ')) };
    }
    const { spot } = at, said = spot.text.slice(spot.at + 1, spot.end - 1), left = spot.tokens.filter((t) => !OF_TEXT.test(t) && t !== style);
    if (said.trim().split(/\s+/).join(' ') !== spot.tokens.join(' ')) return none('its classes are put together from several');
    return { edit: replaceAt(spot, spot.at + 1, said.length, [style, ...left].join(' ')) };
  }));
}

// ------------------------------------------------- a label joined to its field
// loose: labels of the pages, each with its one field. ids: those the pages have.
// One label and its field, as they are written. field: the field as a page showed it, where one did.
function joinOne({ markup }, { label, field: f }, field, { ids, given }, put) {
  const own = attr(f, 'id'), points = attr(label, 'for');
  const aim = (text) => (points ? replaceAt(label, points.from, points.end - points.from, text) : replaceAt(label, label.at + 1 + label.tag.length, 0, ` ${text}`));
  const word = label.kind === 'jsx' ? 'htmlFor' : 'for';
  if (own) {
    if (field ? !field.attrs.id : own.code || own.mixed) return 'its field is given no id there';
    if (!own.code && !own.mixed && markup.repeats(f)) return 'the id of its field can be on a page more than once';
    const q = own.quote ?? '"', value = f.text.slice(own.at, own.to);
    put(aim(own.braced ? `${word}={${value}}` : `${own.said.startsWith('v-bind:') ? 'v-bind:' : own.said[0] === ':' ? ':' : ''}${own.code ? 'for' : word}=${q}${value}${q}`));
    return null;
  }
  if (field?.attrs.id || /\bid\s*=/.test(f.loose) || f.loose.includes('...')) return 'its field gets its id as the page runs';
  if (points && (points.code || points.mixed)) return 'the label points to an id that is worked out';
  if (markup.repeats(f)) return 'it can be on a page more than once, and an id cannot';
  const name = attr(f, 'name'), from = points?.value || (name && !name.code && !name.mixed ? name.value.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[^A-Za-z]+|-+$/g, '') : '');
  if (!from) return 'its field has no name to make an id of';
  const parts = f.file.replace(/\.\w+$/, '').split('/'), stem = (/^(index|page|\+page)$/.test(parts.at(-1)) ? parts.at(-2) ?? 'page' : parts.at(-1)).replace(/[^A-Za-z0-9-]+/g, '-').replace(/^[^A-Za-z]+|-+$/g, '').toLowerCase();
  // The label's own word for it counts as a use of the id, and is the one that is wanted.
  const id = points?.value ? (ids.has(from) || given.has(from) ? null : from) : [from, `${stem}-${from}`, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${stem}-${from}-${n}`)].find((x) => /^[A-Za-z]/.test(x) && !ids.has(x) && !given.has(x) && !markup.knows(x));
  if (!id) return 'the id it would get is taken';
  given.add(id);
  if (!points) put(aim(`${word}="${id}"`));
  put(replaceAt(f, (name ?? { end: f.at + 1 + f.tag.length }).end, 0, ` id="${id}"`));
  return null;
}
const collected = () => { const edits = new Map(); return { edits, put: (e) => edits.set(`${e.file}:${e.line}:${e.column}`, e) }; };

export function joins({ code }, loose, ids) {
  const { edits, put } = collected(), left = [], given = new Set(), { markup } = code, done = [];
  for (const l of loose) {
    const field = l.facts.controls[l.field];
    const at = field && l.label ? markup.pair(l.label, field, l.page) : none('where it is written was not found');
    const why = at.none ?? joinOne({ markup }, at, field, { ids, given }, put);
    if (why) left.push({ text: l.text, why }); else done.push({ file: at.label.file, line: positionOf(at.label.text, at.label.at).line });
  }
  const all = [...edits.values()];
  return all.length ? { edits: all, done, given, ...(left.length ? { rest: sayRest(left), stays: left.map((x) => x.text) } : {}) } : none(new Set(left.map((x) => x.why)).size === 1 ? left[0].why : sayRest(left));
}
// The same for labels known from the source alone. pairs: each with its field.
export function joinPairs({ markup }, pairs, { ids = new Set(), given = new Set() } = {}) {
  const { edits, put } = collected(), done = [], left = [];
  for (const p of pairs) { const why = joinOne({ markup }, p, null, { ids, given }, put); (why ? left : done).push({ l: p.label, why }); }
  return { edits: [...edits.values()], done, left };
}

// ----------------------------------------- outlined buttons as high as the rest
// The base rule gets a clear line of the same width and gives up as much padding, so only the outlined ones change.
export function outlines({ code, classIn }, low, high, gap) {
  const why = low[0].why?.height, selector = why?.selector;
  if (!selector || why.prop !== 'padding-top' || low.some((c) => c.why?.height?.selector !== selector)) return none('your buttons share no one line that sets their size');
  const base = /^\.[\w-]+$/.test(selector) ? classIn(selector) : null, pad = base && code.rule(selector, ['padding'])?.decl, line = base && code.rule(selector, ['border', 'border-width'])?.decl;
  if (!base || pad?.prop !== 'padding' || !line || !/^(0|0px|none)$/.test(line.value)) return none('your buttons share no one line that sets their size');
  if (high.some((c) => !c.classes.split(' ').includes(base) || c.border.some((w) => w !== gap))) return none('the outlined buttons are made another way');
  for (const l of code.holding(base)) for (const t of l.tokens) {
    if (t !== base && (/^(p[xytb]?|h|min-h)-/.test(t) || code.rule(`.${t}`, ['padding', 'padding-top', 'padding-block', 'height', 'min-height']))) return none('several of your button sizes set a padding of their own');
  }
  const less = pad.value.split(/\s+/).map((v) => { const m = /^([\d.]+)(px|rem|em)$/.exec(v); return !m ? null : m[2] === 'px' ? (m[1] >= gap ? `${Math.round((m[1] - gap) * 100) / 100}px` : null) : `calc(${v} - ${gap}px)`; });
  if (less.includes(null)) return none('the padding is put together from several');
  return together([{ edit: valueEdit(pad, less.join(' ')) }, { edit: valueEdit(line, `${gap}px solid transparent`) }]);
}

// ------------------------------------------------- words in the middle, once
export function centred({ code }, edge, middle, all) {
  const spots = edge.map((c) => code.classes(c.classes, null, c.page)), at = spots[0];
  if (!at || spots.some((s) => s?.spot !== at.spot)) return none('these buttons are not made in one place');
  if (written(code, at) > 1) return none(manyTimes(written(code, at)));
  const { spot } = at, has = (c, t) => c.classes.split(' ').includes(t);
  if (!spot.tokens.some((t) => /^(inline-)?flex$/.test(t)) || !middle.some((c) => has(c, 'justify-center'))) return none('nothing of yours centres words by one name');
  if (spot.tokens.some((t) => /^justify-/.test(t))) return choice('the button places its words itself');
  // The component's name, to see whether a place that uses it asks for words elsewhere than the middle.
  const name = [...spot.text.slice(0, spot.at).matchAll(/\b(?:function|const|let|class)\s+([A-Z]\w*)/g)].at(-1)?.[1];
  const other = /\bjustify-(start|end|between|around|evenly)\b/;
  if (all.some((c) => other.test(c.classes) && spot.tokens.every((t) => has(c, t))) || (name && code.all.some((f) => [...f.text.matchAll(new RegExp(`<${name}\\b[^<]*`, 'g'))].some(([tag]) => other.test(tag))))) return choice('some of these buttons keep their words elsewhere on purpose');
  const after = spot.tokens.find((t) => /^items-/.test(t)) ?? spot.tokens.find((t) => /^(inline-)?flex$/.test(t));
  return together([{ edit: tokenEdit(spot, after, `${after} justify-center`) }]);
}

// ------------------------------------- a card head that keeps its button beside
const WIDE = 1024;
export function headRow({ code }, classes, heads) {
  if (heads.some((h) => !h.firm)) return none('the words of its button could break in two');
  const block = (selector) => `@media (min-width: ${WIDE}px) {\n  ${selector} {\n    flex-wrap: nowrap;\n  }\n}`;
  for (const c of classes.split(' ')) {
    const rule = code.rule(`.${c}`, ['flex-wrap', 'flex-flow']);
    if (!rule || !/\bwrap\b/.test(rule.decl.value)) continue;
    const sheet = code.file(rule.file);
    return takesRules(code, sheet) ? { edits: [added(sheet, block(`.${c}`))] } : none(`${sheet.file} does not reach the page as it is written`);
  }
  const at = code.classes(classes, 'flex-wrap');
  if (!at) return none('where it is written was not found');
  if (written(code, at) > 1) return none(manyTimes(written(code, at)));
  if (!code.uses(/^(max-)?lg:/)) return none('the app names no width from which there is room');
  return together([{ edit: tokenEdit(at.spot, 'flex-wrap', 'flex-wrap lg:flex-nowrap') }]);
}

// ------------------------------------------------ two fields in a row, level
export function level({ code, classIn, setters }, steps, rows) {
  return together(steps.map((o) => {
    if (rows.some((r) => r.classes === o.classes && !r.alone)) return none('something else in the row stands on the same line');
    if (rows.some((r) => r.classes === o.classes && !r.tops)) return none('the fields do not start at one height in their own cells');
    const w = o.why, start = { end: 'start', 'flex-end': 'flex-start' };
    if (!w?.selector || w.important) return none('no line of yours sets how the row lines up');
    const rule = code.rule(w.selector, setters('align-items'));
    if (rule) return start[rule.decl.value] ? { edit: valueEdit(rule.decl, start[rule.decl.value]) } : none('no line of yours sets how the row lines up');
    const at = classIn(w.selector) === 'items-end' ? code.classes(o.classes, 'items-end', o.page) : null;
    if (!at) return none('no line of yours sets how the row lines up');
    return written(code, at) > 1 ? none(manyTimes(written(code, at))) : { edit: tokenEdit(at.spot, 'items-end', 'items-start') };
  }));
}

// ------------------------------------------------- checkboxes in the app's colour
const rgb = (value) => {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1], n = /^(?:rgb\(\s*)?(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)?$/.exec(value);
  return h ? (h.length === 3 ? [...h].map((c) => parseInt(c + c, 16)) : [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))) : n ? n.slice(1).map(Number) : null;
};
export function accentColour({ code }, accent, hexed, held) {
  const tokens = code.roots().filter((d) => rgb(d.value)?.join() === accent.slice(0, 3).join());
  const decl = tokens.find((d) => /brand|accent|primary/.test(d.prop)) ?? tokens[0];
  const value = !decl ? hexed : /^\d/.test(decl.value) ? `rgb(var(${decl.prop}))` : `var(${decl.prop})`;
  const home = decl && code.file(decl.file), sheet = home && takesRules(code, home) ? home : code.entry();
  const add = (block, more) => (sheet && takesRules(code, sheet) ? { edits: [added(sheet, block)], ...more } : none('the app names its colour nowhere'));
  if (code.all.some((f) => /\btype=["']range["']|<progress\b/.test(f.text))) {
    if (held) return none('some of your checkboxes take the colour of what is round them, and would lose it');
    // Of no weight, so that an element's own accent wins; Tailwind 4 keeps its classes in a layer, so there it goes under them.
    const rule = `:where(input[type="checkbox"], input[type="radio"]) {\n  accent-color: ${value};\n}`;
    const layered = sheet && /@import\s+(url\()?['"]tailwindcss/.test(sheet.text);
    return add(layered ? `@layer base {\n${rule.replace(/^/gm, '  ')}\n}` : rule, { narrow: true });
  }
  if (decl && /^(:root|html)$/.test(decl.selector)) {
    const before = decl.text.slice(decl.text.lastIndexOf('\n', decl.at) + 1, decl.at), nl = decl.text.includes('\r\n') ? '\r\n' : '\n';
    return { edits: [replaceAt(decl, decl.to, 0, `;${/^[ \t]*$/.test(before) ? nl + before : ' '}accent-color: ${value}`)] };
  }
  return add(`:root {\n  accent-color: ${value};\n}`);
}

// ------------------------------------------------- a gray that is too faint
const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const against = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = (c, a, g) => c.map((v, i) => v * a + g[i] * (1 - a));
function colourIn(value) {
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*[,/]\s*(\d*\.?\d+)(%?)\s*\)$/.exec(value);
  if (m) return { c: m.slice(1, 4).map(Number), a: m[4] / (m[5] ? 100 : 1), as: (c, a) => value.replace(/(\d*\.?\d+)(%?)(\s*\))$/, (_, n, pc, end) => `${pc ? Math.round(a * 100) : Math.round(a * 100) / 100}${pc}${end}`) };
  const c = rgb(value);
  if (!c) return null;
  const hexed = (x) => `#${x.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  return { c, a: 1, as: (x) => (value[0] === '#' ? (/[A-F]/.test(value) ? hexed(x).toUpperCase() : hexed(x)) : value.replace(/\d+[\s,]+\d+[\s,]+\d+/, (t) => { const gaps = t.match(/[\s,]+/g); return `${x[0]}${gaps[0]}${x[1]}${gaps[1]}${x[2]}`; })) };
}
const need = (t) => (t.large ? 3 : 4.5);
const close = (a, b, by = 1) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= by);
const spread = (c) => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3));
const tintOf = (a, b) => spread(a) > 40 && spread(b) > 15 && a.indexOf(Math.max(...a.slice(0, 3))) === b.indexOf(Math.max(...b.slice(0, 3)));
// A tint is read from the page with fewer steps the clearer it is, so the same colour can come back a little off.
const isOf = (g, c) => close(g.colour, c, 1 + 0.5 / g.colour[3]);
const MOVES = 'its ground is a tint of the same colour and would move with it';

// ------------------------------------------------- one step further on the app's own scale
// The scale stays as it is, and what stands too faint takes the next of its steps that does: uses: what does, each with
// where its colour comes from and the ground it stands on. least: the contrast it needs. rest: what stands in the same
// colour and is fine, which has to stay so. mends, left: of uses, those an edit was made for, and those none was.
export function nextStep({ code, classIn, setters }, uses, { prop, token, rest = [] }) {
  const own = code.token(token), now = own && colourIn(own.value), stem = /^(--.*?-)\d+$/.exec(token)?.[1];
  if (!now || now.a < 1 || !stem) return none('its colour is on no scale of yours', 'choice');
  const all = code.steps(token).filter((s) => s.name.startsWith(stem)).map((s) => ({ name: s.name, c: colourIn(s.value) })).filter((s) => s.c?.a === 1);
  if (!all.length) return none('its colour is on no scale of yours', 'choice');
  const was = lum(now.c), good = (c, { under, least }) => against(c, under) >= least + 0.04;
  const darker = uses.map((u) => was < lum(u.under));
  if (new Set(darker).size > 1) return none('it is read on light and on dark, and one step cannot serve both', 'choice');
  const to = all.filter((s) => (darker[0] ? lum(s.c.c) < was : lum(s.c.c) > was)).sort((a, b) => Math.abs(lum(a.c.c) - was) - Math.abs(lum(b.c.c) - was)).find((s) => uses.every((u) => good(s.c.c, u)));
  if (!to) return none('no step of that scale stands out enough', 'choice');
  // A dark theme stands on the other side, so there the scale has to run the other way. A root that is set twice is taken
  // for one, since the rule round it is not known. Paper is white, whatever the theme on the screen.
  const themes = (name) => { const seen = new Map(); return new Map(code.values(name).map((v) => { if (v.print) return [`print ${v.selector}`, colourIn(v.value)]; const n = (seen.get(v.selector) ?? 0) + 1; seen.set(v.selector, n); return [`${v.selector}|${n}`, colourIn(v.value)]; })); };
  const [mine, next] = [themes(token), themes(to.name)], base = Math.sign(lum(to.c.c) - was);
  for (const key of new Set([...mine.keys(), ...next.keys()])) {
    const [a, b] = [mine.has(key) ? mine.get(key) : now, next.has(key) ? next.get(key) : to.c];
    if (!a || !b) return none('a theme of yours puts that scale together from several colours', 'choice');
    const way = Math.sign(lum(b.c) - lum(a.c)), print = key.startsWith('print '), other = /dark|light|night/i.test(key) || !key.endsWith('|1');
    if (way && way === (print ? 1 : other ? base : -base)) return none('the next step would be fainter in another theme of yours', 'choice');
  }
  const edits = new Map(), places = new Map(), left = [], missed = (u, why) => left.push({ ...u, why });
  const put = (e, at, seen) => { const k = `${e.file}:${e.line}:${e.column}`; edits.set(k, e); places.set(`${at.file}:${at.line}`, seen || places.get(`${at.file}:${at.line}`) || false); };
  for (const u of uses) {
    const w = u.why, name = new RegExp(`var\\(\\s*${token}(?![\\w-])`, 'g');
    if (!w || w.important || w.selector === null) { missed(u, 'no line of yours sets its colour'); continue; }
    const rule = code.rule(w.selector, setters(prop))?.decl;
    if (rule && rule.prop !== '@apply') {
      if ((rule.value.match(name) ?? []).length !== 1) { missed(u, 'its line does not name the step itself'); continue; }
      if (rest.some((t) => against(to.c.c, t.under) < Math.min(t.least, against(now.c, t.under)))) { missed(u, 'the same line may set what can be seen now and would no longer be'); continue; }
      const e = valueEdit(rule, rule.value.replace(name, `var(${to.name}`));
      put(e, e, true);
      continue;
    }
    const cls = classIn(w.selector), from = token.slice(stem.length), other = cls?.endsWith(`-${from}`) ? cls.slice(0, -from.length) + to.name.slice(stem.length) : null;
    // A class the app uses nowhere may be one its build does not make. Tailwind makes each that it finds, where its scale
    // has the step, as another of its classes shows.
    const step = to.name.replace(/^--(color-|c-)?/, ''), known = code.made && other?.endsWith(`-${step}`) && code.uses(new RegExp(`(^|:)(text|bg|border|ring|fill|stroke|outline|divide|placeholder)-${step}(/\\d+)?$`));
    if (!other || !(known || code.holding(other).length)) { missed(u, other ? `the app uses ${other} nowhere yet` : 'its class does not name the step'); continue; }
    const at = code.classes(w.inherited ? w.classes ?? '' : u.classes, cls, u.page);
    if (!at) { missed(u, 'where it is written was not found'); continue; }
    const same = code.alike(at.spot);
    if (at.places > same.length || (same.length > 1 && at.spot.tokens.length < 2)) { missed(u, manyTimes(at.places)); continue; }
    for (const spot of same) { const e = tokenEdit(spot, cls, other); put(e, e, spot === at.spot || code.shows(u.page, spot.file)); }
  }
  if (!edits.size) return choice(sayRest(left));
  const n = places.size, seen = [...places.values()].filter(Boolean).length, worst = Math.min(...uses.map((u) => against(to.c.c, u.under)));
  const hexed = `#${to.c.c.map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  return { offer: [...edits.values()], note: `it takes your ${to.name}, the next step of that scale to stand out enough (${hexed}, ${Math.round(worst * 100) / 100}:1), in ${n} place${n === 1 ? '' : 's'}${seen < n ? `, ${n - seen} not on the pages opened` : ''}`, mends: uses.filter((u) => !left.some((x) => x.text === u.text && x.page === u.page && x.field === u.field)).map(placeOf), leaves: left.map(placeOf), ...(left.length ? { rest: sayRest(left) } : {}) };
}
// How a place is named to who measures it again.
export const brief = (t) => { const s = (t || '').replace(/\s+/g, ' ').trim(); return s.length > 60 ? `${s.slice(0, 59)}…` : s; };
export const placeOf = ({ page, text, field }) => ({ page, words: brief(text), ...(field ? { field } : {}) });
// A label that is joined to a field gives it other words, so a field is known by the name it sends its value under too.
export const fieldPlace = (c) => ({ page: c.page, text: fieldName(c), ...(c.attrs?.name && c.attrs.name.length <= 200 ? { field: c.attrs.name } : {}) });

export const fieldName = (c) => c.name || c.text || 'a field';
// Fields whose edge is hardly visible. Each colour of theirs is a question of its own, so the one most fields have is asked.
export function edgeStep(tools, dim) {
  const lots = new Map();
  for (const c of dim) { const token = /var\(\s*(--[\w-]+)/.exec(c.why?.outline?.value ?? '')?.[1]; if (token && c.out) lots.set(token, [...(lots.get(token) ?? []), c]); }
  const [first, ...others] = [...lots].sort((a, b) => b[1].length - a[1].length);
  if (!first) return none('the colour of their edge is on no scale of yours', 'choice');
  const got = nextStep(tools, first[1].map((c) => ({ ...fieldPlace(c), why: c.why.outline, classes: c.classes, under: c.out, least: 3 })), { prop: 'border-top-color', token: first[0] });
  const beside = dim.filter((c) => !first[1].includes(c)), left = beside.length;
  return got.none || !left ? got : { ...got, leaves: [...got.leaves, ...beside.map((c) => placeOf(fieldPlace(c)))], rest: [got.rest, `${left} of these fields ${left === 1 ? 'has' : 'have'} ${others.length ? 'an edge of another colour' : 'no colour of a scale'}`].filter(Boolean).join('; ') };
}

// One colour of the source, and the texts it has to serve: as their own colour, as their ground, or as both.
function settle(code, { decl, cause, key, texts }, { every, declOf }) {
  const now = colourIn(decl.value);
  if (!now) return none('the colour is put together from several');
  const isText = (t) => close(t.colour, now.c, 0) && Math.abs(t.colour[3] - now.a) <= 0.011;
  if (texts.some(({ t, role, ground }) => (role === 'text' ? !isText(t) : !isOf(ground, now.c) || now.a < 1))) return none('the colour is put together from several');
  // The ground of a text, with this colour changed wherever it is part of it. Null when that cannot be told.
  const groundOf = (t, faint) => {
    if (!t.grounds) return !faint || !tintOf(now.c, t.under) ? () => t.under : null;
    const mine = t.grounds.map((g) => {
      const at = faint ? declOf(g.why, 'background-color', g, t.page) : null;
      if (at?.key === key) return isOf(g, now.c) ? true : null;
      return at?.key || !isOf(g, now.c) ? false : faint ? null : true;
    });
    if (mine.includes(null)) return null;
    if (!mine.includes(true)) return () => t.under;
    const base = t.grounds.at(-1).colour[3] > 0.99 ? null : [255, 255, 255];
    const paint = (x) => t.grounds.reduceRight((under, g, i) => { const c = mine[i] ? x : g.colour; return under ? over(c.slice(0, 3), g.colour[3], under) : c.slice(0, 3); }, base);
    return close(paint(now.c), t.under, 3) ? paint : null;
  };
  const faint = [];
  for (const { t, role } of texts) {
    const ground = groundOf(t, true);
    if (!ground) return none(MOVES);
    const lighter = lum(over(t.colour.slice(0, 3), t.colour[3], t.under)) > lum(t.under);
    faint.push({ t, role, ground, end: (role === 'text') === lighter ? 255 : 0 });
  }
  const [{ end }] = faint;
  if (faint.some((f) => f.end !== end)) return none('it is read on light and on dark, and one shade cannot serve both');
  const at = (f, x, a) => { const g = f.ground(x), c = f.role === 'text' ? over(x, a, g) : over(f.t.colour.slice(0, 3), f.t.colour[3], g); return against(c, g); };
  const good = (x, a) => faint.every((f) => at(f, x, a) >= need(f.t) + 0.04);
  let to = null;
  if (now.a < 1) { for (let n = Math.round(now.a * 100) + 1; n <= 100 && !to; n++) if (good(now.c, n / 100)) to = [now.c, n / 100]; }
  else for (let n = 1; n <= 100 && !to; n++) { const x = now.c.map((v) => Math.round(v + ((end - v) * n) / 100)); if (good(x, 1)) to = [x, 1]; }
  const edit = to && valueEdit(decl, now.as(...to));
  if (!edit) return none('no shade of it can be read on every ground it has');
  // Every other pair the pages show with this colour in it keeps what it needs.
  if (cause.kind !== 'style') {
    const ours = new Set(texts.map(({ t }) => t));
    for (const t of every) {
      if (ours.has(t) || (t.why !== undefined && t.contrast < need(t) && declOf(t.why, 'color', t, t.page).key !== key)) continue;
      const role = isText(t) ? 'text' : 'ground';
      if (role === 'ground' && (now.a < 1 || !t.grounds?.some((g) => isOf(g, now.c)))) continue;
      const ground = groundOf(t, false);
      if (!ground) return none(`${named(t.text)} stands on a ground made of the same colour, and what becomes of it cannot be reckoned`);
      const then = at({ t, role, ground }, ...to);
      if (then < Math.min(need(t), t.contrast) - 0.005) return none(`${named(t.text)}${t.page ? ` on ${t.page}` : ''} would fall from ${t.contrast}:1 to ${Math.round(then * 100) / 100}:1`);
    }
  }
  const [was, is] = [lum(now.c), lum(to[0])];
  const steps = cause.kind === 'token' && now.a === 1 ? code.steps(decl.prop).map((s) => ({ name: s.name, c: colourIn(s.value) })).filter((s) => s.c?.a === 1).map((s) => ({ name: s.name, l: lum(s.c.c) })).filter((s) => (is < was ? s.l < was : s.l > was)).sort((a, b) => Math.abs(a.l - was) - Math.abs(b.l - was)) : [];
  const passed = steps.find((s) => (is < was ? s.l >= is : s.l <= is));
  if (passed) return { ...none(`it would pass your ${passed.name}, the next step of that scale`), passes: decl.prop };
  const beyond = steps[0] && (Math.max(is, steps[0].l) + 0.05) / (Math.min(is, steps[0].l) + 0.05) < 1.15 ? steps[0].name : null;
  return { to, beyond, edits: [edit, ...beside(decl, now, to)] };
}
// The same colour as a number in a comment on that line would be wrong after the edit.
function beside(decl, now, to) {
  if (now.a < 1) return [];
  const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`, end = decl.text.indexOf('\n', decl.to), line = decl.text.slice(decl.to, end < 0 ? undefined : end);
  const m = new RegExp(`(/\\*.*?)(${hex(now.c)})\\b`, 'i').exec(line);
  return m ? [replaceAt(decl, decl.to + m.index + m[1].length, 7, hex(to[0]))] : [];
}

// The places of all that are not among some, each as often as it is there.
const without = (all, some) => { const key = (p) => JSON.stringify([p.page, p.words]), n = new Map(); for (const p of some) n.set(key(p), (n.get(key(p)) ?? 0) + 1); return all.filter((p) => { const k = key(p), had = n.get(k) ?? 0; n.set(k, had - 1); return had <= 0; }); };
// lot: the texts of this finding. faint: all that are too faint, every: all there are, fine: those that can be read, each
// once. settled: what the findings before it have edited, since one colour is changed once.
export function colours({ code, causeOf, classIn, setters }, lot, { faint, fine, every }, settled) {
  const key = (d) => `${d.file}:${d.at}`;
  const declOf = (why, prop, t, page) => {
    if (!why) return none('no line of yours sets the colour');
    if (why.important) return none('the colour is forced with !important');
    if (why.selector === null) {
      const got = prop === 'color' ? code.markup.styled(why.el, page, why.value) : none('the colour stands in a style attribute');
      return got.decl ? { decl: got.decl, key: key(got.decl), cause: { kind: 'style' } } : got;
    }
    const cause = causeOf(code, why, prop, t.classes, page), decl = cause.decl;
    return !decl || decl.prop === '@apply' ? none('the colour is not set in a line of your own') : { decl, cause, key: key(decl) };
  };
  // Words that are white or black already get no better: then it is their ground that has to change.
  const sourceOf = (t) => {
    const own = declOf(t.why, 'color', t, t.page);
    if (own.none || t.colour[3] < 1) return { ...own, role: 'text' };
    const end = lum(t.colour) > lum(t.under) ? [255, 255, 255] : [0, 0, 0], ground = t.grounds?.[0];
    if (against(end, t.under) >= need(t) + 0.04 || tintOf(t.colour, t.under)) return { ...own, role: 'text' };
    if (!ground || ground.colour[3] < 0.99) return none('its ground has to change, and it is put together from several');
    const got = declOf(ground.why, 'background-color', ground, t.page);
    return got.none ? none(got.none.replace('the colour', 'its ground')) : { ...got, role: 'ground', ground };
  };
  const lots = new Map(), left = [], mine = new Set(lot);
  for (const t of new Set([...lot, ...faint])) {
    const from = sourceOf(t);
    if (from.none) { if (mine.has(t)) left.push({ text: t.text, why: from.none }); continue; }
    if (!lots.has(from.key)) lots.set(from.key, { ...from, texts: [] });
    lots.get(from.key).texts.push({ t, role: from.role, ground: from.ground });
  }
  const edits = [], offers = [], notes = [], turned = [], offered = [], steps = [], mends = [];
  for (const [k, one] of lots) {
    const here = one.texts.filter(({ t }) => mine.has(t));
    if (!here.length) continue;
    const before = settled.has(k), got = settled.get(k) ?? settle(code, one, { every, declOf });
    settled.set(k, got);
    if (got.passes && !before && one.texts.every(({ role }) => role === 'text')) {
      const uses = here.map(({ t }) => ({ text: t.text, why: t.why, classes: t.classes, page: t.page, under: t.under, least: need(t) }));
      const ofIts = fine.filter((t) => t.colour.join() === here[0].t.colour.join()).map((t) => ({ under: t.under, least: need(t) }));
      const next = nextStep({ code, classIn, setters }, uses, { prop: 'color', token: got.passes, rest: ofIts });
      if (next.none) { left.push(...here.map(({ t }) => ({ text: t.text, why: `${got.none}, and ${next.none}` }))); continue; }
      offers.push(...next.offer);
      offered.push(...here.map(({ t }) => t.text));
      mends.push(...next.mends);
      steps.push(next);
      continue;
    }
    if (got.none || before) { left.push(...here.map(({ t }) => ({ text: t.text, why: got.none ?? 'the edit of the gray settles it' }))); continue; }
    const { decl, cause, texts } = one, told = [];
    if (cause.kind === 'token') {
      const at = code.reach(decl.prop), seen = new Set(texts.map(({ t, role, ground }) => {
        const from = role === 'ground' ? { why: ground.why, classes: ground.classes } : { why: t.why, classes: t.why.inherited ? t.why.classes : t.classes };
        const rule = from.why.selector && code.rule(from.why.selector, role === 'ground' ? ['background-color', 'background'] : ['color'])?.decl;
        return key(rule ?? code.classes(from.classes, null, t.page)?.spot ?? {});
      }));
      const others = at.filter((p) => !seen.has(key(p))).length;
      if (others) told.push(`sets ${at.length} places, and ${others} of them ${others === 1 ? 'is' : 'are'} not among these texts`);
    }
    const same = cause.kind === 'style' ? 0 : fine.filter((t) => t.colour.join() === texts[0].t.colour.join() && texts[0].role === 'text').length;
    if (told.length && got.beyond) told.push(`comes close to your ${got.beyond}`);
    if (same && !told.length) told.push(`also sets ${same} text${same === 1 ? '' : 's'} that can be read`);
    if (one.role === 'ground') turned.push({ cause, texts: here.map(({ t }) => t) });
    if (!told.length) { edits.push(...got.edits); continue; }
    offers.push(...got.edits);
    offered.push(...here.map(({ t }) => t.text));
    mends.push(...here.map(({ t }) => placeOf(t)));
    notes.push({ name: cause.name ?? 'it', told: told.join(', and it ') });
  }
  // Which other of its colours a text gets is a matter of taste.
  if (!edits.length && !offers.length) return choice(new Set(left.map((x) => x.why)).size === 1 ? left[0].why : sayRest(left));
  return { turned, ...(edits.length ? { edits } : {}), ...(offers.length ? { offer: offers, note: [...notes.map((x) => `${notes.length > 1 ? x.name : 'it'} ${x.told}`), ...steps.map((x) => x.note)].join('; ') } : {}), ...(left.length || steps.some((x) => x.rest) ? { rest: [left.length && sayRest(left), ...steps.map((x) => x.rest)].filter(Boolean).join('; ') } : {}), stays: [...left.map((x) => x.text), ...offered], ...(offers.length && !edits.length ? { mends, leaves: without(lot.map(placeOf), mends) } : {}) };
}
