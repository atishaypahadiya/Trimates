// Whether a mended design mistake is back, told from planted sources
// (inspector/held.js). For each of the three checks: the mistake put back,
// good changes that must stay silent, and files that cannot be judged, in the
// kinds of file that projects write. No browser.
// Usage: node scripts/held-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { held } from '../inspector/held.js';
import { readArgs } from '../inspector/usage.js';

const HOLDS = 'holds', BACK = 'broken';
const cannot = (why) => `unsure ${why}`;
const roots = [];
function planted(files) {
  const dir = mkdtempSync(join(tmpdir(), 'itten-held-'));
  roots.push(dir);
  for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); }
  return dir;
}
const told = (check, file, files) => {
  const l = held(planted(files), [{ check, file }], Object.keys(files)).itten.held[0];
  return `${l.state}${l.why ? ` ${l.why}` : ''}${l.line ? ` ${l.line}` : ''}${l.places ? ` at ${l.places.map((p) => `${p.file}:${p.line}`).join(' ')}` : ''}`;
};

// ------------------------------------------------- 16 px in fields on a phone
const PAGE = '<link rel="stylesheet" href="/site.css">\n<input class="field" name="q"><select class="field"></select>';
const plain = (css, page = PAGE, more = {}) => ({ 'site.css': css, 'index.html': page, ...more });
const SMALL = '.field { font-size: 14px; }\n';
const EDIT = '\n@media (pointer: coarse) {\n  input.field,\n  select.field,\n  textarea.field {\n    font-size: 16px;\n  }\n}\n';
const WIND = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n';
const WIND_EDIT = '\n@media (pointer: coarse) {\n  input.text-sm,\n  select.text-sm,\n  textarea.text-sm {\n    font-size: 16px;\n  }\n}\n';
const wind = (css, page, more = {}) => ({ 'src/app.css': css, 'src/main.tsx': "import './app.css';", 'src/Form.tsx': page, ...more });
const TSX = 'export const Form = () => <input className="h-9 text-sm px-2" name="q" />;\n';
const PART = { 'src/ui/input.tsx': 'export function Input({ className, ...props }) {\n  return <input className={cn("h-9 w-full text-sm", className)} {...props} />;\n}\n' };
// A shared folder: its list hands on Talk, which uses Box.
const KIT = {
  'kit/index.ts': "export * from './chat/Box';\nexport * from './chat/Talk';\n",
  'kit/chat/Box.tsx': 'export const Box = () => <textarea className="text-[15px]" />;\n',
  'kit/chat/Talk.tsx': "import { Box } from './Box';\nexport const Talk = () => <Box />;\n",
};
const FORMS = { 'site.css': `${SMALL}.mono.tiny { font-size: 12px; }${EDIT}`, 'In.vue': `<template><input :class="['field', mono ? 'mono tiny' : '']"></template>`, 'main.js': "import './site.css';" };
const SIZE = [
  ['css: the edit taken out', BACK + ' 1', 'site.css', plain(SMALL)],
  ['css: the edit there', HOLDS, 'site.css', plain(SMALL + EDIT)],
  ['css: 16 px made 14 px', BACK + ' 7', 'site.css', plain(SMALL + EDIT.replace('16px', '14px'))],
  ['css: a new field with small text in the same sheet', BACK + ' 10', 'site.css', plain(`${SMALL}${EDIT}.search { font-size: 13px; }\n`, `${PAGE}<input class="search">`)],
  ['css: a later rule takes it back', BACK + ' 10', 'site.css', plain(`${SMALL}${EDIT}input.field, select.field { font-size: 12px; }\n`)],
  ['css: 18 px', HOLDS, 'site.css', plain(SMALL + EDIT.replace('16px', '18px'))],
  ['css: 1rem', HOLDS, 'site.css', plain(SMALL + EDIT.replace('16px', '1rem'))],
  ['css: max() with 16 px', HOLDS, 'site.css', plain(SMALL.replace('14px', 'max(16px, 1em)'))],
  ['css: a width in place of the pointer', HOLDS, 'site.css', plain(SMALL + EDIT.replace('pointer: coarse', 'max-width: 768px'))],
  ['css: the touch query of an iPhone alone', HOLDS, 'site.css', plain(SMALL + EDIT.replace('@media (pointer: coarse)', '@supports (-webkit-touch-callout: none)'))],
  ['css: 16 px at the base and small from a desktop on', HOLDS, 'site.css', plain('.field { font-size: 16px; }\n@media (min-width: 48em) { .field { font-size: 14px; } }\n')],
  ['css: a custom property', HOLDS, 'site.css', plain(':root { --field: 1rem; }\n.field { font-size: var(--field); }\n')],
  ['css: a custom property that is small', BACK + ' 2', 'site.css', plain(':root { --field: .875rem; }\n.field { font-size: var(--field); }\n')],
  ['css: the rule stands in a comment', BACK + ' 1', 'site.css', plain(`${SMALL}/*${EDIT}*/`)],
  ['css: for paper only', BACK + ' 1', 'site.css', plain(SMALL + EDIT.replace('(pointer: coarse)', 'print'))],
  ['css: small text on a caption of the same sheet', HOLDS, 'site.css', plain(`${SMALL}${EDIT}.note { font-size: 11px; }\n`)],
  ['css: checkboxes may be small', HOLDS, 'site.css', plain(`${SMALL}${EDIT}.box { font-size: 11px; }\n`, `${PAGE}<input type="checkbox" class="box">`)],
  ['css: a size that is worked out', cannot('open'), 'site.css', plain('.field { font-size: calc(1vw + 9px); }\n')],
  ['css: a custom property nobody sets', cannot('open'), 'site.css', plain('.field { font-size: var(--nowhere); }\n')],
  ['css: the rem is not known', cannot('open'), 'site.css', plain('html { font-size: 1.2vw; }\n.field { font-size: 1rem; }\n')],
  ['css: a rem of 10 px', BACK + ' 2', 'site.css', plain('html { font-size: 62.5%; }\n.field { font-size: 1.4rem; }\n')],
  ['css: a class worked out', cannot('open'), 'site.css', { 'site.css': SMALL + EDIT, 'index.ejs': '<link href="/site.css"><input class="<%= cls %>">' }],
  ['css: no page names the sheet', cannot('unloaded'), 'site.css', plain(SMALL + EDIT, '<input class="field">')],
  ['css: no field left', cannot('none'), 'site.css', plain('.hero { color: red; }', '<link href="/site.css"><p>Hi</p>')],
  ['css: a sheet that breaks off', cannot('kind'), 'site.css', plain(`${SMALL}@media (pointer: coarse) { input.field { font-size: 16px; }`)],
  ['css: rewritten as indented Sass', cannot('kind'), 'site.css', plain('.field { font-size: 16px; }', PAGE, { 'more.sass': '.field\n  font-size: 12px\n' })],
  ['css: the rule moved to another sheet', `${cannot('twin')} at index.html:2`, 'site.css', plain('.hero { color: red; }\n', `${PAGE}<input class="other">`, { 'forms.css': `${SMALL}${EDIT}.other { font-size: 12px; }`, 'site.css': `.field { color: red; }\ninput.zero { font-size: 16px; }`, 'b.html': '<input class="zero">' })],
  ['css: a library sets the field', cannot('open'), 'site.css', plain('.hero { color: red; }\n', '<link rel="stylesheet" href="https://cdn.test/bootstrap.css"><link href="/site.css"><input class="form-control">')],
  ['css: fields drawn by a script', cannot('kind'), 'site.css', plain(SMALL + EDIT, PAGE, { 'a.js': "const i = document.createElement('input');" })],
  ['css: another small field, beside one drawn by a script', `${cannot('twin')} at index.html:2`, 'site.css', plain(SMALL + EDIT, `${PAGE}<input class="other">`, { 'forms.css': '.other { font-size: 12px; }', 'a.js': "const i = document.createElement('input');" })],
  ['css: another small field, beside a style that is not read', cannot('kind'), 'site.css', plain(SMALL + EDIT, `${PAGE}<input class="other">`, { 'forms.css': '.other { font-size: 12px; }', 'more.sass': '.other\n  font-size: 12px\n' })],
  ['vue: a field that is small in one of its forms', `${cannot('twin')} at In.vue:1`, 'site.css', { 'site.css': `${SMALL}.mono.tiny { font-size: 12px; }${EDIT}`, 'In.vue': `<template><input :class="['field', mono ? 'mono tiny' : '']"></template>`, 'main.js': "import './site.css';" }],
  ['vue: a part that is used in its small form', `${cannot('twin')} at In.vue:1`, 'site.css', { ...FORMS, 'F.vue': '<template><div><In mono /></div></template>' }],
  ['vue: a part that is never used in its small form', cannot('open'), 'site.css', { ...FORMS, 'F.vue': '<template><div><In name="a" /></div></template>' }],
  ['vue: a field with two other forms', cannot('open'), 'site.css', { 'site.css': `${SMALL}.mono.tiny { font-size: 12px; }${EDIT}`, 'In.vue': `<template><input :class="['field', mono ? 'mono' : 'tiny']"></template>`, 'main.js': "import './site.css';" }],
  ['vue: a field whose other form is as large', HOLDS, 'site.css', { 'site.css': `${SMALL}.tiny { font-size: 12px; }${EDIT}`, 'In.vue': `<template><input :class="['field', mono ? 'mono tiny' : '']"></template>`, 'main.js': "import './site.css';" }],
  ['css: a page that may not be zoomed', cannot('elsewhere'), 'site.css', plain(SMALL, `<meta name="viewport" content="width=device-width, maximum-scale=1">${PAGE}`)],
  ['scss: nested, with a variable', HOLDS, 'site.scss', { 'site.scss': '$touch: 16px; // not 14px\n.form {\n  .field {\n    font-size: 14px;\n    @media (pointer: coarse) { font-size: $touch; }\n  }\n}\n', 'index.html': '<link href="/site.css"><form class="form"><input class="field"></form>', 'main.js': "import './site.scss';" }],
  ['scss: nested, the rule taken out', BACK + ' 3', 'site.scss', { 'site.scss': '.form {\n  .field {\n    font-size: 14px;\n  }\n}\n', 'index.html': '<form class="form"><input class="field"></form>', 'main.js': "import './site.scss';" }],
  ['scss: a mixin that sets nothing of it', HOLDS, 'site.scss', { 'site.scss': '@mixin ring { outline: 1px solid; }\n.field { @include ring; font-size: 16px; }\n', 'index.html': '<input class="field">', 'main.js': "import './site.scss';" }],
  ['scss: a mixin nobody can see into', cannot('open'), 'site.scss', { 'site.scss': '.field { font-size: 16px; @include field-text; }\n', 'index.html': '<input class="field">', 'main.js': "import './site.scss';" }],
  ['tailwind 3: the edit taken out', BACK, 'src/app.css', wind(WIND, TSX)],
  ['tailwind 3: the edit there', HOLDS, 'src/app.css', wind(WIND + WIND_EDIT, TSX)],
  ['tailwind 3: the rule put before the utilities', BACK, 'src/app.css', wind('@layer base { input { font-size: 16px; } }\n' + WIND, TSX)],
  ['tailwind 3: the classes changed in place of the rule', HOLDS, 'src/app.css', wind(WIND, TSX.replace('text-sm', 'text-base md:text-sm'))],
  ['tailwind 4: a bare rule is over the classes', HOLDS, 'src/app.css', wind('@import "tailwindcss";\n@media (pointer: coarse) { input, select, textarea { font-size: 16px; } }\n', TSX)],
  ['tailwind 4: a rule in the base layer is under them', BACK, 'src/app.css', wind('@import "tailwindcss";\n@layer base { input { font-size: 16px; } }\n', TSX)],
  ['tailwind: @apply', BACK + ' 4', 'src/app.css', wind(`${WIND}.inp { @apply border text-sm; }\n`, '<input className="inp" />')],
  ['tailwind: @apply for the phone', HOLDS, 'src/app.css', wind(`${WIND}.inp { @apply border text-base md:text-sm; }\n`, '<input className="inp" />')],
  ['tailwind: sizes of its own', HOLDS, 'src/app.css', wind(WIND + WIND_EDIT, TSX, { 'tailwind.config.js': "export default { theme: { extend: { fontSize: { sm: ['16px', '20px'] } } } };" })],
  ['tailwind: sizes that are worked out', cannot('open'), 'src/app.css', wind(WIND, TSX, { 'tailwind.config.js': 'export default { theme: { fontSize: sizes } };' })],
  ['tailwind: another field the rule does not reach', `${cannot('twin')} at src/Old.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, TSX, { 'src/Old.tsx': '<input className="text-xs" />' })],
  ['tailwind: a part the app hands on and never uses', HOLDS, 'src/app.css', wind(WIND + WIND_EDIT, TSX, KIT)],
  ['tailwind: the same part, asked for only by one the list hands on', HOLDS, 'src/app.css', wind(WIND + WIND_EDIT, TSX, { ...KIT, 'kit/index.ts': "export * from './chat/Talk';\n" })],
  ['tailwind: the same part, asked for by a page too', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, `import { Box } from '../kit/chat/Box';\n${TSX}export const Page = () => <Box />;\n`, { ...KIT, 'kit/index.ts': "export * from './chat/Talk';\n" })],
  ['tailwind: the same part, beside one in its file that is used', HOLDS, 'src/app.css', wind(WIND + WIND_EDIT, `${TSX}export const Top = () => <Badge />;\n`, { ...KIT, 'kit/chat/Talk.tsx': `${KIT['kit/chat/Talk.tsx']}export function Badge() {\n  return <b>1</b>;\n}\n` })],
  ['tailwind: the same part, used by one in its file that is used', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, `${TSX}export const Top = () => <Badge />;\n`, { ...KIT, 'kit/chat/Talk.tsx': `${KIT['kit/chat/Talk.tsx']}export function Badge() {\n  return <Talk />;\n}\n` })],
  ['tailwind: the same part, drawn as its file is read', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, TSX, { ...KIT, 'kit/chat/Talk.tsx': `${KIT['kit/chat/Talk.tsx']}draw(<Talk />);\n` })],
  ['tailwind: the same part, used by the app', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, `import { Talk } from '../kit';\n${TSX}export const Page = () => <Talk />;\n`, KIT)],
  ['tailwind: the same part, under another name', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, `import { Talk as Chat } from '../kit';\n${TSX}export const Page = () => <Chat />;\n`, KIT)],
  ['tailwind: the same part, renamed by the list', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, `import { Chat } from '../kit';\n${TSX}export const Page = () => <Chat />;\n`, { ...KIT, 'kit/index.ts': "export * from './chat/Box';\nexport { Talk as Chat } from './chat/Talk';\n" })],
  ['tailwind: the same part, looked up by a name worked out', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, `import * as kit from '../kit';\n${TSX}export const Page = ({ name }) => createElement(kit[name]);\n`, KIT)],
  ['tailwind: the same part, loaded as the app runs', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, `${TSX}export const Late = lazy(() => import('../kit/chat/Talk').then((m) => ({ default: m.Talk })));\n`, KIT)],
  ['tailwind: a part handed on by a page of its own', `${cannot('twin')} at kit/chat/Box.tsx:1`, 'src/app.css', wind(WIND + WIND_EDIT, TSX, { ...KIT, 'kit/chat/Talk.tsx': KIT['kit/chat/Talk.tsx'].replace('export const Talk =', 'export default') })],
  ['tailwind: a part that takes a class', HOLDS, 'src/app.css', wind(WIND + WIND_EDIT, '<Input className="mt-2" />', PART)],
  ['tailwind: a part that takes a class, the edit out', BACK, 'src/app.css', wind(WIND, '<Input className="mt-2" />', PART)],
  ['tailwind: a part that is given another size', cannot('open'), 'src/app.css', wind(WIND + WIND_EDIT, '<Input className="text-xs" />', PART)],
  ['tailwind: a part that is given 16 px each time', cannot('open'), 'src/app.css', wind(WIND, '<Input className="text-base" />', PART)],
  ['tailwind: a part given a class worked out', cannot('open'), 'src/app.css', wind(WIND, '<Input className={sizes[n]} />', PART)],
  ['css: a part that is given a class of the sheet', BACK, 'site.css', { 'site.css': SMALL, 'Input.vue': '<template><input></template>', 'F.vue': '<template><div><Input class="field" /></div></template>', 'main.js': "import './site.css';" }],
  ['jsx: the class is on the field itself', HOLDS, 'src/Form.tsx', wind(WIND, TSX.replace('text-sm', 'text-base md:text-sm'))],
  ['jsx: the class is small again', BACK + ' 1', 'src/Form.tsx', wind(WIND, TSX)],
  ['jsx: 18 px by hand', HOLDS, 'src/Form.tsx', wind(WIND, TSX.replace('text-sm', 'text-[18px]'))],
  ['jsx: a style attribute', BACK + ' 1', 'src/Form.tsx', wind(WIND, '<input className="text-base" style={{ fontSize: 13 }} />')],
  ['jsx: a small field in a comment', HOLDS, 'src/Form.tsx', wind(WIND, '/* <input className="text-sm" /> */\n// <input className="text-sm" />\n<input className="text-base" />')],
  ['jsx: small in one case', cannot('open'), 'src/Form.tsx', wind(WIND, '<input className={dense ? "text-sm" : "text-base"} />')],
  ['vue: scoped', BACK + ' 3', 'F.vue', { 'F.vue': '<template><div><input class="f"></div></template>\n<style scoped>\n.f { font-size: 14px; }\n</style>' }],
  ['vue: scoped and mended', HOLDS, 'F.vue', { 'F.vue': '<template><div><input class="f"></div></template>\n<style scoped>\n.f { font-size: 14px; }\n@media (pointer: coarse) { .f { font-size: 16px; } }\n</style>' }],
  ['vue: a class that is bound', cannot('open'), 'F.vue', { 'F.vue': '<template><div><input :class="cls"></div></template>\n<style scoped>\n.f { font-size: 16px; }\n</style>' }],
  ['svelte', BACK + ' 2', 'F.svelte', { 'F.svelte': '<div><input class="f"></div>\n<style>.f { font-size: 14px }</style>' }],
  ['svelte: mended', HOLDS, 'F.svelte', { 'F.svelte': '<div><input class="f"></div>\n<style>.f { font-size: 1.125rem }</style>' }],
  ['a part of a repository with apps of its own', HOLDS, 'web/site.css', { 'web/package.json': '{"name":"web"}', 'web/site.css': SMALL + EDIT, 'web/index.html': PAGE, 'admin/package.json': '{"name":"admin"}', 'admin/a.html': '<input>' }],
  ['a part whose fields another package makes', cannot('open'), 'web/site.css', { 'web/package.json': '{"name":"web","dependencies":{"ui":"*"}}', 'web/site.css': SMALL + EDIT, 'web/index.html': PAGE, 'ui/package.json': '{"name":"ui"}', 'ui/a.jsx': '<input className={x} />' }],
];

// --------------------------------------------------- a label joined to its field
const email = (label, field = '<input type="email" name="email" id="email">') => ({ 'login.ejs': `<div>\n${label}\n${field}\n</div>` });
const JOINED = '<label for="e">E</label><input id="e">';
const LABEL = [
  ['ejs: the for taken out', BACK + ' 2', 'login.ejs', email('<label class="x"><%= t("login.email") %></label>')],
  ['ejs: the edit there', HOLDS, 'login.ejs', email('<label for="email" class="x"><%= t("login.email") %></label>')],
  ['ejs: another page with a loose label', `${HOLDS} at other.ejs:1`, 'login.ejs', { ...email('<label for="email">Mail</label>'), 'other.ejs': '<div><label>Name</label><input name="n"></div>' }],
  ['ejs: another id on both', HOLDS, 'login.ejs', email('<label for="mail">Mail</label>', '<input name="email" id="mail">')],
  ['ejs: wrapped round the field', HOLDS, 'login.ejs', email('<label>Mail', '<input name="email"></label>')],
  ['ejs: an id worked out the same way', HOLDS, 'login.ejs', email('<label for="m-<%= i %>">Mail</label>', '<input id="m-<%= i %>">')],
  ['ejs: more classes and other words', HOLDS, 'login.ejs', email('<label class="a b" for="email">Your address</label>')],
  ['ejs: a caption with no field after it', HOLDS, 'login.ejs', email('<label for="email">Mail</label>', '<input id="email"><label>Theme</label><div>a</div>')],
  ['ejs: the id taken from the field', BACK + ' 2', 'login.ejs', email('<label for="email">Mail</label>', '<input name="email">')],
  ['ejs: the id is in another file', cannot('open'), 'login.ejs', { ...email('<label for="email">Mail</label>', '<input name="email">'), 'field.ejs': '<input id="email">' }],
  ['ejs: an id that is worked out', cannot('open'), 'login.ejs', email('<label for="email">Mail</label>', '<input id="<%= id %>">')],
  ['ejs: something put in the label', cannot('open'), 'login.ejs', email('<label><%- include("field") %></label>')],
  ['ejs: no label left', cannot('none'), 'login.ejs', email('<p>Mail</p>')],
  ['ejs: a label only in a comment', cannot('none'), 'login.ejs', email('<!-- <label for="email">Mail</label> -->')],
  ['html: a tag that breaks off', cannot('kind'), 'a.html', { 'a.html': '<label for="a">A</label><input id="a"><label class="b' }],
  ['jsx: taken out', BACK + ' 1', 'F.tsx', { 'F.tsx': '<div><label className="x">Mail</label><input name="mail" id="mail" /></div>' }],
  ['jsx: htmlFor', HOLDS, 'F.tsx', { 'F.tsx': '<div><label htmlFor="mail">{t("mail")}</label><input id="mail" /></div>' }],
  ['jsx: one id for both from useId', HOLDS, 'F.tsx', { 'F.tsx': '<div><label htmlFor={id}>Mail</label><input id={id} /></div>' }],
  ['jsx: parts of the app that pass it on', HOLDS, 'F.tsx', { 'F.tsx': '<div><Label htmlFor="mail">Mail</Label><Input id="mail" /></div>', 'Input.tsx': 'export function Input(props) { return <input {...props} />; }' }],
  ['jsx: a part of a library', cannot('open'), 'F.tsx', { 'F.tsx': "import { Input } from 'lib';\n<div><label htmlFor=\"mail\">Mail</label><Input id=\"mail\" /></div>" }],
  ['jsx: children in the label', cannot('open'), 'F.tsx', { 'F.tsx': '<div><label className="x">{children}</label><input /></div>' }],
  ['jsx: what the label is given is spread', cannot('open'), 'F.tsx', { 'F.tsx': '<div><label {...props}>Mail</label><input /></div>' }],
  ['vue: bound to one id', HOLDS, 'F.vue', { 'F.vue': '<template><div><label :for="id">{{ name }}</label><input :id="id"></div></template>' }],
  ['vue: taken out', BACK + ' 1', 'F.vue', { 'F.vue': '<template><div><label>{{ name }}</label><input :id="id"></div></template>' }],
  ['vue: a slot in the label', cannot('open'), 'F.vue', { 'F.vue': '<template><label><slot /></label></template>' }],
  ['svelte: taken out', BACK + ' 1', 'F.svelte', { 'F.svelte': '<label>{name}</label><input bind:value={v}>' }],
  ['svelte: joined', HOLDS, 'F.svelte', { 'F.svelte': '<label for="n">{name}</label><input id="n" bind:value={v}>' }],
  ['a label named by aria instead', cannot('open'), 'a.html', { 'a.html': '<label id="l">A</label><input aria-labelledby="l">' }],
  ['a caption over buttons, before a field with a name of its own', HOLDS, 'a.html', { 'a.html': `${JOINED}<label>Theme</label><button>Dark</button><input aria-label="Search">` }],
  ['a caption over buttons, before a field whose label comes after it', HOLDS, 'a.html', { 'a.html': `${JOINED}<label>Theme</label><button>Dark</button><div><input id="z"></div><label for="z">Z</label>` }],
  ['a caption in one form, a field in the next', HOLDS, 'a.html', { 'a.html': `<form>${JOINED}<label>Theme</label><button>Dark</button></form><form><input name="q"></form>` }],
  ['a caption far from the next field', HOLDS, 'a.html', { 'a.html': `<main>${JOINED}<div><div><div><label>Theme</label></div></div></div><input name="q"></main>` }],
  ['a caption over a part that may hold a field', cannot('open'), 'F.tsx', { 'F.tsx': '<div><label htmlFor="e">E</label><input id="e" /><label>Date</label><DatePicker /><input aria-label="n" /></div>' }],
  ['a caption in one part, a field in the next part of the file', HOLDS, 'F.tsx', { 'F.tsx': 'const A = () => <><label htmlFor="e">E</label><input id="e" /><label>Theme</label><b>x</b></>;\nconst B = () => <input name="q" />;' }],
  ['a label after its box, loose', BACK + ' 1', 'a.html', { 'a.html': `${JOINED}<div><input type="checkbox" id="c"><label>Agree</label></div>` }],
  ['a label that may be of the box before it or the field after it', cannot('open'), 'a.html', { 'a.html': `${JOINED}<input type="checkbox" id="c"><label>Agree</label><input name="n">` }],
  ['one of several labels in a flat form', BACK + ' 1', 'a.html', { 'a.html': '<form><label>Mail</label><input name="m"><input name="p"></form>' }],
  ['a script joins them', cannot('open'), 'a.html', { 'a.html': '<label id="k">E</label><input id="e"><script>document.getElementById("k").htmlFor = "e"</script>' }],
  ['a kind that is not read', cannot('kind'), 'a.pug', { 'a.pug': 'label(for="a") A\ninput#a' }],
];

// ----------------------------------------------- checkboxes in the app's colour
const BOX = '<link href="/site.css"><input type="checkbox" name="a">';
const ROOT = ':root {\n  --brand: #b4322a;\n}\n', TINT = ':where(input[type="checkbox"], input[type="radio"]) {\n  accent-color: var(--brand);\n}\n';
const box = (css, page = BOX, more = {}) => ({ 'site.css': css, 'index.html': page, ...more });
const BLUE = [
  ['the edit taken out', BACK, 'site.css', box(ROOT)],
  ['the edit there', HOLDS, 'site.css', box(ROOT + TINT)],
  ['set back to auto', BACK + ' 5', 'site.css', box(ROOT + TINT.replace('var(--brand)', 'auto'))],
  ['a later rule takes it back', BACK + ' 7', 'site.css', box(`${ROOT}${TINT}input { accent-color: auto; }\n`)],
  ['on the root', HOLDS, 'site.css', box(':root {\n  --brand: #b4322a;\n  accent-color: var(--brand);\n}\n')],
  ['another colour of the app', HOLDS, 'site.css', box(':root { --brand: #b4322a; --second: #0a7a55; }\ninput { accent-color: var(--second); }\n')],
  ['the colour itself, as the app has it', HOLDS, 'site.css', box(`${ROOT}body { accent-color: rgb(180, 50, 42); }\n`)],
  ['on a class the boxes have', HOLDS, 'site.css', box(`${ROOT}.tick { accent-color: var(--brand); }\n`, BOX.replace('name="a"', 'class="tick"'))],
  ['one rule for the day and one for the night', HOLDS, 'site.css', box(`${ROOT}${TINT}@media (prefers-color-scheme: dark) { :root { --brand: #ff8a80; } }\n`)],
  ['only for the night', cannot('open'), 'site.css', box(`${ROOT}@media (prefers-color-scheme: dark) { input { accent-color: var(--brand); } }\n`)],
  ['a colour nothing else has', cannot('colour'), 'site.css', box(`${ROOT}input { accent-color: #123456; }\n`)],
  ['a custom property nobody sets', cannot('colour'), 'site.css', box(`${ROOT}input { accent-color: var(--nowhere); }\n`)],
  ['set in another sheet now', `${cannot('twin')} at index.html:1`, 'site.css', box(ROOT, `${BOX}<input type="radio" class="r">`, { 'b.css': '.r { accent-color: var(--brand); }' })],
  ['boxes the app draws itself', cannot('none'), 'site.css', box(`${ROOT}input[type=checkbox] { appearance: none; }\n`)],
  ['a box that is hidden', cannot('none'), 'site.css', box(ROOT, BOX.replace('name="a"', 'hidden'))],
  ['no box left', cannot('none'), 'site.css', box(ROOT + TINT, '<link href="/site.css"><p>Hi</p>')],
  ['scss', HOLDS, 'site.scss', { 'site.scss': '$brand: #b4322a;\ninput {\n  &[type="checkbox"] { accent-color: $brand; }\n}\n', 'a.html': '<input type="checkbox">', 'a.js': "import './site.scss'" }],
  ['tailwind: the edit taken out, one box has a class', BACK, 'src/app.css', wind(`${WIND}:root { --brand-600: 180 50 42; }\n`, '<><input type="checkbox" className="accent-brand-600" /><input type="checkbox" className="h-4" /></>', { 'tailwind.config.js': "export default { theme: { extend: { colors: { brand: { 600: 'rgb(var(--brand-600))' } } } } };" })],
  ['tailwind: the edit there', HOLDS, 'src/app.css', wind(`${WIND}:root { --brand-600: 180 50 42; }\n:where(input[type="checkbox"]) { accent-color: rgb(var(--brand-600)); }\n`, '<><input type="checkbox" className="accent-brand-600" /><input type="checkbox" className="h-4" /></>', { 'tailwind.config.js': "export default { theme: { extend: { colors: { brand: { 600: 'rgb(var(--brand-600))' } } } } };" })],
  ['tailwind: a class on every box', HOLDS, 'src/app.css', wind(`${WIND}:root { --brand-600: 180 50 42; }\n`, '<input type="checkbox" className="accent-[rgb(var(--brand-600))]" />')],
  ['tailwind: its forms draw the boxes', cannot('open'), 'src/app.css', wind(`${WIND}:root { --brand: #b4322a; }\ninput { accent-color: var(--brand); }\n`, '<input type="checkbox" />', { 'tailwind.config.js': "import forms from '@tailwindcss/forms';" })],
  ['vue', BACK, 'site.css', { 'site.css': ROOT, 'main.js': "import './site.css'", 'F.vue': '<template><div><input type="checkbox" v-model="on"></div></template>' }],
  ['svelte', HOLDS, 'F.svelte', { 'site.css': ROOT, 'F.svelte': '<div><input type="checkbox"></div><style>input { accent-color: var(--brand); }</style>' }],
];

function command() {
  const fails = [], dir = planted({ 'login.ejs': email('<label>Mail</label>')['login.ejs'], 'locks.json': '[{"check":"label-loose","file":"login.ejs"},{"check":"label-loose","file":"gone.ejs"}]', 'files.json': '["login.ejs"]', 'wrong.json': '[{"check":"faint-text","file":"a.css"}]' });
  const script = join(dirname(fileURLToPath(import.meta.url)), '../inspector/held.js'), go = (...a) => spawnSync(process.execPath, [script, dir, ...a], { encoding: 'utf8' });
  const r = go('--locks', join(dir, 'locks.json'), '--files', join(dir, 'files.json'), '--out', join(dir, 'out'));
  if (r.status !== 1 || !/login\.ejs: label-loose is back, line 2\ngone\.ejs: label-loose could not be told: it was not read\n/.test(r.stdout)) fails.push(`the command: exit ${r.status}, ${r.stdout}${r.stderr}`);
  else if (JSON.parse(readFileSync(join(dir, 'out/report.json'), 'utf8')).findings[0]?.where.locations[0].line !== 2) fails.push('the report does not place the finding');
  if (go('--locks', join(dir, 'wrong.json'), '--out', join(dir, 'no')).status !== 64) fails.push('a check it does not know is taken');
  return fails;
}
// Without a list, what git ignores is not read.
function ignored() {
  const dir = planted({ '.gitignore': 'old.html\n', 'site.css': SMALL + EDIT, 'index.html': PAGE, 'old.html': '<input class="x" style="font-size: 9px">' });
  execFileSync('git', ['init', '-q', dir]);
  const l = held(dir, [{ check: 'field-text-phone', file: 'site.css' }]).itten.held[0];
  return l.state === HOLDS ? [] : [`a file that git ignores has a say: ${JSON.stringify(l)}`];
}

// A file named in the list that cannot be opened is named, so that a person knows which one stands in the way.
function closed() {
  const files = plain(SMALL), dir = planted(files), also = (n) => Array.from({ length: n }, (_, i) => `shut/${i}.vue`);
  const said = (n) => held(dir, [{ check: 'field-text-phone', file: 'site.css' }], [...Object.keys(files), ...also(n)]);
  const want = { 0: undefined, 1: 'shut/0.vue could not be read', 5: 'shut/0.vue, shut/1.vue, shut/2.vue and 2 more could not be read' };
  return Object.entries(want).filter(([n, w]) => said(Number(n)).reason !== w).map(([n]) => `${n} closed files: ${said(Number(n)).reason}`);
}

export async function run() {
  const fails = [];
  try {
    for (const [check, cases] of [['field-text-phone', SIZE], ['label-loose', LABEL], ['checkbox-blue', BLUE]]) for (const [name, want, file, files] of cases) {
      let got;
      try { got = told(check, file, files); } catch (e) { got = e.stack.split('\n').slice(0, 3).join(' '); }
      if (got !== want) fails.push(`${check}, ${name}: ${got}, and not ${want}`);
    }
    fails.push(...command(), ...ignored(), ...closed());
  } finally { for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true }); }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'held-test.js', usage: 'node scripts/held-test.js' });
  const fails = await run();
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Mended design mistakes, told from the source: passes.');
  process.exit(fails.length ? 1 : 0);
}
