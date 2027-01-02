// The edits of an app's findings on small planted sources (inspector/ready.js,
// inspector/markup.js): one that must come, and beside it a clean twin where
// the same edit would be wrong, so none may come. Nothing is opened: the facts
// of the pages are written here, and scripts/app-fix-test.js takes them from a
// browser.
// Usage: node scripts/ready-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge } from '../inspector/app.js';
import { openSource } from '../inspector/source.js';
import { apply } from '../inspector/edits.js';
import { readArgs } from '../inspector/usage.js';

let n = 0;
const el = (tag, classes = '', attrs = {}, up = []) => ({ tag, classes, attrs: { id: '', name: '', type: '', ...attrs }, up: up.map((u) => { const [t, ...c] = u.split(' '); return { tag: t, classes: c.join(' ') }; }) });
const control = (kind, e, o = {}) => ({ kind, type: e.attrs.type, sel: `#e${++n}`, region: 'main', listed: false, text: '', name: '', x: 0, y: 0, w: 100, h: 36, font: 16, line: 20, corner: 4, padding: [8, 8, 8, 8], border: [1, 1, 1, 1], boxed: true, fill: [255, 255, 255, 1], outline: null, fixed: {}, disabled: false, ...(kind === 'button' ? { lines: 1, card: false, icon: false, cell: false } : {}), ...e, ...o });
const page = (path, facts, width = 1280) => ({ path, width, facts: { lists: [], ids: [], controls: [], rows: [], offsets: [], labels: [], nested: [], heads: [], tables: [], texts: [], links: [], ...facts } });
const cls = (c, value, prop, e) => ({ selector: `.${c.replace(/[^\w-]/g, '\\$&')}`, value, prop, important: false, ...(e ? { el: e } : {}) });
const text = (words, colour, under, contrast, o = {}) => ({ sel: `#t${++n}`, region: 'main', widget: false, classes: '', text: words, size: 12, weight: 400, large: false, colour, under, contrast, ...o });

const roots = [];
// What the findings of these pages bring, and the files as the edits leave them.
function bring(files, pages) {
  const dir = mkdtempSync(join(tmpdir(), 'itten-ready-'));
  roots.push(dir);
  for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); }
  const { found } = judge(pages, openSource(dir));
  return (check) => {
    const f = found.find((x) => x.check === check), fix = f?.fix ?? {}, edits = [...(fix.edits ?? []), ...(fix.offer ?? [])], after = {};
    if (edits.length) { const to = `${dir}-${check}`; roots.push(to); cpSync(dir, to, { recursive: true }); apply(to, edits); for (const k of Object.keys(files)) after[k] = readFileSync(join(to, k), 'utf8'); }
    return { f, ...fix, all: edits, after };
  };
}

const CASES = {
  'faint: one colour a library writes does not hold back the others'() {
    const css = ':root {\n  --gray: #9aa3b5;\n  --good: #334155;\n}\n.soft { color: var(--gray); }\n';
    const soft = text('Changed today', [154, 163, 181, 1], [255, 255, 255], 2.53, { classes: 'soft', why: { selector: '.soft', value: 'var(--gray)', prop: 'color' } });
    const hour = text('10 am', [187, 187, 187, 1], [255, 255, 255], 1.92, { classes: 'x-hour', why: { selector: null, value: '#bbb', prop: 'color', el: el('div', 'x-time') } });
    const got = bring({ 'a.css': css, 'a.html': '<p class="soft">Changed today</p>' }, [page('/a', { texts: [hour, soft] })])('faint-text');
    return [[/--gray: #6[0-9a-f]{5};/.test(got.after['a.css']), 'the gray of the app is not edited'], [/"10 am".*library/.test(got.rest), `the hour is not named as the library's: ${got.rest}`]];
  },
  'faint: a colour in a style attribute of the source is edited there'() {
    const t = (e) => text('Paid', [187, 187, 187, 1], [255, 255, 255], 1.92, { why: { selector: null, value: '#bbb', prop: 'color', el: e } });
    const one = bring({ 'a.html': '<p class="n" style="margin: 0; color: #bbb">Paid</p>' }, [page('/a', { texts: [t(el('p', 'n'))] })])('faint-text');
    const jsx = bring({ 'A.jsx': "export const A = () => <p className=\"n\" style={{ margin: 0, color: '#bbb' }}>Paid</p>" }, [page('/a', { texts: [t(el('p', 'n'))] })])('faint-text');
    const two = bring({ 'a.html': '<p class="n" style="color: #bbb">Paid</p><p class="n" style="color: #bbb">Sent</p>' }, [page('/a', { texts: [t(el('p', 'n'))] })])('faint-text');
    const worked = bring({ 'a.ejs': '<p class="n" style="color: <%= c %>">Paid</p>' }, [page('/a', { texts: [t(el('p', 'n'))] })])('faint-text');
    return [[/style="margin: 0; color: #7[0-9a-f]{5}"/.test(one.after['a.html']), 'it is not edited'], [/color: '#7[0-9a-f]{5}'/.test(jsx.after['A.jsx']), 'it is not edited in JSX'], [!two.all.length, 'TWIN: it is edited though two elements are written so'], [!worked.all.length && /worked out/.test(worked.none), `TWIN: a colour from a template: ${worked.none}`]];
  },
  'faint: white words get a darker ground, not darker words'() {
    const css = ':root {\n  --white: #ffffff;\n  --amber: #d97706;\n}\n.w { color: var(--white); }\n.g { background-color: var(--amber); }\n';
    const t = text('Send', [255, 255, 255, 1], [217, 119, 6], 3.19, { classes: 'w g', why: { selector: '.w', value: 'var(--white)', prop: 'color' }, grounds: [{ colour: [217, 119, 6, 1], classes: 'w g', why: { selector: '.g', value: 'var(--amber)', prop: 'background-color' } }] });
    const got = bring({ 'a.css': css, 'a.html': '<b class="w g">Send</b>' }, [page('/a', { texts: [t] })])('faint-colour');
    const dark = text('Later', [30, 20, 0, 1], [217, 119, 6], 5.3, { grounds: [{ colour: [217, 119, 6, 1], classes: 'g' }] });
    const twin = bring({ 'a.css': css, 'a.html': '<b class="w g">Send</b>' }, [page('/a', { texts: [t, dark] })])('faint-colour');
    return [[/--white: #ffffff;\n {2}--amber: #b[0-9a-f]{5};/.test(got.after['a.css']), `not the amber alone: ${got.after['a.css'] ?? got.none}`], [!twin.all.length && /"Later"/.test(twin.none), `TWIN: dark words on the same amber would be hard to read: ${twin.none}`]];
  },
  'faint: a token that other pairs need as it is stays, and the pair is named'() {
    const css = ':root { --red: #e52222; }\n.r { color: var(--red); }\n.b { background: var(--red); }\n';
    const t = text('P', [229, 34, 34, 1], [13, 13, 13], 4.24, { classes: 'r', why: { selector: '.r', value: 'var(--red)', prop: 'color' }, grounds: [{ colour: [13, 13, 13, 1], classes: '' }] });
    const on = (words) => text(words, [255, 255, 255, 1], [229, 34, 34], 4.58, { grounds: [{ colour: [229, 34, 34, 1], classes: 'b' }] });
    const go = (texts) => bring({ 'a.css': css, 'a.html': '<b class="r">P</b><b class="b">Save</b>' }, [page('/a', { texts })])('faint-colour');
    const alone = go([t]), got = go([t, on('Save')]);
    return [[alone.all.length === 1, 'the red is not edited where nothing else needs it'], [!got.all.length && /"Save".*4\.\d+:1/.test(got.none), `TWIN: white on the red falls under 4.5:1: ${JSON.stringify(got.none ?? got.note)}`]];
  },
  'faint: a step of a scale does not pass the next one'() {
    const css = ':root {\n  --s-300: 203 213 225;\n  --s-400: 148 163 184;\n  --s-500: 100 116 139;\n}\n.a { color: rgb(var(--s-300)); }\n.b { color: rgb(var(--s-400)); }\n';
    const t = (c, name, rgb, r) => text(name, [...rgb, 1], [255, 255, 255], r, { classes: c, why: { selector: `.${c}`, value: `rgb(var(--s-${c === 'a' ? 3 : 4}00))`, prop: 'color' } });
    const got = bring({ 'a.css': css, 'a.html': '<i class="a">x</i><i class="b">y</i>' }, [page('/a', { texts: [t('a', 'Third', [203, 213, 225], 1.48), t('b', 'Fourth', [148, 163, 184], 2.56)] })])('faint-text');
    return [[/--s-400: 1\d\d 1\d\d 1\d\d;/.test(got.after['a.css']) && !/--s-400: 148/.test(got.after['a.css']), 'the fourth step is not edited'], [/--s-300: 203 213 225;/.test(got.after['a.css']), 'TWIN: the third step passes the fourth'],
      [/\.a \{ color: rgb\(var\(--s-500\)\); \}/.test(got.after['a.css']) && got.offer?.length === 1 && /--s-500, the next step of that scale/.test(got.note), `the third is not offered the step that can be read: ${got.note ?? got.rest}`]];
  },
  'faint: a text takes the next step of its own scale, as an offer, and the scale stays'() {
    const css = (dark) => `:root {\n  --c-slate-400: 148 163 184;\n  --c-slate-500: 100 116 139;\n  --c-slate-600: 71 85 105;\n}\n[data-mode="dark"] {\n  --c-slate-400: 148 163 184;\n  --c-slate-500: ${dark};\n}\n`;
    const conf = "module.exports = { theme: { extend: { colors: { slate: { 400: 'rgb(var(--c-slate-400) / <alpha-value>)', 500: 'rgb(var(--c-slate-500) / <alpha-value>)' } } } } };\n";
    const html = '<a class="foot text-slate-400">Home</a>\n<p class="text-slate-500">Said</p>\n';
    const t = (o = {}) => text('Home', [148, 163, 184, 1], [248, 250, 252], 2.45, { classes: 'foot text-slate-400', why: cls('text-slate-400', 'rgb(var(--c-slate-400) / 1)', 'color', el('a', 'foot text-slate-400')), ...o });
    const go = (files = {}, texts = [t()], dark = '148 163 184') => bring({ 'a.css': css(dark), 'tailwind.config.js': conf, 'a.html': html, ...files }, [page('/a', { texts })])('faint-text');
    const got = go(), twice = go({ 'b.html': '<a class="foot text-slate-400">Away</a>\n' });
    const unused = go({ 'a.html': '<a class="foot text-slate-400">Home</a>\n' }), worse = go({}, [t()], '71 85 105');
    const only = '<a class="foot text-slate-400">Home</a>\n', sheet = { 'main.css': '@tailwind utilities;\n' };
    const built = go({ ...sheet, 'a.html': `${only}<b class="bg-slate-500">Bar</b>\n` }), unknown = go({ ...sheet, 'a.html': only });
    const print = (five) => go({ 'print.css': `@media print {\n  [data-mode="dark"] {\n    --c-slate-400: 148 163 184;\n    --c-slate-500: ${five};\n  }\n}\n` }), paper = print('100 116 139'), pale = print('203 213 225');
    const unlike = go({ 'a.html': `${html}<b class="bar text-slate-400">Bar</b>\n` }, [t({ classes: 'text-slate-400', why: cls('text-slate-400', 'rgb(var(--c-slate-400) / 1)', 'color', el('i', 'text-slate-400')) })]);
    return [
      [!got.edits && /class="foot text-slate-500">Home/.test(got.after['a.html']) && !got.after['a.css'].includes('400: 100'), `the text does not get the next step: ${got.none}`],
      [/--c-slate-500.*#64748b.*4\.\d+:1/i.test(got.note ?? ''), `the colour is not named: ${got.note}`],
      [/text-slate-500">Away/.test(twice.after['b.html'] ?? '') && /2 places/.test(twice.note), `the same text on another page is left out: ${twice.note ?? twice.none}`],
      [!unused.all.length, 'TWIN: a class is written that the app uses nowhere, so it may not exist'],
      [/class="foot text-slate-500">Home/.test(built.after['a.html'] ?? ''), `Tailwind makes the class from the code, and it is not offered: ${built.none}`],
      [!unknown.all.length, 'TWIN: no class shows that the scale Tailwind knows has that step, and it is offered'],
      [!worse.all.length && /dark|theme/.test(worse.none), `TWIN: the next step is fainter in the dark theme: ${worse.none}`],
      [/class="foot text-slate-500">Home/.test(paper.after['a.html'] ?? ''), `a dark theme that is light again on paper refuses the step: ${paper.none}`],
      [!pale.all.length && /theme/.test(pale.none), `TWIN: the next step is fainter on paper: ${pale.none}`],
      [!unlike.all.length, `TWIN: a text is edited though its place is not sure: ${JSON.stringify(unlike.all)}`],
    ];
  },
  'faint: an offer names each measured place it mends and each it leaves'() {
    const css = ':root {\n  --c-slate-400: 148 163 184;\n  --c-slate-500: 100 116 139;\n}\n.soft { color: rgb(var(--c-slate-400)); opacity: 1; }\n';
    const t = (words, classes, why, o = {}) => text(words, [148, 163, 184, 1], [248, 250, 252], 2.45, { classes, why, ...o });
    const cl = (words, classes) => t(words, classes, cls('text-slate-400', 'rgb(var(--c-slate-400) / 1)', 'color', el('p', classes)));
    const go = (extra) => bring({ 'a.css': css, 'a.html': '<a class="foot text-slate-400">Home</a>\n<p class="text-slate-500">Said</p>\n' }, [page('/a', { texts: [cl('Home', 'foot text-slate-400')] }), page('/b', { texts: extra })])('faint-text');
    const part = go([cl('Note', 'from-a-library text-slate-400 wide')]), whole = go([]);
    return [
      [JSON.stringify([part.mends, part.leaves]) === JSON.stringify([[{ page: '/a', words: 'Home' }], [{ page: '/b', words: 'Note' }]]), `not each by page and words: ${JSON.stringify([part.mends, part.leaves, part.rest, part.none])}`],
      [JSON.stringify([whole.mends, whole.leaves]) === JSON.stringify([[{ page: '/a', words: 'Home' }], []]), `TWIN: one that leaves nothing says so: ${JSON.stringify([whole.mends, whole.leaves])}`],
    ];
  },
  'field edges: an offer names the fields whose edge has another colour'() {
    const css = ':root {\n  --s-300: 203 213 225;\n  --s-500: 100 116 139;\n}\n.in { border: 1px solid rgb(var(--s-300)); }\n.two { border: 1px solid #ddd; }\n';
    const f = (name, c, value) => control('field', el('input', c), { name, outline: [203, 213, 225, 1], edge: 1.48, out: [255, 255, 255], why: { outline: { selector: `.${c}`, value, prop: 'border-top-color', important: false } } });
    const got = bring({ 'a.css': css, 'a.html': '<input class="in"><input class="two">' }, [page('/a', { controls: [f('Name', 'in', 'rgb(var(--s-300))')] }), page('/b', { controls: [f('Code', 'two', '#ddd')] })])('field-outline');
    return [[JSON.stringify([got.mends, got.leaves]) === JSON.stringify([[{ page: '/a', words: 'Name' }], [{ page: '/b', words: 'Code' }]]), `not by page and name: ${JSON.stringify([got.mends, got.leaves, got.rest, got.none])}`]];
  },
  'field edges: the next step of the same scale that reaches 3:1 is on offer, and named'() {
    const scale = ':root {\n  --s-200: 226 232 240;\n  --s-300: 203 213 225;\n  --s-400: 148 163 184;\n  --s-500: 100 116 139;\n}\n';
    const field = (e, value, o = {}) => control('field', e, { name: 'Name', outline: [203, 213, 225, 1], edge: 1.48, out: [255, 255, 255], why: { outline: { selector: '.in', value, prop: 'border-top-color', important: false } }, ...o });
    const go = (css, value, o) => bring({ 'a.css': css, 'a.html': '<input class="in">' }, [page('/a', { controls: [field(el('input', 'in'), value, o)] })])('field-outline');
    const got = go(`${scale}.in { border: 1px solid rgb(var(--s-300)); }\n`, 'rgb(var(--s-300))');
    const plain = go('.in { border: 1px solid #cbd5e1; }\n', '#cbd5e1');
    const end = go(':root { --s-200: 226 232 240; --s-300: 203 213 225; --s-400: 148 163 184; }\n.in { border: 1px solid rgb(var(--s-300)); }\n', 'rgb(var(--s-300))');
    const dark = go(`${scale}.in { border: 1px solid rgb(var(--s-300)); }\n`, 'rgb(var(--s-300))', { out: [100, 110, 130], edge: 1.2 });
    return [
      [!got.edits && /\.in \{ border: 1px solid rgb\(var\(--s-500\)\); \}/.test(got.after['a.css']), `the edge does not get the fifth step: ${got.none}`],
      [/--s-500.*#64748b.*4\.\d+:1/i.test(got.note ?? ''), `the colour is not named: ${got.note}`],
      [!plain.all.length && /scale/.test(plain.none), `TWIN: a colour of no scale gets one: ${plain.none}`],
      [!end.all.length && /no step/.test(end.none), `TWIN: no step reaches 3:1, and one is offered: ${end.none}`],
      [!dark.all.length || !/--s-500/.test(dark.note), 'TWIN: a step is offered that does not stand out from that ground'],
    ];
  },
  'faint: a ground that is a tint of the same colour moves with it'() {
    const css = ':root {\n  --bad: 238 108 99; /* #ee6c63 */\n}\n';
    const on = (o = {}) => [{ colour: [238, 108, 99, 0.15], classes: 'bg-bad/15 text-bad', why: cls('bg-bad/15', 'rgb(var(--bad) / 0.15)', 'background-color'), ...o }, { colour: [45, 45, 40, 1], classes: 'bar' }];
    const t = (o) => text('6', [238, 108, 99, 1], [73, 54, 49], 3.75, { classes: 'bg-bad/15 text-bad', why: cls('text-bad', 'rgb(var(--bad) / 1)', 'color'), grounds: on(), ...o });
    const go = (o) => bring({ 'a.css': css, 'a.vue': '<template><b class="bg-bad/15 text-bad">6</b></template>' }, [page('/a', { texts: [t(o)] })])('faint-colour');
    const got = go(), m = /--bad: (\d+) (\d+) (\d+); \/\* (#\w+) \*\//.exec(got.after['a.css'] ?? '');
    const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const c = m?.slice(1, 4).map(Number), g = c?.map((v, i) => v * 0.15 + [45, 45, 40][i] * 0.85), r = c ? (lum(c) + 0.05) / (lum(g) + 0.05) : 0;
    return [[r >= 4.5 && r < 4.7, `on its own moved ground it has ${r.toFixed(2)}:1`], [!!m && m[4] === `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`, 'the number in the comment beside it is the old one'],
      [!go({ grounds: on({ why: null }) }).all.length, 'TWIN: nothing says how the tint is made'], [!go({ under: [120, 60, 50] }).all.length, 'TWIN: something else lies on the ground too']];
  },
  'labels: a label gets the field that follows it'() {
    const words = (e, t, o) => ({ sel: `#l${++n}`, region: 'main', words: '#w', text: t, classes: e.classes, points: null, joined: false, field: 0, kind: 'field', size: 14, family: 'Arial', weight: '400', caps: false, colour: '', label: { ...e, text: t }, worded: e, ...o });
    const go = (files, label, field, o = {}) => bring(files, [page(o.path ?? '/join', { controls: [control('field', field), ...(o.more ?? [])], labels: [words(label, o.text ?? 'Email')], ids: field.attrs.id ? [field.attrs.id] : [] })])('label-loose');
    const L = el('label', 'l'), F = (o) => el('input', 'f', { name: 'email', type: 'email', ...o });
    const fresh = go({ 'join.ejs': '<label class="l"><%= t("mail") %></label>\n<input type="email" name="email" class="f" value="<%= v %>">\n<label class="l"><%= t("pass") %></label>\n<input type="password" name="pass" class="f">' }, L, F());
    const has = go({ 'join.html': '<label class="l">Email</label><input type="email" name="email" id="mail" class="f">' }, L, F({ id: 'mail' }));
    const taken = go({ 'join.html': '<label class="l">Email</label><input type="email" name="email" class="f">', 'foot.html': '<input id="email">' }, L, F());
    const jsx = go({ 'Join.jsx': 'export function Join() { return <div><label className="l">Email</label><input type="email" name="email" className="f" /></div> }' }, L, F());
    const prop = go({ 'F.vue': '<template><div><label class="l">{{ t }}</label><input :id="id" type="email" name="email" class="f"></div></template>', 'a.vue': '<template><F id="a"/><F id="b"/></template>' }, L, F({ id: 'a' }));
    const loop = go({ 'join.ejs': '<% rows.forEach(function (r) { %><label class="l">Email</label><input type="email" name="email" class="f"><% }) %>' }, L, F());
    const each = go({ 'join.vue': '<template><div v-for="r in rows"><label class="l">Email</label><input type="email" name="email" class="f"></div></template>' }, L, F());
    const map = go({ 'Join.tsx': 'export const Join = () => <>{rows.map((r) => (<div><label className="l">Email</label><input type="email" name="email" className="f" /></div>))}</>' }, L, F());
    const twice = go({ 'F.vue': '<template><div><label class="l">Email</label><input type="email" name="email" class="f"></div></template>', 'join.vue': '<template><F/><F/></template>' }, L, F());
    const part = go({ '_f.ejs': '<label class="l">Email</label><input type="email" name="email" class="f">', 'join.ejs': "<%- include('_f') %><%- include('./_f') %>" }, L, F());
    const other = go({ 'join.html': '<label class="l">Email</label><input type="text" name="email" class="f">' }, L, F());
    const two = go({ 'a.html': '<label class="l">Email</label><input type="email" name="email" class="f">', 'b.html': '<label class="l">Email</label><input type="email" name="email" class="f">' }, L, F());
    return [[/^<label for="email" class="l">.*\n<input type="email" name="email" id="email" class="f"/.test(fresh.after['join.ejs']) && !/id="pass"/.test(fresh.after['join.ejs']), `a new id from the name: ${fresh.after['join.ejs'] ?? fresh.none}`],
      [/<label for="mail" class="l">.*<input type="email" name="email" id="mail" class="f">/.test(has.after['join.html']), `the field's own id: ${has.after['join.html'] ?? has.none}`],
      [/for="join-email".*id="join-email"/.test(taken.after['join.html']), `an id that is taken: ${taken.after['join.html'] ?? taken.none}`],
      [/<label htmlFor="email" className="l">.*name="email" id="email"/.test(jsx.after['Join.jsx']), `JSX: ${jsx.after['Join.jsx'] ?? jsx.none}`],
      [/<label :for="id" class="l">/.test(prop.after['F.vue']), `an id from a prop: ${prop.after['F.vue'] ?? prop.none}`],
      ...[[loop, 'an EJS loop'], [each, 'v-for'], [map, 'map()'], [twice, 'a component used twice'], [part, 'a part put in twice'], [other, 'another field than the page has'], [two, 'two files that could be the page']].map(([r, what]) => [r.f && !r.all.length, `TWIN: ${what} gets an id: ${JSON.stringify(r.after)}`])];
  },
  'neighbours: only the one that misses changes'() {
    const pads = (t, v) => cls(t, v, 'padding-top');
    const S = el('select', 'rounded px-2 py-1.5', { name: 'lang' }), B = el('button', 'rounded px-2 py-2');
    const lang = (o = {}) => control('select', { ...S, ...o }, { h: 32, padding: [6, 8, 6, 8], name: 'Language', why: { height: pads('py-1.5', '0.375rem') } });
    const bell = (o) => control('button', B, { h: 36, text: 'Alerts', x: 108, why: { height: pads('py-2', '0.5rem') }, ...o });
    const src = '<select name="lang" class="rounded px-2 py-1.5"></select><button class="rounded px-2 py-2">Alerts</button>', far = '<b class="rounded px-2 py-1.5"></b>'.repeat(5);
    const row = { a: 0, b: 1, sel: 'x', classes: '' }, more = ['Save', 'Undo'].map((t) => bell({ text: t, x: 400 }));
    const go = (files, pages) => bring(files, pages)('row-height');
    const got = go({ 'bar.html': src, 'far.html': far }, [page('/bar', { controls: [lang(), bell(), ...more], rows: [row] })]);
    const two = go({ 'bar.html': `${src}<select name="lang" class="rounded px-2 py-1.5"></select>`, 'far.html': far }, [page('/bar', { controls: [lang(), bell(), ...more], rows: [row] })]);
    const level = go({ 'bar.html': src, 'far.html': far }, [page('/bar', { controls: [lang(), bell(), ...more], rows: [row] }), page('/off', { controls: [lang(), control('button', el('button', 'low'), { h: 32, text: 'Sign in' })], rows: [row] })]);
    return [[/<select name="lang" class="rounded px-2 py-2">/.test(got.after['bar.html']) && got.after['far.html'] === far, `the select: ${got.after['bar.html'] ?? got.none ?? got.rest}`],
      [!two.all.length, 'TWIN: two selects in the file could be it'], [!level.all.length, `TWIN: on another page it stands level with its neighbour: ${level.none ?? level.rest}`]];
  },
  'checkboxes: where sliders would change too, checkboxes and radios alone'() {
    const css = ':root,\n[data-theme="a"] { --brand-600: 79 70 229; }\n[data-theme="b"] { --brand-600: 5 150 105; }\n@tailwind base;\n@tailwind utilities;\n';
    const box = (o) => control('checkbox', el('input', '', { type: 'checkbox' }), { boxed: false, own: false, accent: null, held: false, ...o });
    const go = (files, ...boxes) => bring(files, [page('/a', { controls: [...boxes, control('button', el('button', 'm'), { text: 'Save', fill: [5, 150, 105, 1] })].map((c) => (c.kind === 'button' ? { ...c, fill: [79, 70, 229, 1] } : c)) })])('checkbox-blue');
    const got = go({ 'a.css': css, 'a.html': '<progress></progress>' }, box()), plain = go({ 'a.css': css, 'a.html': '<i></i>' }, box());
    const held = go({ 'a.css': css, 'a.html': '<progress></progress>' }, box(), box({ accent: [200, 0, 0, 1], held: true }));
    const rule = (s) => s?.slice(css.length) ?? '';
    return [[/:where\(input\[type=['"]checkbox['"]\], input\[type=['"]radio['"]\]\) \{\n\s*accent-color: rgb\(var\(--brand-600\)\);/.test(rule(got.after['a.css'])) && !/progress|range|:root/.test(rule(got.after['a.css'])), `the rule: ${rule(got.after['a.css']) || got.none}`],
      [/accent-color: rgb\(var\(--brand-600\)\)/.test(rule(plain.after['a.css'])) && !/#4f46e5/i.test(plain.after['a.css']), `the number and not the token: ${rule(plain.after['a.css'])}`],
      [!held.all.length, 'TWIN: a checkbox that takes the colour of what is round it would lose it']];
  },
  'labels: a stray takes the text classes of the others, and nothing else'() {
    const lab = (size, l, w, t, o = {}) => ({ sel: `#l${++n}`, region: 'main', words: '#w', text: t, classes: w.classes, points: null, joined: true, field: 0, kind: 'field', size, family: 'Arial', weight: '500', caps: false, colour: '', label: { ...l, text: t }, worded: w, sole: true, why: cls(size === 14 ? 'text-sm' : 'text-xs', '1rem', 'font-size', l), ...o });
    const kept = ['A', 'B', 'C', 'D'].map((t) => lab(14, el('label', 'text-sm'), el('span', 'block font-medium text-slate-700'), t));
    const far = ['A', 'B', 'C', 'D'].map((t) => `<label class="text-sm"><span class="block font-medium text-slate-700">${t}</span></label><i class="text-xs"></i>`).join('');
    const src = '<form class="grid"><label class="text-xs wide"><span class="block font-medium text-slate-600 mb-1">Unit</span><input></label></form>';
    const stray = (o) => lab(12, el('label', 'text-xs wide', {}, ['form grid']), el('span', 'block font-medium text-slate-600 mb-1'), 'Unit', o);
    const go = (files, s, k = kept) => bring(files, [page('/far', { labels: k, controls: [control('field', el('input', ''))] }), page('/list', { labels: [s], controls: [control('field', el('input', ''))] })])('label-style');
    const got = go({ 'list.html': src, 'far.html': far }, stray());
    const hint = go({ 'list.html': src.replace('<input>', '<input> 0 to 9'), 'far.html': far }, stray({ sole: false }));
    const mixed = go({ 'list.html': src, 'far.html': far }, stray(), [...kept.slice(1), lab(14, el('label', 'text-sm'), el('span', 'block text-slate-500'), 'E')]);
    const named = (f) => src.replace('<input>', `<input name="${f}">`), by = bring({ 'list.html': named('amount') + named('unit'), 'far.html': far }, [page('/far', { labels: kept, controls: [control('field', el('input', ''))] }), page('/list', { labels: [stray()], controls: [control('field', el('input', '', { name: 'unit' }))] })])('label-style');
    const two = go({ 'list.html': src + src, 'far.html': far }, stray());
    return [[by.after['list.html'] === named('amount') + named('unit').replace('text-xs', 'text-sm').replace('600', '700'), `told apart by its field: ${by.after['list.html'] ?? by.none}`], [got.after['list.html'] === src.replace('text-xs', 'text-sm').replace('600', '700'), `the stray: ${got.after['list.html'] ?? got.none ?? got.rest}`], [!hint.all.length, 'TWIN: other words in the label would grow too'], [!mixed.all.length, 'TWIN: the others are not written alike'], [!two.all.length, 'TWIN: two labels in the file could be it']];
  },
  'a search field of another width, on its own page alone'() {
    const cap = (w, t) => ({ sel: '#c', w, ...el('div', `rel ${t} flex-1`), why: cls(t, '1rem', 'max-width') });
    const find = (w, t) => control('field', el('input', 'f'), { cap: cap(w, t) });
    const on = (path, w, t) => page(path, { controls: [find(w, t)] });
    const pages = [on('/a', 384, 'max-w-sm'), on('/b', 384, 'max-w-sm'), on('/audit', 448, 'max-w-md')];
    const div = (t) => `<template><div class="rel ${t} flex-1"><AppInput/></div></template>`;
    const files = { 'pages/a/index.vue': div('max-w-sm'), 'pages/b/index.vue': div('max-w-sm'), 'pages/audit/index.vue': div('max-w-md'), 'pages/events/index.vue': div('max-w-md') };
    const got = bring(files, pages)('filter-width'), two = bring({ ...files, 'pages/audit/index.vue': div('max-w-md').replace('</template>', '') + div('max-w-md') }, pages)('filter-width');
    const unsure = bring({ ...files, 'pages/audit/index.vue': '<template><p/></template>', 'pages/x.vue': div('max-w-md') }, pages)('filter-width');
    return [[/max-w-sm/.test(got.after['pages/audit/index.vue']) && /max-w-md/.test(got.after['pages/events/index.vue']), `the page: ${got.none ?? JSON.stringify(got.after)}`], [!two.all.length, 'TWIN: two in the file of the page'], [!unsure.all.length && !unsure.f.cause.file, `TWIN: the file of the page holds none: ${JSON.stringify(unsure.f.cause)}`]];
  },
  'button heights: an edit leaves a pair level, and each has its height as it is'() {
    const btn = (t, c, h, b, o) => control('button', el('button', c), { text: t, h, border: [b, b, b, b], padding: [c.includes('py-2') ? 8 : 6, 8, 8, 8].map((v, i, a) => (i % 2 ? 8 : a[0])), why: { height: cls(c.includes('py-2') ? 'py-2' : 'py-1.5', '1rem', 'padding-top') }, ...o });
    const main = ['A', 'B', 'C', 'D', 'E'].map((t) => btn(t, 'm py-2', 32, 0)), lines = ['F', 'G', 'H'].map((t) => btn(t, 'm l py-2', 34, 1));
    const src = { 'a.html': '<button class="s py-1.5">Send</button><button class="s l py-1.5">Later</button><button class="m py-2"></button>' };
    const go = (rows, later = 1) => bring(src, [page('/a', { controls: [...main, ...lines, btn('Send', 's py-1.5', 28, 0), ...(later ? [btn('Later', 's l py-1.5', 30, 1)] : [])], rows })])('button-height');
    const pair = go([{ a: 8, b: 9, sel: 'x', classes: '' }]), alone = go([], 0);
    return [[alone.all.length === 1, `alone it is edited: ${alone.none}`], [!pair.all.length, `TWIN: the two stay uneven: ${JSON.stringify(pair.all)}`], [/28 "Send" and 30 "Later"/.test(pair.f.message), `their heights: ${pair.f.message}`]];
  },
  'a button as high as the rows of its own side bar is no stray'() {
    const btn = (t, h, o) => control('button', el('button', `b${h}`), { text: t, h, why: { height: cls(`h-${h}`, '1rem', 'height') }, ...o });
    const go = (o) => bring({ 'a.html': '<button class="b44 h-44">Search</button>' }, [page('/a', { controls: [...['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((t) => btn(t, 48)), btn('Search', 44, o)] })])('button-height').f;
    const two = (...groups) => bring({ 'a.html': '<button class="b44 h-44">Search</button>' }, groups.map((group, i) => page(`/${i}`, { controls: [...['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((t) => btn(t, 48)), btn('Search', 44, { group })] })))('button-height').f;
    return [[!two({ same: 7, of: 11 }, { same: 7, of: 20 }), 'on a page where its bar shows more rows, it is told'], [!!two({ same: 1, of: 8 }, { same: 2, of: 20 }), 'TWIN: one at home on no page is not told'], [!go({ group: { same: 6, of: 8 } }), 'it is told all the same'], [!!go({ group: { same: 1, of: 8 } }), 'TWIN: one that misses the others of its bar is not told']];
  },
  'a place is named only when it is the page\'s own for certain'() {
    const pages = (e) => [page('/list', { controls: [] , texts: [], labels: ['A', 'B', 'C', 'D'].map((t) => ({ size: 14, t })).concat({ size: 12, t: 'Unit' }).map(({ size, t }) => ({ sel: `#l${++n}`, region: 'main', words: '#w', text: t, classes: 'block', joined: true, field: 0, kind: 'field', size, family: 'Arial', weight: '400', caps: false, label: { ...e, text: t }, worded: el('span', 'block'), why: size === 12 ? { ...cls('text-xs', '1rem', 'font-size', e), inherited: true, classes: e.classes } : null })) })];
    const cause = (files, e) => bring(files, pages(e))('label-style').f.cause;
    const sure = cause({ 'list.html': '<label class="text-xs u"><span class="block">Unit</span></label>', 'admin.html': '<label class="text-xs"></label>' }, el('label', 'text-xs u'));
    const not = cause({ 'x.html': '<label class="text-xs"></label>', 'admin.html': '<label class="text-xs"></label>' }, el('label', 'text-xs'));
    return [[sure.file === 'list.html', `the sure one: ${JSON.stringify(sure)}`], [!not.file, `TWIN: one of two is named: ${JSON.stringify(not)}`]];
  },
};

// An edit for outlined buttons goes to those without an outline, so each of those has to be named.
CASES['the spots of outlined buttons'] = () => {
  const btn = (text, classes, line) => control('button', el('button', classes), { text, h: line ? 42 : 40, border: [line, line, line, line], padding: [10, 8, 10, 8], why: { height: cls('py', '10px', 'padding-top') } });
  const files = { 'home.html': '<button class="py start">Start</button>\n<button class="py line">Sign in</button>\n<button class="py end">Join</button>\n', 'login.html': '<button class="py send">Send</button>\n<button class="py key">Key</button>\n' };
  const { f } = bring(files, [page('/', { controls: [btn('Start', 'py start', 0), btn('Sign in', 'py line', 1), btn('Join', 'py end', 0)] }), page('/login', { controls: [btn('Send', 'py send', 0), btn('Key', 'py key', 1)] })])('button-border');
  const named = (f?.spots ?? []).map((s) => `${s.words} ${s.h} ${s.file}:${s.line}`);
  return ['Start 40 home.html:1', 'Join 40 home.html:3', 'Send 40 login.html:1', 'Sign in 42 home.html:2', 'Key 42 login.html:2'].map((w, i) => [named[i] === w, `${w} is not number ${i + 1}: ${named.join(', ')}`]);
};

export async function run() {
  const fails = [];
  try {
    for (const [name, go] of Object.entries(CASES)) {
      try { for (const [ok, why] of go()) if (!ok) fails.push(`${name}: ${why}`); } catch (e) { fails.push(`${name}: ${e.stack.split('\n').slice(0, 3).join(' ')}`); }
    }
  } finally { for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true }); }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'ready-test.js', usage: 'node scripts/ready-test.js' });
  const fails = await run();
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'The edits on planted sources: passes.');
  process.exit(fails.length ? 1 : 0);
}
