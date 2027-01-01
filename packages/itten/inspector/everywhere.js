// A mended mistake is mended in the whole app, and not only on the pages that
// were opened: the places the source shows beside them get the same edit. For
// the text of fields that is one rule wherever one holds for all, since one
// rule in one place is the standard, and single places only where it does not
// or would take something from a field that is larger on purpose. Each edit is
// tried on the source first, and read again by what holds the lock (held.js),
// so that no place is called mended that the lock would call broken.

import { offsetOf, positionOf } from './edits.js';
import { appOf, fieldFor, fieldsOf, lineIn, linked, looseIn, open, styleUnread } from './held.js';
import { attr, classesOf } from './markup.js';
import { canTakeRules, classSelector, everyField, fieldRule, fieldsUnder, joinPairs } from './ready.js';
import { reaches, NO } from './styles.js';

export const EVERYWHERE = ['field-text-phone', 'label-loose'];
const SIZE = 16;
const none = (why) => ({ none: why });

// Two rules that are added at one place are one edit.
const joined = (edits) => [...edits.reduce((m, e) => { const k = `${e.file}:${e.line}:${e.column}`, had = m.get(k); return m.set(k, had && !had.length && !e.length ? { ...had, replace: had.replace + e.replace } : e); }, new Map()).values()];

// The project as it would be with the edits in, without writing any.
function withEdits(project, edits) {
  const texts = new Map();
  const of = (f) => texts.get(f) ?? project.code.file(f).text;
  const places = edits.map((e) => ({ ...e, at: offsetOf(project.code.file(e.file).text, e.line, e.column) }));
  for (const e of places.sort((a, b) => b.at - a.at)) { const t = of(e.file); texts.set(e.file, t.slice(0, e.at) + e.replace + t.slice(e.at + e.length)); }
  const all = project.code.all.map((f) => (texts.has(f.file) ? { ...f, text: texts.get(f.file) } : f));
  return { ...project, code: { ...project.code, all, file: (n) => all.find((f) => f.file === n) ?? null }, text: (n) => texts.get(n) ?? project.text(n), apps: new Map() };
}
// forms: seen, but what stands on it can differ with how it is used, and a page shows one way.
const inForms = (t) => { const c = classesOf(t); return c.open || c.may.size > 0; };
const spot = (t, seen) => { const p = { file: t.file, line: lineIn(t) }; return seen.some((s) => s.file === p.file && s.line === p.line) ? { ...p, seen: true, ...(inForms(t) ? { forms: true } : {}) } : p; };

// ------------------------------------------------- the text of fields
// Whether a selector is about an element of this kind.
const endsOn = (selector, tag) => new RegExp(`(^|[\\s>+~])${tag}(?![\\w-])[^\\s>+~]*$`).test(selector);
// The selectors over what gives a field its small text now.
function over(f, code) {
  const out = new Set(), { t } = f;
  for (const by of f.by) {
    if (by.stream === 'style') return null;
    const on = by.decl ? by.decl.selectors.filter((s) => reaches(t, s) !== NO) : by.token ? [classSelector(by.token)] : [];
    const around = by.decl ? !on.length : by.token && by.el !== t && by.el.file === t.file && by.el.at < t.at && by.el.close > t.at;
    if (around) for (const s of by.decl ? by.decl.selectors : on) out.add(`${s} ${t.tag}`);
    else if (!by.decl && !by.token) out.add(everyField(code).find((s) => s.startsWith(t.tag)));
    else for (const s of on) { const reach = fieldsUnder(code, s); if (!reach) return null; for (const r of reach) if (endsOn(r, t.tag)) out.add(r); }
  }
  return out;
}
// The class that sets 16 px on touch beside the one that holds the field small, where that is written once.
function beside(f, wind) {
  const by = f.by.length === 1 ? f.by[0] : null, a = by?.token && by.el ? attr(by.el, 'class') : null;
  if (!a || !wind?.four || wind.prefixed) return null;
  const from = a.from ?? a.at, text = by.el.text.slice(from, a.end), at = [];
  for (let i = text.indexOf(by.token); i >= 0; i = text.indexOf(by.token, i + 1)) if (!/[^\s"'`]/.test((text[i - 1] ?? ' ') + (text[i + by.token.length] ?? ' '))) at.push(i);
  if (at.length !== 1) return null;
  const end = from + at[0] + by.token.length, before = by.el.text.slice(0, end), line = before.split('\n').length;
  return { file: by.el.file, line, column: end - before.lastIndexOf('\n') - (line === 1 && before.charCodeAt(0) === 0xFEFF ? 1 : 0), length: 0, replace: ` pointer-coarse:text-[${SIZE}px]${by.important ? '!' : ''}` };
}

// The same rule in the style block of a page that loads none of the app's sheets. A size in a style attribute gives way
// only to a forced one.
function inPage(file, left, code) {
  const { text } = code.file(file), at = text.search(/[ \t]*<\/style>\s*(?:<[^>]*>\s*)*?<\/head>/i);
  if (at < 0) return null;
  const pad = /\n([ \t]*)[^\s<][^\n]*\n[ \t]*$/.exec(text.slice(0, at))?.[1] ?? '    ', tags = [...new Set(left.map((f) => f.t.tag))];
  const names = everyField(code).filter((e) => tags.some((t) => e.startsWith(t))), forced = left.some((f) => f.by.some((b) => b.stream === 'style'));
  return { file, ...positionOf(text, at), length: 0, replace: `${pad}/* An iPhone zooms the page in on a field whose text is under ${SIZE} px. */\n${pad}@media (pointer: coarse) { ${names.join(', ')} { font-size: ${SIZE}px${forced ? ' !important' : ''}; } }\n` };
}

function fields(project, seen, rule) {
  const { code } = project;
  const first = rule?.sheet.file ?? seen[0]?.file ?? code.all.find((f) => f.style)?.file;
  if (!first || !code.file(first)) return none('the app has no style file of its own to put it in');
  const app = appOf(project, first), was = fieldsOf(app), small = was.filter((f) => f.small);
  if (styleUnread(app)) return none('a style of the app is written in a way that is not read');
  if (!small.length) return none('the source shows no field that is surely small');
  const from = small.flatMap((f) => f.by).map((b) => b.decl?.file).filter((f) => f && code.file(f)?.style);
  const sheet = rule?.sheet ?? code.entry(from) ?? code.file(from[0] ?? '');
  if (!sheet || !canTakeRules(code, sheet)) return none('the app has no style file of its own to put it in');

  const tried = (list) => {
    const edits = joined(list);
    const now = fieldsOf(appOf(withEdits(project, edits), first));
    // What may be larger has to stay so, and no other field may come out small.
    const harm = now.length !== was.length || now.some((f, i) => (f.small && !was[i].small) || [...was[i].larger].some((is) => !f.larger.has(is)));
    return { edits, harm, left: small.filter((f) => now[was.indexOf(f)]?.small) };
  };
  const strong = (list, had = []) => new Set([...had, ...list.flatMap((f) => [...(over(f, code) ?? [])])]);
  const own = tried(fieldRule(sheet, rule?.selectors ?? strong(small.slice(0, 1)), SIZE)), layer = Boolean(app.wind?.four);
  let best = own;
  const take = (next) => { if (!next.harm && next.left.length < best.left.length) best = next; };
  const forced = (tags) => fieldRule(sheet, everyField(code).filter((e) => tags.some((t) => e.startsWith(t))), SIZE, { forced: true, layer });
  if (best.left.length) take(tried(forced(['input', 'select', 'textarea'])));
  if (best.left.length) {
    // One kind of place after the other, so that the rule names none that the ones before it cover.
    let list = new Set(rule?.selectors ?? strong(small.slice(0, 1))), got = own;
    const stuck = new Set();
    for (let f = got.left[0]; f; f = got.left.find((x) => !stuck.has(x))) {
      const wider = strong([f], list), next = wider.size > list.size ? tried(fieldRule(sheet, wider, SIZE)) : got;
      if (!next.harm && next.left.length < got.left.length) [list, got] = [wider, next]; else stuck.add(f);
    }
    take(got);
    // Forced only for the kinds of field of which none may be larger, and where a class forces its size as well.
    const tags = [...new Set(got.left.map((f) => f.t.tag))].filter((t) => !was.some((f) => f.t.tag === t && f.larger.size));
    if (tags.length) {
      const others = [...list].filter((sel) => !tags.some((t) => endsOn(sel, t))), needed = small.some((f) => !tags.includes(f.t.tag));
      take(tried([...(needed && others.length ? fieldRule(sheet, others, SIZE) : []), ...forced(tags)]));
    }
    const each = new Map(best.left.flatMap((f) => { const e = beside(f, app.wind); return e ? [[`${e.file}:${e.line}:${e.column}`, e]] : []; }));
    if (each.size) take(tried([...best.edits, ...each.values()]));
  }
  const alone = [...new Set(best.left.map((f) => f.t.file))].filter((f) => !linked(f, sheet.file, app)).flatMap((f) => inPage(f, best.left.filter((x) => x.t.file === f), code) ?? []);
  if (alone.length) take(tried([...best.edits, ...alone]));
  if (best.harm) return none('a rule for it would reach fields that are larger on purpose');
  const why = (f) => (f.by.some((b) => b.stream === 'style') ? 'its size stands in a style attribute' : 'no rule in the app\'s own style file reaches it');
  return { edits: best.edits, places: small.filter((f) => !best.left.includes(f)).map((f) => spot(f.t, seen)), left: best.left.map((f) => ({ ...spot(f.t, seen), why: why(f) })) };
}

// ------------------------------------------------- labels and their fields
function labels(project, seen, { edits = [], done = [], given, ids } = {}) {
  const { code } = project, first = seen[0]?.file ?? code.all.find((f) => /<label\b/.test(f.text))?.file;
  if (!first) return none('the source shows no loose label');
  const app = appOf(project, first), all = looseIn(app), had = new Set(done.map((d) => `${d.file}:${d.line}`));
  const rest = all.filter((l) => !had.has(`${l.file}:${lineIn(l)}`)), pairs = rest.flatMap((l) => { const field = fieldFor(l, app); return field && field !== 'open' ? [{ label: l, field }] : []; });
  const more = joinPairs(code, pairs, { ids, given });
  const put = [...edits, ...more.edits];
  if (!put.length) return none('the source shows no loose label that can surely be joined');
  const now = new Set(looseIn(appOf(withEdits(project, put), first)).map((l) => `${l.file}:${lineIn(l)}`));
  if ([...done, ...more.done.map((d) => ({ file: d.l.file, line: lineIn(d.l) }))].some((d) => now.has(`${d.file}:${d.line}`))) return none('a label would still be loose with its edit in');
  return { edits: put, places: [...done.map((d) => ({ ...d, seen: true })), ...more.done.map((d) => spot(d.l, seen))], left: more.left.map((d) => ({ ...spot(d.l, seen), why: d.why })) };
}

// root, files: the project, and those of its files that may be read. seen: the places that opened pages showed. ready:
// what ready.js made for those. Returns { edits, places, left }, or { none } where the source cannot say.
export function everywhere(root, files, check, { seen = [], ready = {} } = {}) {
  const project = open(root, files), { unread, shut } = project.code;
  if (check === 'label-loose') return labels(project, seen, ready);
  // A style in a file that was not opened could mend a place, or make it larger.
  if (unread > shut.length || shut.some((f) => /\.(s?css|sass|less|pcss|postcss|styl|stylus)$/.test(f))) return none('a style file of the app was not opened');
  return fields(project, seen, ready.rule);
}
