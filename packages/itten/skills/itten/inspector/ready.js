// The edits that settle a finding about a whole app, where one shared place
// settles it: in the project's own source, with a value the app has already or
// a number a rule asks for. Each maker returns { edits }, { offer, note } when
// the change would reach what was fine, or { none: why }.

import { extname } from 'node:path';
import { positionOf } from './edits.js';

const SHEET = new Set(['.css', '.scss', '.less', '.pcss', '.postcss']);
const FIELD_TAGS = ['input', 'select', 'textarea'];

const none = (why) => ({ none: why });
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

export function fieldText(code, small, size, classIn) {
  // An input that is a button would grow with the fields.
  const only = code.all.some((f) => /<input\b[^>]*\btype=["'](submit|button|reset)["']/i.test(f.text)) ? ":where(:not([type='submit'], [type='button'], [type='reset']))" : '';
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
  return { edits: [added(sheet, `/* An iPhone zooms the page in on a field whose text is under ${size} px. */\n@media (pointer: coarse) {\n  ${[...selectors].join(',\n  ')} {\n    font-size: ${size}px;\n  }\n}`)] };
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
  if (written(code, at) > 1) return none(manyTimes(written(code, at)));
  if (rest.some((r) => classIn(r.why?.selector) === token && code.classes(r.el.classes, token, r.el.page)?.spot === at.spot)) return none('the same line sets a size that is fine');
  if (family(token) === 'p') return none('the same value sets its width');
  const kin = kept.map((k) => classIn(k.why?.selector)).find((t) => t && family(t) === family(token) && !code.rule(`.${t}`, props));
  return kin ? { edit: tokenEdit(at.spot, token, kin) } : none('no other of yours has the size it needs');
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

// cases: the controls that stray, each with the height it should have.
export function heights(tools, cases, all) {
  const wrap = (el) => ({ el, why: el.why?.height });
  // The same control on another page, or alone in its row there, is the stray again and not one that is fine.
  const same = (x) => `${x.kind}|${x.classes}|${x.h}`, strays = new Set(cases.map((c) => same(c.el)));
  const rest = all.filter((x) => x.boxed && !strays.has(same(x))).map(wrap);
  return together(cases.map(({ el, to }) => {
    const why = el.why?.height, pads = why?.prop === 'padding-top';
    if (pads && !near(el.padding[0], el.padding[2])) return none('it is not the same above and below');
    const kept = rest.filter((r) => r.why?.prop === why?.prop && (pads ? near(r.el.padding[0], el.padding[0] + (to - el.h) / 2) : near(r.el.h, to)));
    return setOne(tools, { el, why, to }, kept, rest);
  }));
}

export const widths = (tools, off, kept) => together(off.map((c) => setOne(tools, { el: { classes: c.cap.classes, page: c.page }, why: c.cap.why }, kept.map((k) => ({ why: k.cap.why })), kept.map((k) => ({ el: { classes: k.cap.classes, page: k.page }, why: k.cap.why })))));

// ------------------------------------------------- a label in the others' style
const OF_TEXT = /^((text|font|tracking|leading)-.+|uppercase|lowercase|capitalize|italic)$/;
export function labels({ code, classIn }, off, kept) {
  const own = kept.find((k) => k.why?.selector && !k.why.inherited && /^\.[\w-]+$/.test(k.why.selector) && code.rule(k.why.selector, ['font-size', 'font']));
  if (!own) return none('your labels have no one style to give it');
  const style = classIn(own.why.selector);
  return together(off.map((l) => {
    const token = l.why?.selector && !l.why.inherited ? classIn(l.why.selector) : null;
    if (!token || !OF_TEXT.test(token) || code.rule(l.why.selector, ['font-size', 'font'])) return none('its style is not a class of its own');
    const at = code.classes(l.classes, token, l.page);
    if (!at) return none('where it is written was not found');
    if (written(code, at) > 1) return none(manyTimes(written(code, at)));
    const { spot } = at, said = spot.text.slice(spot.at + 1, spot.end - 1), left = spot.tokens.filter((t) => !OF_TEXT.test(t) && t !== style);
    if (said.trim().split(/\s+/).join(' ') !== spot.tokens.join(' ')) return none('its classes are put together from several');
    return { edit: replaceAt(spot, spot.at + 1, said.length, [style, ...left].join(' ')) };
  }));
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
  if (spot.tokens.some((t) => /^justify-/.test(t))) return none('the button places its words itself');
  // The component's name, to see whether a place that uses it asks for words elsewhere than the middle.
  const name = [...spot.text.slice(0, spot.at).matchAll(/\b(?:function|const|let|class)\s+([A-Z]\w*)/g)].at(-1)?.[1];
  const other = /\bjustify-(start|end|between|around|evenly)\b/;
  if (all.some((c) => other.test(c.classes) && spot.tokens.every((t) => has(c, t))) || (name && code.all.some((f) => [...f.text.matchAll(new RegExp(`<${name}\\b[^<]*`, 'g'))].some(([tag]) => other.test(tag))))) return none('some of these buttons keep their words elsewhere on purpose');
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
export function accentColour({ code }, accent, hexed) {
  if (code.all.some((f) => /\btype=["']range["']|<progress\b/.test(f.text))) return none('your sliders and progress bars would change colour with them');
  const tokens = code.roots().filter((d) => rgb(d.value)?.join() === accent.slice(0, 3).join());
  const decl = tokens.find((d) => /brand|accent|primary/.test(d.prop)) ?? tokens[0];
  if (decl) {
    const before = decl.text.slice(decl.text.lastIndexOf('\n', decl.at) + 1, decl.at), nl = decl.text.includes('\r\n') ? '\r\n' : '\n';
    const value = /^\d/.test(decl.value) ? `rgb(var(${decl.prop}))` : `var(${decl.prop})`;
    return { edits: [replaceAt(decl, decl.to, 0, `;${/^[ \t]*$/.test(before) ? nl + before : ' '}accent-color: ${value}`)] };
  }
  const sheet = code.entry();
  return sheet && takesRules(code, sheet) ? { edits: [added(sheet, `:root {\n  accent-color: ${hexed};\n}`)] } : none('the app names its colour nowhere');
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
// The colour nearest to it that has the contrast asked for on every ground it is read on.
function readable({ c, a }, texts) {
  const good = (x, alpha) => texts.every((t) => against(over(x, alpha, t.under), t.under) >= (t.large ? 3 : 4.5) + 0.04);
  if (a < 1) { for (let n = Math.round(a * 100) + 1; n <= 100; n++) if (good(c, n / 100)) return [c, n / 100]; return null; }
  const end = lum(texts[0].under) > 0.18 ? 0 : 255;
  for (let n = 1; n <= 100; n++) { const x = c.map((v) => Math.round(v + ((end - v) * n) / 100)); if (good(x, 1)) return [x, 1]; }
  return null;
}

export function colours({ code, causeOf }, faint, fine) {
  const lots = new Map();
  for (const t of faint) {
    if (!t.why) return none('no line of yours sets the colour');
    if (t.why.selector === null) return none('the colour stands in a style attribute');
    if (t.why.important) return none('the colour is forced with !important');
    const cause = causeOf(code, t.why, 'color', t.classes, t.page), decl = cause.decl;
    if (!decl || decl.prop === '@apply') return none('the colour is not set in a line of your own');
    const key = `${decl.file}:${decl.at}`;
    if (!lots.has(key)) lots.set(key, { decl, cause, texts: [] });
    lots.get(key).texts.push(t);
  }
  const edits = [], told = [];
  for (const { decl, cause, texts } of lots.values()) {
    const now = colourIn(decl.value);
    if (!now || texts.some((t) => t.colour.slice(0, 3).join() !== now.c.join() || Math.abs(t.colour[3] - now.a) > 0.011)) return none('the colour is put together from several');
    const spread = (c) => Math.max(...c) - Math.min(...c);
    if (spread(now.c) > 40 && texts.some((t) => spread(t.under) > 15 && now.c.indexOf(Math.max(...now.c)) === t.under.indexOf(Math.max(...t.under)))) return none('its ground is a tint of the same colour and would move with it');
    const to = readable(now, texts), edit = to && valueEdit(decl, now.as(...to));
    if (!edit) return none('no shade of it can be read on every ground it has');
    edits.push({ edit });
    if (cause.kind === 'token') {
      const at = code.reach(decl.prop), key = (p) => `${p.file}:${p.at}`;
      const seen = new Set(texts.map((t) => { const rule = t.why.selector && code.rule(t.why.selector, ['color'])?.decl; return rule ? key(rule) : key(code.classes(t.why.inherited ? t.why.classes : t.classes, null, t.page)?.spot ?? {}); }));
      const others = at.filter((p) => !seen.has(key(p))).length;
      if (others) told.push(`it sets ${at.length} places, and ${others} of them ${others === 1 ? 'is' : 'are'} not among these texts`);
    }
    const same = fine.filter((t) => t.colour.join() === texts[0].colour.join()).length;
    if (same && !told.length) told.push(`${same} text${same === 1 ? '' : 's'} that can be read would change with it`);
  }
  const made = together(edits);
  return made.edits && told.length ? { offer: made.edits, note: told.join('; ') } : made;
}
