// An edit that mends the whole app and not only the opened pages
// (inspector/everywhere.js), from planted sources: one rule where one holds
// for all, single places where it does not, and a name for what is left.
// No browser.
// Usage: node scripts/everywhere-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOST_EDITS, written } from '../inspector/app.js';
import { apply } from '../inspector/edits.js';
import { everywhere } from '../inspector/everywhere.js';
import { held } from '../inspector/held.js';
import { readArgs } from '../inspector/usage.js';
import { validate } from './lib/schema.js';

const roots = [];
function planted(files) {
  const dir = mkdtempSync(join(tmpdir(), 'itten-everywhere-'));
  roots.push(dir);
  for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); }
  return dir;
}
const at = (list) => list.map((p) => `${p.file}:${p.line}`).join(' ');
function mended(check, files, seen = []) {
  const dir = planted(files), names = Object.keys(files), got = everywhere(dir, names, check, { seen });
  if (got.none) return { none: got.none };
  apply(dir, got.edits);
  const text = (f) => readFileSync(join(dir, f), 'utf8');
  return { ...got, text, lock: (file) => { const l = held(dir, [{ check, file }], names).itten.held[0]; return `${l.state}${l.why ? ` ${l.why}` : ''}${l.places ? ` at ${at(l.places)}` : ''}`; } };
}

const SIZE = 'field-text-phone', LABEL = 'label-loose';
const link = (body) => `<html><head><link rel="stylesheet" href="/site.css"></head><body>${body}</body></html>\n`;
const wind = (css, page, more = {}) => ({ 'src/app.css': css, 'src/main.tsx': "import './app.css';", 'src/Form.tsx': page, ...more });
const THREE = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n', FOUR = '@import "tailwindcss";\n';
const tsx = (name, ...fields) => `export const ${name} = () => <form>\n${fields.join('\n')}\n</form>;\n`;

const CASES = [
  ['one rule for all, stronger than two classes together', () => {
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n.mono.tiny { font-size: 12px; }\n', 'a.html': link('<input class="field" name="q">\n<input class="field mono tiny" name="k">') });
    const css = r.text('site.css');
    return [r.edits.length === 1, r.places.length === 2, r.left.length === 0, /input.*,\n\s+select,\n\s+textarea \{\n\s+font-size: 16px !important;/.test(css), r.lock('site.css') === 'holds'];
  }],
  ['a larger field keeps its size, and the rest is mended by its own classes', () => {
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n.mono.tiny { font-size: 12px; }\n.title { font-size: 24px; }\n', 'a.html': link('<input class="field" name="q">\n<input class="field mono tiny" name="k">\n<input class="title" name="t">') });
    const css = r.text('site.css').split('@media')[1];
    return [r.edits.length === 1, r.places.length === 2, r.left.length === 0, !css.includes('!important'), css.includes('input.mono.tiny'), !css.includes('title'), r.lock('site.css') === 'holds'];
  }],
  ['a field whose size is not known is left as it is', () => {
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n', 'a.html': link('<input class="field" name="q">'), 'b.ejs': '<input class="<%= big %>" name="b">\n' });
    return [!r.text('site.css').includes('!important'), r.places.length === 1];
  }],
  ['Tailwind 3: sizes written out, one inherited from a label', () => {
    const r = mended(SIZE, wind(THREE, tsx('A', '<input className="text-sm" />', '<input className="text-[13px]" />', '<label className="text-xs">Kind <select className="h-9" /></label>')));
    return [r.edits.length === 1, r.places.length === 3, r.left.length === 0, r.lock('src/app.css') === 'holds'];
  }],
  ['Tailwind 4: a class that forces its size', () => {
    const r = mended(SIZE, wind(FOUR, tsx('A', '<input className="text-sm" />', '<input className="text-[13px]!" />')));
    return [r.edits.length === 1, r.places.length === 2, r.left.length === 0, /@layer base/.test(r.text('src/app.css')), r.lock('src/app.css') === 'holds'];
  }],
  ['Tailwind 4: the same beside a larger field gets its class at the place', () => {
    const r = mended(SIZE, wind(FOUR, tsx('A', '<input className="text-sm" />', '<input className="text-[13px]! h-8" />', '<input className="text-xl" />')));
    return [r.places.length === 2, r.left.length === 0, /text-\[13px\]! pointer-coarse:text-\[16px\]! h-8/.test(r.text('src/Form.tsx')), !r.text('src/app.css').includes('!important'), r.lock('src/app.css') === 'holds'];
  }],
  ['Tailwind 4: one of a kind that has no larger field is forced for that kind alone', () => {
    const r = mended(SIZE, wind(FOUR, tsx('A', '<input className="text-sm" />', '<input className="text-[13px]!" />', '<select className="text-xs" />', '<select className="text-xl" />')));
    const css = r.text('src/app.css');
    return [r.places.length === 3, r.left.length === 0, /input \{\n\s+font-size: 16px !important/.test(css), /select\.text-xs \{\n\s+font-size: 16px;/.test(css), r.lock('src/app.css') === 'holds'];
  }],
  ['a page that loads none of the sheets gets the rule in its own style block', () => {
    const own = '<html><head>\n  <link rel="stylesheet" href="/lib/cal.min.css">\n  <style>\n    body { margin: 0; }\n  </style>\n</head><body>\n<select style="font-size:12px" name="z"></select></body></html>\n';
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n', 'a.html': link('<input class="field" name="q">'), 'embed.html': own });
    return [r.places.length === 2, r.left.length === 0, /\n    @media \(pointer: coarse\) \{ select \{ font-size: 16px !important; \} \}\n  <\/style>/.test(r.text('embed.html')), r.lock('site.css') === 'holds'];
  }],
  ['a page that loads no sheet and has no style block is named and not told as mended', () => {
    const own = '<html><head><link rel="stylesheet" href="/lib/cal.min.css"></head><body>\n<input style="font-size:12px" name="z"></body></html>\n';
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n', 'a.html': link('<input class="field" name="q">'), 'embed.html': own });
    return [r.places.length === 1, at(r.left) === 'embed.html:2', r.text('embed.html') === own];
  }],
  ['the place on an opened page counts as seen', () => {
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n', 'a.html': link('<input class="field" name="q">\n<input class="field" name="k">') }, [{ file: 'a.html', line: 1 }]);
    return [r.places.length === 2, at(r.places.filter((p) => p.seen)) === 'a.html:1'];
  }],
  ['a part that looks otherwise where it is asked to counts as seen in one of its forms', () => {
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n', 'In.vue': `<template><input :class="['field', mono ? 'tiny' : '']"></template>`, 'main.js': "import './site.css';" }, [{ file: 'In.vue', line: 1 }]);
    return [r.places.length === 1, r.places[0].seen === true, r.places[0].forms === true];
  }],
  ['labels: the same join in files no page showed', () => {
    const r = mended(LABEL, { 'in.ejs': '<div><label>Mail</label>\n<input name="mail"></div>\n', 'up.ejs': '<div><label>Mail</label>\n<input name="mail"></div>\n<div><label>Code</label><input id="code" name="code"></div>\n' });
    return [r.places.length === 3, r.left.length === 0, r.text('up.ejs').includes('<label for="code">'), r.lock('in.ejs') === 'holds', r.lock('up.ejs') === 'holds', /for="mail"/.test(r.text('in.ejs')), !/for="mail"/.test(r.text('up.ejs'))];
  }],
  ['labels: one in a loop is named and not touched', () => {
    const page = '<% rows.forEach((r) => { %>\n<div><label>Name</label><input name="name"></div>\n<% }) %>\n';
    const r = mended(LABEL, { 'in.ejs': '<div><label>Mail</label><input name="mail"></div>\n', 'rows.ejs': page });
    return [r.places.length === 1, at(r.left) === 'rows.ejs:2', r.text('rows.ejs') === page];
  }],
  ['labels: one that may belong to either of two is not touched', () => {
    const page = '<div><label>Name</label><p></p><input name="a"><input name="b"></div>\n';
    const r = mended(LABEL, { 'in.ejs': '<div><label>Mail</label><input name="mail"></div>\n', 'two.ejs': page });
    return [r.places.length === 1, r.text('two.ejs') === page];
  }],
  ['what is written of it keeps the schema, at the most edits one fix may have', () => {
    const r = mended(SIZE, { 'site.css': '.field { font-size: 14px; }\n', 'a.html': link('<input class="field" name="q"><input style="font-size:13px" name="r">') });
    const fix = { edits: Array.from({ length: MOST_EDITS }, () => r.edits[0]), places: r.places, left: [{ ...r.places[0], why: 'its size is worked out as the app runs' }], rest: 'one more' };
    const { itten } = written({ check: SIZE, severity: 'warning', head: 'h', message: 'm', count: 2, pages: ['/'], elements: [], change: 'c', fix }, 0);
    return [itten.everywhere?.places === r.places.length, ...validate(JSON.parse(readFileSync(new URL('../schema/finding-itten.schema.json', import.meta.url), 'utf8')), itten)];
  }],
  ['nothing to mend', () => [Boolean(mended(SIZE, { 'site.css': '.field { font-size: 16px; }\n', 'a.html': link('<input class="field" name="q">') }).none)]],
];

export function run() {
  const failures = [];
  for (const [name, one] of CASES) {
    let got;
    try { got = one(); } catch (e) { got = [e.stack.split('\n').slice(0, 3).join(' ')]; }
    const wrong = got.flatMap((ok, i) => (ok === true ? [] : [ok === false ? i + 1 : ok]));
    if (wrong.length) failures.push(`${name}: ${wrong.join(', ')}`);
  }
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
  return failures;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'everywhere-test.js', usage: 'node scripts/everywhere-test.js', positional: [0, 0], flags: {} });
  const failures = run();
  for (const f of failures) console.error(`FAIL ${f}`);
  console.log(failures.length ? `${failures.length} of ${CASES.length} failed` : `everywhere: all ${CASES.length} cases pass`);
  process.exit(failures.length ? 1 : 0);
}
