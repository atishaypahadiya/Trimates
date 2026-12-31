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
